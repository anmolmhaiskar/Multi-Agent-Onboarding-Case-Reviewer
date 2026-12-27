import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import { ChatOpenAI } from "@langchain/openai";
import { z, type ZodType } from "zod";
import { EXECUTION_LIMITS } from "../orchestration/policy/execution.ts";
import { ModelCallError, type ModelClient, type ModelRequest, type ModelResponse } from "./model-client.ts";

export class OpenAIModel implements ModelClient {
  readonly mode = "openai";
  readonly #options: { apiKey: string; fastModel: string; strongModel: string };

  constructor(options: { apiKey: string; fastModel: string; strongModel: string }) {
    this.#options = options;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const { fastModel, strongModel, apiKey } = this.#options;
    // Each model is the other's fallback.
    const model = (request.tier === "fast") !== request.useFallback ? fastModel : strongModel;
    // Retries are 0 because the execution policy is the only place that retries.
    const chat = new ChatOpenAI({ apiKey, model, maxRetries: 0, timeout: EXECUTION_LIMITS.modelCallMs });
    const messages: BaseMessage[] = [new SystemMessage(request.system), new HumanMessage(request.user)];
    if (request.repair) {
      messages.push(new AIMessage(request.repair.previousOutput));
      messages.push(new HumanMessage(`Your answer was rejected. Fix these problems and answer again:\n- ${request.repair.problems.join("\n- ")}`));
    }
    try {
      const { raw, parsed } = await chat
        .withStructuredOutput(toStrictSchema(request.schema), {
          name: request.schemaName, method: "jsonSchema", strict: true, includeRaw: true,
        })
        .invoke(messages, { signal: request.signal });
      if (raw.additional_kwargs["refusal"]) throw new ModelCallError("refused", "The model declined to answer.");
      const usage = (raw as { usage_metadata?: { input_tokens: number; output_tokens: number } }).usage_metadata;
      return { output: parsed ?? raw.text, model, inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0 };
    } catch (error) {
      throw toModelCallError(error);
    }
  }
}

function toStrictSchema(schema: ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema);
  return jsonSchema;
}

/** Turns provider errors into our own codes, without passing provider text to users. */
export function toModelCallError(error: unknown): ModelCallError {
  if (error instanceof ModelCallError) return error;
  const e = (typeof error === "object" && error !== null ? error : {}) as { status?: unknown; name?: unknown; code?: unknown; headers?: unknown; lc_error_code?: unknown };
  const name = String(e.name ?? "");
  if (/timeout|abort/i.test(name) || e.code === "ETIMEDOUT") return new ModelCallError("timeout", "The AI model took too long to answer.");
  if (error instanceof SyntaxError || name === "OutputParserException" || /OUTPUT_PARSING/.test(String(e.lc_error_code ?? "")))
    return new ModelCallError("invalid_output", "The answer was not valid JSON.");
  if (e.status === 401 || e.status === 403) return new ModelCallError("auth", "The AI provider rejected the credentials.");
  if (e.status === 429) return new ModelCallError("rate_limited", "The AI provider is limiting requests.", retryAfter(e.headers));
  if (typeof e.status === "number" && e.status >= 400 && e.status < 500 && e.status !== 408)
    return new ModelCallError("internal", `The AI provider rejected the request (HTTP ${e.status}).`);
  return new ModelCallError("unavailable", "The AI provider could not be reached.");
}

function retryAfter(headers: unknown): number | null {
  const value = headers instanceof Headers ? headers.get("retry-after") : (headers as Record<string, string> | undefined)?.["retry-after"];
  const seconds = Number(value);
  return value && Number.isFinite(seconds) ? seconds * 1000 : null;
}
