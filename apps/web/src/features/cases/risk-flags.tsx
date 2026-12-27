import type { OnboardingCase } from "@onboarding/contracts";
import { Pill, type Tone } from "../../components/ui.tsx";
import { humanise } from "../../lib/format.ts";

export function RiskFlags({ indicators: { sanctions, politicallyExposed, suspiciousActivity } }: { indicators: OnboardingCase["riskIndicators"] }) {
  return (
    <ul className="flex flex-wrap content-start gap-2">
      <Flag label="Sanctions" value={sanctions === null ? null : sanctions !== "none"} text={sanctions === null ? "" : humanise(sanctions).toLowerCase()} />
      <Flag label="Politically exposed" value={politicallyExposed} />
      <Flag label="Suspicious activity" value={suspiciousActivity} />
    </ul>
  );
}

/** A missing value is shown as unknown, never as "no". */
function Flag({ label, value, text }: { label: string; value: boolean | null; text?: string }) {
  const tone: Tone = value === null ? "warn" : value ? "bad" : "good";
  return <li><Pill tone={tone}>{label}: {value === null ? "unknown" : text ?? (value ? "yes" : "no")}</Pill></li>;
}
