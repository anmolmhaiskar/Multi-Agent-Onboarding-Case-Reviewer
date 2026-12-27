import {
  REVIEW_STATUSES, STEP_NAMES,
  type AgentError, type Attempt, type AutonomyMode, type HumanDecision, type OnboardingCase, type PolicyOutcome, type Recommendation, type ReviewOutcome, type TraceEvent,
} from "@onboarding/contracts";
import { sql } from "drizzle-orm";
import { bigint, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });

export const reviewStatus = pgEnum("review_status", REVIEW_STATUSES);
export const stepName = pgEnum("step_name", STEP_NAMES);

export const cases = pgTable("cases", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  payload: jsonb("payload").$type<OnboardingCase>().notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
});

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: text("case_id").notNull().references(() => cases.id),
    /** The case exactly as it was reviewed, even if it changes later. */
    caseSnapshot: jsonb("case_snapshot").$type<OnboardingCase>().notNull(),
    mode: text("mode").$type<AutonomyMode>().notNull(),
    status: reviewStatus("status").notNull().default("queued"),
    recommendation: jsonb("recommendation").$type<Recommendation>(),
    policyOutcome: jsonb("policy_outcome").$type<PolicyOutcome>(),
    outcome: jsonb("outcome").$type<ReviewOutcome>(),
    approvalExpiresAt: time("approval_expires_at"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // The database itself guarantees one active review per case.
    uniqueIndex("reviews_one_active_per_case").on(t.caseId).where(sql`${t.status} in ('queued', 'running', 'awaiting_approval')`),
    index("reviews_status").on(t.status),
  ],
);

const reviewId = () => uuid("review_id").notNull().references(() => reviews.id);

/** What each step did: its output, every attempt, and why an answer was rejected. */
export const reviewSteps = pgTable(
  "review_steps",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    reviewId: reviewId(),
    step: stepName("step").notNull(),
    status: text("status").$type<"completed" | "failed">().notNull(),
    promptVersion: text("prompt_version"),
    startedAt: time("started_at").notNull(),
    durationMs: integer("duration_ms").notNull(),
    attempts: jsonb("attempts").$type<Attempt[]>().notNull(),
    output: jsonb("output").$type<unknown>(),
    error: jsonb("error").$type<AgentError>(),
  },
  (t) => [uniqueIndex("review_steps_one_per_step").on(t.reviewId, t.step)],
);

/** Append-only timeline in plain language. */
export const reviewEvents = pgTable(
  "review_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    reviewId: reviewId(),
    type: text("type").$type<TraceEvent["type"]>().notNull(),
    actor: text("actor").$type<TraceEvent["actor"]>().notNull(),
    message: text("message").notNull(),
    durationMs: integer("duration_ms"),
    at: time("at").notNull(),
  },
  (t) => [index("review_events_review").on(t.reviewId, t.id)],
);

/** `review_id` is the primary key, so a review can have only one decision and one action. */
export const approvalDecisions = pgTable("approval_decisions", {
  reviewId: reviewId().primaryKey(),
  decision: text("decision").$type<HumanDecision["decision"]>().notNull(),
  comment: text("comment"),
  reviewer: text("reviewer").notNull(),
  decidedAt: time("decided_at").notNull().defaultNow(),
});

export const actions = pgTable("actions", {
  reviewId: reviewId().primaryKey(),
  outcome: jsonb("outcome").$type<ReviewOutcome>().notNull(),
  performedAt: time("performed_at").notNull().defaultNow(),
});
