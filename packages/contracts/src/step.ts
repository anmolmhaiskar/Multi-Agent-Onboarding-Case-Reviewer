import { z } from "zod";
import { AgentErrorCodeSchema, AgentErrorSchema } from "./agent.ts";

export const STEP_NAMES = ["coded_checks", "supervisor_briefing", "document", "identity", "risk", "supervisor_review", "recommendation", "policy"] as const;
export const StepNameSchema = z.enum(STEP_NAMES);
export type StepName = z.infer<typeof StepNameSchema>;

/** One model call. Rejected answers are kept so a reviewer can see what was wrong with them. */
export const AttemptSchema = z.strictObject({
  attempt: z.number().int().positive(),
  model: z.string().nullable(),
  /** `rejected`: the model answered but broke a rule. `error`: no usable answer arrived. */
  result: z.enum(["accepted", "rejected", "error"]),
  errorCode: AgentErrorCodeSchema.nullable(),
  reasons: z.array(z.string()),
  rejectedAnswer: z.string().nullable(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});
export type Attempt = z.infer<typeof AttemptSchema>;

/** What one workflow step did and produced. Coded steps have no attempts. */
export const StepRecordSchema = z.strictObject({
  step: StepNameSchema,
  status: z.enum(["completed", "failed"]),
  promptVersion: z.string().nullable(),
  startedAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative(),
  attempts: z.array(AttemptSchema),
  output: z.unknown(),
  error: AgentErrorSchema.nullable(),
});
export type StepRecord = z.infer<typeof StepRecordSchema>;
