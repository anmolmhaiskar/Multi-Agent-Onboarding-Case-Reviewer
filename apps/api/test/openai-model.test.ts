import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ReviewReportsSchema } from "@onboarding/contracts";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { OpenAIModel } from "../src/llm/openai-model.ts";

// A local server stands in for OpenAI, so the adapter is tested without a key or network.
let server: Server;
let reply: { status: number; content: string | null; refusal?: string; hang?: boolean };
let received: { model: string; response_format: { json_schema: { strict: boolean; schema: Record<string, unknown> } } };
const answer = { action: "delegate_recommendation", conflicts: [], unusableReports: [], reason: "Usable" };

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk)).on("end", () => {
      received = JSON.parse(body);
      if (reply.hang) return;
      res.writeHead(reply.status, { "content-type": "application/json", "retry-after": "2" });
      res.end(JSON.stringify(reply.status !== 200 ? { error: { message: "provider detail" } } : {
        id: "1", object: "chat.completion", created: 1, model: "m",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: reply.content, refusal: reply.refusal ?? null } }],
        usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("OPENAI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
});
afterAll(() => { vi.unstubAllEnvs(); server.closeAllConnections(); server.close(); });

const call = (next: typeof reply, useFallback = false) => {
  reply = next;
  return new OpenAIModel({ apiKey: "test", fastModel: "fast", strongModel: "strong" }).generate({
    agent: "supervisor", schemaName: "review_reports", schema: ReviewReportsSchema, system: "s", user: "u", input: null, tier: "fast", useFallback, repair: null, signal: AbortSignal.timeout(400),
  });
};

it("sends a strict schema and returns the parsed answer", async () => {
  expect(await call({ status: 200, content: JSON.stringify(answer) })).toEqual({ output: answer, model: "fast", inputTokens: 5, outputTokens: 7 });
  expect(received.response_format.json_schema).toMatchObject({ strict: true, schema: { type: "object", additionalProperties: false } });
  expect(received.response_format.json_schema.schema).not.toHaveProperty("$schema");
});

it("switches to the other model for the fallback", async () => {
  await call({ status: 200, content: JSON.stringify(answer) }, true);
  expect(received.model).toBe("strong");
});

it.each([
  ["broken JSON", { status: 200, content: "not json" }, "invalid_output", null],
  ["a refusal", { status: 200, content: null, refusal: "no" }, "refused", null],
  ["429", { status: 429, content: null }, "rate_limited", 2000],
  ["401", { status: 401, content: null }, "auth", null],
  ["500", { status: 500, content: null }, "unavailable", null],
  ["400", { status: 400, content: null }, "internal", null],
  ["no reply", { status: 200, content: null, hang: true }, "timeout", null],
] as const)("maps %s to our own error code without provider text", async (_name, next, code, retryAfterMs) => {
  const error = await call(next).catch((e: unknown) => e);
  expect(error).toMatchObject({ name: "ModelCallError", code, retryAfterMs });
  expect((error as Error).message).not.toContain("provider detail");
});
