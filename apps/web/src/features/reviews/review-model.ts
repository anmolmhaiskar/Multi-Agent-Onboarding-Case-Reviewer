import type {
  AgentErrorCode, AgentName, CheckResult, DelegateSpecialists, DocumentAssessment, IdentityAssessment, PolicyOutcome, Recommendation, ReviewDetail, ReviewReports, ReviewStatus,
  RiskAssessment, Severity, SpecialistName, StepName, StepRecord, StreamMessage,
} from "@onboarding/contracts";
import { inPlainWords } from "./plain-language.ts";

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
const readable = new WeakMap<StepRecord, unknown>();
/**
 * The result of a step, in plain words. A saved step never changes, so each one is rewritten only once.
 * The server checked it against the schema of its step before saving it, so the type can be trusted here.
 */
export function outputOf<S extends StepName>(review: ReviewDetail, step: S): StepOutputs[S] | null {
  const record = stepOf(review, step);
  if (!record?.output) return null;
  if (!readable.has(record)) readable.set(record, inPlainWords(record.output, review.caseSnapshot.documents));
  return readable.get(record) as StepOutputs[S];
}

export interface StageInfo {
  step: StepName;
  /** `null` for steps that are plain code. */
  agent: AgentName | null;
  /** Said in words a reviewer uses. The names of the agents mean nothing to them. */
  title: string;
  about: string;
}

export const STAGES: readonly StageInfo[] = [
  { step: "coded_checks", agent: null, title: "Basic facts", about: "Names, dates, documents and amounts are compared automatically, without AI." },
  { step: "supervisor_briefing", agent: "supervisor", title: "Review plan", about: "The AI decides what to look at closely in this case." },
  { step: "document", agent: "document", title: "Document check", about: "Are all documents there, in date and readable?" },
  { step: "identity", agent: "identity", title: "Identity check", about: "Do all details belong to the same person?" },
  { step: "risk", agent: "risk", title: "Risk check", about: "Are there warning signs, such as sanctions or unusual money?" },
  { step: "supervisor_review", agent: "supervisor", title: "Comparison of results", about: "Do the three checks agree with each other?" },
  { step: "recommendation", agent: "recommendation", title: "AI recommendation", about: "The AI weighs all results and suggests an outcome." },
  { step: "policy", agent: null, title: "Approval rules", about: "Fixed rules decide whether a person must make the decision. No AI is used." },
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

/** What the reviewer sees at the start of a row: a tick, a cross, a warning, or progress. */
export type Mark = "ok" | "problem" | "attention" | Exclude<StageStatus, "done">;

const SERIOUS = new Set<Severity>(["high", "critical"]);

/** What is still open after one of the three checks, most important first. */
function openPoints(review: ReviewDetail, agent: SpecialistName): { problems: string[]; doubts: string[] } {
  const checks = checksOf(review, agent);
  const report = outputOf(review, agent);
  const judged = (report?.judgements ?? []).filter((j) => j.severity !== "low");
  return {
    problems: [...checks.filter((c) => c.status === "fail").map((c) => c.summary), ...judged.filter((j) => SERIOUS.has(j.severity)).map((j) => j.explanation)],
    doubts: [
      ...checks.filter((c) => c.status === "unknown").map((c) => c.summary), ...judged.filter((j) => !SERIOUS.has(j.severity)).map((j) => j.explanation),
      ...(report?.uncertainties ?? []).filter((u) => u.material).map((u) => u.question),
    ],
  };
}

export const checksOf = (review: ReviewDetail, agent: SpecialistName) => outputOf(review, "coded_checks")?.filter((c) => c.agent === agent) ?? [];

/** The mark and one plain sentence for a row, so the list is useful without opening anything. */
export function stageResult(review: ReviewDetail, stage: StageInfo): { mark: Mark; line: string } {
  const status = stageStatus(review, stage);
  if (status !== "done") {
    const error = stepOf(review, stage.step)?.error;
    return { mark: status, line: status === "failed" ? (error ? FAILURE_TEXT[error.code] : "This was interrupted.") : status === "not_run" ? "Not done, because the review stopped earlier." : stage.about };
  }
  switch (stage.step) {
    case "document": case "identity": case "risk": {
      const { problems, doubts } = openPoints(review, stage.step);
      const [first, ...others] = [...problems, ...doubts];
      if (first) return { mark: problems.length > 0 ? "problem" : "attention", line: others.length > 0 ? `${first} And ${others.length} more.` : first };
      const level = stage.step === "risk" ? outputOf(review, "risk")?.riskLevel : "low";
      if (level !== "low") return { mark: "attention", line: `The AI set the risk level to ${level}.` };
      const count = checksOf(review, stage.step).length;
      return { mark: "ok", line: `${count === 1 ? "1 point" : `${count} points`} checked. No problem found.` };
    }
    case "coded_checks": return { mark: "ok", line: `${outputOf(review, "coded_checks")?.length ?? 0} facts compared.` };
    case "supervisor_briefing": return { mark: "ok", line: "The points to look at were chosen." };
    case "supervisor_review": {
      const conflicts = outputOf(review, "supervisor_review")?.conflicts.length ?? 0;
      return conflicts > 0 ? { mark: "attention", line: conflicts === 1 ? "Two results do not agree." : `${conflicts} results do not agree.` } : { mark: "ok", line: "The results do not contradict each other." };
    }
    case "recommendation": {
      const decision = outputOf(review, "recommendation")?.decision;
      return decision === "approve" ? { mark: "ok", line: "The AI suggests approval." }
        : decision === "reject" ? { mark: "problem", line: "The AI suggests rejection." } : { mark: "attention", line: "The AI suggests that a person decides." };
    }
    case "policy": return outputOf(review, "policy")?.requiresHuman ? { mark: "attention", line: "A person must decide." } : { mark: "ok", line: "Automatic approval is allowed." };
  }
}

/** Everything the review found about one document, so it can be read next to the original. */
export function documentPoints(review: ReviewDetail, documentId: string): { checks: CheckResult[]; remarks: string[] } {
  const prefix = `documents.${documentId}.`;
  const checks = (outputOf(review, "coded_checks") ?? []).filter((c) => c.evidence.some((e) => e.field.startsWith(prefix)));
  const ids = new Set(checks.map((c) => c.id));
  const remarks = SPECIALISTS.flatMap((agent): readonly { explanation: string; fields: string[]; checkIds: string[] }[] => outputOf(review, agent)?.judgements ?? [])
    .filter((j) => j.fields.some((f) => f.startsWith(prefix)) || j.checkIds.some((id) => ids.has(id))).map((j) => j.explanation);
  return { checks, remarks: [...new Set(remarks)] };
}

const SPECIALISTS: readonly SpecialistName[] = ["document", "identity", "risk"];

/** Turns an id such as "risk/SANCTIONS" or "risk/FUNDS_NOT_EXPLAINED#1" into its sentence. */
export function describeFinding(review: ReviewDetail, id: string): string {
  const slash = id.indexOf("/");
  const agent = id.slice(0, slash) as SpecialistName;
  const rest = id.slice(slash + 1);
  const check = outputOf(review, "coded_checks")?.find((c) => c.agent === agent && c.id === rest);
  if (check) return check.summary;
  const position = /#(\d+)$/.exec(rest)?.[1];
  const judgement = position && SPECIALISTS.includes(agent) ? outputOf(review, agent)?.judgements[Number(position) - 1] : undefined;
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
