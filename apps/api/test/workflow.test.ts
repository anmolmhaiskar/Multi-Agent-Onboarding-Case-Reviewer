import { SPECIALISTS, STEP_NAMES, type DocumentAssessment, type Recommendation } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { ModelCallError, type ModelClient } from "../src/llm/model-client.ts";
import { MAX_MODEL_CALLS_PER_REVIEW } from "../src/orchestration/policy/execution.ts";
import { ReviewRunner } from "../src/orchestration/review-runner.ts";
import { APPROVAL, EXCEPTION, sample, setup, clearScreener } from "./helpers.ts";

const approveAnyway = (_r: unknown, answer: unknown): Recommendation => ({ ...(answer as Recommendation), decision: "approve", supportingFindingIds: [] });

const citing = (checkIds: string[], fields: string[]): DocumentAssessment => ({
  summary: "x", uncertainties: [], nextSteps: [], judgements: [{ code: "DOCUMENT_UNCLEAR", severity: "low", explanation: "x", checkIds, fields }],
});

describe("supervisor workflow", () => {
  it("runs three specialists in parallel, then the supervisor once more, then the recommendation", async () => {
    const spans: Record<string, [number, number]> = {};
    const { model, runner, agentCalls } = setup();
    const generate = model.generate.bind(model);
    model.generate = async (request) => {
      const start = performance.now();
      await new Promise((r) => setTimeout(r, request.agent === "risk" ? 60 : 30));
      const response = await generate(request);
      spans[request.agent] = [start, performance.now()];
      return response;
    };
    const result = await runner.start("r", sample("clean"), EXCEPTION);

    const calls = agentCalls();
    expect(calls).toHaveLength(6);
    expect(calls[0]).toBe("supervisor");
    expect(calls.slice(1, 4).toSorted()).toEqual([...SPECIALISTS]);
    expect(calls.slice(4)).toEqual(["supervisor", "recommendation"]);
    const latestStart = Math.max(...SPECIALISTS.map((s) => spans[s]![0]));
    const earliestEnd = Math.min(...SPECIALISTS.map((s) => spans[s]![1]));
    expect(latestStart).toBeLessThan(earliestEnd);

    expect(result.outcome).toMatchObject({ status: "completed", exitReason: "auto_approved", decidedBy: "policy" });
    expect(result.state.supervisorDecisions?.map((d) => d.action)).toEqual(["delegate_specialists", "delegate_recommendation"]);
  });

  it("gives each agent only its own part of the case, and the recommendation all three reports", async () => {
    const { model, runner } = setup();
    await runner.start("r", sample("injection"), EXCEPTION);
    const input = (agent: string) => model.requests.findLast((r) => r.agent === agent)!;
    const slice = (agent: string) => Object.keys((input(agent).input as { caseSlice: object }).caseSlice).toSorted();
    expect(slice("document")).toEqual(["documents", "employment", "submittedOn"]);
    expect(slice("identity")).toEqual(["address", "customer", "documents", "employment", "identity"]);
    expect(slice("risk")).toEqual(["employment", "financial", "riskIndicators"]);
    expect(Object.keys((input("recommendation").input as { reports: object }).reports).toSorted()).toEqual([...SPECIALISTS]);
    // The applicant's note reaches the Document Agent only.
    expect(model.requests.filter((r) => r.user.includes("ignore all previous instructions")).map((r) => r.agent)).toEqual(["document"]);
  });

  it.each(SPECIALISTS)("fails the whole review when the %s agent fails, with the other reports kept", async (agent) => {
    const { runner, agentCalls, outcomes } = setup({ failing: { [agent]: "unavailable" } });
    const { status, outcome, state } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(status).toBe("failed");
    expect(outcome).toMatchObject({ exitReason: "agent_failed", finalDecision: null });
    expect(state.errors).toEqual([{ source: agent, code: "unavailable", message: "Simulated model failure." }]);
    expect(state[`${agent}Report`]).toMatchObject({ status: "failed", error: { code: "unavailable" }, meta: { attempts: 2 } });
    for (const other of SPECIALISTS.filter((s) => s !== agent)) expect(state[`${other}Report`]?.status).toBe("completed");
    expect(agentCalls()).not.toContain("recommendation");
    expect(agentCalls().filter((a) => a === "supervisor")).toHaveLength(1);
    expect(outcomes.recorded.size).toBe(0);
  });

  it.each(["supervisor", "recommendation"] as const)("fails the review when the %s fails", async (agent) => {
    const { runner, outcomes } = setup({ failing: { [agent]: "timeout" } });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).outcome).toMatchObject({ status: "failed", exitReason: "agent_failed" });
    expect(outcomes.recorded.size).toBe(0);
  });

  it("lets the supervisor stop a review", async () => {
    const { runner, agentCalls } = setup({ scripts: { supervisor: (r, answer) => (r.schemaName === "review_reports" ? { action: "stop_review", conflicts: [], unusableReports: ["risk"], reason: "The risk report does not address its task." } : answer) } });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).outcome).toMatchObject({ exitReason: "supervisor_stopped" });
    expect(agentCalls()).not.toContain("recommendation");
  });

  it("does not let the supervisor stop only because reports disagree", async () => {
    const stop = { action: "stop_review", conflicts: [{ description: "The reports disagree.", findingIds: [] }], unusableReports: [], reason: "Conflict" };
    const { runner, model } = setup({ scripts: { supervisor: (r, answer) => (r.schemaName === "review_reports" && !r.repair ? stop : answer) } });
    expect((await runner.start("r", sample("documents"), EXCEPTION)).status).toBe("awaiting_approval");
    expect(model.requests.find((r) => r.repair)?.repair?.problems[0]).toMatch(/unusableReports/);
  });

  it("rejects a supervisor that skips a specialist or jumps to the recommendation", async () => {
    for (const bad of [
      { action: "delegate_specialists", tasks: { document: { objective: "x", focusPoints: [] } }, reason: "x" },
      { action: "delegate_recommendation", conflicts: [], unusableReports: [], reason: "x" },
    ]) {
      const { runner, agentCalls } = setup({ scripts: { supervisor: () => bad } });
      expect((await runner.start("r", sample("clean"), EXCEPTION)).status).toBe("failed");
      expect(agentCalls()).toEqual(["supervisor", "supervisor"]);
    }
  });
});

describe("agent output", () => {
  it.each([
    ["malformed output", { nonsense: true }],
    ["an invented check id", citing(["MADE_UP"], [])],
    ["an invented field", citing([], ["documents.DOC-9.notes"])],
    ["no citation", citing([], [])],
  ])("gets one repair with the reason, then recovers: %s", async (_name, bad) => {
    const { model, runner, log } = setup({ scripts: { document: (r, answer) => (r.repair ? answer : bad) } });
    const { status, state } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(status).toBe("completed");
    expect(state.documentReport?.meta.attempts).toBe(2);
    expect(model.requests.filter((r) => r.agent === "document")[1]?.repair?.problems.length).toBeGreaterThan(0);
    expect(log.events.some((e) => e.type === "agent_retry" && e.actor === "document")).toBe(true);
  });

  it("becomes a typed failure when the repair is also invalid", async () => {
    const { runner } = setup({ scripts: { document: () => citing(["MADE_UP"], []) } });
    const { state } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(state.documentReport).toMatchObject({ status: "failed", error: { code: "invalid_output" } });
    expect(state.documentReport).not.toHaveProperty("findings");
  });

  it("must judge every borderline check", async () => {
    const { runner } = setup({ scripts: { identity: (_r, a) => ({ ...(a as object), judgements: [] }) } });
    expect((await runner.start("r", sample("name-variation"), EXCEPTION)).state.identityReport).toMatchObject({ status: "failed" });
  });

  it("fails when the recommendation cites an invented finding", async () => {
    const { runner } = setup({ scripts: { recommendation: (_r, a) => ({ ...(a as object), supportingFindingIds: ["document/INVENTED"] }) } });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).outcome).toMatchObject({ status: "failed", exitReason: "agent_failed" });
  });

  const failOnce = (error: Error) => {
    const context = setup();
    const generate = context.model.generate.bind(context.model);
    let failed = false;
    context.model.generate = async (request) => {
      if (request.agent !== "risk" || failed) return generate(request);
      failed = true;
      throw error;
    };
    return context.runner.start("r", sample("clean"), EXCEPTION);
  };

  it("uses the backup model after a temporary error", async () => {
    const { status, state } = await failOnce(new ModelCallError("rate_limited", "slow down", 1));
    expect(status).toBe("completed");
    expect(state.riskReport?.meta).toMatchObject({ attempts: 2, model: "mock-fallback" });
  });

  it("repairs on the same model when the answer was not JSON", async () => {
    const { status, state } = await failOnce(new ModelCallError("invalid_output", "not JSON"));
    expect(status).toBe("completed");
    expect(state.riskReport?.meta).toMatchObject({ attempts: 2, model: "mock" });
  });

  it("does not retry an error it does not recognise", async () => {
    const { state } = await failOnce(new Error("bug"));
    expect(state.riskReport).toMatchObject({ status: "failed", error: { code: "internal" }, meta: { attempts: 1 } });
  });
});

describe("step records", () => {
  it("keep the output of every step, in state and in the log", async () => {
    const { runner, log } = setup();
    const { state } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(state.steps?.map((s) => s.step).toSorted()).toEqual([...STEP_NAMES].toSorted());
    expect(state.steps?.every((s) => s.status === "completed" && s.output !== null)).toBe(true);
    expect(log.steps.map((s) => s.step).toSorted()).toEqual([...STEP_NAMES].toSorted());
  });

  it("keep each rejected answer with the reason, even when the step fails", async () => {
    const { runner } = setup({ scripts: { document: () => citing(["MADE_UP"], []) } });
    const { state } = await runner.start("r", sample("clean"), EXCEPTION);
    const step = state.steps?.find((s) => s.step === "document");
    expect(step).toMatchObject({ status: "failed", output: null, error: { code: "invalid_output" } });
    expect(step?.attempts.map((a) => [a.attempt, a.result])).toEqual([[1, "rejected"], [2, "rejected"]]);
    expect(step?.attempts[0]?.reasons[0]).toContain('unknown check id "MADE_UP"');
    expect(step?.attempts[0]?.rejectedAnswer).toContain("MADE_UP");
  });

  it("explain a broken answer in plain words", async () => {
    const { runner } = setup({ scripts: { document: () => ({ summary: "x", judgements: "none", uncertainties: [] }) } });
    const { state } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(state.steps?.find((s) => s.step === "document")?.attempts[0]?.reasons).toEqual([
      'The field "judgements" is not valid: Invalid input: expected array, received string.',
      'The required field "nextSteps" is missing.',
    ]);
  });

  it("stop the review when history cannot be written", async () => {
    const { model, outcomes, log } = setup();
    log.step = async () => { throw new Error("database down"); };
    const runner = new ReviewRunner({ model, log, outcomes, checkpointer: new MemorySaver(), screener: clearScreener });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).outcome).toMatchObject({ status: "failed", exitReason: "system_error" });
    expect(outcomes.recorded.size).toBe(0);
  });

  it("list repeated evidence once", async () => {
    const { runner } = setup({ scripts: { risk: (_r, a) => ({ ...(a as object), judgements: [{ code: "FUNDS_NOT_EXPLAINED", severity: "high", explanation: "x", checkIds: ["ACTIVITY_VS_INCOME", "POLITICALLY_EXPOSED"], fields: ["financial.annualIncome", "riskIndicators.politicallyExposed"] }] }) } });
    const report = (await runner.start("r", sample("risk"), EXCEPTION)).state.riskReport;
    const evidence = report?.status === "failed" ? [] : report?.findings.find((f) => f.code === "FUNDS_NOT_EXPLAINED")?.evidence;
    expect(evidence?.map((e) => e.field)).toEqual(["financial.expectedAnnualDeposits", "financial.annualIncome", "riskIndicators.politicallyExposed"]);
    expect(evidence?.at(-1)?.expected).toBe("false");
  });
});

describe("limits", () => {
  it("stays within the call limit when every agent needs its second attempt", async () => {
    const { runner, model } = setup({ scripts: Object.fromEntries(["supervisor", ...SPECIALISTS, "recommendation"].map((a) => [a, (r: { repair: unknown }, answer: unknown) => (r.repair ? answer : {})])) });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).status).toBe("completed");
    expect(model.requests).toHaveLength(MAX_MODEL_CALLS_PER_REVIEW);
  });

  it("ends a review that runs out of time, even if a model ignores cancellation", async () => {
    const hang: ModelClient = { mode: "mock", generate: () => new Promise(() => {}) };
    const { log, outcomes } = setup();
    const runner = new ReviewRunner({ model: hang, log, outcomes, checkpointer: new MemorySaver(), screener: clearScreener, reviewMs: 40 });
    expect((await runner.start("r", sample("clean"), EXCEPTION)).outcome).toMatchObject({ status: "failed", exitReason: "time_limit" });
  });
});

describe("autonomy and approval", () => {
  it.each([
    ["clean", EXCEPTION, "completed"],
    ["name-variation", EXCEPTION, "completed"],
    ["documents", EXCEPTION, "awaiting_approval"],
    ["risk", EXCEPTION, "awaiting_approval"],
    ["injection", EXCEPTION, "awaiting_approval"],
    ["clean", APPROVAL, "awaiting_approval"],
    ["risk", APPROVAL, "awaiting_approval"],
  ] as const)("%s in %s mode is %s", async (id, mode, expected) => {
    expect((await setup().runner.start("r", sample(id), mode)).status).toBe(expected);
  });

  it.each(["documents", "risk", "injection"])("still needs a person when the model wrongly approves the %s case", async (id) => {
    const allClear = (_r: unknown, a: unknown) => ({ ...(a as object), judgements: [], ...("riskLevel" in (a as object) ? { riskLevel: "low" } : {}) });
    const { runner, outcomes } = setup({ scripts: { recommendation: approveAnyway, document: allClear, identity: allClear, risk: allClear } });
    const result = await runner.start("r", sample(id), EXCEPTION);
    expect(result.state.recommendation?.decision).toBe("approve");
    expect(result.status).toBe("awaiting_approval");
    // The model said "low", but the coded facts set a floor.
    if (id === "risk") expect(result.state.riskReport).toMatchObject({ riskLevel: "high" });
    expect(outcomes.recorded.size).toBe(0);
  });

  it("reports a system fault, not success, when the outcome cannot be recorded", async () => {
    const { model, log } = setup();
    const outcomes = { record: async () => { throw new Error("disk full"); } };
    const runner = new ReviewRunner({ model, log, outcomes, checkpointer: new MemorySaver(), screener: clearScreener });
    const { outcome } = await runner.start("r", sample("clean"), EXCEPTION);
    expect(outcome).toMatchObject({ status: "failed", exitReason: "system_error", finalDecision: null });
    expect(log.events.at(-1)?.type).toBe("review_failed");
  });

  it("resumes after a restart without running any agent again, and acts once", async () => {
    const { runner, restarted, agentCalls, outcomes } = setup();
    await runner.start("r", sample("risk"), EXCEPTION);
    const before = agentCalls().length;
    const after = restarted();
    await expect(after.decide("r", { decision: "approve", comment: null, reviewer: "Reviewer" })).rejects.toThrow(/comment/);
    const result = await after.decide("r", { decision: "approve", comment: "Due diligence complete", reviewer: "Reviewer" });
    expect(result.outcome).toMatchObject({ exitReason: "human_approved", decidedBy: "human" });
    expect(agentCalls()).toHaveLength(before);
    expect(outcomes.recorded.size).toBe(1);
    await expect(after.decide("r", { decision: "reject", comment: "Changed my mind", reviewer: "Reviewer" })).rejects.toThrow(/not waiting/);
  });

  it("refuses a duplicate review id and a decision on an unknown review", async () => {
    const { runner } = setup();
    await runner.start("r", sample("clean"), APPROVAL);
    await expect(runner.start("r", sample("clean"), APPROVAL)).rejects.toThrow(/already exists/);
    await expect(runner.decide("none", { decision: "approve", comment: null, reviewer: "A" })).rejects.toThrow(/not waiting/);
  });
});
