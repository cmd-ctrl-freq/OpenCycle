/**
 * "Is the rider really spinning?" Resistance must only come on once cadence has stayed at or
 * above `minRpm` for `holdMs`. A single reading is not enough: on the real H3 a half pedal
 * stroke reads as 8 rpm, and ERG applied at that point stalls the rider (bench capture 2026-12-12).
 */
export class PedalGate {
  private since?: number;

  constructor(readonly minRpm = 50, readonly holdMs = 3000) {}

  /** Feeds one reading. Returns true once cadence has held >= minRpm for holdMs. */
  update(cadenceRpm: number | undefined, now: number): boolean {
    if (cadenceRpm === undefined || cadenceRpm < this.minRpm) {
      this.since = undefined;
      return false;
    }
    this.since ??= now;
    return now - this.since >= this.holdMs;
  }

  reset(): void {
    this.since = undefined;
  }
}
