import { availableParallelism } from "node:os";
import { Piscina } from "piscina";
import type { BestMatch } from "./match.ts";

/** `unavailable` must never be read as "no match". */
export type ScreeningResult = { status: "clear" } | { status: "match"; name: string; score: number } | { status: "unavailable" };

export interface NameScreener {
  screen(name: string, signal?: AbortSignal): Promise<ScreeningResult>;
}

const MATCH_SCORE = 0.88;
const SCREENING_MS = 5_000;

/**
 * Compares a name with a large synthetic watchlist in worker threads.
 * This is pure CPU work. On the main thread it would hold up every request and live stream.
 * Model calls stay on the main thread, because waiting for the network does not use the CPU.
 */
export class WatchlistScreener implements NameScreener {
  readonly #timeoutMs: number;
  readonly #pool: Piscina<string, BestMatch | null>;

  constructor({ timeoutMs = SCREENING_MS }: { timeoutMs?: number } = {}) {
    this.#timeoutMs = timeoutMs;
    this.#pool = new Piscina({
      filename: new URL("./screen.worker.ts", import.meta.url).href,
      minThreads: 1,
      maxThreads: Math.max(1, Math.min(4, availableParallelism() - 1)),
      maxQueue: 100,
      idleTimeout: 30_000,
    });
  }

  async screen(name: string, signal?: AbortSignal): Promise<ScreeningResult> {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    try {
      const best = await this.#pool.run(name, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return best && best.score >= MATCH_SCORE ? { status: "match", ...best } : { status: "clear" };
    } catch (error) {
      // A slow thread, a crash or a full queue. The check becomes "unknown", so a person looks at it.
      console.error("[screening]", error instanceof Error ? error.message : "unknown error");
      return { status: "unavailable" };
    }
  }

  close(): Promise<void> {
    return this.#pool.destroy();
  }
}
