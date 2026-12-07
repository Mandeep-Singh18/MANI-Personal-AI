/**
 * Contract for Speech-to-Text provider adapters.
 */
export interface STTProvider {
  readonly name: string;
  transcribe(audioBuffer: Buffer, mimeType: string, languageHint?: string): Promise<string>;
}
