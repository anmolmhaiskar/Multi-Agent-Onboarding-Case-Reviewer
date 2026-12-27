import {
  ValidatedReportsSchema,
  type CheckResult, type DocumentReport, type Finding, type IdentityReport, type Recommendation,
  type ReviewReports, type RiskReport, type SpecialistAssessment, type ValidatedReports, type WorkflowError,
} from "@onboarding/contracts";

/** Specialists -> supervisor. Only three usable reports become `ValidatedReports`. */
export function gateReports(state: {
  documentReport?: DocumentReport | undefined;
  identityReport?: IdentityReport | undefined;
  riskReport?: RiskReport | undefined;
}): { ok: true; reports: ValidatedReports } | { ok: false; errors: WorkflowError[] } {
  const slots = { document: state.documentReport, identity: state.identityReport, risk: state.riskReport };
  const errors: WorkflowError[] = [];
  for (const [agent, report] of Object.entries(slots) as [keyof typeof slots, DocumentReport | IdentityReport | RiskReport | undefined][]) {
    if (!report) errors.push({ source: agent, code: "missing_report", message: `The ${agent} agent returned no report.` });
    else if (report.status === "failed") errors.push({ source: agent, code: report.error.code, message: report.error.message });
  }
  if (errors.length > 0) return { ok: false, errors };
  const parsed = ValidatedReportsSchema.safeParse(slots);
  return parsed.success
    ? { ok: true, reports: parsed.data }
    : { ok: false, errors: [{ source: "workflow", code: "invalid_report", message: "A specialist report did not match its contract." }] };
}

/** Specialist model output. Returns the problems to send back for one repair. */
export function assessmentProblems(assessment: SpecialistAssessment, checks: readonly CheckResult[], facts: ReadonlyMap<string, unknown>): string[] {
  const problems: string[] = [];
  const known = new Set(checks.map((c) => c.id));
  assessment.judgements.forEach((j, i) => {
    if (j.checkIds.length + j.fields.length === 0) problems.push(`judgements[${i}] must cite at least one check id or field.`);
    for (const id of j.checkIds) if (!known.has(id)) problems.push(`judgements[${i}] cites unknown check id "${id}".`);
    for (const field of j.fields) if (!facts.has(field)) problems.push(`judgements[${i}] cites unknown field "${field}".`);
  });
  const judged = new Set(assessment.judgements.flatMap((j) => j.checkIds));
  for (const c of checks) if (c.status === "borderline" && !judged.has(c.id)) problems.push(`Borderline check "${c.id}" must be judged and cited.`);
  return problems;
}

export const findingsOf = (reports: ValidatedReports): Finding[] => [
  ...reports.document.findings, ...reports.identity.findings, ...reports.risk.findings,
];

const unknownFindings = (ids: readonly string[], findings: readonly Finding[]) => {
  const known = new Set(findings.map((f) => f.id));
  return ids.filter((id) => !known.has(id)).map((id) => `Unknown finding id "${id}".`);
};

export function reviewProblems(decision: ReviewReports, findings: readonly Finding[]): string[] {
  const problems = decision.conflicts.flatMap((c) => unknownFindings(c.findingIds, findings));
  if ((decision.action === "stop_review") !== decision.unusableReports.length > 0)
    problems.push("Use stop_review only when unusableReports names a report. Conflicts between usable reports go to the Recommendation Agent.");
  return problems;
}

export function recommendationProblems(recommendation: Recommendation, findings: readonly Finding[]): string[] {
  const problems = unknownFindings(recommendation.supportingFindingIds, findings);
  if (recommendation.decision !== "approve" && findings.length > 0 && recommendation.supportingFindingIds.length === 0)
    problems.push("A reject or refer recommendation must cite at least one finding.");
  return problems;
}
