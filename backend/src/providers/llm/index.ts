import { GeminiAdapter } from './GeminiAdapter.js';
import { GroqAdapter } from './GroqAdapter.js';
import type { LLMMessage } from './LLMProvider.js';

export type { LLMMessage, LLMProvider } from './LLMProvider.js';

const gemini = new GeminiAdapter();
const groq = new GroqAdapter();

function isRetryableStatusError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: number }).status;
  if (status === 429 || status === 503) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('503');
}

/**
 * Generates a reply using Gemini first, failing over to Groq on HTTP 429 or 503.
 */
export async function generateWithFailover(
  messages: LLMMessage[],
  systemPrompt: string
): Promise<{ reply: string; provider: 'gemini' | 'groq' }> {
  try {
    const reply = await gemini.generateReply(messages, systemPrompt);
    return { reply, provider: gemini.name };
  } catch (err) {
    if (isRetryableStatusError(err)) {
      console.warn(
        `[LLM Failover] Gemini returned 429/503; retrying with Groq. Reason: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      const reply = await groq.generateReply(messages, systemPrompt);
      return { reply, provider: groq.name };
    }
    throw err;
  }
}

/**
 * Streams reply tokens from Gemini first, failing over to Groq on HTTP 429 or 503
 * if no tokens have been emitted yet.
 */
export async function* generateStreamWithFailover(
  messages: LLMMessage[],
  systemPrompt: string,
  signal?: AbortSignal,
  onProviderSelected?: (provider: 'gemini' | 'groq') => void
): AsyncIterable<string> {
  let emitted = false;
  try {
    onProviderSelected?.(gemini.name);
    for await (const token of gemini.generateReplyStream(messages, systemPrompt, signal)) {
      emitted = true;
      yield token;
    }
  } catch (err) {
    if (!emitted && !signal?.aborted && isRetryableStatusError(err)) {
      console.warn(
        `[LLM Stream Failover] Gemini returned 429/503; retrying with Groq. Reason: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      onProviderSelected?.(groq.name);
      for await (const token of groq.generateReplyStream(messages, systemPrompt, signal)) {
        yield token;
      }
      return;
    }
    throw err;
  }
}
