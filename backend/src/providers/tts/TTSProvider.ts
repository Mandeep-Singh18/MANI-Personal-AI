/**
 * Contract for Text-to-Speech provider adapters.
 */
export interface TTSProvider {
  readonly name: string;
  synthesize(text: string, voiceName?: string): Promise<Buffer>;
}
