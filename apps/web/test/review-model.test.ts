import type { ReviewDetail, SavedEvent, StepRecord } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { applyMessage, commentNeeded, describeFinding, documentPoints, failureReason, STAGES, stageResult, stageStatus, workingTime } from "../src/features/reviews/review-model.ts";
import { describeEvidence, inPlainWords } from "../src/features/reviews/plain-language.ts";

const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, second)).toISOString();
let nextId = 1;
const event = (type: SavedEvent["type"], actor: SavedEvent["actor"], second = 0): SavedEvent => ({ id: nextId++, reviewId: "r", at: at(second), type, actor, message: type, durationMs: null });
const step = (name: StepRecord["step"], output: unknown, extra: Partial<StepRecord> = {}): StepRecord => ({ step: name, status: "completed", promptVersion: null, startedAt: at(1), durationMs: 1_000, attempts: [], output, error: null, ...extra });
const review = (extra: Partial<ReviewDetail> = {}): ReviewDetail => ({
  id: "r", caseId: "clean", caseSnapshot: { documents: [] } as unknown as ReviewDetail["caseSnapshot"], mode: "human_review_on_exception", status: "running",
  recommendation: null, policyOutcome: null, outcome: null, approvalExpiresAt: null, createdAt: at(0), steps: [], events: [], decision: null, originals: [], ...extra,
});
const statuses = (r: ReviewDetail) => Object.fromEntries(STAGES.map((s) => [s.step, stageStatus(r, s)]));

describe("live messages", () => {
  it("are added once, even when they arrive twice", () => {
    const e = event("review_started", "workflow");
    const once = applyMessage(review(), { kind: "event", event: e })!;
    expect(once.events).toHaveLength(1);
    expect(applyMessage(once, { kind: "event", event: e })).toBe(once);
    const s = step("document", null);
    expect(applyMessage(applyMessage(once, { kind: "step", step: s }), { kind: "step", step: s })?.steps).toHaveLength(1);
  });

  it("wait for the first snapshot, which then replaces everything", () => {
    expect(applyMessage(undefined, { kind: "event", event: event("review_started", "workflow") })).toBeUndefined();
    const fresh = review({ status: "completed" });
    expect(applyMessage(review(), { kind: "snapshot", review: fresh })).toBe(fresh);
  });
});

describe("pipeline", () => {
  it("shows parallel specialists and tells the supervisor's two turns apart", () => {
    const events = [event("review_started", "workflow"), event("agent_started", "supervisor"), event("agent_started", "document"), event("agent_started", "risk"), event("agent_retry", "risk")];
    const running = review({ events, steps: [step("coded_checks", []), step("supervisor_briefing", null)] });
    expect(statuses(running)).toEqual({
      coded_checks: "done", supervisor_briefing: "done", document: "running", identity: "waiting", risk: "retrying", supervisor_review: "waiting", recommendation: "waiting", policy: "waiting",
    });
    expect(statuses({ ...running, events: [...events, event("agent_started", "supervisor")] }).supervisor_review).toBe("running");
  });

  it("never shows a step as working or done after a failed review", () => {
    const failed = review({ status: "failed", events: [event("review_started", "workflow"), event("agent_started", "supervisor"), event("agent_started", "risk")], steps: [step("coded_checks", []), step("supervisor_briefing", null), step("document", null, { status: "failed" })] });
    expect(statuses(failed)).toMatchObject({ document: "failed", risk: "failed", identity: "not_run", recommendation: "not_run", policy: "not_run" });
  });
});

describe("what a reviewer reads", () => {
  const checks = [{ id: "SANCTIONS", agent: "risk", status: "fail", severity: "high", summary: "Possible match.", evidence: [], nextStep: null }];
  const full = review({
    steps: [
      step("coded_checks", checks),
      step("supervisor_briefing", { tasks: { document: { objective: "D" }, identity: { objective: "I" }, risk: { objective: "R" } } }),
      step("risk", { summary: "One flag.", judgements: [{ explanation: "Funds are unclear." }] }, { startedAt: at(5) }),
      step("document", null, { startedAt: at(3), status: "failed", error: { code: "timeout", message: "Too slow" } }),
    ],
  });

  it("turns finding ids into sentences", () => {
    expect(["risk/SANCTIONS", "risk/FUNDS_NOT_EXPLAINED#1", "risk/GONE#4", "odd"].map((id) => describeFinding(full, id))).toEqual(["Possible match.", "Funds are unclear.", "risk/GONE#4", "odd"]);
  });

  const row = (r: ReviewDetail, name: StepRecord["step"]) => stageResult(r, STAGES.find((s) => s.step === name)!);
  const report = (extra = {}) => ({ summary: "S", judgements: [], uncertainties: [], nextSteps: [], ...extra });

  it("marks a row with a cross for a problem, a warning for a doubt and a tick only when all is fine", () => {
    const fact = (status: string, summary: string) => ({ ...checks[0], agent: "document", id: summary, status, summary });
    const withFacts = (facts: unknown[], extra = {}) => review({ steps: [step("coded_checks", facts), step("document", report(extra))] });
    expect(row(withFacts([fact("pass", "A")]), "document")).toEqual({ mark: "ok", line: "1 point checked. No problem found." });
    expect(row(withFacts([fact("unknown", "B."), fact("fail", "C.")]), "document")).toEqual({ mark: "problem", line: "C. And 1 more." });
    expect(row(withFacts([fact("unknown", "B.")]), "document").mark).toBe("attention");
    expect(row(withFacts([fact("pass", "A")], { judgements: [{ severity: "high", explanation: "Hidden instruction." }] }), "document")).toEqual({ mark: "problem", line: "Hidden instruction." });
    expect(row(withFacts([fact("borderline", "D.")], { judgements: [{ severity: "low", explanation: "Harmless." }] }), "document").mark).toBe("ok");
    expect(row(full, "document")).toEqual({ mark: "failed", line: "The AI took too long to answer." });
  });

  it("never gives a tick to a raised risk level", () => {
    const raised = review({ steps: [step("coded_checks", []), step("risk", { ...report(), riskLevel: "medium", riskReasons: ["x"] })] });
    expect(row(raised, "risk")).toEqual({ mark: "attention", line: "The AI set the risk level to medium." });
  });

  it("collects what was found about one document only", () => {
    const about = (id: string) => ({ ...checks[0], id: `EXPIRY:${id}`, evidence: [{ field: `documents.${id}.expiresOn`, observed: null, expected: null }] });
    const r = review({ steps: [step("coded_checks", [about("DOC-1"), about("DOC-10")]), step("document", report({ judgements: [{ explanation: "Odd note.", checkIds: [], fields: ["documents.DOC-1.notes"] }] }))] });
    expect(documentPoints(r, "DOC-1")).toMatchObject({ checks: [{ id: "EXPIRY:DOC-1" }], remarks: ["Odd note."] });
    expect(documentPoints(r, "DOC-10")).toMatchObject({ checks: [{ id: "EXPIRY:DOC-10" }], remarks: [] });
  });

  it("names documents instead of showing their ids, but keeps the ids code needs", () => {
    const documents = [{ id: "DOC-1", type: "identity_proof" }, { id: "DOC-10", type: "address_proof" }] as ReviewDetail["caseSnapshot"]["documents"];
    const saved = { id: "NAME:DOC-1", fields: ["documents.DOC-1.notes"], text: ["The identity proof (DOC-1) expired on 2025-05-31.", "The name on DOC-10 matches.", "DOC-1 is old.", "See the DOC-1 note."] };
    expect(inPlainWords(saved, documents)).toEqual({ ...saved, text: ["The identity proof expired on 31 May 2025.", "The name on the address proof matches.", "The identity proof is old.", "See the identity proof note."] });
    const twins = [{ id: "A", type: "other" }, { id: "B", type: "other" }] as ReviewDetail["caseSnapshot"]["documents"];
    expect(inPlainWords("The name on B matches.", twins)).toBe("The name on the other B matches.");
  });

  it("describes evidence in plain words", () => {
    const documents = [{ id: "DOC-1", type: "identity_proof" }] as ReviewDetail["caseSnapshot"]["documents"];
    expect(describeEvidence({ documents }, { field: "documents.DOC-1.expiresOn", observed: "2025-05-31", expected: "on or after 2026-12-01" })).toBe("Expiry date on the identity proof: 31 May 2025 (expected: on or after 1 Dec 2026)");
    expect(describeEvidence({ documents }, { field: "riskIndicators.politicallyExposed", observed: "true", expected: "false" })).toBe("Politically exposed: yes (expected: no)");
  });

  it("explains a failure without repeating the provider's own error text", () => {
    const failed = review({
      status: "failed",
      outcome: { status: "failed", exitReason: "agent_failed", decidedBy: null, finalDecision: null, message: "risk: 404 model some-model not found" },
      steps: [step("risk", null, { status: "failed", error: { code: "unavailable", message: "404 model some-model not found" } })],
    });
    expect(failureReason(failed)).toBe("Risk check: The AI service could not be reached.");
  });

  it("does not count waiting for a person as agent time", () => {
    const events = [event("review_started", "workflow", 0), event("approval_requested", "workflow", 8), event("review_completed", "human", 50)];
    expect(workingTime(review({ status: "completed", events }))).toEqual({ from: Date.parse(at(0)), to: Date.parse(at(8)) });
    expect(workingTime(review({ events: events.slice(0, 1) }))?.to).toBeNull();
  });

  it("asks for a comment when the person disagrees or returns the case", () => {
    const advice = { decision: "approve" } as ReviewDetail["recommendation"];
    expect([commentNeeded("approve", advice), commentNeeded("reject", advice), commentNeeded("return", advice), commentNeeded("approve", { ...advice!, decision: "refer_for_manual_review" })]).toEqual([false, true, true, true]);
  });
});
