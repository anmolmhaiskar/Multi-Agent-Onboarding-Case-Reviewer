import { z } from "zod";
import { AgentNameSchema, type AgentErrorCode, type CheckResult, type Recommendation } from "./agent.ts";
import type { OnboardingCase } from "./case.ts";
import { AutonomyModeSchema, type AutonomyMode, type HumanDecision, type PolicyOutcome, type PolicyRule, type ReviewOutcome, type ReviewStatus, type TraceEvent } from "./review.ts";
import type { StepName, StepRecord } from "./step.ts";

export const SimulatedFailureSchema = z.strictObject({ agent: AgentNameSchema, kind: z.enum(["outage", "bad_answer"]) });
export type SimulatedFailure = z.infer<typeof SimulatedFailureSchema>;

export const StartReviewSchema = z.strictObject({
  caseId: z.string().min(1).max(40),
  mode: AutonomyModeSchema,
  /** Only accepted when the application runs with the mock. */
  simulateFailure: SimulatedFailureSchema.nullable().default(null),
});
export type StartReview = z.input<typeof StartReviewSchema>;
export interface StartedReview {
  reviewId: string;
  /** False when the case already had an active review, which is returned instead. */
  created: boolean;
}

export interface CaseListItem {
  case: OnboardingCase;
  latestReview: { id: string; status: ReviewStatus; outcome: ReviewOutcome | null; createdAt: string; /** What the AI concluded, in one or two sentences. */ rationale: string | null } | null;
  /** Ids of the documents whose original file can be opened. */
  originals: readonly string[];
}

/** One line in the review history of a case. */
export interface ReviewSummary {
  id: string;
  mode: AutonomyMode;
  status: ReviewStatus;
  outcome: ReviewOutcome | null;
  createdAt: string;
}

export type SavedEvent = TraceEvent & { id: number };

/** One review, complete enough to draw the whole screen after a page reload. */
export interface ReviewDetail {
  id: string;
  caseId: string;
  caseSnapshot: OnboardingCase;
  mode: AutonomyMode;
  status: ReviewStatus;
  recommendation: Recommendation | null;
  policyOutcome: PolicyOutcome | null;
  outcome: ReviewOutcome | null;
  approvalExpiresAt: string | null;
  createdAt: string;
  steps: StepRecord[];
  events: SavedEvent[];
  decision: (HumanDecision & { decidedAt: string }) | null;
  /** Ids of the documents whose original file can be opened. */
  originals: readonly string[];
}

/** Sent inside the application whenever something about a review was saved. */
export type ReviewMessage =
  | { kind: "event"; event: SavedEvent }
  | { kind: "step"; step: StepRecord }
  | { kind: "status"; status: ReviewStatus };

/** Sent to the browser. A snapshot replaces what the browser has, so a reconnect needs no special handling. */
export type StreamMessage = Exclude<ReviewMessage, { kind: "status" }> | { kind: "snapshot"; review: ReviewDetail };

export interface AppInfo {
  modelMode: "mock" | "openai";
  /** True when traces are sent to LangSmith. */
  tracing: boolean;
}

export interface StepStats {
  step: StepName;
  runs: number;
  failed: number;
  /** Needed a second try. Includes those that failed in the end. */
  retried: number;
  averageMs: number;
}

export interface Monitoring {
  reviews: Partial<Record<ReviewStatus, number>>;
  /** Average time until a result, without waiting for a person. */
  averageMs: number | null;
  steps: StepStats[];
  /** Newest first. `message` is set only for faults that did not come from an agent. */
  failures: { reviewId: string; caseId: string; customer: string; step: StepName | null; code: AgentErrorCode | null; message: string | null; at: string }[];
  graph: { nodes: string[]; edges: { from: string; to: string; conditional: boolean }[] };
}

export interface ScreeningRow {
  caseId: string;
  customer: string;
  nationality: string;
  indicators: OnboardingCase["riskIndicators"];
  watchlist: { status: CheckResult["status"]; summary: string; reviewId: string; at: string } | null;
}
export const NameCheckSchema = z.strictObject({ name: z.string().trim().min(2).max(100) });
export type NameCheck = { status: "clear" } | { status: "match"; name: string; score: number } | { status: "unavailable" };

export interface RuleBook {
  approval: { rule: PolicyRule; title: string; text: string; /** Number of reviews in which it asked for a person. */ used: number }[];
  checks: { group: "Documents" | "Identity" | "Risk"; title: string; text: string }[];
}

export interface TraceLink {
  url: string | null;
}

export interface ApiError {
  error: { code: string; message: string; details?: string[]; requestId: string };
}
