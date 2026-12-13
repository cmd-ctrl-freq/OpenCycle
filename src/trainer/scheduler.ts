/**
 * Decides when to send ERG targets: the latest target wins, writes are spaced by the driver's
 * minimum interval, failed writes are retried, and the current target is re-sent every
 * `refreshMs` so a trainer that silently dropped it picks it up again.
 * `undefined` means "brake released".
 */
export class CommandScheduler {
  private desired: number | undefined;
  private sent: number | undefined;
  private lastAt = -Infinity;
  private inflight = false;
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly send: (watts: number | undefined) => Promise<boolean>,
    private readonly minIntervalMs: number,
    private readonly refreshMs = 0,
  ) {}

  set(watts: number | undefined): void {
    this.desired = watts;
    this.pump();
  }

  /** Records a write made outside the scheduler (e.g. an emergency release). */
  markSent(watts: number | undefined): void {
    this.desired = watts;
    this.sent = watts;
    this.lastAt = performance.now();
  }

  /** A write made outside the scheduler failed: the trainer's state is unknown, so send `desired` again. */
  invalidate(): void {
    this.sent = Number.NaN; // equal to nothing, so the next pump sends
    this.pump();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.pump(), Math.max(0, ms));
  }

  private pump(): void {
    if (this.stopped || this.inflight) return;
    clearTimeout(this.timer);
    const now = performance.now();
    const changed = this.desired !== this.sent;
    const refreshDue = this.refreshMs > 0 && this.desired !== undefined && now - this.lastAt >= this.refreshMs;
    if (!changed && !refreshDue) {
      if (this.refreshMs > 0 && this.desired !== undefined) this.schedule(this.lastAt + this.refreshMs - now);
      return;
    }
    const due = this.lastAt + this.minIntervalMs;
    if (now < due) {
      this.schedule(due - now);
      return;
    }
    const w = this.desired;
    this.inflight = true;
    this.lastAt = now;
    this.send(w)
      .then((ok) => { if (ok) this.sent = w; })
      .catch(() => undefined)
      .finally(() => {
        this.inflight = false;
        this.pump();
      });
  }
}
