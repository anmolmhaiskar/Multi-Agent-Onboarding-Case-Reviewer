import { z } from "zod";
import { SpecialistNameSchema } from "./agent.ts";

const sentence = z.string().trim().min(1).max(600);

export const SpecialistTaskSchema = z.strictObject({
  objective: sentence,
  focusPoints: z.array(sentence).max(4),
});
export type SpecialistTask = z.infer<typeof SpecialistTaskSchema>;

/** Turn 1. All three keys are required, so a specialist cannot be skipped. */
export const DelegateSpecialistsSchema = z.strictObject({
  action: z.enum(["delegate_specialists"]),
  tasks: z.strictObject({
    document: SpecialistTaskSchema,
    identity: SpecialistTaskSchema,
    risk: SpecialistTaskSchema,
  }),
  reason: sentence,
});

/** Turn 2. Hand over to the Recommendation Agent, or stop. */
export const ReviewReportsSchema = z.strictObject({
  action: z.enum(["delegate_recommendation", "stop_review"]),
  conflicts: z.array(z.strictObject({ description: sentence, findingIds: z.array(z.string()) })).max(5),
  /** Stopping needs a named report that cannot be used. Disagreement alone is not enough. */
  unusableReports: z.array(SpecialistNameSchema).max(3),
  reason: sentence,
});

export const SupervisorDecisionSchema = z.discriminatedUnion("action", [DelegateSpecialistsSchema, ReviewReportsSchema]);
export type DelegateSpecialists = z.infer<typeof DelegateSpecialistsSchema>;
export type ReviewReports = z.infer<typeof ReviewReportsSchema>;
export type SupervisorDecision = z.infer<typeof SupervisorDecisionSchema>;
export type Conflict = ReviewReports["conflicts"][number];
