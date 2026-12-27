import type { CheckResult, OnboardingCase } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { documentSlice, identitySlice, riskSlice } from "../src/agents/case-slices.ts";
import { compareText } from "../src/agents/check-helpers.ts";
import { runDocumentChecks } from "../src/agents/document/checks.ts";
import { runIdentityChecks } from "../src/agents/identity/checks.ts";
import { atLeastCodedRisk, runRiskChecks } from "../src/agents/risk/checks.ts";
import { originalsOf } from "../src/original-documents.ts";
import { loadSampleCases } from "../src/sample-cases.ts";
import { sample } from "./helpers.ts";

it("every sample document has an original file", () => {
  for (const c of loadSampleCases()) expect(originalsOf(c.id)).toEqual(c.documents.map((d) => d.id));
});

const run = (c: OnboardingCase) => [...runDocumentChecks(documentSlice(c)), ...runIdentityChecks(identitySlice(c)), ...runRiskChecks(riskSlice(c))];
const open = (checks: CheckResult[]) => checks.filter((c) => c.status !== "pass").map((c) => `${c.id}=${c.status}`);

describe("compareText", () => {
  it.each([
    ["Mira Halden", "MIRA  hálden", "match"],
    ["O'Neil Marsh", "ONeil Marsh", "match"],
    ["Jon Pike", "Jonathan Pike", "near"],
    ["J. Pike", "Jonathan Pike", "near"],
    ["Pike Jonathan", "Jonathan Pike", "near"],
    ["58 Mill Rd", "58 Mill Road", "near"],
    ["14 Orchard Street", "41 Orchard Street", "conflict"],
    ["Flat 2, 14 Orchard Street", "14 Orchard Street", "conflict"],
    ["Tomas Verrin", "Elena Sorvik", "conflict"],
    ["Pike", "Jonathan Pike", "conflict"],
    ["!!!", "Jonathan Pike", "conflict"],
  ] as const)("%s / %s is %s", (a, b, expected) => {
    expect(compareText(a, b)).toBe(expected);
    expect(compareText(b, a)).toBe(expected);
  });
});

describe("coded checks", () => {
  it("find exactly the planted problems in each sample case", () => {
    expect(Object.fromEntries(loadSampleCases().map((c) => [c.id, open(run(c))]))).toEqual({
      clean: [],
      documents: ["REQUIRED_employment_proof=fail", "ADDRESS:DOC-2=fail"],
      risk: ["POLITICALLY_EXPOSED=fail", "ACTIVITY_VS_INCOME=fail"],
      "name-variation": ["NAME:DOC-2=borderline", "ADDRESS:DOC-2=borderline"],
      watchlist: [],
      injection: ["EXPIRY:DOC-1=fail"],
    });
  });

  it("treat a missing risk indicator as unknown, never as no risk", () => {
    const c = sample("clean");
    c.riskIndicators = { sanctions: null, politicallyExposed: null, suspiciousActivity: null };
    expect(open(run(c))).toEqual(["SANCTIONS=unknown", "POLITICALLY_EXPOSED=unknown", "SUSPICIOUS_ACTIVITY=unknown"]);
  });

  it("notice unreadable, stale and future-dated documents", () => {
    const c = sample("clean");
    c.documents[0]!.dateOfBirth = null;
    c.documents[1]!.issuedOn = "2026-05-01";
    c.documents[2]!.issuedOn = "2027-01-01";
    expect(open(run(c))).toEqual(["DETAILS:DOC-1=unknown", "ISSUED:DOC-2=fail", "ISSUED:DOC-3=fail", "BIRTH_DATE:DOC-1=unknown"]);
  });

  it("never let the agent set a risk level below the coded facts", () => {
    expect(atLeastCodedRisk("low", run(sample("risk")))).toBe("high");
    expect(atLeastCodedRisk("high", run(sample("clean")))).toBe("high");
    expect(atLeastCodedRisk("low", run(sample("clean")))).toBe("low");
  });
});
