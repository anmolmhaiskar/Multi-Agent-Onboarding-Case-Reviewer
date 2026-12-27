import { MemoryOutcomeRecorder } from "./actions/record-outcome.ts";
import { loadEnvFile, modelFromEnv } from "./config/env.ts";
import { MemoryLog } from "./events/review-log.ts";
import { buildReviewGraph } from "./orchestration/graph.ts";
import { WatchlistScreener } from "./screening/name-screener.ts";

/**
 * The entry point for LangSmith Studio (`pnpm studio`): the same workflow, to look at and to run step by step.
 * Nothing is written to our database. Studio keeps the state itself.
 */
loadEnvFile();
const model = modelFromEnv(process.env);
const screener = new WatchlistScreener();

export const graph = () =>
  buildReviewGraph({ reviewId: "studio", model, screener, log: new MemoryLog(), outcomes: new MemoryOutcomeRecorder(), signal: new AbortController().signal });
