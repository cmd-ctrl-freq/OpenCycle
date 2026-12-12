/**
 * Interval sounds: three short beeps in the last 3 s before the next interval, a higher beep at
 * the change, and a chime at the end. Generated with Web Audio, so there are no sound files.
 */

export type SoundCue = 'tick' | 'change' | 'finish';

/**
 * Which sound is due when the segment's remaining time goes from `prev` to `now` seconds.
 * `hasNext` is false in the last segment, where the finish chime plays instead.
 */
export function cueDue(prev: number | undefined, now: number, hasNext: boolean): SoundCue | undefined {
  if (prev === undefined || now >= prev) return undefined;
  for (const mark of [3, 2, 1]) if (prev > mark && now <= mark) return hasNext ? 'tick' : undefined;
  return undefined;
}

export class Beeper {
  private ctx?: AudioContext;
  muted = false;

  /** Call from a click handler: browsers only allow audio after a user gesture. */
  unlock(): void {
    if (typeof AudioContext === 'undefined') return;
    this.ctx ??= new AudioContext();
    void this.ctx.resume();
  }

  play(cue: SoundCue): void {
    if (this.muted || !this.ctx) return;
    if (cue === 'tick') this.tone(660, 0.12);
    else if (cue === 'change') this.tone(990, 0.35);
    else {
      this.tone(784, 0.2, 0);
      this.tone(988, 0.2, 0.2);
      this.tone(1319, 0.45, 0.4);
    }
  }

  private tone(freq: number, dur: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  close(): void {
    void this.ctx?.close();
    this.ctx = undefined;
  }
}
