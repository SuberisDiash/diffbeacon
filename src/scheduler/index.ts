import type { AppConfig } from '../config.js';
import type { DiffBeaconDatabase } from '../db/database.js';
import { runWatchCheck } from '../engine/checker.js';
import type { CheckExecutionResult, FetchLike } from '../types.js';

export class WatchScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly inFlight = new Set<string>();
  private tickRunning = false;

  constructor(
    private readonly db: DiffBeaconDatabase,
    private readonly config: AppConfig,
    private readonly fetchImpl?: FetchLike
  ) {}

  start(): void {
    if (!this.config.schedulerEnabled) return;
    if (this.timer) return;

    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.schedulerTickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(watchId: string): boolean {
    return this.inFlight.has(watchId);
  }

  async runManualCheck(watchId: string): Promise<CheckExecutionResult> {
    if (this.inFlight.has(watchId)) {
      throw new Error('A check is already running for this watch.');
    }
    this.inFlight.add(watchId);
    try {
      return await runWatchCheck(watchId, {
        db: this.db,
        config: this.config,
        fetchImpl: this.fetchImpl,
      });
    } finally {
      this.inFlight.delete(watchId);
    }
  }

  async tick(nowMs: number = Date.now()): Promise<number> {
    if (this.tickRunning) return 0;
    this.tickRunning = true;

    try {
      const due = this.db
        .getDueWatches(nowMs)
        .filter((w) => !this.inFlight.has(w.id));

      if (due.length === 0) return 0;

      const availableSlots = Math.max(
        0,
        this.config.schedulerConcurrency - this.inFlight.size
      );
      const batch = due.slice(0, availableSlots);
      if (batch.length === 0) return 0;

      await Promise.allSettled(
        batch.map(async (watch) => {
          this.inFlight.add(watch.id);
          try {
            await runWatchCheck(watch.id, {
              db: this.db,
              config: this.config,
              fetchImpl: this.fetchImpl,
            });
          } catch (err) {
            console.error(
              `[scheduler] check failed for watch ${watch.id}:`,
              err instanceof Error ? err.message : String(err)
            );
          } finally {
            this.inFlight.delete(watch.id);
          }
        })
      );

      return batch.length;
    } finally {
      this.tickRunning = false;
    }
  }
}
