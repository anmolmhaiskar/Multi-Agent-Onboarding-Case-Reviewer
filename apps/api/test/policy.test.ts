import type { AgentErrorCode, OnboardingCase, PolicyRule, Recommendation, ValidatedReports } from "@onboarding/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { authorise, evaluatePolicy, humanDecisionProblem } from "../src/orchestration/policy/decision.ts";
import { MAX_MODEL_CALLS_PER_REVIEW, nextStep } from "../src/orchestration/policy/execution.ts";
import { gateReports } from "../src/orchestration/policy/handoff.ts";
import { APPROVAL, EXCEPTION, sample, setup } from "./helpers.ts";

describe("execution policy", () => {
  const step = (error: AgentErrorCode, extra: Partial<Parameters<typeof nextStep>[0]> = {}) =>
    nextStep({ error, attempt: 1, remainingMs: 30_000, retryAfterMs: null, jitter: 0, ...extra });

  it.each([
    ["timeout", { action: "retry_fallback", delayMs: 250 }],
    ["unavailable", { action: "retry_fallback", delayMs: 250 }],
    ["rate_limited", { action: "retry_fallback", delayMs: 250 }],
    ["refused", { action: "retry_fallback", delayMs: 0 }],
    ["invalid_output", { action: "repair" }],
    ["auth", { action: "stop" }],
    ["time_limit", { action: "stop" }],
    ["internal", { action: "stop" }],
  ] as const)("%s", (error, expected) => {
    expect(step(error)).toEqual(expected);
    expect(step(error, { attempt: 2 })).toEqual({ action: "stop" });
    expect(step(error, { remainingMs: 0 })).toEqual({ action: "stop" });
  });

  it("respects Retry-After unless it would use up the time left", () => {
    expect(step("rate_limited", { retryAfterMs: 3000 })).toEqual({ action: "retry_fallback", delayMs: 3000 });
    expect(step("rate_limited", { retryAfterMs: 60_000 })).toEqual({ action: "retry_fallback", delayMs: 0 });
  });

  it("caps a review at 12 model calls", () => expect(MAX_MODEL_CALLS_PER_REVIEW).toBe(12));
});

describe("decision policy", () => {
  let caseData: OnboardingCase;
  let reports: ValidatedReports;
  let recommendation: Recommendation;

  beforeAll(async () => {
    const { state } = await setup().runner.start("r", sample("clean"), EXCEPTION);
    const gate = gateReports(state);
    if (!gate.ok || !state.recommendation || !state.caseData) throw new Error("clean case should complete");
    ({ reports } = gate);
    ({ recommendation, caseData } = state as { recommendation: Recommendation; caseData: OnboardingCase });
  });

  const evaluate = (change: (input: Parameters<typeof evaluatePolicy>[0]) => void = () => {}) => {
    const input = structuredClone({ mode: EXCEPTION, caseData, reports, recommendation });
    change(input);
    const outcome = evaluatePolicy(input);
    return { requiresHuman: outcome.requiresHuman, rules: outcome.firedRules.map((r) => r.rule) };
  };

  it("allows automatic completion when every condition holds", () => expect(evaluate()).toEqual({ requiresHuman: false, rules: [] }));

  // Each row breaks one condition on its own.
  it.each<[string, PolicyRule, Parameters<typeof evaluate>[0]]>([
    ["approval mode", "MODE_REQUIRES_APPROVAL", (i) => { i.mode = APPROVAL; }],
    ["reject", "NOT_AN_APPROVAL", (i) => { i.recommendation.decision = "reject"; }],
    ["refer", "NOT_AN_APPROVAL", (i) => { i.recommendation.decision = "refer_for_manual_review"; }],
    ["possible sanctions match", "RISK_FLAG", (i) => { i.caseData.riskIndicators.sanctions = "possible_match"; }],
    ["sanctions not supplied", "RISK_FLAG", (i) => { i.caseData.riskIndicators.sanctions = null; }],
    ["politically exposed", "RISK_FLAG", (i) => { i.caseData.riskIndicators.politicallyExposed = true; }],
    ["suspicious activity", "RISK_FLAG", (i) => { i.caseData.riskIndicators.suspiciousActivity = true; }],
    ["medium risk level", "RISK_LEVEL_NOT_LOW", (i) => { i.reports.risk.riskLevel = "medium"; }],
    ["failed check", "CHECK_FAILED", (i) => { i.reports.document.checks[0]!.status = "fail"; }],
    ["unknown check", "CHECK_UNKNOWN", (i) => { i.reports.identity.checks[0]!.status = "unknown"; }],
    ["needs_review report", "REPORT_NEEDS_REVIEW", (i) => { i.reports.identity.status = "needs_review"; }],
    ["medium agent finding", "MATERIAL_FINDING", (i) => {
      i.reports.risk.findings.push({ id: "x", agent: "risk", origin: "judgement", code: "FUNDS_NOT_EXPLAINED", severity: "medium", description: "x", checkIds: [], evidence: [] });
    }],
  ])("needs a person: %s", (_name, rule, change) => expect(evaluate(change)).toEqual({ requiresHuman: true, rules: [rule] }));

  it("refuses to authorise an outcome that nobody approved", () => {
    expect(() => authorise(undefined, undefined)).toThrow();
    expect(() => authorise({ requiresHuman: true, firedRules: [] }, undefined)).toThrow();
  });

  it("asks for a comment when a person disagrees or returns the case", () => {
    const by = (decision: "approve" | "reject" | "return", comment: string | null = null) => humanDecisionProblem(recommendation, { decision, comment, reviewer: "A" });
    expect(by("approve")).toBeNull();
    expect(by("reject")).toMatch(/comment/);
    expect(by("return")).toMatch(/comment/);
    expect(by("reject", "Seen in branch")).toBeNull();
  });
});
