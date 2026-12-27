import type {
  AutonomyMode, HumanDecision, OnboardingCase, PolicyOutcome, PolicyRule, Recommendation, ReviewOutcome, Severity, ValidatedReports,
} from "@onboarding/contracts";
import { findingsOf } from "./handoff.ts";

export const SEVERITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 } as const satisfies Record<Severity, number>;

/** Decides whether a review may finish without a person. Reads coded facts, not only what models said. */
export function evaluatePolicy(input: {
  mode: AutonomyMode;
  caseData: OnboardingCase;
  reports: ValidatedReports;
  recommendation: Recommendation;
}): PolicyOutcome {
  const { mode, caseData, reports, recommendation } = input;
  const fired: { rule: PolicyRule; reason: string }[] = [];
  const fire = (rule: PolicyRule, reason: string) => fired.push({ rule, reason });

  if (mode === "human_approval_required") fire("MODE_REQUIRES_APPROVAL", "This review mode always needs a person to decide.");
  if (recommendation.decision !== "approve") fire("NOT_AN_APPROVAL", "Only a recommendation to approve can complete automatically.");

  const flags = caseData.riskIndicators;
  if (flags.sanctions !== "none" || flags.politicallyExposed !== false || flags.suspiciousActivity !== false)
    fire("RISK_FLAG", "A risk indicator is present or was not supplied.");
  if (reports.risk.riskLevel !== "low") fire("RISK_LEVEL_NOT_LOW", `The overall risk level is ${reports.risk.riskLevel}.`);

  for (const report of [reports.document, reports.identity, reports.risk]) {
    for (const c of report.checks) {
      if (c.status === "fail") fire("CHECK_FAILED", c.summary);
      if (c.status === "unknown") fire("CHECK_UNKNOWN", c.summary);
    }
    if (report.status === "needs_review") fire("REPORT_NEEDS_REVIEW", `The ${{ document: "documents", identity: "personal details", risk: "risk signals" }[report.agent]} need a person to look at them.`);
  }
  for (const f of findingsOf(reports))
    if (f.origin === "judgement" && SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium) fire("MATERIAL_FINDING", f.description);

  return { requiresHuman: fired.length > 0, firedRules: fired };
}

/** Returns a message when the decision cannot be accepted. */
export function humanDecisionProblem(recommendation: Recommendation, decision: HumanDecision): string | null {
  if (decision.comment) return null;
  if (decision.decision === "return") return "Returning a case needs a comment.";
  const agrees = decision.decision === recommendation.decision;
  return agrees ? null : "A decision that differs from the recommendation needs a comment.";
}

declare const authorised: unique symbol;
type Completed = Extract<ReviewOutcome, { status: "completed" }>;
/** Can only be created here, so no agent or node can produce one from a recommendation. */
export type AuthorisedOutcome = Completed & { readonly [authorised]: true };

export function authorise(policy: PolicyOutcome | undefined, human: HumanDecision | undefined): AuthorisedOutcome {
  const allow = (outcome: Omit<Completed, "status">) => ({ status: "completed", ...outcome }) as AuthorisedOutcome;
  if (human?.decision === "approve") return allow({ exitReason: "human_approved", decidedBy: "human", finalDecision: "approved" });
  if (human?.decision === "reject") return allow({ exitReason: "human_rejected", decidedBy: "human", finalDecision: "rejected" });
  if (human?.decision === "return") return allow({ exitReason: "human_returned", decidedBy: "human", finalDecision: "returned" });
  if (policy && !policy.requiresHuman) return allow({ exitReason: "auto_approved", decidedBy: "policy", finalDecision: "approved" });
  throw new Error("Nothing authorised this outcome.");
}
