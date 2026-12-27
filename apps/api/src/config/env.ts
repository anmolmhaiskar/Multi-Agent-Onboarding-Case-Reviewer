import { existsSync } from "node:fs";
import { z } from "zod";
import { MockModel } from "../llm/mock-model.ts";
import type { ModelClient } from "../llm/model-client.ts";
import { OpenAIModel } from "../llm/openai-model.ts";

const EnvSchema = z.discriminatedUnion("MODEL_MODE", [
  z.object({ MODEL_MODE: z.literal("mock") }),
  z.object({
    MODEL_MODE: z.literal("openai"),
    OPENAI_API_KEY: z.string().min(1),
    OPENAI_FAST_MODEL: z.string().min(1),
    OPENAI_STRONG_MODEL: z.string().min(1),
  }),
]);

export function loadEnvFile(): void {
  const file = new URL("../../../../.env", import.meta.url);
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Stops with a clear message when settings are missing. Values are never printed. */
export function modelFromEnv(source: NodeJS.ProcessEnv): ModelClient {
  const env = EnvSchema.safeParse({ ...source, MODEL_MODE: source["MODEL_MODE"] || "mock" });
  if (!env.success) throw new Error(`Check your .env file: ${env.error.issues.map((i) => i.path.join(".") || i.message).join(", ")}`);
  if (env.data.MODEL_MODE === "mock") return new MockModel({ delayMs: mockDelayFromEnv(source) });
  return new OpenAIModel({ apiKey: env.data.OPENAI_API_KEY, fastModel: env.data.OPENAI_FAST_MODEL, strongModel: env.data.OPENAI_STRONG_MODEL });
}

/** How long the mock waits before answering, so the live screen can be followed by eye. */
export function mockDelayFromEnv(source: NodeJS.ProcessEnv): number {
  const delay = z.coerce.number().int().min(0).max(10_000).safeParse(source["MOCK_DELAY_MS"] || 250);
  if (!delay.success) throw new Error("Check your .env file: MOCK_DELAY_MS");
  return delay.data;
}

export function portFromEnv(source: NodeJS.ProcessEnv): number {
  const port = z.coerce.number().int().min(1).max(65_535).safeParse(source["PORT"] || 3001);
  if (!port.success) throw new Error("Check your .env file: PORT");
  return port.data;
}

export function databaseUrlFromEnv(source: NodeJS.ProcessEnv): string {
  const url = z.url({ protocol: /^postgres(ql)?$/ }).safeParse(source["DATABASE_URL"]);
  if (!url.success) throw new Error("Check your .env file: DATABASE_URL");
  return url.data;
}

export function approvalTtlFromEnv(source: NodeJS.ProcessEnv): number {
  const hours = z.coerce.number().positive().max(24 * 30).safeParse(source["APPROVAL_TTL_HOURS"] || 24);
  if (!hours.success) throw new Error("Check your .env file: APPROVAL_TTL_HOURS");
  return hours.data * 3_600_000;
}
