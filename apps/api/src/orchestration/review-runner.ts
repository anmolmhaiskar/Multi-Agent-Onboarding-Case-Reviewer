import { OnboardingCaseSchema, type AutonomyMode, type HumanDecision, type ReviewOutcome } from "@onboarding/contracts";
import { Command, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { OutcomeRecorder } from "../actions/record-outcome.ts";
import { traceEvent } from "../agents/run-agent.ts";
import type { ReviewLog } from "../events/review-log.ts";
import type { ModelClient } from "../llm/model-client.ts";
import type { NameScreener } from "../screening/name-screener.ts";
import { traced, type TraceSpec } from "../observability/tracing.ts";
import { buildReviewGraph } from "./graph.ts";
import { humanDecisionProblem } from "./policy/decision.ts";
import { EXECUTION_LIMITS } from "./policy/execution.ts";
import type { ReviewStateValue } from "./state.ts";

export type ReviewResult = {
  status: "awaiting_approval" | ReviewOutcome["status"];
  outcome: ReviewOutcome | null;
  state: Partial<ReviewStateValue>;
};

export interface RunnerDeps {
  model: ModelClient;
  log: ReviewLog;
  outcomes: OutcomeRecorder;
  checkpointer: BaseCheckpointSaver;
  screener: NameScreener;
  reviewMs?: number;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class DecisionError extends Error {}

export const systemFault = (message = "The review stopped because of a system fault."): Extract<ReviewOutcome, { status: "failed" }> =>
  ({ status: "failed", exitReason: "system_error", decidedBy: null, finalDecision: null, message });

/** Runs the workflow graph. It knows nothing about tables, so tests can use it without a database. */
export class ReviewRunner {
  readonly #deps: RunnerDeps;

  constructor(deps: RunnerDeps) {
    this.#deps = deps;
  }

  async start(reviewId: string, caseInput: unknown, mode: AutonomyMode, model?: ModelClient): Promise<ReviewResult> {
    const caseData = OnboardingCaseSchema.parse(caseInput);
    if (Object.keys((await this.#snapshot(reviewId)).values).length > 0) throw new Error(`Review ${reviewId} already exists.`);
    return this.#run(reviewId, { id: reviewId, name: "Onboarding review", inputs: { caseData, mode }, metadata: { case_id: caseData.id, mode } }, async () => {
      await traceEvent({ reviewId, log: this.#deps.log }, "review_started", "workflow", `Review started for "${caseData.title}".`);
      return { reviewId, caseData, mode };
    }, model);
  }

  /** Checks that a decision could be accepted now, without changing anything. */
  async assertDecidable(reviewId: string, decision: HumanDecision): Promise<void> {
    const { next, values } = await this.#snapshot(reviewId);
    const { recommendation } = values as Partial<ReviewStateValue>;
    if (!next.includes("human_approval") || !recommendation) throw new DecisionError("This review is not waiting for a decision.");
    const problem = humanDecisionProblem(recommendation, decision);
    if (problem) throw new DecisionError(problem);
  }

  async decide(reviewId: string, decision: HumanDecision): Promise<ReviewResult> {
    await this.assertDecidable(reviewId, decision);
    return this.#run(reviewId, { name: "Decision by a person", inputs: { decision } }, async () => {
      await traceEvent({ reviewId, log: this.#deps.log }, "approval_received", "human", `${decision.reviewer} chose to ${decision.decision}${decision.comment ? `: ${decision.comment}` : "."}`);
      return new Command({ resume: decision });
    });
  }

  /** Finishes a review whose decision was saved before the process stopped. Completed agents are not run again. */
  async finish(reviewId: string, decision: HumanDecision): Promise<ReviewResult> {
    const { next, values } = await this.#snapshot(reviewId);
    const state = values as Partial<ReviewStateValue>;
    if (state.outcome) return { status: state.outcome.status, outcome: state.outcome, state };
    return this.#run(reviewId, { name: "Decision after a restart", inputs: { decision } }, async () => (next.includes("human_approval") ? new Command({ resume: decision }) : null));
  }

  async #run(reviewId: string, { metadata, id, ...spec }: TraceSpec, prepare: () => Promise<Parameters<ReturnType<typeof buildReviewGraph>["invoke"]>[0]>, model?: ModelClient): Promise<ReviewResult> {
    try {
      return await traced(
        {
          ...spec, ...(id && UUID.test(id) ? { id } : {}), tags: ["review", (model ?? this.#deps.model).mode],
          // LangSmith groups everything with the same thread_id, so a review and its later decision stay together.
          metadata: { ...metadata, thread_id: reviewId, review_id: reviewId },
        },
        async (): Promise<ReviewResult> => {
          await this.#graph(reviewId, model).invoke(await prepare(), { ...this.#config(reviewId), runName: "Review workflow" });
          const { values, next } = await this.#snapshot(reviewId);
          const state = values as Partial<ReviewStateValue>;
          if (state.outcome) return { status: state.outcome.status, outcome: state.outcome, state };
          if (next.includes("human_approval")) return { status: "awaiting_approval", outcome: null, state };
          throw new Error("The workflow ended without an outcome.");
        },
        ({ outcome }) => (outcome?.status === "failed" ? new Error(`${outcome.exitReason}: ${outcome.message}`) : null),
      );
    } catch (error) {
      // Agent problems never get here. This is a fault in our own workflow, so nothing may be approved.
      console.error(`[review ${reviewId}]`, error instanceof Error ? error.message.split("\n")[0] : "unknown error");
      const outcome = systemFault();
      await traceEvent({ reviewId, log: this.#deps.log }, "review_failed", "workflow", outcome.message).catch(() => {});
      return { status: "failed", outcome, state: {} };
    }
  }

  /** The checkpointed workflow state. */
  async state(reviewId: string): Promise<Partial<ReviewStateValue>> {
    return (await this.#snapshot(reviewId)).values as Partial<ReviewStateValue>;
  }

  #snapshot = (reviewId: string) => this.#graph(reviewId).getState(this.#config(reviewId));

  #graph(reviewId: string, model: ModelClient = this.#deps.model) {
    const { log, outcomes, checkpointer, screener, reviewMs } = this.#deps;
    // A new time limit starts on each run, so waiting for a person does not use it up.
    return buildReviewGraph({ reviewId, model, log, outcomes, screener, signal: AbortSignal.timeout(reviewMs ?? EXECUTION_LIMITS.reviewMs) }, checkpointer);
  }

  #config = (reviewId: string) => ({ configurable: { thread_id: reviewId }, recursionLimit: EXECUTION_LIMITS.recursionLimit });
}
