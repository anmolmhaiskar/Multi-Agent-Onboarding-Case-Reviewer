import { RiskAssessmentSchema, type RiskAssessment } from "@onboarding/contracts";
import type { RiskSlice } from "../case-slices.ts";
import type { AgentDefinition } from "../run-agent.ts";
import { specialistBehaviour, type SpecialistInput } from "../specialist.ts";
import { RISK_PROMPT, RISK_PROMPT_VERSION } from "./prompt.ts";

export const riskAgent: AgentDefinition<SpecialistInput<RiskSlice>, RiskAssessment> = {
  name: "risk",
  step: "risk",
  label: "Risk Agent",
  promptVersion: RISK_PROMPT_VERSION,
  tier: "fast",
  system: RISK_PROMPT,
  schemaName: "risk_assessment",
  schema: RiskAssessmentSchema,
  ...specialistBehaviour,
};
