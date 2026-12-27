import { EventEmitter } from "node:events";
import type { ReviewMessage } from "@onboarding/contracts";

type Listener = (message: ReviewMessage) => void;

/** Passes saved changes from the workflow to the live streams. Neither side knows the other. */
export class ReviewHub {
  readonly #emitter = new EventEmitter().setMaxListeners(0);

  publish = (reviewId: string, message: ReviewMessage): void => {
    this.#emitter.emit(reviewId, message);
  };

  /** Returns a function that stops listening. */
  subscribe(reviewId: string, listener: Listener): () => void {
    this.#emitter.on(reviewId, listener);
    return () => this.#emitter.off(reviewId, listener);
  }

  listenerCount = (reviewId: string): number => this.#emitter.listenerCount(reviewId);
}
