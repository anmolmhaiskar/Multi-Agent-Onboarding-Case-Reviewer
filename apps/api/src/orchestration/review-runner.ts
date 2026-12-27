import { HumanDecisionSchema, OnboardingCaseSchema, type AutonomyMode, type HumanDecision, type ReviewOutcome } from "@onboarding/contracts";
import { Command, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { OutcomeRecorder } from "../actions/record-outcome.ts";
import { traceEvent } from "../agents/run-agent.ts";
import type { TraceWriter } from "../events/trace.ts";
import type { ModelClient } from "../llm/model-client.ts";
import { buildReviewGraph } from "./graph.ts";
import { humanDecisionProblem } from "./policy/decision.ts";
import { EXECUTION_LIMITS } from "./policy/execution.ts";
import type { ReviewStateValue } from "./state.ts";

export type ReviewResult = {
  status: "awaiting_approval" | ReviewOutcome["status"];
  outcome: ReviewOutcome | null;
  state: Partial<ReviewStateValue>;
};

export class DecisionError extends Error {}

/** Entry point for starting and resuming reviews. The CLI uses it now, and the API will use it later. */
export class ReviewRunner {
  readonly #deps: { model: ModelClient; trace: TraceWriter; outcomes: OutcomeRecorder; checkpointer: BaseCheckpointSaver; reviewMs?: number };

  constructor(deps: { model: ModelClient; trace: TraceWriter; outcomes: OutcomeRecorder; checkpointer: BaseCheckpointSaver; reviewMs?: number }) {
    this.#deps = deps;
  }

  async start(reviewId: string, caseInput: unknown, mode: AutonomyMode): Promise<ReviewResult> {
    const caseData = OnboardingCaseSchema.parse(caseInput);
    if (Object.keys((await this.#graph(reviewId).getState(this.#config(reviewId))).values).length > 0) throw new Error(`Review ${reviewId} already exists.`);
    traceEvent({ reviewId, trace: this.#deps.trace }, "review_started", "workflow", `Review started for "${caseData.title}".`);
    return this.#run(reviewId, { reviewId, caseData, mode });
  }

  async decide(reviewId: string, input: unknown): Promise<ReviewResult> {
    const decision: HumanDecision = HumanDecisionSchema.parse(input);
    const snapshot = await this.#graph(reviewId).getState(this.#config(reviewId));
    const { recommendation } = snapshot.values as Partial<ReviewStateValue>;
    if (!snapshot.next.includes("human_approval") || !recommendation) throw new DecisionError("This review is not waiting for a decision.");
    const problem = humanDecisionProblem(recommendation, decision);
    if (problem) throw new DecisionError(problem);
    traceEvent({ reviewId, trace: this.#deps.trace }, "approval_received", "human", `${decision.reviewer} chose to ${decision.decision}${decision.comment ? `: ${decision.comment}` : "."}`);
    return this.#run(reviewId, new Command({ resume: decision }));
  }

  async #run(reviewId: string, input: Parameters<ReturnType<typeof buildReviewGraph>["invoke"]>[0]): Promise<ReviewResult> {
    const graph = this.#graph(reviewId);
    try {
      await graph.invoke(input, this.#config(reviewId));
      const { values, next } = await graph.getState(this.#config(reviewId));
      const state = values as Partial<ReviewStateValue>;
      if (state.outcome) return { status: state.outcome.status, outcome: state.outcome, state };
      if (next.includes("human_approval")) return { status: "awaiting_approval", outcome: null, state };
      throw new Error("The workflow ended without an outcome.");
    } catch (error) {
      // Agent problems never get here. This is a fault in our own workflow, so nothing may be approved.
      const outcome: ReviewOutcome = { status: "failed", exitReason: "system_error", decidedBy: null, finalDecision: null, message: "The review stopped because of a system fault." };
      traceEvent({ reviewId, trace: this.#deps.trace }, "review_failed", "workflow", outcome.message);
      console.error(`[review ${reviewId}]`, error instanceof Error ? error.message : "unknown error");
      return { status: "failed", outcome, state: {} };
    }
  }

  #graph(reviewId: string) {
    const { model, trace, outcomes, checkpointer, reviewMs } = this.#deps;
    // A new time limit starts on each run, so waiting for a person does not use it up.
    return buildReviewGraph({ reviewId, model, trace, outcomes, signal: AbortSignal.timeout(reviewMs ?? EXECUTION_LIMITS.reviewMs) }, checkpointer);
  }

  #config = (reviewId: string) => ({ configurable: { thread_id: reviewId }, recursionLimit: EXECUTION_LIMITS.recursionLimit });
}
