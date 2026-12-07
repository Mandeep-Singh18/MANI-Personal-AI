const ABBREVIATIONS = [
  'mr.',
  'mrs.',
  'ms.',
  'dr.',
  'prof.',
  'sr.',
  'jr.',
  'e.g.',
  'i.e.',
  'etc.',
  'vs.',
];

function endsWithAbbreviation(text: string): boolean {
  const lower = text.trimEnd().toLowerCase();
  return ABBREVIATIONS.some((abbr) => lower.endsWith(abbr));
}

function hasEnoughContent(text: string): boolean {
  const trimmed = text.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= 2 || trimmed.length >= 15;
}

/**
 * Buffers streamed LLM tokens and emits complete, speakable sentences.
 */
export class SentenceChunker {
  private buffer = '';

  push(token: string): string[] {
    const emitted: string[] = [];
    for (const ch of token) {
      this.buffer += ch;

      if (ch === '\n') {
        const candidate = this.buffer.trim();
        if (candidate && hasEnoughContent(candidate)) {
          emitted.push(candidate);
          this.buffer = '';
        }
        continue;
      }

      if (ch === '.' || ch === '?' || ch === '!') {
        if (ch === '.' && endsWithAbbreviation(this.buffer)) {
          continue;
        }
        const candidate = this.buffer.trim();
        if (hasEnoughContent(candidate)) {
          emitted.push(candidate);
          this.buffer = '';
        }
      }
    }
    return emitted;
  }

  flush(): string | null {
    const remaining = this.buffer.trim();
    this.buffer = '';
    return remaining.length > 0 ? remaining : null;
  }
}
