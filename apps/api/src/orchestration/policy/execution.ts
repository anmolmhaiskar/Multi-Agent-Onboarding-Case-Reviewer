import type { AgentErrorCode } from "@onboarding/contracts";

/** The only place that decides whether an agent tries again or stops. */
export const EXECUTION_LIMITS = {
  attemptsPerRun: 2,
  supervisorTurns: 2,
  modelCallMs: 15_000,
  agentRunMs: 35_000,
  reviewMs: 180_000,
  /** LangGraph's own safety net. The graph itself has no unbounded path. */
  recursionLimit: 15,
} as const;

/** Two supervisor turns, three specialists and one recommendation, each with every attempt used. */
export const MAX_MODEL_CALLS_PER_REVIEW = (EXECUTION_LIMITS.supervisorTurns + 3 + 1) * EXECUTION_LIMITS.attemptsPerRun;

export type NextStep =
  | { action: "retry_fallback"; delayMs: number }
  | { action: "repair" }
  | { action: "stop" };

export function nextStep(input: {
  error: AgentErrorCode;
  attempt: number;
  remainingMs: number;
  retryAfterMs: number | null;
  /** 0 to 1, injected so the result is predictable in tests. */
  jitter: number;
}): NextStep {
  if (input.attempt >= EXECUTION_LIMITS.attemptsPerRun || input.remainingMs <= 0) return { action: "stop" };
  switch (input.error) {
    case "timeout":
    case "rate_limited":
    case "unavailable": {
      const wanted = input.retryAfterMs ?? 250 + Math.round(input.jitter * 500);
      // The fallback is a different model, so a wait that would use up the time left is skipped.
      return { action: "retry_fallback", delayMs: wanted < input.remainingMs / 2 ? wanted : 0 };
    }
    case "refused":
      return { action: "retry_fallback", delayMs: 0 };
    case "invalid_output":
      return { action: "repair" };
    case "auth":
    case "time_limit":
    case "internal":
      return { action: "stop" };
  }
}
