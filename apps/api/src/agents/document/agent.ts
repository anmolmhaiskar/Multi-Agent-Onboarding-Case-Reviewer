import { DocumentAssessmentSchema, type DocumentAssessment } from "@onboarding/contracts";
import type { DocumentSlice } from "../case-slices.ts";
import type { AgentDefinition } from "../run-agent.ts";
import { specialistBehaviour, type SpecialistInput } from "../specialist.ts";
import { DOCUMENT_PROMPT, DOCUMENT_PROMPT_VERSION } from "./prompt.ts";

export const documentAgent: AgentDefinition<SpecialistInput<DocumentSlice>, DocumentAssessment> = {
  name: "document",
  step: "document",
  label: "Document Agent",
  promptVersion: DOCUMENT_PROMPT_VERSION,
  tier: "fast",
  system: DOCUMENT_PROMPT,
  schemaName: "document_assessment",
  schema: DocumentAssessmentSchema,
  ...specialistBehaviour,
};
