import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { isSupabaseConfigured } from '../../config/env.js';
import { getSupabaseAdmin } from '../../config/supabase.js';
import { consumeUserQuota } from '../../middleware/quota.js';
import { GroqWhisperAdapter } from '../../providers/stt/GroqWhisperAdapter.js';
import { EdgeTtsAdapter } from '../../providers/tts/EdgeTtsAdapter.js';
import { generateStreamWithFailover, type LLMMessage } from '../../providers/llm/index.js';
import { buildSystemPrompt } from '../conversations/identity.js';
import { getRelevantMemories } from '../memory/memory.repository.js';
import { extractAndSaveMemory } from '../memory/memory.extractor.js';
import { SentenceChunker } from './sentenceChunker.js';

type ClientMessage =
  | {
      type: 'audio_turn';
      audioBase64: string;
      mimeType: string;
      conversationId?: string;
      languageHint?: string;
    }
  | {
      type: 'text_turn';
      text: string;
      conversationId?: string;
    }
  | {
      type: 'cancel_turn';
    };

const sttProvider = new GroqWhisperAdapter();
const ttsProvider = new EdgeTtsAdapter();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Attaches the authenticated /ws/voice WebSocket gateway to the Fastify HTTP server.
 */
export function attachVoiceGateway(app: FastifyInstance): void {
  const wss = new WebSocketServer({ noServer: true });

  app.server.on('upgrade', async (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws/voice') {
      return;
    }

    if (!isSupabaseConfigured()) {
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token')?.trim();
    if (!token) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.close(1008, 'Missing authentication token');
      });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.close(1008, 'Invalid or expired token');
      });
      return;
    }

    const userId = data.user.id;
    wss.handleUpgrade(request, socket, head, (ws) => {
      handleVoiceConnection(app, ws, userId);
    });
  });
}

function handleVoiceConnection(app: FastifyInstance, ws: WebSocket, userId: string): void {
  let activeTurnAbort: AbortController | null = null;

  ws.on('close', () => {
    activeTurnAbort?.abort();
    activeTurnAbort = null;
  });

  ws.on('message', async (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid JSON payload' });
      return;
    }

    if (msg.type === 'cancel_turn') {
      activeTurnAbort?.abort();
      activeTurnAbort = null;
      return;
    }

    if (msg.type !== 'audio_turn' && msg.type !== 'text_turn') {
      sendJson(ws, { type: 'error', message: 'Unsupported message type' });
      return;
    }

    const quota = consumeUserQuota(userId);
    if (!quota.allowed) {
      sendJson(ws, { type: 'error', message: quota.reason || 'Daily quota reached' });
      return;
    }

    // Cancel any in-flight turn before starting a new one
    activeTurnAbort?.abort();
    const controller = new AbortController();
    activeTurnAbort = controller;

    try {
      let userText = '';

      if (msg.type === 'audio_turn') {
        const audioBuffer = Buffer.from(msg.audioBase64, 'base64');
        userText = await sttProvider.transcribe(
          audioBuffer,
          msg.mimeType || 'audio/webm',
          msg.languageHint
        );
        if (controller.signal.aborted) return;
        sendJson(ws, { type: 'transcript', text: userText });
      } else {
        userText = msg.text.trim();
      }

      if (!userText) {
        sendJson(ws, { type: 'error', message: 'Empty transcript or text' });
        return;
      }

      const supabase = getSupabaseAdmin();
      let conversationId = msg.conversationId;

      if (!conversationId) {
        const { data: conv, error: convError } = await supabase
          .from('conversations')
          .insert({ user_id: userId, title: userText.slice(0, 60) })
          .select('id')
          .single();

        if (convError || !conv) {
          throw new Error('Failed to create conversation');
        }
        conversationId = conv.id;
      }

      const [relevantMemories, historyRes] = await Promise.all([
        getRelevantMemories(userId, userText, 8),
        supabase
          .from('messages')
          .select('role, content')
          .eq('conversation_id', conversationId)
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      if (controller.signal.aborted) return;

      await supabase.from('messages').insert({
        conversation_id: conversationId,
        user_id: userId,
        role: 'user',
        content: userText,
      });

      const systemPrompt = buildSystemPrompt(relevantMemories);
      const historyMessages: LLMMessage[] = (historyRes.data ?? [])
        .reverse()
        .map((m) => ({ role: m.role as LLMMessage['role'], content: m.content }));

      const llmMessages: LLMMessage[] = [
        ...historyMessages,
        { role: 'user', content: userText },
      ];

      const chunker = new SentenceChunker();
      let fullReply = '';
      let chunkIndex = 0;
      let usedProvider: 'gemini' | 'groq' = 'gemini';

      const emitSentenceAudio = async (sentence: string) => {
        if (controller.signal.aborted) return;
        const idx = chunkIndex++;
        try {
          const mp3Buffer = await ttsProvider.synthesize(sentence);
          if (controller.signal.aborted) return;
          sendJson(ws, {
            type: 'audio_chunk',
            index: idx,
            text: sentence,
            audioBase64: mp3Buffer.toString('base64'),
          });
        } catch (ttsErr) {
          app.log.warn({ err: ttsErr }, 'Edge TTS failed; sending text fallback');
          if (controller.signal.aborted) return;
          sendJson(ws, {
            type: 'tts_fallback',
            index: idx,
            text: sentence,
          });
        }
      };

      for await (const token of generateStreamWithFailover(
        llmMessages,
        systemPrompt,
        controller.signal,
        (provider) => {
          usedProvider = provider;
        }
      )) {
        if (controller.signal.aborted) return;
        fullReply += token;
        const sentences = chunker.push(token);
        for (const sentence of sentences) {
          await emitSentenceAudio(sentence);
          if (controller.signal.aborted) return;
        }
      }

      if (controller.signal.aborted) return;

      const tail = chunker.flush();
      if (tail) {
        await emitSentenceAudio(tail);
      }

      if (controller.signal.aborted) return;

      if (fullReply.trim()) {
        await supabase.from('messages').insert({
          conversation_id: conversationId,
          user_id: userId,
          role: 'assistant',
          content: fullReply.trim(),
          provider: usedProvider,
        });

        await supabase
          .from('conversations')
          .update({ updated_at: new Date().toISOString() })
          .eq('id', conversationId)
          .eq('user_id', userId);

        void extractAndSaveMemory(userId, userText).catch((err) => {
          app.log.warn({ err }, 'Background voice memory extraction failed');
        });
      }

      sendJson(ws, { type: 'turn_complete', conversationId });
    } catch (err) {
      if (controller.signal.aborted) return;
      app.log.error({ err }, 'Voice turn error');
      sendJson(ws, {
        type: 'error',
        message: err instanceof Error ? err.message : 'Voice turn failed',
      });
    } finally {
      if (activeTurnAbort === controller) {
        activeTurnAbort = null;
      }
    }
  });
}
