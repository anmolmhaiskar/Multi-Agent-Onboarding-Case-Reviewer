import type { AgentError, AgentErrorCode, AgentMeta, AgentName, TraceEvent } from "@onboarding/contracts";
import { z, type ZodType } from "zod";
import type { TraceWriter } from "../events/trace.ts";
import { ModelCallError, type ModelClient, type ModelResponse } from "../llm/model-client.ts";
import { EXECUTION_LIMITS, nextStep } from "../orchestration/policy/execution.ts";

/** What an agent is: a goal (prompt), a typed input, a typed output and rules its answer must satisfy. */
export interface AgentDefinition<Input, Output> {
  readonly name: AgentName;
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
  trace: TraceWriter;
  /** Aborts when the whole review runs out of time. */
  signal: AbortSignal;
}

export type AgentRun<Output> = { ok: true; output: Output; meta: AgentMeta } | { ok: false; error: AgentError; meta: AgentMeta };

export function traceEvent(ctx: Pick<RunContext, "reviewId" | "trace">, type: TraceEvent["type"], actor: TraceEvent["actor"], message: string, durationMs: number | null = null) {
  ctx.trace.record({ reviewId: ctx.reviewId, at: new Date().toISOString(), type, actor, message, durationMs });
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

/** Runs any agent under the global execution policy. Never throws: a failure is a typed result. */
export async function runAgent<Input, Output>(agent: AgentDefinition<Input, Output>, input: Input, ctx: RunContext): Promise<AgentRun<Output>> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const meta: AgentMeta = { model: "none", promptVersion: agent.promptVersion, attempts: 0, inputTokens: 0, outputTokens: 0, durationMs: 0 };
  let useFallback = false;
  let repair: { previousOutput: string; problems: readonly string[] } | null = null;

  traceEvent(ctx, "agent_started", agent.name, `${agent.label} started.`);

  for (;;) {
    meta.attempts += 1;
    let failure: ModelCallError;
    let rejected: { previousOutput: string; problems: string[] } | null = null;
    try {
      const timeLeft = EXECUTION_LIMITS.agentRunMs - elapsed();
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.max(1, Math.min(EXECUTION_LIMITS.modelCallMs, timeLeft)))]);
      const response: ModelResponse = await abortable(
        ctx.model.generate({
          agent: agent.name, schemaName: agent.schemaName, schema: agent.schema, system: agent.system,
          user: agent.render(input), input, tier: agent.tier, useFallback, repair, signal,
        }),
        signal,
      );
      meta.model = response.model;
      meta.inputTokens += response.inputTokens;
      meta.outputTokens += response.outputTokens;

      const parsed = agent.schema.safeParse(response.output);
      const problems = parsed.success ? agent.problems(parsed.data, input) : z.prettifyError(parsed.error).split("\n").slice(0, 10);
      if (parsed.success && problems.length === 0) {
        meta.durationMs = elapsed();
        traceEvent(ctx, "agent_completed", agent.name, `${agent.label} finished.`, meta.durationMs);
        return { ok: true, output: parsed.data, meta };
      }
      rejected = { previousOutput: JSON.stringify(response.output) ?? "", problems };
      failure = new ModelCallError("invalid_output", `The answer was rejected: ${problems.join(" ")}`);
    } catch (error) {
      failure = ctx.signal.aborted
        ? new ModelCallError("time_limit", "The review reached its time limit.")
        : error instanceof ModelCallError ? error : new ModelCallError("internal", "The agent hit an unexpected problem.");
    }

    const step = nextStep({
      error: failure.code, attempt: meta.attempts, remainingMs: EXECUTION_LIMITS.agentRunMs - elapsed(),
      retryAfterMs: failure.retryAfterMs, jitter: Math.random(),
    });
    if (step.action === "stop") {
      meta.durationMs = elapsed();
      traceEvent(ctx, "agent_failed", agent.name, `${agent.label} ${REASON[failure.code]} and stopped after ${meta.attempts} attempt${meta.attempts === 1 ? "" : "s"}.`, meta.durationMs);
      return { ok: false, error: { code: failure.code, message: failure.message }, meta };
    }
    const how = step.action === "repair" ? "Asking it to correct the answer" : "Trying the backup model";
    traceEvent(ctx, "agent_retry", agent.name, `${agent.label} ${REASON[failure.code]}. ${how} (attempt ${meta.attempts + 1} of ${EXECUTION_LIMITS.attemptsPerRun}).`);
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
