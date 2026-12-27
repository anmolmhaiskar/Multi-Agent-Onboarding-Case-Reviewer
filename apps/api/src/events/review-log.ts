import type { StepRecord, TraceEvent } from "@onboarding/contracts";

/** Where the workflow writes its history. If a write fails, the review stops instead of continuing unrecorded. */
export interface ReviewLog {
  event(event: TraceEvent): Promise<void>;
  step(reviewId: string, step: StepRecord): Promise<void>;
}

export class MemoryLog implements ReviewLog {
  readonly events: TraceEvent[] = [];
  readonly steps: StepRecord[] = [];
  async event(event: TraceEvent): Promise<void> {
    this.events.push(event);
  }
  async step(_reviewId: string, step: StepRecord): Promise<void> {
    this.steps.push(step);
  }
}
