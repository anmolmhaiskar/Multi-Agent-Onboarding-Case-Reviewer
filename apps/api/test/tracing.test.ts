import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { flushTraces, reportError, startTracing, traceUrl } from "../src/observability/tracing.ts";
import { APPROVAL, EXCEPTION, sample, setup } from "./helpers.ts";

interface Run { id: string; name: string; parent_run_id?: string; trace_id?: string; error?: string; outputs?: Record<string, unknown>; extra?: { metadata?: Record<string, unknown> }; session_name?: string }

let server: Server | undefined;
afterEach(async () => {
  startTracing(null);
  server?.closeAllConnections();
  await new Promise((r) => (server ? server.close(r) : r(null)));
  server = undefined;
});

/** Stands in for LangSmith and joins the pieces of each run, as the real one does. */
async function fakeLangSmith() {
  const runs = new Map<string, Run>();
  const merge = (part: Partial<Run> & { id: string }) => runs.set(part.id, { ...(runs.get(part.id) ?? {}), ...part } as Run);
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body = Buffer.concat(chunks);
      if (req.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      if (req.headers["content-encoding"] === "zstd") body = zstdDecompressSync(body);
      if (req.url?.includes("/runs/batch")) {
        const batch = JSON.parse(body.toString()) as { post?: Run[]; patch?: Run[] };
        for (const run of [...(batch.post ?? []), ...(batch.patch ?? [])]) merge(run);
      } else if (req.url?.includes("/runs") && body.length > 0) merge(JSON.parse(body.toString()) as Run);
      res.setHeader("content-type", "application/json");
      // Without the newer upload formats, the client sends plain JSON batches.
      res.end(JSON.stringify(req.url?.endsWith("/info") ? { version: "0.0.0", batch_ingest_config: { use_multipart_endpoint: false, size_limit: 100, size_limit_bytes: 20_000_000, scale_up_nthreads_limit: 1, scale_up_qsize_trigger: 1, scale_down_nempty_trigger: 1 } } : {}));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  startTracing({ apiKey: "test-key", project: "test-project", endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  const all = async () => { await flushTraces(); return [...runs.values()]; };
  return { all, path: (id: string) => pathOf(runs, id) };
}
const pathOf = (runs: Map<string, Run>, id: string): string[] => { const run = runs.get(id); return run ? [...(run.parent_run_id ? pathOf(runs, run.parent_run_id) : []), run.name] : []; };

describe("LangSmith tracing", () => {
  it("records one connected trace: review, graph step, agent and attempt", async () => {
    const smith = await fakeLangSmith();
    const { runner } = setup();
    const id = randomUUID();
    await runner.start(id, sample("clean"), EXCEPTION);
    const runs = await smith.all();
    const roots = runs.filter((r) => !r.parent_run_id);
    expect(roots.map((r) => [r.id, r.name, r.session_name])).toEqual([[id, "Onboarding review", "test-project"]]);
    expect(roots[0]?.extra?.metadata).toMatchObject({ thread_id: id, case_id: "clean" });
    const attempt = runs.find((r) => r.name === "Attempt 1" && r.extra?.metadata?.["agent"] === "risk");
    expect(smith.path(attempt!.id)).toEqual(["Onboarding review", "Review workflow", "risk_agent", "Risk Agent", "Attempt 1"]);
    expect(runs.filter((r) => r.error)).toEqual([]);
  });

  it("shows a handled agent failure as an error on every level, with the rejected answer", async () => {
    const smith = await fakeLangSmith();
    const { runner } = setup({ scripts: { risk: () => ({ summary: "Not the contract." }) } });
    const result = await runner.start(randomUUID(), sample("clean"), EXCEPTION);
    expect(result.status).toBe("failed");
    const runs = await smith.all();
    const failed = runs.filter((r) => r.error).map((r) => r.name);
    expect(failed.sort()).toEqual(["Attempt 1", "Attempt 2", "Onboarding review", "Risk Agent"]);
    const attempt = runs.find((r) => r.name === "Attempt 1" && r.error);
    expect(attempt?.error).toContain("The answer was rejected");
    expect(attempt?.outputs).toMatchObject({ output: { summary: "Not the contract." } });
    expect(runs.find((r) => r.name === "Risk Agent")?.error).toContain("invalid_output");
  });

  it("keeps a review and the later decision in one thread, and waiting is not an error", async () => {
    const smith = await fakeLangSmith();
    const { runner } = setup();
    const id = randomUUID();
    await runner.start(id, sample("clean"), APPROVAL);
    expect((await smith.all()).filter((r) => !r.parent_run_id && r.error)).toEqual([]);
    await runner.decide(id, { decision: "approve", comment: null, reviewer: "Asha" });
    const roots = (await smith.all()).filter((r) => !r.parent_run_id);
    expect(roots.map((r) => [r.name, r.extra?.metadata?.["thread_id"]])).toEqual([["Onboarding review", id], ["Decision by a person", id]]);
  });

  it("records faults outside a review without the data in them", async () => {
    const smith = await fakeLangSmith();
    reportError("Request failed", new Error("Failed query: insert\nparams: Mira Halden"), { path: "/api/cases" });
    await new Promise((r) => setTimeout(r, 20));
    const [run] = await smith.all();
    expect(run).toMatchObject({ name: "Request failed", error: expect.stringContaining("Failed query: insert") });
    expect(JSON.stringify(run)).not.toContain("Mira Halden");
  });

  it("never disturbs a review when LangSmith cannot be reached", async () => {
    startTracing({ apiKey: "test-key", project: "p", endpoint: "http://127.0.0.1:9" });
    const { runner } = setup();
    expect((await runner.start(randomUUID(), sample("clean"), EXCEPTION)).status).toBe("completed");
    const started = performance.now();
    expect((await Promise.all([flushTraces(), traceUrl(randomUUID())]))[1]).toBeNull();
    expect(performance.now() - started).toBeLessThan(6_000);
  }, 10_000);
});
