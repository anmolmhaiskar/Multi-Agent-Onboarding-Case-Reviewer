import {
  DelegateSpecialistsSchema, ReviewReportsSchema,
  type CheckResult, type DelegateSpecialists, type OnboardingCase, type ReviewReports, type ValidatedReports,
} from "@onboarding/contracts";
import { findingsOf, reviewProblems } from "../../orchestration/policy/handoff.ts";
import { asData, compactCheck } from "../prompt-helpers.ts";
import type { AgentDefinition } from "../run-agent.ts";
import { DELEGATE_PROMPT, REVIEW_PROMPT, SUPERVISOR_PROMPT_VERSION } from "./prompt.ts";

export interface DelegateInput {
  overview: { employmentType: OnboardingCase["employment"]["type"]; documents: { id: string; type: string }[] };
  checks: CheckResult[];
}

/** Structured facts only. Free-text notes stay with the Document Agent. */
export const caseOverview = (c: OnboardingCase): DelegateInput["overview"] => ({
  employmentType: c.employment.type,
  documents: c.documents.map(({ id, type }) => ({ id, type })),
});

export const summariseReports = ({ document, identity, risk }: ValidatedReports) => {
  const brief = (r: ValidatedReports[keyof ValidatedReports]) => ({
    status: r.status,
    summary: r.summary,
    findings: r.findings.map(({ id, severity, description }) => ({ id, severity, description })),
    uncertainties: r.uncertainties,
    nextSteps: r.nextSteps,
  });
  return { document: brief(document), identity: brief(identity), risk: { ...brief(risk), riskLevel: risk.riskLevel, riskReasons: risk.riskReasons } };
};

const shared = { name: "supervisor", promptVersion: SUPERVISOR_PROMPT_VERSION, tier: "fast" } as const;

export const supervisorDelegates: AgentDefinition<DelegateInput, DelegateSpecialists> = {
  ...shared,
  step: "supervisor_briefing",
  label: "Supervisor (briefing the team)",
  system: DELEGATE_PROMPT,
  schemaName: "delegate_specialists",
  schema: DelegateSpecialistsSchema,
  render: ({ overview, checks }) =>
    [asData("case_overview", overview), asData("coded_checks", checks.map((c) => ({ agent: c.agent, ...compactCheck(c) }))), "Brief the three specialists."].join("\n\n"),
  problems: () => [],
};

export const supervisorReviews: AgentDefinition<ValidatedReports, ReviewReports> = {
  ...shared,
  step: "supervisor_review",
  label: "Supervisor (reviewing the reports)",
  system: REVIEW_PROMPT,
  schemaName: "review_reports",
  schema: ReviewReportsSchema,
  render: (reports) => [asData("specialist_reports", summariseReports(reports)), "Decide the next hand-off."].join("\n\n"),
  problems: (output, reports) => reviewProblems(output, findingsOf(reports)),
};
