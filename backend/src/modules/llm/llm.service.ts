import { env } from '../../config/env.js';

export type LLMProvider = 'gemini' | 'groq';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  provider: LLMProvider;
  model: string;
}

const GEMINI_MODEL = 'gemini-2.5-flash';
const GROQ_MODEL = 'llama-3.3-70b-versatile';

async function callGemini(messages: ChatMessage[]): Promise<LLMResponse> {
  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const systemMessages = messages.filter((m) => m.role === 'system').map((m) => m.content);
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const body: Record<string, unknown> = { contents };
  if (systemMessages.length > 0) {
    body.systemInstruction = {
      parts: [{ text: systemMessages.join('\n\n') }],
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response');
  }

  return { content: text, provider: 'gemini', model: GEMINI_MODEL };
}

async function callGroq(messages: ChatMessage[]): Promise<LLMResponse> {
  if (!env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages,
      temperature: 0.7,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq API error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error('Groq returned an empty response');
  }

  return { content: text, provider: 'groq', model: GROQ_MODEL };
}

/**
 * Generates a chat completion using the requested provider or automatic fallback (Gemini -> Groq).
 */
export async function generateChatCompletion(
  messages: ChatMessage[],
  preferredProvider?: LLMProvider
): Promise<LLMResponse> {
  const order: LLMProvider[] = preferredProvider
    ? [preferredProvider, preferredProvider === 'gemini' ? 'groq' : 'gemini']
    : ['gemini', 'groq'];

  const errors: string[] = [];

  for (const provider of order) {
    if (provider === 'gemini' && !env.GEMINI_API_KEY) continue;
    if (provider === 'groq' && !env.GROQ_API_KEY) continue;

    try {
      return provider === 'gemini' ? await callGemini(messages) : await callGroq(messages);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (errors.length === 0) {
    throw new Error('No LLM provider configured. Set GEMINI_API_KEY or GROQ_API_KEY in backend/.env.');
  }

  throw new Error(`All LLM providers failed: ${errors.join(' | ')}`);
}
