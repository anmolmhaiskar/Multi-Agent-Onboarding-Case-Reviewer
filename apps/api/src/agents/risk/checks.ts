import type { CheckResult, RiskLevel } from "@onboarding/contracts";
import type { RiskSlice } from "../case-slices.ts";
import type { ScreeningResult } from "../../screening/name-screener.ts";
import { checkBuilder, evidence } from "../check-helpers.ts";

const check = checkBuilder("risk");
/** Expected deposits as a multiple of the yearly income. */
export const DEPOSIT_LIMITS = { unclear: 1.25, problem: 2 };

export function runRiskChecks({ riskIndicators: flags, financial }: RiskSlice): CheckResult[] {
  const missing = (id: string, what: string, field: string) =>
    check(id, "unknown", "medium", `The ${what} was not supplied, so the risk is unknown.`, [evidence(field, null)], `Obtain the ${what}.`);

  const sanctionsField = "riskIndicators.sanctions";
  const sanctions =
    flags.sanctions === null ? missing("SANCTIONS", "sanctions indicator", sanctionsField)
    : flags.sanctions === "none" ? check("SANCTIONS", "pass", "low", "The case has no sanctions match flag.", [evidence(sanctionsField, "none")])
    : flags.sanctions === "possible_match" ? check("SANCTIONS", "fail", "high", "The case is flagged as a possible sanctions match.", [evidence(sanctionsField, flags.sanctions, "none")], "A compliance reviewer must confirm or rule out the match.")
    : check("SANCTIONS", "fail", "critical", "The case is flagged as a confirmed sanctions match.", [evidence(sanctionsField, flags.sanctions, "none")], "Escalate to compliance.");

  const flag = (id: string, what: string, field: string, value: boolean | null, nextStep: string) =>
    value === null ? missing(id, what, field)
    : check(id, value ? "fail" : "pass", value ? "high" : "low", value ? `The ${what} is present.` : `The ${what} is not present.`, [evidence(field, value, false)], value ? nextStep : null);

  const { annualIncome, expectedAnnualDeposits: deposits, sourceOfFunds } = financial;
  const high = deposits > annualIncome * DEPOSIT_LIMITS.problem;
  const raised = deposits > annualIncome * DEPOSIT_LIMITS.unclear;
  const activity = check("ACTIVITY_VS_INCOME", high ? "fail" : raised ? "borderline" : "pass", high ? "medium" : "low",
    high ? "Expected deposits are more than twice the stated income." : raised ? "Expected deposits are above the stated income." : "Expected deposits fit the stated income.",
    [evidence("financial.expectedAnnualDeposits", deposits), evidence("financial.annualIncome", annualIncome)],
    high ? "Request evidence for the expected deposits." : null);

  return [
    sanctions,
    flag("POLITICALLY_EXPOSED", "politically exposed person flag", "riskIndicators.politicallyExposed", flags.politicallyExposed, "Carry out enhanced due diligence."),
    flag("SUSPICIOUS_ACTIVITY", "suspicious activity flag", "riskIndicators.suspiciousActivity", flags.suspiciousActivity, "A reviewer must investigate the reported activity."),
    activity,
    sourceOfFunds === null
      ? missing("SOURCE_OF_FUNDS", "source of funds", "financial.sourceOfFunds")
      : check("SOURCE_OF_FUNDS", "pass", "low", "A source of funds was stated.", [evidence("financial.sourceOfFunds", sourceOfFunds)]),
  ];
}

/** Reports the name screening done in a worker thread. No result counts as unknown, never as clear. */
export function watchlistCheck(fullName: string, result: ScreeningResult): CheckResult {
  const field = "customer.fullName";
  switch (result.status) {
    case "clear": return check("WATCHLIST", "pass", "low", "The name is not close to any entry on the synthetic watchlist.", [evidence(field, fullName)]);
    case "match": return check("WATCHLIST", "fail", "high", `The name is ${Math.round(result.score * 100)}% similar to an entry on the synthetic watchlist.`, [evidence(field, fullName, `Not similar to "${result.name}"`)], "A compliance reviewer must confirm or rule out the match.");
    case "unavailable": return check("WATCHLIST", "unknown", "medium", "The name could not be compared with the synthetic watchlist.", [evidence(field, fullName)], "Run the name screening again.");
  }
}

/** The agent may set a higher level than the coded facts require, but never a lower one. */
export function atLeastCodedRisk(level: RiskLevel, checks: readonly CheckResult[]): RiskLevel {
  const open = checks.filter((c) => c.status === "fail" || c.status === "unknown");
  if (open.some((c) => c.severity === "high" || c.severity === "critical")) return "high";
  return open.length > 0 && level === "low" ? "medium" : level;
}
