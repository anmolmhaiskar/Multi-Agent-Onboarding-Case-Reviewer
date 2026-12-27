import type { TraceEvent } from "@onboarding/contracts";

export interface TraceWriter {
  record(event: TraceEvent): void;
}

export class MemoryTrace implements TraceWriter {
  readonly events: TraceEvent[] = [];
  readonly #onEvent: ((event: TraceEvent) => void) | undefined;
  constructor(onEvent?: (event: TraceEvent) => void) {
    this.#onEvent = onEvent;
  }
  record(event: TraceEvent): void {
    this.events.push(event);
    this.#onEvent?.(event);
  }
}
