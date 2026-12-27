import {
  HumanDecisionSchema, OnboardingCaseSchema,
  type AutonomyMode, type CaseListItem, type HumanDecision, type OnboardingCase, type ReviewDetail, type ReviewMessage, type ReviewStatus, type ReviewSummary, type StepRecord,
} from "@onboarding/contracts";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { OutcomeRecorder } from "../actions/record-outcome.ts";
import { traceEvent } from "../agents/run-agent.ts";
import type { Database } from "../db/client.ts";
import { actions, approvalDecisions, cases, reviewEvents, reviews, reviewSteps } from "../db/schema.ts";
import type { ReviewLog } from "../events/review-log.ts";
import type { ModelClient } from "../llm/model-client.ts";
import { originalsOf } from "../original-documents.ts";
import type { NameScreener } from "../screening/name-screener.ts";
import type { AuthorisedOutcome } from "../orchestration/policy/decision.ts";
import { ACTIVE_STATUSES, assertTransition } from "../orchestration/policy/lifecycle.ts";
import { DecisionError, ReviewRunner, systemFault, type ReviewResult } from "../orchestration/review-runner.ts";

export type ReviewRow = typeof reviews.$inferSelect;
export class NotFoundError extends Error {}
export class ConflictError extends Error {}

export interface ServiceDeps {
  db: Database;
  checkpointer: BaseCheckpointSaver;
  model: ModelClient;
  screener: NameScreener;
  approvalTtlMs: number;
  /** Called after a change is saved, never before, so listeners only see facts. */
  onMessage?: (reviewId: string, message: ReviewMessage) => void;
}

/** Owns the life of a review: starting, saving, deciding, expiring and recovering. */
export class ReviewService {
  readonly #db: Database;
  readonly #approvalTtlMs: number;
  readonly #runner: ReviewRunner;
  readonly #log: ReviewLog;
  readonly #notify: (reviewId: string, message: ReviewMessage) => void;

  constructor({ db, checkpointer, model, screener, approvalTtlMs, onMessage = () => {} }: ServiceDeps) {
    this.#db = db;
    this.#notify = onMessage;
    this.#approvalTtlMs = approvalTtlMs;
    this.#log = {
      async event({ at, ...event }) {
        const [row] = await db.insert(reviewEvents).values({ ...event, at: new Date(at) }).returning({ id: reviewEvents.id });
        if (row) onMessage(event.reviewId, { kind: "event", event: { id: row.id, at, ...event } });
      },
      async step(reviewId, { startedAt, ...step }) {
        await db.insert(reviewSteps).values({ reviewId, ...step, startedAt: new Date(startedAt) });
        onMessage(reviewId, { kind: "step", step: { startedAt, ...step } });
      },
    };
    const outcomes: OutcomeRecorder = {
      async record(reviewId: string, outcome: AuthorisedOutcome) {
        await db.insert(actions).values({ reviewId, outcome }).onConflictDoNothing();
      },
    };
    this.#runner = new ReviewRunner({ model, checkpointer, log: this.#log, outcomes, screener });
  }

  /** Creates a review, or returns the one already active for this case. */
  async create(caseId: string, mode: AutonomyMode): Promise<{ review: ReviewRow; created: boolean }> {
    const [found] = await this.#db.select().from(cases).where(eq(cases.id, caseId));
    if (!found) throw new NotFoundError(`There is no case "${caseId}".`);
    const caseSnapshot = OnboardingCaseSchema.parse(found.payload);
    // The active review can end between the two queries, so try again once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const [review] = await this.#db.insert(reviews).values({ caseId, caseSnapshot, mode }).onConflictDoNothing().returning();
      if (review) return { review, created: true };
      const [active] = await this.#db.select().from(reviews).where(and(eq(reviews.caseId, caseId), inArray(reviews.status, ACTIVE_STATUSES)));
      if (active) return { review: active, created: false };
    }
    throw new Error("The review could not be created. Try again.");
  }

  /** `model` replaces the usual one for this run only. It is used to simulate failures. */
  async run(reviewId: string, model?: ModelClient): Promise<ReviewRow> {
    const review = await this.#move(reviewId, "queued", "running");
    if (!review) throw new Error("This review has already started.");
    return this.#save(reviewId, await this.#runner.start(reviewId, review.caseSnapshot, review.mode, model));
  }

  /** The decision is saved before the workflow continues, so a crash cannot lose it. */
  async decide(reviewId: string, input: unknown): Promise<ReviewRow> {
    const decision = HumanDecisionSchema.parse(input);
    const review = await this.#get(reviewId);
    if (review.status !== "awaiting_approval") return this.#repeatedDecision(review, decision);
    await this.#runner.assertDecidable(reviewId, decision);

    const accepted = await this.#db.transaction(async (tx) => {
      assertTransition("awaiting_approval", "running");
      const [row] = await tx.update(reviews).set({ status: "running", updatedAt: new Date() })
        .where(and(eq(reviews.id, reviewId), eq(reviews.status, "awaiting_approval"), gt(reviews.approvalExpiresAt, new Date()))).returning({ id: reviews.id });
      if (row) await tx.insert(approvalDecisions).values({ reviewId, ...decision });
      return Boolean(row);
    });
    if (!accepted) {
      await this.expireOverdue();
      return this.#repeatedDecision(await this.#get(reviewId), decision);
    }
    this.#notify(reviewId, { kind: "status", status: "running" });
    return this.#save(reviewId, await this.#runner.decide(reviewId, decision));
  }

  /** Discards reviews nobody decided in time. No action can run for them afterwards. */
  async expireOverdue(): Promise<number> {
    assertTransition("awaiting_approval", "expired");
    const expired = await this.#db.update(reviews).set({ status: "expired", updatedAt: new Date() })
      .where(and(eq(reviews.status, "awaiting_approval"), lte(reviews.approvalExpiresAt, new Date()))).returning({ id: reviews.id });
    for (const { id } of expired) {
      await traceEvent({ reviewId: id, log: this.#log }, "review_expired", "workflow", "Nobody decided in time, so the review expired.");
      this.#notify(id, { kind: "status", status: "expired" });
    }
    return expired.length;
  }

  /**
   * Call once at startup, when no other process is running reviews.
   * A saved decision is carried out. A review stopped in the middle of agent work is marked failed.
   */
  async recover(): Promise<{ finished: number; failed: number }> {
    const count = { finished: 0, failed: 0 };
    const interrupted = await this.#db.select({ id: reviews.id }).from(reviews).where(inArray(reviews.status, ["queued", "running"]));
    for (const { id } of interrupted) {
      const result = await this.settle(id);
      if (result) count[result] += 1;
    }
    return count;
  }

  /** Brings one interrupted review to an end. Call it only when nothing is running that review. */
  async settle(reviewId: string): Promise<"finished" | "failed" | null> {
    const review = await this.#get(reviewId);
    if (review.status !== "queued" && review.status !== "running") return null;
    const [saved] = await this.#db.select().from(approvalDecisions).where(eq(approvalDecisions.reviewId, reviewId));
    if (saved) {
      const { decision, comment, reviewer } = saved;
      await this.#save(reviewId, await this.#runner.finish(reviewId, { decision, comment, reviewer }));
      return "finished";
    }
    const outcome = systemFault("The application was interrupted while this review was running. Start a new review.");
    await traceEvent({ reviewId, log: this.#log }, "review_failed", "workflow", outcome.message);
    await this.#move(reviewId, review.status, "failed", { outcome });
    return "failed";
  }

  /** Everything needed to understand a review later, including failed steps. */
  async history(reviewId: string) {
    const [record, state] = await Promise.all([this.#record(reviewId), this.#runner.state(reviewId)]);
    return { ...record, state };
  }

  async #record(reviewId: string) {
    const review = await this.#get(reviewId);
    const [steps, events, [decision]] = await Promise.all([
      this.#db.select().from(reviewSteps).where(eq(reviewSteps.reviewId, reviewId)).orderBy(asc(reviewSteps.startedAt), asc(reviewSteps.id)),
      this.#db.select().from(reviewEvents).where(eq(reviewEvents.reviewId, reviewId)).orderBy(asc(reviewEvents.id)),
      this.#db.select().from(approvalDecisions).where(eq(approvalDecisions.reviewId, reviewId)),
    ]);
    return {
      review,
      steps: steps.map(({ id: _id, reviewId: _reviewId, startedAt, ...step }): StepRecord => ({ ...step, startedAt: startedAt.toISOString() })),
      events,
      decision: decision ?? null,
    };
  }

  /** The same record in the shape the browser receives. */
  async detail(reviewId: string): Promise<ReviewDetail> {
    const { review, steps, events, decision } = await this.#record(reviewId);
    const { id, caseId, caseSnapshot, mode, status, recommendation, policyOutcome, outcome, approvalExpiresAt, createdAt } = review;
    return {
      id, caseId, caseSnapshot, mode, status, recommendation, policyOutcome, outcome, steps,
      originals: originalsOf(caseId),
      approvalExpiresAt: approvalExpiresAt?.toISOString() ?? null,
      createdAt: createdAt.toISOString(),
      events: events.map((e) => ({ ...e, at: e.at.toISOString() })),
      decision: decision && { decision: decision.decision, comment: decision.comment, reviewer: decision.reviewer, decidedAt: decision.decidedAt.toISOString() },
    };
  }

  /** Every case with its most recent review, newest case first. */
  async listCases(): Promise<CaseListItem[]> {
    const [rows, latest] = await Promise.all([
      this.#db.select().from(cases).orderBy(desc(cases.createdAt), asc(cases.id)).limit(200),
      this.#db.selectDistinctOn([reviews.caseId], { id: reviews.id, caseId: reviews.caseId, status: reviews.status, outcome: reviews.outcome, recommendation: reviews.recommendation, createdAt: reviews.createdAt })
        .from(reviews).orderBy(reviews.caseId, desc(reviews.createdAt)),
    ]);
    const byCase = new Map(latest.map(({ caseId, createdAt, recommendation, ...review }) => [caseId, { ...review, rationale: recommendation?.rationale ?? null, createdAt: createdAt.toISOString() }]));
    return rows.map(({ id, payload }) => ({ case: payload, latestReview: byCase.get(id) ?? null, originals: originalsOf(id) }));
  }

  /** Every review of one case, newest first. */
  async caseReviews(caseId: string): Promise<ReviewSummary[]> {
    const [[found], rows] = await Promise.all([
      this.#db.select({ id: cases.id }).from(cases).where(eq(cases.id, caseId)),
      this.#db.select({ id: reviews.id, mode: reviews.mode, status: reviews.status, outcome: reviews.outcome, createdAt: reviews.createdAt })
        .from(reviews).where(eq(reviews.caseId, caseId)).orderBy(desc(reviews.createdAt)),
    ]);
    if (!found) throw new NotFoundError(`There is no case "${caseId}".`);
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  async addCase(payload: OnboardingCase): Promise<OnboardingCase> {
    const [row] = await this.#db.insert(cases).values({ id: payload.id, title: payload.title, payload }).onConflictDoNothing().returning({ id: cases.id });
    if (!row) throw new ConflictError(`A case with the id "${payload.id}" already exists.`);
    return payload;
  }

  /** Proves that the database answers. */
  async ping(): Promise<void> {
    await this.#db.execute(sql`select 1`);
  }

  list(limit = 20) {
    return this.#db.select({ id: reviews.id, caseId: reviews.caseId, status: reviews.status, outcome: reviews.outcome, createdAt: reviews.createdAt })
      .from(reviews).orderBy(desc(reviews.createdAt)).limit(limit);
  }

  async #get(reviewId: string): Promise<ReviewRow> {
    const [review] = await this.#db.select().from(reviews).where(eq(reviews.id, reviewId));
    if (!review) throw new NotFoundError("There is no review with that id.");
    return review;
  }

  /** Sending the same decision twice is harmless. A different one is refused. */
  async #repeatedDecision(review: ReviewRow, decision: HumanDecision): Promise<ReviewRow> {
    if (review.status === "expired") throw new DecisionError("The time to decide has passed, so this review expired.");
    const [saved] = await this.#db.select().from(approvalDecisions).where(eq(approvalDecisions.reviewId, review.id));
    if (!saved) throw new DecisionError("This review is not waiting for a decision.");
    if (saved.decision !== decision.decision) throw new DecisionError(`This review was already decided: ${saved.decision}.`);
    return review;
  }

  async #save(reviewId: string, { status, outcome, state }: ReviewResult): Promise<ReviewRow> {
    const saved = await this.#move(reviewId, "running", status, {
      outcome,
      ...(state.recommendation ? { recommendation: state.recommendation } : {}),
      ...(state.policyOutcome ? { policyOutcome: state.policyOutcome } : {}),
      approvalExpiresAt: status === "awaiting_approval" ? new Date(Date.now() + this.#approvalTtlMs) : null,
    });
    return saved ?? this.#get(reviewId);
  }

  /** The WHERE clause makes the change happen only once, even with two callers. */
  async #move(reviewId: string, from: ReviewStatus, to: ReviewStatus, values: Partial<ReviewRow> = {}): Promise<ReviewRow | undefined> {
    assertTransition(from, to);
    const [row] = await this.#db.update(reviews).set({ ...values, status: to, updatedAt: new Date() }).where(and(eq(reviews.id, reviewId), eq(reviews.status, from))).returning();
    if (row) this.#notify(reviewId, { kind: "status", status: row.status });
    return row;
  }
}
