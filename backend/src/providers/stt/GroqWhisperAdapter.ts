import { env } from '../../config/env.js';
import type { STTProvider } from './STTProvider.js';

const GROQ_STT_MODEL = 'whisper-large-v3-turbo';
const MIN_AUDIO_BYTES = 2048;

export class GroqWhisperAdapter implements STTProvider {
  readonly name = 'groq-whisper';

  async transcribe(audioBuffer: Buffer, mimeType: string, languageHint?: string): Promise<string> {
    if (!env.GROQ_API_KEY) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    if (audioBuffer.byteLength < MIN_AUDIO_BYTES) {
      throw new Error(`Audio buffer too small (${audioBuffer.byteLength} bytes); skipping STT.`);
    }

    const ext = mimeType.includes('mp4')
      ? 'mp4'
      : mimeType.includes('ogg')
      ? 'ogg'
      : mimeType.includes('wav')
      ? 'wav'
      : 'webm';

    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    form.append('file', blob, `audio.${ext}`);
    form.append('model', GROQ_STT_MODEL);
    if (languageHint) {
      form.append('language', languageHint);
    }

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: form,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Groq STT error (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { text?: string };
    return (data.text ?? '').trim();
  }
}
