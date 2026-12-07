'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { AudioPlaybackQueue } from './audioQueue';

export type VoiceState =
  | 'idle'
  | 'listening'
  | 'thinking_pause'
  | 'processing'
  | 'speaking'
  | 'error';

interface UseJarvisVoiceOptions {
  conversationId: string | null;
  onTranscript: (text: string) => void;
  onAssistantText: (text: string) => void;
  onTurnComplete: (conversationId: string) => void;
}

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';
const SAMPLE_RATE = 16000;
const MIN_SPEECH_MS = 450;
const THINKING_PAUSE_MS = 1200;

function float32ToWavBase64(samples: Float32Array, sampleRate = SAMPLE_RATE): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function useJarvisVoice({
  conversationId,
  onTranscript,
  onAssistantText,
  onTurnComplete,
}: UseJarvisVoiceOptions) {
  const [voiceActive, setVoiceActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [voiceError, setVoiceError] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const vadRef = useRef<{ destroy: () => void } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const queueRef = useRef<AudioPlaybackQueue | null>(null);
  const lastLogRef = useRef<number>(0);
  const convIdRef = useRef<string | null>(conversationId);
  const callbacksRef = useRef({ onTranscript, onAssistantText, onTurnComplete });

  convIdRef.current = conversationId;
  callbacksRef.current = { onTranscript, onAssistantText, onTurnComplete };

  const cleanup = useCallback(() => {
    queueRef.current?.interrupt();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    setIsRecording(false);
    if (vadRef.current) {
      vadRef.current.destroy();
      vadRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setVoiceActive(false);
    setVoiceState('idle');
  }, []);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const stopSpeaking = useCallback(() => {
    queueRef.current?.interrupt();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'cancel_turn' }));
    }
    setVoiceState((prev) => (prev === 'speaking' || prev === 'processing' ? 'listening' : prev));
  }, []);

  // Hands-free "stop" voice command while JARVIS is speaking
  useEffect(() => {
    if (voiceState !== 'speaking' || typeof window === 'undefined') return;

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;

    if (!SpeechRec) return;

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-IN';

    recognition.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      for (let i = 0; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript?.toLowerCase() ?? '';
        if (/\b(stop|cancel|ruko|bas)\b/.test(transcript)) {
          stopSpeaking();
          break;
        }
      }
    };

    try {
      recognition.start();
    } catch {
      // Ignore if microphone is busy
    }

    return () => {
      try {
        recognition.stop();
      } catch {
        // Ignore
      }
    };
  }, [voiceState, stopSpeaking]);

  const startVoice = useCallback(async () => {
    if (!supabase) {
      setVoiceError('Supabase is not configured.');
      setVoiceState('error');
      return;
    }

    setVoiceError('');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setVoiceError('Not authenticated.');
      setVoiceState('error');
      return;
    }

    const queue = new AudioPlaybackQueue((speaking) => {
      setVoiceState((prev) => {
        if (speaking) return 'speaking';
        return prev === 'speaking' ? 'listening' : prev;
      });
    });
    queueRef.current = queue;

    const wsUrl = `${BACKEND_URL.replace(/^http/, 'ws')}/ws/voice?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          text?: string;
          index?: number;
          audioBase64?: string;
          conversationId?: string;
          message?: string;
        };

        if (msg.type === 'transcript' && msg.text) {
          callbacksRef.current.onTranscript(msg.text);
        } else if (msg.type === 'audio_chunk' && msg.audioBase64 && msg.text !== undefined) {
          callbacksRef.current.onAssistantText(msg.text);
          queue.enqueue({
            index: msg.index ?? 0,
            type: 'audio',
            audioBase64: msg.audioBase64,
          });
        } else if (msg.type === 'tts_fallback' && msg.text) {
          callbacksRef.current.onAssistantText(msg.text);
          queue.enqueue({
            index: msg.index ?? 0,
            type: 'tts_fallback',
            text: msg.text,
          });
        } else if (msg.type === 'turn_complete' && msg.conversationId) {
          callbacksRef.current.onTurnComplete(msg.conversationId);
          if (!queue.isSpeaking) {
            setVoiceState('listening');
          }
        } else if (msg.type === 'error') {
          setVoiceError(msg.message || 'Voice error');
          setVoiceState('listening');
        }
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onerror = () => {
      setVoiceError('Voice WebSocket connection failed. Is backend running on port 4000?');
      setVoiceState('error');
    };

    ws.onclose = (event) => {
      if (wsRef.current === ws) {
        if (event.code !== 1000 && event.code !== 1005) {
          setVoiceError(`Voice connection closed (${event.code}: ${event.reason || 'disconnected'}).`);
        }
        cleanup();
      }
    };

    try {
      const { MicVAD } = await import('@ricky0123/vad-web');
      const vad = await MicVAD.new({
        model: 'legacy',
        baseAssetPath: '/',
        onnxWASMBasePath: '/',
        positiveSpeechThreshold: 0.2,
        negativeSpeechThreshold: 0.12,
        redemptionMs: THINKING_PAUSE_MS,
        minSpeechMs: MIN_SPEECH_MS,
        submitUserSpeechOnPause: true,
        getStream: () =>
          navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: { ideal: true },
              noiseSuppression: { ideal: true },
            },
          }),
        onFrameProcessed: (probs, frame) => {
          const now = Date.now();
          if (now - lastLogRef.current > 2000) {
            lastLogRef.current = now;
            let sum = 0;
            for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
            const rms = Math.sqrt(sum / frame.length);
            console.info(
              `[JARVIS Voice] prob=${probs.isSpeech.toFixed(3)} rms=${rms.toFixed(4)}`
            );
          }
        },
        onSpeechStart: () => {
          console.info('[JARVIS Voice] Speech started');
          if (queue.isSpeaking) {
            queue.interrupt();
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'cancel_turn' }));
            }
          }
          setVoiceState('thinking_pause');
        },
        onVADMisfire: () => {
          console.info('[JARVIS Voice] Speech too short (misfire)');
          setVoiceState('listening');
        },
        onSpeechEnd: (audio: Float32Array) => {
          const durationMs = (audio.length / SAMPLE_RATE) * 1000;
          console.info(`[JARVIS Voice] Speech ended (${Math.round(durationMs)} ms)`);
          if (durationMs < MIN_SPEECH_MS) {
            setVoiceState('listening');
            return;
          }
          if (ws.readyState !== WebSocket.OPEN) {
            setVoiceError('Voice WebSocket is not connected yet.');
            setVoiceState('error');
            return;
          }

          queue.resetTurn();
          setVoiceState('processing');
          const audioBase64 = float32ToWavBase64(audio);
          ws.send(
            JSON.stringify({
              type: 'audio_turn',
              audioBase64,
              mimeType: 'audio/wav',
              conversationId: convIdRef.current ?? undefined,
            })
          );
        },
      });

      vadRef.current = vad;
      await vad.start();
      console.info('[JARVIS Voice] MicVAD started');
      setVoiceActive(true);
      setVoiceState('listening');
    } catch (err) {
      console.error('[JARVIS Voice] Init failed:', err);
      setVoiceError(err instanceof Error ? err.message : 'Microphone or VAD failed to initialize.');
      cleanup();
      setVoiceState('error');
    }
  }, [cleanup]);

  const toggleVoice = useCallback(() => {
    if (voiceActive) {
      cleanup();
    } else {
      void startVoice();
    }
  }, [voiceActive, cleanup, startVoice]);

  const toggleRecording = useCallback(async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    if (!supabase) {
      setVoiceError('Supabase is not configured.');
      return;
    }

    setVoiceError('');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setVoiceError('Not authenticated.');
      return;
    }

    if (!queueRef.current) {
      queueRef.current = new AudioPlaybackQueue((speaking) => {
        setVoiceState(speaking ? 'speaking' : 'idle');
      });
    }
    const queue = queueRef.current;

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      const wsUrl = `${BACKEND_URL.replace(/^http/, 'ws')}/ws/voice?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            text?: string;
            index?: number;
            audioBase64?: string;
            conversationId?: string;
            message?: string;
          };
          if (msg.type === 'transcript' && msg.text) {
            callbacksRef.current.onTranscript(msg.text);
          } else if (msg.type === 'audio_chunk' && msg.audioBase64 && msg.text !== undefined) {
            callbacksRef.current.onAssistantText(msg.text);
            queue.enqueue({ index: msg.index ?? 0, type: 'audio', audioBase64: msg.audioBase64 });
          } else if (msg.type === 'tts_fallback' && msg.text) {
            callbacksRef.current.onAssistantText(msg.text);
            queue.enqueue({ index: msg.index ?? 0, type: 'tts_fallback', text: msg.text });
          } else if (msg.type === 'turn_complete' && msg.conversationId) {
            callbacksRef.current.onTurnComplete(msg.conversationId);
          } else if (msg.type === 'error') {
            setVoiceError(msg.message || 'Voice error');
          }
        } catch {
          // Ignore malformed frame
        }
      };
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve();
        ws.onerror = () => reject(new Error('Voice WebSocket failed to connect.'));
      });
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaStreamRef.current = stream;
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream);
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      const arrayBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const audioBase64 = btoa(binary);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        queue.resetTurn();
        setVoiceState('processing');
        wsRef.current.send(
          JSON.stringify({
            type: 'audio_turn',
            audioBase64,
            mimeType: recorder.mimeType || 'audio/webm',
            conversationId: convIdRef.current ?? undefined,
          })
        );
      }
    };

    queue.interrupt();
    recorder.start();
    setIsRecording(true);
    setVoiceState('listening');
  }, [isRecording]);

  return {
    voiceActive,
    isRecording,
    voiceState,
    voiceError,
    toggleVoice,
    toggleRecording,
    stopSpeaking,
  };
}
