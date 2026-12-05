export interface LLMMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

/**
 * Contract for all LLM provider adapters.
 */
export interface LLMProvider {
  readonly name: 'gemini' | 'groq';
  generateReply(messages: LLMMessage[], systemPrompt: string): Promise<string>;
}
