import { HumanDecisionSchema, type ReviewOutcome, type SpecialistName, type StepName, type StepRecord, type ValidatedReports } from "@onboarding/contracts";
import { Command, Send, interrupt } from "@langchain/langgraph";
import type { OutcomeRecorder } from "../actions/record-outcome.ts";
import { documentSlice, identitySlice, riskSlice, type DocumentSlice, type IdentitySlice, type RiskSlice } from "../agents/case-slices.ts";
import { documentAgent } from "../agents/document/agent.ts";
import { runDocumentChecks } from "../agents/document/checks.ts";
import { identityAgent } from "../agents/identity/agent.ts";
import { runIdentityChecks } from "../agents/identity/checks.ts";
import { recommendationAgent, type RecommendationInput } from "../agents/recommendation/agent.ts";
import { riskAgent } from "../agents/risk/agent.ts";
import { atLeastCodedRisk, runRiskChecks, watchlistCheck } from "../agents/risk/checks.ts";
import { runAgent, traceEvent, type RunContext } from "../agents/run-agent.ts";
import { buildReport, failedReport, type SpecialistInput } from "../agents/specialist.ts";
import { caseOverview, supervisorDelegates, supervisorReviews } from "../agents/supervisor/agent.ts";
import type { NameScreener } from "../screening/name-screener.ts";
import { authorise, evaluatePolicy } from "./policy/decision.ts";
import { EXECUTION_LIMITS } from "./policy/execution.ts";
import { gateReports } from "./policy/handoff.ts";
import type { ReviewStateUpdate, ReviewStateValue } from "./state.ts";

export interface ReviewDeps extends RunContext {
  outcomes: OutcomeRecorder;
  screener: NameScreener;
}

export function createNodes(deps: ReviewDeps) {
  const trace = (...args: Parameters<typeof traceEvent> extends [unknown, ...infer Rest] ? Rest : never) => traceEvent(deps, ...args);

  /** Records a step that runs plain code, so the history has no gaps. */
  async function codeStep(step: StepName, started: number, output: unknown): Promise<StepRecord> {
    const durationMs = Math.round(performance.now() - started);
    const record: StepRecord = { step, status: "completed", promptVersion: null, startedAt: new Date(Date.now() - durationMs).toISOString(), durationMs, attempts: [], output, error: null };
    await deps.log.step(deps.reviewId, record);
    return record;
  }

  async function initialize({ caseData }: ReviewStateValue): Promise<ReviewStateUpdate> {
    const started = performance.now();
    const { fullName } = caseData.customer;
    const checks = [
      ...runDocumentChecks(documentSlice(caseData)),
      ...runIdentityChecks(identitySlice(caseData)),
      ...runRiskChecks(riskSlice(caseData)),
      watchlistCheck(fullName, await deps.screener.screen(fullName, deps.signal)),
    ];
    const open = checks.filter((c) => c.status !== "pass").length;
    await trace("checks_completed", "workflow", `Ran ${checks.length} coded checks. ${open === 0 ? "All passed." : `${open} need attention.`}`);
    return { checks, steps: [await codeStep("coded_checks", started, checks)] };
  }

  /** Turn 1 briefs the specialists. Turn 2 reads their reports and hands over or stops. */
  async function supervisor(state: ReviewStateValue): Promise<Command> {
    const turn = state.supervisorTurns + 1;
    if (turn > EXECUTION_LIMITS.supervisorTurns)
      return new Command({ goto: "fail_review", update: { errors: [{ source: "supervisor", code: "turn_limit", message: "The supervisor reached its turn limit." }] } });
    return turn === 1 ? briefTeam(state) : reviewReports(state);
  }

  async function briefTeam({ caseData, checks = [] }: ReviewStateValue): Promise<Command> {
    const run = await runAgent(supervisorDelegates, { overview: caseOverview(caseData), checks }, deps);
    if (!run.ok) return new Command({ goto: "fail_review", update: { supervisorTurns: 1, steps: [run.record], errors: [{ source: "supervisor", ...run.error }] } });

    const { tasks } = run.output;
    const own = (agent: SpecialistName) => checks.filter((c) => c.agent === agent);
    for (const agent of ["document", "identity", "risk"] as const) await trace("delegated", "supervisor", `Supervisor to ${agent} agent: ${tasks[agent].objective}`);
    return new Command({
      update: { supervisorTurns: 1, supervisorDecisions: [run.output], steps: [run.record] },
      goto: [
        new Send("document_agent", { task: tasks.document, checks: own("document"), caseSlice: documentSlice(caseData) } satisfies SpecialistInput<DocumentSlice>),
        new Send("identity_agent", { task: tasks.identity, checks: own("identity"), caseSlice: identitySlice(caseData) } satisfies SpecialistInput<IdentitySlice>),
        new Send("risk_agent", { task: tasks.risk, checks: own("risk"), caseSlice: riskSlice(caseData) } satisfies SpecialistInput<RiskSlice>),
      ],
    });
  }

  async function reviewReports(state: ReviewStateValue): Promise<Command> {
    // Code applies the failure rule before the model is asked, so a model cannot argue past it.
    const gate = gateReports(state);
    if (!gate.ok) return new Command({ goto: "fail_review", update: { supervisorTurns: 2, errors: gate.errors } });

    const run = await runAgent(supervisorReviews, gate.reports, deps);
    if (!run.ok) return new Command({ goto: "fail_review", update: { supervisorTurns: 2, steps: [run.record], errors: [{ source: "supervisor", ...run.error }] } });

    const update = { supervisorTurns: 2, supervisorDecisions: [run.output], steps: [run.record] };
    if (run.output.action === "stop_review")
      return new Command({ goto: "fail_review", update: { ...update, errors: [{ source: "supervisor", code: "stopped", message: run.output.reason }] } });

    await trace("delegated", "supervisor", `Supervisor to recommendation agent: ${run.output.reason}`);
    return new Command({ update, goto: new Send("recommendation_agent", { reports: gate.reports, conflicts: run.output.conflicts } satisfies RecommendationInput) });
  }

  async function document(input: SpecialistInput<DocumentSlice>): Promise<ReviewStateUpdate> {
    const run = await runAgent(documentAgent, input, deps);
    return { steps: [run.record], documentReport: run.ok ? buildReport("document", input, run.output, run.meta) : failedReport("document", input.checks, run.error, run.meta) };
  }

  async function identity(input: SpecialistInput<IdentitySlice>): Promise<ReviewStateUpdate> {
    const run = await runAgent(identityAgent, input, deps);
    return { steps: [run.record], identityReport: run.ok ? buildReport("identity", input, run.output, run.meta) : failedReport("identity", input.checks, run.error, run.meta) };
  }

  async function risk(input: SpecialistInput<RiskSlice>): Promise<ReviewStateUpdate> {
    const run = await runAgent(riskAgent, input, deps);
    if (!run.ok) return { steps: [run.record], riskReport: failedReport("risk", input.checks, run.error, run.meta) };
    const { riskLevel, riskReasons } = run.output;
    return { steps: [run.record], riskReport: { ...buildReport("risk", input, run.output, run.meta), riskLevel: atLeastCodedRisk(riskLevel, input.checks), riskReasons } };
  }

  async function recommendation(input: RecommendationInput): Promise<Command> {
    const run = await runAgent(recommendationAgent, input, deps);
    return run.ok
      ? new Command({ goto: "policy_evaluation", update: { recommendation: run.output, steps: [run.record] } })
      : new Command({ goto: "fail_review", update: { steps: [run.record], errors: [{ source: "recommendation", ...run.error }] } });
  }

  async function policy(state: ReviewStateValue): Promise<Command> {
    const started = performance.now();
    const { reports, recommendation } = requireReviewed(state);
    const policyOutcome = evaluatePolicy({ mode: state.mode, caseData: state.caseData, reports, recommendation });
    const record = await codeStep("policy", started, policyOutcome);
    await trace("policy_evaluated", "policy", policyOutcome.requiresHuman ? `A person must decide. ${policyOutcome.firedRules[0]?.reason ?? ""}` : "Every condition for automatic approval was met.");
    if (policyOutcome.requiresHuman) await trace("approval_requested", "workflow", "Waiting for a person to decide.");
    return new Command({ goto: policyOutcome.requiresHuman ? "human_approval" : "finalize", update: { policyOutcome, steps: [record] } });
  }

  /** Only pauses. LangGraph runs this node again from the top on resume, so it must have no other effect. */
  function humanApproval(): ReviewStateUpdate {
    return { humanDecision: HumanDecisionSchema.parse(interrupt("human_decision")) };
  }

  async function finalize({ reviewId, policyOutcome, humanDecision }: ReviewStateValue): Promise<ReviewStateUpdate> {
    const outcome = authorise(policyOutcome, humanDecision);
    await deps.outcomes.record(reviewId, outcome);
    await trace("review_completed", outcome.decidedBy, `Review completed: ${outcome.finalDecision}${outcome.decidedBy === "policy" ? " automatically" : " by a person"}.`);
    return { outcome };
  }

  async function failReview({ errors }: ReviewStateValue): Promise<ReviewStateUpdate> {
    const exitReason = errors.some((e) => e.code === "time_limit") ? "time_limit" : errors.some((e) => e.code === "stopped") ? "supervisor_stopped" : "agent_failed";
    const message = errors.map((e) => `${e.source}: ${e.message}`).join(" ");
    await trace("review_failed", "workflow", `Review failed, and no decision was made. ${message}`);
    return { outcome: { status: "failed", exitReason, decidedBy: null, finalDecision: null, message } satisfies ReviewOutcome };
  }

  return { initialize, supervisor, document, identity, risk, recommendation, policy, humanApproval, finalize, failReview };
}

function requireReviewed(state: ReviewStateValue): { reports: ValidatedReports; recommendation: NonNullable<ReviewStateValue["recommendation"]> } {
  const gate = gateReports(state);
  if (!gate.ok || !state.recommendation) throw new Error("Policy ran without three valid reports and a recommendation.");
  return { reports: gate.reports, recommendation: state.recommendation };
}
