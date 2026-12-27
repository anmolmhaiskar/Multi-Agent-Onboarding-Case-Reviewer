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

/** Stops with a clear message when settings are missing. Values are never printed. */
export function modelFromEnv(source: NodeJS.ProcessEnv): ModelClient {
  const env = EnvSchema.safeParse({ ...source, MODEL_MODE: source["MODEL_MODE"] || "mock" });
  if (!env.success) throw new Error(`Check your .env file: ${env.error.issues.map((i) => i.path.join(".") || i.message).join(", ")}`);
  if (env.data.MODEL_MODE === "mock") return new MockModel({ delayMs: 250 });
  return new OpenAIModel({ apiKey: env.data.OPENAI_API_KEY, fastModel: env.data.OPENAI_FAST_MODEL, strongModel: env.data.OPENAI_STRONG_MODEL });
}
