export type AudioQueueItem =
  | { index: number; type: 'audio'; audioBase64: string }
  | { index: number; type: 'tts_fallback'; text: string };

/**
 * FIFO playback queue for indexed MP3 chunks and browser speechSynthesis fallbacks.
 */
export class AudioPlaybackQueue {
  private pending = new Map<number, AudioQueueItem>();
  private nextIndex = 0;
  private playing = false;
  private currentAudio: HTMLAudioElement | null = null;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  get isSpeaking(): boolean {
    return this.playing;
  }

  enqueue(item: AudioQueueItem): void {
    this.pending.set(item.index, item);
    if (!this.playing) {
      void this.drain();
    }
  }

  resetTurn(): void {
    this.interrupt();
  }

  interrupt(): void {
    this.pending.clear();
    this.nextIndex = 0;

    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    if (this.playing) {
      this.playing = false;
      this.onSpeakingChange?.(false);
    }
  }

  private async drain(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    this.onSpeakingChange?.(true);

    try {
      while (this.pending.has(this.nextIndex)) {
        const item = this.pending.get(this.nextIndex)!;
        this.pending.delete(this.nextIndex);
        this.nextIndex += 1;

        if (!this.playing) break;

        if (item.type === 'audio') {
          await this.playBase64Mp3(item.audioBase64);
        } else {
          await this.speakFallback(item.text);
        }
      }
    } finally {
      this.playing = false;
      this.currentAudio = null;
      this.onSpeakingChange?.(false);
    }
  }

  private playBase64Mp3(audioBase64: string): Promise<void> {
    return new Promise((resolve) => {
      const audio = new Audio(`data:audio/mp3;base64,${audioBase64}`);
      this.currentAudio = audio;

      const finish = () => {
        if (this.currentAudio === audio) {
          this.currentAudio = null;
        }
        resolve();
      };

      audio.onended = finish;
      audio.onerror = finish;
      void audio.play().catch(finish);
    });
  }

  private speakFallback(text: string): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    });
  }
}
