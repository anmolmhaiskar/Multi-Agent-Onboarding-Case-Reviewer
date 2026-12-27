import type {
  AgentErrorCode, AgentName, CheckResult, DelegateSpecialists, DocumentAssessment, IdentityAssessment, PolicyOutcome, Recommendation, ReviewDetail, ReviewReports, ReviewStatus,
  RiskAssessment, SpecialistName, StepName, StepRecord, StreamMessage,
} from "@onboarding/contracts";
import type { IconName } from "../../components/ui.tsx";

/** Everything the review page shows is worked out here from saved data. There is no made-up progress. */

export const isFinished = (status: ReviewStatus) => status === "completed" || status === "failed" || status === "expired";

/** Adds one live message. Receiving the same message twice changes nothing. */
export function applyMessage(review: ReviewDetail | undefined, message: StreamMessage): ReviewDetail | undefined {
  if (message.kind === "snapshot") return message.review;
  if (!review) return review;
  if (message.kind === "event") return review.events.some((e) => e.id === message.event.id) ? review : { ...review, events: [...review.events, message.event] };
  return { ...review, steps: [...review.steps.filter((s) => s.step !== message.step.step), message.step] };
}

interface StepOutputs {
  coded_checks: CheckResult[];
  supervisor_briefing: DelegateSpecialists;
  document: DocumentAssessment;
  identity: IdentityAssessment;
  risk: RiskAssessment;
  supervisor_review: ReviewReports;
  recommendation: Recommendation;
  policy: PolicyOutcome;
}

export const stepOf = (review: ReviewDetail, step: StepName): StepRecord | undefined => review.steps.find((s) => s.step === step);
/** The server checked this output against the schema of its step before saving it, so the type can be trusted here. */
export const outputOf = <S extends StepName>(review: ReviewDetail, step: S): StepOutputs[S] | null => (stepOf(review, step)?.output as StepOutputs[S] | null | undefined) ?? null;

export interface StageInfo {
  step: StepName;
  /** `null` for steps that are plain code. */
  agent: AgentName | null;
  title: string;
  goal: string;
  icon: IconName;
  color: string;
}

export const STAGES: readonly StageInfo[] = [
  { step: "coded_checks", agent: null, title: "Coded checks", goal: "Plain code compares names, dates, documents and amounts before any AI is used.", icon: "code", color: "bg-slate-600" },
  { step: "supervisor_briefing", agent: "supervisor", title: "Supervisor: briefing", goal: "Gives each specialist a task, based on what the checks found.", icon: "supervisor", color: "bg-violet" },
  { step: "document", agent: "document", title: "Document Agent", goal: "Decides whether the documents are complete and usable.", icon: "document", color: "bg-[#2f6fd0]" },
  { step: "identity", agent: "identity", title: "Identity Agent", goal: "Decides whether all sources describe the same person.", icon: "identity", color: "bg-[#b0307f]" },
  { step: "risk", agent: "risk", title: "Risk Agent", goal: "Explains the risk signals and sets a risk level.", icon: "risk", color: "bg-[#b9480f]" },
  { step: "supervisor_review", agent: "supervisor", title: "Supervisor: hand-over", goal: "Checks that the reports can be used, and points out conflicts.", icon: "supervisor", color: "bg-violet" },
  { step: "recommendation", agent: "recommendation", title: "Recommendation Agent", goal: "Weighs the three reports and suggests an outcome. It cannot carry it out.", icon: "recommendation", color: "bg-teal" },
  { step: "policy", agent: null, title: "Policy", goal: "Fixed rules decide whether a person must make the decision.", icon: "policy", color: "bg-slate-600" },
];

export type StageStatus = "waiting" | "running" | "retrying" | "done" | "failed" | "not_run";

export function stageStatus(review: ReviewDetail, { step, agent }: StageInfo): StageStatus {
  const record = stepOf(review, step);
  if (record) return record.status === "completed" ? "done" : "failed";
  const own = review.events.filter((e) => e.actor === agent);
  const started =
    step === "coded_checks" ? review.events.length > 0
    : step === "policy" ? stepOf(review, "recommendation")?.status === "completed"
    // The supervisor works twice, so its second start belongs to the hand-over.
    : own.filter((e) => e.type === "agent_started").length >= (step === "supervisor_review" ? 2 : 1);
  if (isFinished(review.status)) return started ? "failed" : "not_run";
  if (!started) return "waiting";
  return own.findLast((e) => e.type === "agent_started" || e.type === "agent_retry")?.type === "agent_retry" ? "retrying" : "running";
}

/** The most useful step to show when the user has not chosen one. */
export function defaultStage(review: ReviewDetail): StepName {
  const find = (...wanted: StageStatus[]) => STAGES.findLast((s) => wanted.includes(stageStatus(review, s)))?.step;
  // The policy reasons are already shown next to the decision, so the last agent result is more useful.
  const lastResult = STAGES.findLast((s) => s.step !== "policy" && stageStatus(review, s) === "done")?.step;
  if (!isFinished(review.status)) return find("running", "retrying") ?? lastResult ?? "coded_checks";
  return find("failed") ?? lastResult ?? "coded_checks";
}

export interface AgentMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  at: string;
}

const SPECIALISTS: readonly { step: SpecialistName; name: string }[] = [{ step: "document", name: "Document" }, { step: "identity", name: "Identity" }, { step: "risk", name: "Risk" }];

/** The typed hand-offs between agents, in time order. */
export function agentMessages(review: ReviewDetail): AgentMessage[] {
  const messages: AgentMessage[] = [];
  const add = (step: StepName, id: string, from: string, to: string, text: string) => {
    const record = stepOf(review, step);
    if (record) messages.push({ id, from, to, text, at: new Date(Date.parse(record.startedAt) + record.durationMs).toISOString() });
  };
  const briefing = outputOf(review, "supervisor_briefing");
  for (const { step, name } of SPECIALISTS) {
    if (briefing) add("supervisor_briefing", `task-${step}`, "Supervisor", name, briefing.tasks[step].objective);
    const report = outputOf(review, step);
    if (report) add(step, `report-${step}`, name, "Supervisor", report.summary);
    else if (stepOf(review, step)?.error) add(step, `report-${step}`, name, "Supervisor", "I could not complete my task.");
  }
  const handover = outputOf(review, "supervisor_review");
  if (handover) add("supervisor_review", "handover", "Supervisor", handover.action === "stop_review" ? "Workflow" : "Recommendation", handover.reason);
  const advice = outputOf(review, "recommendation");
  if (advice) add("recommendation", "advice", "Recommendation", "Policy", advice.rationale);
  return messages.sort((a, b) => a.at.localeCompare(b.at));
}

/** Turns an id such as "risk/SANCTIONS" or "risk/FUNDS_NOT_EXPLAINED#1" into its sentence. */
export function describeFinding(review: ReviewDetail, id: string): string {
  const slash = id.indexOf("/");
  const agent = id.slice(0, slash) as SpecialistName;
  const rest = id.slice(slash + 1);
  const check = outputOf(review, "coded_checks")?.find((c) => c.agent === agent && c.id === rest);
  if (check) return check.summary;
  const position = /#(\d+)$/.exec(rest)?.[1];
  const judgement = position && SPECIALISTS.some((s) => s.step === agent) ? outputOf(review, agent)?.judgements[Number(position) - 1] : undefined;
  return judgement?.explanation ?? id;
}

/** Working time of the agents. Waiting for a person is not counted. */
export function workingTime(review: ReviewDetail): { from: number; to: number | null } | null {
  const first = review.events[0];
  if (!first) return null;
  const end = review.events.find((e) => e.type === "approval_requested") ?? (isFinished(review.status) ? review.events.at(-1) : undefined);
  return { from: Date.parse(first.at), to: end ? Date.parse(end.at) : null };
}

/** Plain reasons. The original error text can name the AI model or provider, so the screen never shows it. */
export const FAILURE_TEXT: Record<AgentErrorCode, string> = {
  timeout: "The AI took too long to answer.",
  rate_limited: "The AI service was too busy.",
  unavailable: "The AI service could not be reached.",
  auth: "The AI service refused the connection. Ask an administrator to check the settings.",
  refused: "The AI declined to answer.",
  invalid_output: "The AI gave answers that did not pass our checks.",
  time_limit: "The time limit was reached.",
  internal: "Something went wrong inside the application.",
};

export function failureReason(review: ReviewDetail): string {
  const failed = STAGES.flatMap((stage) => {
    const error = stepOf(review, stage.step)?.error;
    return error ? [`${stage.title}: ${FAILURE_TEXT[error.code]}`] : [];
  });
  if (failed.length > 0) return failed.join(" ");
  if (review.outcome?.status !== "failed") return "";
  return review.outcome.exitReason === "time_limit" ? FAILURE_TEXT.time_limit : review.outcome.message;
}

/** The same rule the server applies. It is repeated here only to guide the user before sending. */
export const commentNeeded = (decision: "approve" | "reject" | "return", recommendation: Recommendation | null) => decision === "return" || decision !== recommendation?.decision;
