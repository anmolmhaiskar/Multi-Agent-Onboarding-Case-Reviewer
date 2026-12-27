import type { AgentErrorCode, AgentName } from "@onboarding/contracts";
import type { ZodType } from "zod";

export interface ModelRequest {
  agent: AgentName;
  schemaName: string;
  schema: ZodType;
  system: string;
  user: string;
  /** The typed input behind `user`. Only the mock reads it. */
  input: unknown;
  tier: "fast" | "strong";
  useFallback: boolean;
  repair: { previousOutput: string; problems: readonly string[] } | null;
  signal: AbortSignal;
}

export interface ModelResponse {
  /** Untrusted until the runner has validated it. */
  output: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ModelClient {
  readonly mode: "mock" | "openai";
  generate(request: ModelRequest): Promise<ModelResponse>;
}

export class ModelCallError extends Error {
  readonly code: AgentErrorCode;
  readonly retryAfterMs: number | null;
  constructor(code: AgentErrorCode, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = "ModelCallError";
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}
