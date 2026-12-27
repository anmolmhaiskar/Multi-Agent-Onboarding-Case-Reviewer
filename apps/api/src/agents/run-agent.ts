import type { AgentErrorCode, AgentError, AgentMeta, AgentName, Attempt, StepName, StepRecord, TraceEvent } from "@onboarding/contracts";
import type { ZodError, ZodType } from "zod";
import type { ReviewLog } from "../events/review-log.ts";
import { ModelCallError, type ModelClient, type ModelRequest, type ModelResponse } from "../llm/model-client.ts";
import { traced } from "../observability/tracing.ts";
import { EXECUTION_LIMITS, nextStep } from "../orchestration/policy/execution.ts";

/** What an agent is: a goal (prompt), a typed input, a typed output and rules its answer must satisfy. */
export interface AgentDefinition<Input, Output> {
  readonly name: AgentName;
  readonly step: StepName;
  readonly label: string;
  readonly promptVersion: string;
  readonly tier: "fast" | "strong";
  readonly system: string;
  readonly schemaName: string;
  readonly schema: ZodType<Output>;
  render(input: Input): string;
  /** Hand-off rules a schema cannot express, such as "cites only real findings". */
  problems(output: Output, input: Input): string[];
}

export interface RunContext {
  reviewId: string;
  model: ModelClient;
  log: ReviewLog;
  /** Aborts when the whole review runs out of time. */
  signal: AbortSignal;
}

export type AgentRun<Output> =
  | { ok: true; output: Output; meta: AgentMeta; record: StepRecord }
  | { ok: false; error: AgentError; meta: AgentMeta; record: StepRecord };

export async function traceEvent(ctx: Pick<RunContext, "reviewId" | "log">, type: TraceEvent["type"], actor: TraceEvent["actor"], message: string, durationMs: number | null = null): Promise<void> {
  await ctx.log.event({ reviewId: ctx.reviewId, at: new Date().toISOString(), type, actor, message, durationMs });
}

const REASON: Record<AgentErrorCode, string> = {
  timeout: "took too long to answer",
  rate_limited: "was told to slow down by the AI provider",
  unavailable: "could not reach the AI provider",
  auth: "could not sign in to the AI provider",
  refused: "got no answer because the model declined",
  invalid_output: "gave an answer that failed our checks",
  time_limit: "ran out of time for this review",
  internal: "hit an unexpected problem",
};

/** Sent to the model for its repair and shown to reviewers, so it must make sense to both. */
function contractProblems(error: ZodError): string[] {
  return error.issues.slice(0, 10).map((issue) => {
    const field = issue.path.join(".") || "answer";
    return issue.code === "invalid_type" && issue.message.endsWith("received undefined") ? `The required field "${field}" is missing.` : `The field "${field}" is not valid: ${issue.message}.`;
  });
}

const rejection = (problems: readonly string[]) => new ModelCallError("invalid_output", `The answer was rejected: ${problems.join(" ")}`);

const MAX_REJECTED_ANSWER = 4_000;

/** Runs any agent under the global execution policy. An agent failure is a typed result, never an exception. */
export function runAgent<Input, Output>(agent: AgentDefinition<Input, Output>, input: Input, ctx: RunContext): Promise<AgentRun<Output>> {
  return traced(
    { name: agent.label, inputs: { input }, metadata: { review_id: ctx.reviewId, agent: agent.name, step: agent.step, prompt_version: agent.promptVersion }, tags: ["agent"] },
    () => runAttempts(agent, input, ctx),
    (run) => (run.ok ? null : new ModelCallError(run.error.code, `${run.error.code}: ${run.error.message}`)),
  );
}

async function runAttempts<Input, Output>(agent: AgentDefinition<Input, Output>, input: Input, ctx: RunContext): Promise<AgentRun<Output>> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const meta: AgentMeta = { model: "none", promptVersion: agent.promptVersion, attempts: 0, inputTokens: 0, outputTokens: 0, durationMs: 0 };
  const startedAt = new Date().toISOString();
  const attempts: Attempt[] = [];
  let useFallback = false;
  let repair: { previousOutput: string; problems: readonly string[] } | null = null;

  const saveStep = async (result: Pick<StepRecord, "status" | "output" | "error">): Promise<StepRecord> => {
    const record: StepRecord = { step: agent.step, promptVersion: agent.promptVersion, startedAt, durationMs: meta.durationMs, attempts, ...result };
    await ctx.log.step(ctx.reviewId, record);
    return record;
  };

  await traceEvent(ctx, "agent_started", agent.name, `${agent.label} started.`);

  for (;;) {
    meta.attempts += 1;
    const attemptStarted = performance.now();
    const usage = { model: null as string | null, inputTokens: 0, outputTokens: 0 };
    const logAttempt = (rest: Pick<Attempt, "result" | "errorCode" | "reasons" | "rejectedAnswer">) =>
      attempts.push({ attempt: meta.attempts, ...usage, ...rest, durationMs: Math.round(performance.now() - attemptStarted) });
    let failure: ModelCallError | null = null;
    let rejected: { previousOutput: string; problems: string[] } | null = null;
    let accepted: { output: Output } | null = null;
    try {
      const timeLeft = EXECUTION_LIMITS.agentRunMs - elapsed();
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.max(1, Math.min(EXECUTION_LIMITS.modelCallMs, timeLeft)))]);
      const user = agent.render(input);
      const request: Pick<ModelRequest, "useFallback" | "repair"> = { useFallback, repair };
      const answer: ModelResponse & { accepted: { output: Output } | null; problems: string[] } = await traced(
        { name: `Attempt ${meta.attempts}`, inputs: { system: agent.system, user, ...request }, metadata: { review_id: ctx.reviewId, agent: agent.name, attempt: meta.attempts } },
        async () => {
          const response: ModelResponse = await abortable(
            ctx.model.generate({ agent: agent.name, schemaName: agent.schemaName, schema: agent.schema, system: agent.system, user, input, tier: agent.tier, ...request, signal }),
            signal,
          );
          const parsed = agent.schema.safeParse(response.output);
          const problems = parsed.success ? agent.problems(parsed.data, input) : contractProblems(parsed.error);
          return { ...response, accepted: parsed.success && problems.length === 0 ? { output: parsed.data } : null, problems };
        },
        ({ problems }) => (problems.length > 0 ? rejection(problems) : null),
      );
      meta.model = answer.model;
      usage.model = answer.model;
      usage.inputTokens = answer.inputTokens;
      usage.outputTokens = answer.outputTokens;
      meta.inputTokens += answer.inputTokens;
      meta.outputTokens += answer.outputTokens;

      if (answer.accepted) {
        accepted = answer.accepted;
      } else {
        rejected = { previousOutput: JSON.stringify(answer.output) ?? "", problems: answer.problems };
        failure = rejection(answer.problems);
      }
    } catch (error) {
      failure = ctx.signal.aborted
        ? new ModelCallError("time_limit", "The review reached its time limit.")
        : error instanceof ModelCallError ? error : new ModelCallError("internal", "The agent hit an unexpected problem.");
    }

    if (accepted) {
      logAttempt({ result: "accepted", errorCode: null, reasons: [], rejectedAnswer: null });
      meta.durationMs = elapsed();
      const record = await saveStep({ status: "completed", output: accepted.output, error: null });
      await traceEvent(ctx, "agent_completed", agent.name, `${agent.label} finished.`, meta.durationMs);
      return { ok: true, output: accepted.output, meta, record };
    }
    failure ??= new ModelCallError("internal", "The agent hit an unexpected problem.");
    logAttempt({
      result: rejected ? "rejected" : "error", errorCode: failure.code, reasons: rejected?.problems ?? [failure.message],
      rejectedAnswer: rejected?.previousOutput.slice(0, MAX_REJECTED_ANSWER) ?? null,
    });

    const step = nextStep({
      error: failure.code, attempt: meta.attempts, remainingMs: EXECUTION_LIMITS.agentRunMs - elapsed(),
      retryAfterMs: failure.retryAfterMs, jitter: Math.random(),
    });
    if (step.action === "stop") {
      meta.durationMs = elapsed();
      const error: AgentError = { code: failure.code, message: failure.message };
      const record = await saveStep({ status: "failed", output: null, error });
      await traceEvent(ctx, "agent_failed", agent.name, `${agent.label} ${REASON[failure.code]} and stopped after ${meta.attempts} attempt${meta.attempts === 1 ? "" : "s"}.`, meta.durationMs);
      return { ok: false, error, meta, record };
    }
    const how = step.action === "repair" ? "Asking it to correct the answer" : "Trying the backup model";
    await traceEvent(ctx, "agent_retry", agent.name, `${agent.label} ${REASON[failure.code]}. ${how} (attempt ${meta.attempts + 1} of ${EXECUTION_LIMITS.attemptsPerRun}).`);
    if (step.action === "repair") {
      repair = rejected ?? { previousOutput: "", problems: [failure.message] };
    } else {
      useFallback = true;
      await pause(step.delayMs, ctx.signal);
    }
  }
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new ModelCallError("timeout", "The AI model took too long to answer."));
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms === 0) return resolve();
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
