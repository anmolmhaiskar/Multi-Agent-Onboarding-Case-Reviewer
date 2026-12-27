import type { AgentErrorCode, AgentReport, StepName, StepRecord } from "@onboarding/contracts";
import type { ReviewService } from "../services/review-service.ts";

type History = Awaited<ReturnType<ReviewService["history"]>>;

const STEP_LABEL: Record<StepName, string> = {
  coded_checks: "Coded checks", supervisor_briefing: "Supervisor, briefing the team", document: "Document Agent", identity: "Identity Agent", risk: "Risk Agent",
  supervisor_review: "Supervisor, reviewing the reports", recommendation: "Recommendation Agent", policy: "Policy",
};
const WHY: Record<AgentErrorCode, string> = {
  timeout: "The AI model took too long to answer.", rate_limited: "The AI provider was limiting requests.", unavailable: "The AI provider could not be reached.",
  auth: "The AI provider rejected the API key.", refused: "The AI model declined to answer.", invalid_output: "The AI answered, but its answer broke our rules.",
  time_limit: "The review ran out of time.", internal: "An unexpected problem occurred.",
};
const heading = (text: string) => ["", text, "-".repeat(text.length)];
const words = (text: string) => text.replaceAll("_", " ");
const reportsOf = ({ state }: History): AgentReport[] => [state.documentReport, state.identityReport, state.riskReport].filter((r) => r !== undefined);

/** One screen: who found what, the advice, and what happens next. */
export function renderShort(history: History): string[] {
  const { review, decision, steps } = history;
  const reports = reportsOf(history);
  const lines: string[] = [];

  if (reports.length > 0) {
    lines.push(...heading("Agents"));
    for (const r of reports) {
      const result = r.status === "completed" ? "OK" : r.status === "failed" ? "FAILED" : "NEEDS REVIEW";
      lines.push(`  ${STEP_LABEL[r.agent].padEnd(16)}${result}${"riskLevel" in r ? `, ${r.riskLevel} risk` : ""}`);
    }
    const serious = reports.flatMap((r) => (r.status === "failed" ? [] : r.findings)).filter((f) => f.severity !== "low");
    if (serious.length > 0) lines.push(...heading("What needs attention"), ...serious.map((f) => `  [${f.severity}] ${f.description}`));
  }
  if (review.recommendation) {
    lines.push(...heading(`AI recommendation: ${words(review.recommendation.decision)}`), `  ${review.recommendation.rationale}`, ...review.recommendation.nextSteps.map((s) => `  Next: ${s}`));
  }
  if (review.status === "failed") lines.push(...heading("What went wrong"), ...explainFailure(history, false));

  lines.push(...heading("Result"), `  ${resultLine(history)}`);
  if (decision?.comment) lines.push(`  Reviewer's comment: ${decision.comment}`);
  const retried = steps.filter((s) => s.attempts.length > 1 && s.status === "completed").length;
  if (retried > 0) lines.push(`  ${retried} step${retried === 1 ? "" : "s"} needed a second attempt.`);
  return lines;
}

/** The full record of every step. */
export function renderDetails(history: History): string[] {
  const lines: string[] = [...heading("Timeline"), ...history.events.map((e) => `  ${e.at.toISOString().slice(11, 19)}  ${e.message}`)];
  for (const step of history.steps) {
    lines.push(...heading(`${STEP_LABEL[step.step]}: ${step.status} in ${step.durationMs} ms${step.promptVersion ? ` (${step.promptVersion})` : ""}`));
    lines.push(...attemptLines(step, true));
    const report = reportsOf(history).find((r) => r.agent === step.step);
    if (report && report.status !== "failed") {
      lines.push(`  ${report.summary}`);
      for (const f of report.findings) lines.push(`  [${f.severity}] ${f.description}`, ...f.evidence.map((e) => `      ${e.field}: ${e.observed ?? "missing"}${e.expected === null ? "" : ` (expected ${e.expected})`}`));
      for (const u of report.uncertainties) lines.push(`  Open question: ${u.question}`);
    } else if (step.step === "coded_checks") {
      lines.push(...(history.state.checks ?? []).map((c) => `  ${c.status.padEnd(10)} ${c.summary}`));
    } else if (step.step === "supervisor_briefing") {
      for (const d of history.state.supervisorDecisions ?? []) if (d.action === "delegate_specialists") for (const [agent, task] of Object.entries(d.tasks)) lines.push(`  To ${agent}: ${task.objective}`, ...task.focusPoints.map((p) => `      ${p}`));
    } else if (step.step === "supervisor_review") {
      for (const d of history.state.supervisorDecisions ?? []) if (d.action !== "delegate_specialists") lines.push(`  ${words(d.action)}: ${d.reason}`, ...d.conflicts.map((c) => `  Conflict: ${c.description}`));
    } else if (step.step === "recommendation" && history.review.recommendation) {
      lines.push(`  Why not the others: ${history.review.recommendation.whyNotOthers}`, ...history.review.recommendation.limitations.map((l) => `  Limitation: ${l}`));
    } else if (step.step === "policy") {
      lines.push(...(history.review.policyOutcome?.firedRules ?? []).map((r) => `  ${r.rule}: ${r.reason}`));
    }
  }
  return lines;
}

function explainFailure({ steps, review }: History, details: boolean): string[] {
  const failed = steps.filter((s) => s.status === "failed");
  const message = review.outcome?.status === "failed" ? review.outcome.message : "The reason was not recorded.";
  if (failed.length === 0) return [`  ${message}`];
  return failed.flatMap((s) => [`  ${STEP_LABEL[s.step]}: ${s.error ? WHY[s.error.code] : message}`, ...attemptLines(s, details)]);
}

function attemptLines(step: StepRecord, details: boolean): string[] {
  if (step.attempts.length === 1 && step.attempts[0]?.result === "accepted") return [];
  return step.attempts.flatMap((a) => [
    `    Attempt ${a.attempt}${a.model ? ` (${a.model})` : ""}: ${a.result}${a.reasons.length ? `. ${a.reasons.join(" ")}` : ""}`,
    ...(details && a.rejectedAnswer ? [`      The rejected answer: ${a.rejectedAnswer}`] : []),
  ]);
}

function resultLine({ review, decision }: History): string {
  switch (review.status) {
    case "awaiting_approval": return `A person must decide before ${review.approvalExpiresAt?.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`;
    case "completed": return review.outcome?.decidedBy === "human" ? `${review.outcome.finalDecision} by ${decision?.reviewer ?? "a person"}.` : "Approved automatically. Every policy condition was met.";
    case "failed": return "The review failed. No decision was made and no action was taken.";
    case "expired": return "Nobody decided in time, so the review expired. No action was taken.";
    default: return "The review is still running.";
  }
}
