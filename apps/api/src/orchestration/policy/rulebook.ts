import type { PolicyRule, RuleBook } from "@onboarding/contracts";
import { ADDRESS_PROOF_MAX_AGE_DAYS } from "../../agents/document/checks.ts";
import { DEPOSIT_LIMITS } from "../../agents/risk/checks.ts";
import { MATCH_SCORE } from "../../screening/name-screener.ts";

/** Listing every rule here is checked by the compiler, so a new rule cannot be left out. */
const APPROVAL: Record<PolicyRule, { title: string; text: string }> = {
  MODE_REQUIRES_APPROVAL: { title: "Always ask a person", text: "The review was started in the mode where every case needs a person." },
  NOT_AN_APPROVAL: { title: "The AI did not suggest approval", text: "The system never rejects or refers a customer by itself. A person decides." },
  RISK_FLAG: { title: "A risk flag is set or missing", text: "Sanctions, politically exposed or suspicious activity. A missing value counts as unknown, never as safe." },
  RISK_LEVEL_NOT_LOW: { title: "The risk level is not low", text: "The AI can raise the level set by the facts, but never lower it." },
  CHECK_FAILED: { title: "A check failed", text: "At least one fact in the case is wrong or does not match." },
  CHECK_UNKNOWN: { title: "A check has no answer", text: "Information is missing, or a check could not run." },
  MATERIAL_FINDING: { title: "The AI has a serious concern", text: "The AI judged something as medium, high or critical." },
  REPORT_NEEDS_REVIEW: { title: "The AI asked for a person", text: "One of the three checks has an open question that matters." },
};

const percent = (share: number) => `${Math.round(share * 100)}%`;

export function ruleBook(): RuleBook {
  return {
    approval: (Object.keys(APPROVAL) as PolicyRule[]).map((rule) => ({ rule, ...APPROVAL[rule], used: 0 })),
    checks: [
      { group: "Documents", title: "Required documents", text: "Identity and address proof for everyone. Employment proof for employees, business proof for the self-employed." },
      { group: "Documents", title: "Expiry date", text: "A document must be in date on the day of the application." },
      { group: "Documents", title: "Age of the address proof", text: `Not older than ${ADDRESS_PROOF_MAX_AGE_DAYS} days.` },
      { group: "Identity", title: "Names, birth dates and addresses", text: "Compared between the application, the identity record and every document. Similar but different names are judged by the AI." },
      { group: "Risk", title: "Watchlist", text: `A name that is ${percent(MATCH_SCORE)} or more similar to a watchlist entry is a problem.` },
      { group: "Risk", title: "Deposits compared with income", text: `More than ${DEPOSIT_LIMITS.unclear} times the income is unclear. More than ${DEPOSIT_LIMITS.problem} times is a problem.` },
      { group: "Risk", title: "Source of funds", text: "Must be stated." },
    ],
  };
}
