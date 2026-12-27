import type { AuthorisedOutcome } from "../orchestration/policy/decision.ts";

/**
 * The only executable action, and it is simulated. It accepts an authorised outcome,
 * never a recommendation. Calls for the same review must have no further effect.
 */
export interface OutcomeRecorder {
  record(reviewId: string, outcome: AuthorisedOutcome): Promise<void>;
}

export class MemoryOutcomeRecorder implements OutcomeRecorder {
  readonly recorded = new Map<string, AuthorisedOutcome>();
  async record(reviewId: string, outcome: AuthorisedOutcome): Promise<void> {
    if (!this.recorded.has(reviewId)) this.recorded.set(reviewId, outcome);
  }
}
