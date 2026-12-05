import { env } from '../../config/env.js';
import type { LLMMessage, LLMProvider } from './LLMProvider.js';

const GROQ_MODEL = 'openai/gpt-oss-120b';

export class GroqAdapter implements LLMProvider {
  readonly name = 'groq' as const;

  async generateReply(messages: LLMMessage[], systemPrompt: string): Promise<string> {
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
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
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
    return text;
  }
}
