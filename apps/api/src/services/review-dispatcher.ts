import { setTimeout as wait } from "node:timers/promises";
import pLimit from "p-limit";
import type { ModelClient } from "../llm/model-client.ts";
import { reportError } from "../observability/tracing.ts";
import type { ReviewService } from "./review-service.ts";

export class BusyError extends Error {}

export interface DispatcherOptions {
  concurrency?: number;
  maxWaiting?: number;
  retryDelaysMs?: readonly number[];
}

/**
 * Runs reviews in the background, so starting one answers at once.
 * Only a few run together, which protects the AI provider's rate limit and our database.
 */
export class ReviewDispatcher {
  readonly #service: Pick<ReviewService, "run" | "settle">;
  readonly #limit: ReturnType<typeof pLimit>;
  readonly #maxWaiting: number;
  readonly #retryDelaysMs: readonly number[];
  readonly #running = new Set<Promise<void>>();
  readonly #stopping = new AbortController();

  constructor(service: Pick<ReviewService, "run" | "settle">, { concurrency = 5, maxWaiting = 50, retryDelaysMs = [1_000, 5_000, 15_000, 30_000, 60_000] }: DispatcherOptions = {}) {
    this.#service = service;
    this.#limit = pLimit(concurrency);
    this.#maxWaiting = maxWaiting;
    this.#retryDelaysMs = retryDelaysMs;
  }

  /** Call before creating a review, so a busy server never leaves one that cannot start. */
  assertCapacity(): void {
    if (this.#stopping.signal.aborted) throw new BusyError("The server is shutting down. Try again in a moment.");
    if (this.#limit.pendingCount >= this.#maxWaiting) throw new BusyError("Too many reviews are waiting. Try again in a moment.");
  }

  submit(reviewId: string, model?: ModelClient): void {
    this.#track(this.#limit(async () => {
      // On shutdown, waiting reviews are left as they are. The next start marks them as interrupted.
      if (this.#stopping.signal.aborted) return;
      await this.#service.run(reviewId, model).catch((error: unknown) => this.settleLater(reviewId, error));
    }));
  }

  /** For when the result could not be saved, for example because the database was down. */
  settleLater(reviewId: string, reason: unknown): void {
    console.error(`[review ${reviewId}] could not be saved:`, reason instanceof Error ? reason.message.split("\n")[0] : "unknown error");
    reportError("Review could not be saved", reason, { review_id: reviewId });
    this.#track((async () => {
      for (const delay of this.#retryDelaysMs) {
        await wait(delay, undefined, { signal: this.#stopping.signal });
        const settled = await this.#service.settle(reviewId).then(() => true, () => false);
        if (settled) return;
      }
    })().catch(() => {}));
  }

  /** Stops taking work and gives running reviews a moment to finish. */
  async stop(graceMs: number): Promise<void> {
    this.#stopping.abort();
    await Promise.race([Promise.allSettled(this.#running), wait(graceMs, undefined, { ref: false })]);
  }

  #track(work: Promise<void>): void {
    this.#running.add(work);
    void work.finally(() => this.#running.delete(work));
  }
}
