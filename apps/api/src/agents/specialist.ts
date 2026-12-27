import {
  type AgentError, type AgentMeta, type CheckResult, type Evidence, type Finding, type SpecialistAssessment, type SpecialistName, type SpecialistTask,
} from "@onboarding/contracts";
import { assessmentProblems } from "../orchestration/policy/handoff.ts";
import { SEVERITY_RANK } from "../orchestration/policy/decision.ts";
import { toFacts } from "./case-slices.ts";
import { renderSpecialist } from "./prompt-helpers.ts";

/** The whole message a specialist receives from the supervisor. It never sees the full workflow state. */
export interface SpecialistInput<Slice> {
  task: SpecialistTask;
  checks: CheckResult[];
  caseSlice: Slice;
}

export const specialistBehaviour = {
  render: (input: SpecialistInput<unknown>) => renderSpecialist(input.task, input.checks, toFacts(input.caseSlice)),
  problems: (output: SpecialistAssessment, input: SpecialistInput<unknown>) => assessmentProblems(output, input.checks, toFacts(input.caseSlice)),
};

/** Combines coded facts with the agent's judgement. The model never writes ids, evidence or status. */
export function buildReport<A extends SpecialistName>(agent: A, input: SpecialistInput<unknown>, assessment: SpecialistAssessment, meta: AgentMeta) {
  const facts = toFacts(input.caseSlice);
  const byId = new Map(input.checks.map((c) => [c.id, c]));

  const fromChecks: Finding[] = input.checks
    .filter((c) => c.status === "fail" || c.status === "unknown")
    .map((c) => ({ id: `${agent}/${c.id}`, agent, origin: "check", code: c.id.split(":")[0] ?? c.id, severity: c.severity, description: c.summary, checkIds: [c.id], evidence: c.evidence }));

  const fromJudgement: Finding[] = assessment.judgements.map((j, i) => ({
    id: `${agent}/${j.code}#${i + 1}`, agent, origin: "judgement", code: j.code, severity: j.severity, description: j.explanation, checkIds: j.checkIds,
    evidence: uniqueByField([...j.checkIds.flatMap((id) => byId.get(id)?.evidence ?? []), ...j.fields.map((field) => ({ field, observed: facts.get(field) ?? null, expected: null }))]),
  }));

  const findings = [...fromChecks, ...fromJudgement];
  const material = findings.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium) || assessment.uncertainties.some((u) => u.material);
  return {
    status: material ? ("needs_review" as const) : ("completed" as const),
    agent,
    summary: assessment.summary,
    checks: input.checks,
    findings,
    uncertainties: assessment.uncertainties,
    nextSteps: [...new Set([...input.checks.flatMap((c) => c.nextStep ?? []), ...assessment.nextSteps])],
    meta,
  };
}

/** A field cited both directly and through a check appears once. The first entry wins, as it has the expected value. */
function uniqueByField(items: Evidence[]): Evidence[] {
  const seen = new Map<string, Evidence>();
  for (const item of items) if (!seen.has(item.field)) seen.set(item.field, item);
  return [...seen.values()];
}

export const failedReport = <A extends SpecialistName>(agent: A, checks: CheckResult[], error: AgentError, meta: AgentMeta) =>
  ({ status: "failed" as const, agent, checks, error, meta });
