import { z } from "zod";
import { AgentNameSchema } from "./agent.ts";

export const AutonomyModeSchema = z.enum(["human_approval_required", "human_review_on_exception"]);
export type AutonomyMode = z.infer<typeof AutonomyModeSchema>;

export const PolicyRuleSchema = z.enum([
  "MODE_REQUIRES_APPROVAL", "NOT_AN_APPROVAL", "RISK_FLAG", "RISK_LEVEL_NOT_LOW",
  "CHECK_FAILED", "CHECK_UNKNOWN", "MATERIAL_FINDING", "REPORT_NEEDS_REVIEW",
]);
export const PolicyOutcomeSchema = z.strictObject({
  requiresHuman: z.boolean(),
  firedRules: z.array(z.strictObject({ rule: PolicyRuleSchema, reason: z.string() })),
});
export type PolicyRule = z.infer<typeof PolicyRuleSchema>;
export type PolicyOutcome = z.infer<typeof PolicyOutcomeSchema>;

export const HumanDecisionSchema = z.strictObject({
  decision: z.enum(["approve", "reject", "return"]),
  comment: z.string().trim().max(1000).nullable(),
  reviewer: z.string().trim().min(1).max(100),
});
export type HumanDecision = z.infer<typeof HumanDecisionSchema>;

export const WorkflowErrorSchema = z.strictObject({
  source: z.union([AgentNameSchema, z.literal("workflow")]),
  code: z.string(),
  message: z.string(),
});
export type WorkflowError = z.infer<typeof WorkflowErrorSchema>;

export const ReviewOutcomeSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("completed"),
    exitReason: z.enum(["auto_approved", "human_approved", "human_rejected", "human_returned"]),
    decidedBy: z.enum(["policy", "human"]),
    finalDecision: z.enum(["approved", "rejected", "returned"]),
  }),
  z.strictObject({
    status: z.literal("failed"),
    exitReason: z.enum(["agent_failed", "supervisor_stopped", "time_limit", "system_error"]),
    decidedBy: z.null(),
    finalDecision: z.null(),
    message: z.string(),
  }),
]);
export type ReviewOutcome = z.infer<typeof ReviewOutcomeSchema>;

export const TraceEventSchema = z.strictObject({
  reviewId: z.string(),
  at: z.iso.datetime(),
  type: z.enum([
    "review_started", "checks_completed", "delegated", "agent_started", "agent_retry", "agent_completed",
    "agent_failed", "policy_evaluated", "approval_requested", "approval_received", "review_completed", "review_failed", "review_expired",
  ]),
  actor: z.union([AgentNameSchema, z.enum(["workflow", "policy", "human"])]),
  /** Plain language, readable by someone non-technical. */
  message: z.string(),
  durationMs: z.number().int().nonnegative().nullable(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const REVIEW_STATUSES = ["queued", "running", "awaiting_approval", "completed", "expired", "failed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
