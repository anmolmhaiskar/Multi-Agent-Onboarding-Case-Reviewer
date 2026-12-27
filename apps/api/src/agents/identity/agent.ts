import { IdentityAssessmentSchema, type IdentityAssessment } from "@onboarding/contracts";
import type { IdentitySlice } from "../case-slices.ts";
import type { AgentDefinition } from "../run-agent.ts";
import { specialistBehaviour, type SpecialistInput } from "../specialist.ts";
import { IDENTITY_PROMPT, IDENTITY_PROMPT_VERSION } from "./prompt.ts";

export const identityAgent: AgentDefinition<SpecialistInput<IdentitySlice>, IdentityAssessment> = {
  name: "identity",
  step: "identity",
  label: "Identity Agent",
  promptVersion: IDENTITY_PROMPT_VERSION,
  tier: "fast",
  system: IDENTITY_PROMPT,
  schemaName: "identity_assessment",
  schema: IdentityAssessmentSchema,
  ...specialistBehaviour,
};
