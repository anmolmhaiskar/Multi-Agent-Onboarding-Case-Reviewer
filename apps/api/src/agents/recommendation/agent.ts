import { RecommendationSchema, type Conflict, type Recommendation, type ValidatedReports } from "@onboarding/contracts";
import { findingsOf, recommendationProblems } from "../../orchestration/policy/handoff.ts";
import { asData } from "../prompt-helpers.ts";
import type { AgentDefinition } from "../run-agent.ts";
import { summariseReports } from "../supervisor/agent.ts";
import { RECOMMENDATION_PROMPT, RECOMMENDATION_PROMPT_VERSION } from "./prompt.ts";

export interface RecommendationInput {
  reports: ValidatedReports;
  conflicts: Conflict[];
}

export const recommendationAgent: AgentDefinition<RecommendationInput, Recommendation> = {
  name: "recommendation",
  step: "recommendation",
  label: "Recommendation Agent",
  promptVersion: RECOMMENDATION_PROMPT_VERSION,
  tier: "strong",
  system: RECOMMENDATION_PROMPT,
  schemaName: "recommendation",
  schema: RecommendationSchema,
  render: ({ reports, conflicts }) =>
    [asData("specialist_reports", summariseReports(reports)), asData("supervisor_conflicts", conflicts), "Give your recommendation."].join("\n\n"),
  problems: (output, { reports }) => recommendationProblems(output, findingsOf(reports)),
};
