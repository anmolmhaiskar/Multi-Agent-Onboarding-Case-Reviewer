import type { CheckResult, Evidence, SpecialistName } from "@onboarding/contracts";

export function checkBuilder(agent: SpecialistName) {
  return (
    id: string,
    status: CheckResult["status"],
    severity: CheckResult["severity"],
    summary: string,
    evidence: Evidence[],
    nextStep: string | null = null,
  ): CheckResult => ({ id, agent, status, severity, summary, evidence, nextStep });
}

export const evidence = (field: string, observed: unknown, expected: unknown = null): Evidence => ({
  field,
  observed: observed === null ? null : String(observed),
  expected: expected === null ? null : String(expected),
});

export type Comparison = "match" | "near" | "conflict";

const normalise = (value: string): string[] =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Letters may be shortened or have one typo. Numbers must match exactly. */
function similarToken(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\p{N}/u.test(a + b)) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  // Abbreviations such as "rd" for "road": same first letter, remaining letters appear in order.
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length === 2 && short[0] === long[0] && long.endsWith(short[1] ?? "")) return true;
  return a.length > 3 && b.length > 3 && editDistanceAtMostOne(a, b);
}

/**
 * Sorts two values into match, near or conflict.
 * "near" does not mean harmless. It means a rule cannot tell, so the agent must judge it.
 */
export function compareText(left: string, right: string): Comparison {
  const a = normalise(left);
  const b = normalise(right);
  if (a.length === 0 || b.length === 0) return "conflict";
  if (a.join(" ") === b.join(" ")) return "match";
  const [shorter, longer] = a.length <= b.length ? [a, [...b]] : [b, [...a]];
  if (shorter.length < 2 && longer.length > 1) return "conflict";
  for (const token of shorter) {
    const exact = longer.indexOf(token);
    const index = exact >= 0 ? exact : longer.findIndex((other) => similarToken(token, other));
    if (index < 0) return "conflict";
    longer.splice(index, 1);
  }
  // Leftover numbers (a flat or house number present on one side only) are a real difference.
  return longer.some((token) => /\p{N}/u.test(token)) ? "conflict" : "near";
}
