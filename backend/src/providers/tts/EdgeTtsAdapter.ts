import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { TTSProvider } from './TTSProvider.js';

const DEFAULT_VOICE = 'hi-IN-SwaraNeural';
const HINDI_VOICE = 'hi-IN-SwaraNeural';

/**
 * Strips markdown symbols so TTS does not read formatting characters aloud.
 */
export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#`~_>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export class EdgeTtsAdapter implements TTSProvider {
  readonly name = 'edge-tts';

  async synthesize(text: string, voiceName?: string): Promise<Buffer> {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText) {
      throw new Error('Nothing to synthesize after stripping markdown');
    }

    const voice = voiceName ?? DEFAULT_VOICE;
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

    const { audioStream } = tts.toStream(cleanText);
    const chunks: Buffer[] = [];

    return new Promise<Buffer>((resolve, reject) => {
      audioStream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      audioStream.on('end', () => resolve(Buffer.concat(chunks)));
      audioStream.on('error', (err: Error) => reject(err));
    });
  }
}
