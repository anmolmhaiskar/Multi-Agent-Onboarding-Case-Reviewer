import { readFileSync } from "node:fs";
import { OnboardingCaseSchema, type OnboardingCase } from "@onboarding/contracts";
import { z } from "zod";

export function loadSampleCases(): OnboardingCase[] {
  const file = new URL("../../../data/sample-cases.json", import.meta.url);
  return z.array(OnboardingCaseSchema).parse(JSON.parse(readFileSync(file, "utf8")));
}
