import { Howl, Howler } from 'howler';

export type SoundName = 'correct' | 'wrong' | 'hint' | 'tick' | 'card' | 'victory';

const MUTE_KEY = 'ob_muted';

class SoundManager {
  private sounds: Partial<Record<SoundName, Howl>> = {};
  private muted: boolean = false;

  constructor() {
    if (typeof window !== 'undefined') {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
      Howler.mute(this.muted);
    }
  }

  private getSound(name: SoundName): Howl {
    if (!this.sounds[name]) {
      this.sounds[name] = new Howl({
        src: [`/sounds/${name}.wav`],
        volume: name === 'tick' ? 0.35 : 0.6,
        preload: true
      });
    }
    return this.sounds[name]!;
  }

  play(name: SoundName): void {
    if (this.muted || typeof window === 'undefined') return;
    try {
      this.getSound(name).play();
    } catch {
      // Ignore audio autoplay blocks
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    Howler.mute(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(MUTE_KEY, next ? '1' : '0');
    }
  }
}

export const soundManager = new SoundManager();
