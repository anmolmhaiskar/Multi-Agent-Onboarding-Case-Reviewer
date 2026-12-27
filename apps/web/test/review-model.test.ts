import type { ReviewDetail, SavedEvent, StepRecord } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { agentMessages, applyMessage, commentNeeded, defaultStage, describeFinding, failureReason, STAGES, stageStatus, workingTime } from "../src/features/reviews/review-model.ts";

const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, second)).toISOString();
let nextId = 1;
const event = (type: SavedEvent["type"], actor: SavedEvent["actor"], second = 0): SavedEvent => ({ id: nextId++, reviewId: "r", at: at(second), type, actor, message: type, durationMs: null });
const step = (name: StepRecord["step"], output: unknown, extra: Partial<StepRecord> = {}): StepRecord => ({ step: name, status: "completed", promptVersion: null, startedAt: at(1), durationMs: 1_000, attempts: [], output, error: null, ...extra });
const review = (extra: Partial<ReviewDetail> = {}): ReviewDetail => ({
  id: "r", caseId: "clean", caseSnapshot: {} as ReviewDetail["caseSnapshot"], mode: "human_review_on_exception", status: "running",
  recommendation: null, policyOutcome: null, outcome: null, approvalExpiresAt: null, createdAt: at(0), steps: [], events: [], decision: null, ...extra,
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
    expect(defaultStage(running)).toBe("risk");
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

  it("lists hand-offs in time order, including a failed one", () => {
    expect(agentMessages(full).map((m) => `${m.from}>${m.to}: ${m.text}`)).toEqual([
      "Supervisor>Document: D", "Supervisor>Identity: I", "Supervisor>Risk: R", "Document>Supervisor: I could not complete my task.", "Risk>Supervisor: One flag.",
    ]);
  });

  it("explains a failure without repeating the provider's own error text", () => {
    const failed = review({
      status: "failed",
      outcome: { status: "failed", exitReason: "agent_failed", decidedBy: null, finalDecision: null, message: "risk: 404 model some-model not found" },
      steps: [step("risk", null, { status: "failed", error: { code: "unavailable", message: "404 model some-model not found" } })],
    });
    expect(failureReason(failed)).toBe("Risk Agent: The AI service could not be reached.");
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
