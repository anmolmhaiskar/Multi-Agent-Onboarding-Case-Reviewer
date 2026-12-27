import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Monitoring, ReviewDetail, RuleBook, ScreeningRow, StartReview, StreamMessage } from "@onboarding/contracts";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { ReviewHub } from "../src/events/review-hub.ts";
import { createApp } from "../src/http/app.ts";
import { MockModel } from "../src/llm/mock-model.ts";
import { Insights } from "../src/services/insights.ts";
import { ReviewDispatcher, type DispatcherOptions } from "../src/services/review-dispatcher.ts";
import { ReviewService } from "../src/services/review-service.ts";
import { APPROVAL, clearScreener, EXCEPTION, sample } from "./helpers.ts";
import { useTestDatabase } from "./test-database.ts";

const database = useTestDatabase("api");
const cleanUp: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const close of cleanUp.splice(0).reverse()) await close(); });

async function startApi({ delayMs = 0, modelMode = "mock" as const, ...options }: DispatcherOptions & { delayMs?: number; modelMode?: "mock" | "openai" } = {}) {
  const { db, checkpointer } = database();
  const hub = new ReviewHub();
  const service = new ReviewService({ db, checkpointer, model: new MockModel({ delayMs }), screener: clearScreener, approvalTtlMs: 3_600_000, onMessage: hub.publish });
  const dispatcher = new ReviewDispatcher(service, options);
  const { app, endStreams } = createApp({ service, dispatcher, hub, screener: clearScreener, insights: new Insights(db), logger: pino({ level: "silent" }), info: { modelMode, tracing: false }, mockDelayMs: 0 });
  const server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  cleanUp.push(async () => {
    await dispatcher.stop(5_000);
    endStreams();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const start = async (caseId: string, extra: Partial<StartReview> = {}) => {
    const res = await post("/reviews", { caseId, mode: EXCEPTION, ...extra });
    return { status: res.status, body: (await res.json()) as { reviewId: string; created: boolean } };
  };
  return { hub, base, post, start };
}

/** Reads a stream until the condition holds or the server ends it. */
async function readStream(url: string, until: (m: StreamMessage) => boolean = () => false): Promise<{ messages: StreamMessage[]; ended: boolean }> {
  const res = await fetch(url);
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const messages: StreamMessage[] = [];
  let text = "";
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return { messages, ended: true };
    text += value;
    for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
      const data = text.slice(0, end).split("\n").find((l) => l.startsWith("data: "));
      text = text.slice(end + 2);
      if (!data) continue;
      const message = JSON.parse(data.slice(6)) as StreamMessage;
      messages.push(message);
      if (until(message)) { await reader.cancel(); return { messages, ended: false }; }
    }
  }
}
const statusIs = (status: ReviewDetail["status"]) => (m: StreamMessage) => m.kind === "snapshot" && m.review.status === status;

describe("live review", () => {
  it("answers at once, streams each step, and ends with the final result", async () => {
    const { base, start, hub } = await startApi({ delayMs: 40 });
    const { status, body } = await start("clean");
    expect(status).toBe(202);
    const { messages, ended } = await readStream(`${base}/reviews/${body.reviewId}/stream`);
    expect(ended).toBe(true);
    expect(messages[0]).toMatchObject({ kind: "snapshot" });
    expect(messages.filter((m) => m.kind === "step").length).toBeGreaterThanOrEqual(6);
    expect(messages.at(-1)).toMatchObject({ kind: "snapshot", review: { status: "completed", outcome: { exitReason: "auto_approved" }, recommendation: { decision: "approve" } } });
    await expect.poll(() => hub.listenerCount(body.reviewId)).toBe(0);
  });

  it("gives a browser that reconnects everything it missed", async () => {
    const { base, start } = await startApi({ delayMs: 30 });
    const { body } = await start("risk");
    const url = `${base}/reviews/${body.reviewId}/stream`;
    await readStream(url, (m) => m.kind === "event");
    const { messages } = await readStream(url, statusIs("awaiting_approval"));
    const last = messages.at(-1);
    if (last?.kind !== "snapshot") throw new Error("expected a snapshot");
    expect(last.review.steps).toHaveLength(8);
    expect(last.review.events[0]?.type).toBe("review_started");
  });

  it("pauses for a person, accepts one decision and refuses a different one", async () => {
    const { base, start, post } = await startApi();
    const { body } = await start("clean", { mode: APPROVAL });
    await readStream(`${base}/reviews/${body.reviewId}/stream`, statusIs("awaiting_approval"));
    const path = `/reviews/${body.reviewId}/decision`;
    const missing = await post(path, { decision: "reject", comment: null, reviewer: "Asha" });
    expect([missing.status, await missing.json()]).toMatchObject([409, { error: { message: expect.stringContaining("comment") } }]);
    const accepted = await post(path, { decision: "approve", comment: null, reviewer: "Asha" });
    expect([accepted.status, await accepted.json()]).toMatchObject([200, { status: "completed", decision: { reviewer: "Asha" }, outcome: { decidedBy: "human" } }]);
    expect((await post(path, { decision: "reject", comment: "No", reviewer: "Ben" })).status).toBe(409);
  });

  it("shows a simulated agent failure without approving anything", async () => {
    const { base, start } = await startApi();
    const { body } = await start("clean", { simulateFailure: { agent: "risk", kind: "outage" } });
    const { messages } = await readStream(`${base}/reviews/${body.reviewId}/stream`);
    expect(messages.at(-1)).toMatchObject({ review: { status: "failed", recommendation: null, outcome: { exitReason: "agent_failed", finalDecision: null } } });
  });
});

describe("requests", () => {
  it("returns the active review instead of starting a second one", async () => {
    const { start } = await startApi({ delayMs: 30 });
    const [a, b] = await Promise.all([start("risk"), start("risk")]);
    expect([a.status, b.status].sort()).toEqual([200, 202]);
    expect(a.body.reviewId).toBe(b.body.reviewId);
  });

  it("lists every review of a case, newest first, and keeps the details of old ones", async () => {
    const { start, base } = await startApi();
    const ids: string[] = [];
    for (const simulateFailure of [{ agent: "risk", kind: "outage" } as const, null]) {
      const { body } = await start("clean", { simulateFailure });
      await readStream(`${base}/reviews/${body.reviewId}/stream`);
      ids.push(body.reviewId);
    }
    const history = await (await fetch(`${base}/cases/clean/reviews`)).json();
    expect(history).toMatchObject([{ id: ids[1], status: "completed", mode: EXCEPTION }, { id: ids[0], status: "failed" }]);
    const oldest = (await (await fetch(`${base}/reviews/${ids[0]}`)).json()) as ReviewDetail;
    expect(oldest.steps.length).toBeGreaterThan(0);
    expect(await (await fetch(`${base}/cases/risk/reviews`)).json()).toEqual([]);
    expect((await fetch(`${base}/cases/nope/reviews`)).status).toBe(404);
  });

  it("says when it is too busy, and creates nothing", async () => {
    const { start, base } = await startApi({ concurrency: 1, maxWaiting: 0, delayMs: 30 });
    expect((await start("clean")).status).toBe(503);
    const cases = (await (await fetch(`${base}/cases`)).json()) as { latestReview: unknown }[];
    expect(cases.every((c) => c.latestReview === null)).toBe(true);
  });

  it("adds a valid case once and explains an invalid one", async () => {
    const { post } = await startApi();
    const added = { ...sample("clean"), id: `added-${process.pid}` };
    expect((await post("/cases", added)).status).toBe(201);
    expect((await post("/cases", added)).status).toBe(409);
    const invalid = await post("/cases", { ...added, id: "x", synthetic: false });
    expect([invalid.status, await invalid.json()]).toMatchObject([400, { error: { details: [expect.stringContaining("synthetic")], requestId: expect.any(String) } }]);
  });

  it("serves the original documents of a sample case and nothing else", async () => {
    const { base, start } = await startApi();
    const { body } = await start("documents");
    expect(await (await fetch(`${base}/reviews/${body.reviewId}`)).json()).toMatchObject({ originals: ["DOC-1", "DOC-2"] });
    const file = await fetch(`${base}/cases/documents/documents/DOC-2`);
    expect([file.status, file.headers.get("content-type")]).toEqual([200, "image/svg+xml"]);
    expect(await file.text()).toContain("212 Harbour Road");
    for (const path of ["documents/documents/DOC-9", "nope/documents/DOC-1", "clean/documents/..%2Fclean%2FDOC-1", "..%2Fdocuments%2Fclean/documents/DOC-1"])
      expect((await fetch(`${base}/cases/${path}`)).status).toBe(404);
  });

  it("summarises reviews, failures, screening and rules from saved data", async () => {
    const { base, start, post } = await startApi();
    const get = async (path: string) => (await fetch(`${base}${path}`)).json();
    for (const [id, simulateFailure] of [["clean", null], ["risk", null], ["documents", { agent: "risk", kind: "outage" } as const]] as const) {
      const { body } = await start(id, { simulateFailure });
      await readStream(`${base}/reviews/${body.reviewId}/stream`, (m) => m.kind === "snapshot" && !["queued", "running"].includes(m.review.status));
    }
    const monitoring = (await get("/monitoring")) as Monitoring;
    expect(monitoring.reviews).toEqual({ completed: 1, awaiting_approval: 1, failed: 1 });
    expect(monitoring.averageMs).toBeGreaterThan(0);
    expect(monitoring.steps.find((s) => s.step === "risk")).toMatchObject({ runs: 3, failed: 1, retried: 1 });
    expect(monitoring.failures).toMatchObject([{ caseId: "documents", customer: "Tomas Verrin", step: "risk", code: "unavailable", message: null }]);
    expect(monitoring.graph.nodes).toContain("human_approval");
    expect(monitoring.graph.edges).toContainEqual({ from: "supervisor", to: "risk_agent", conditional: true });

    const screening = (await get("/screening")) as ScreeningRow[];
    expect(screening.find((r) => r.caseId === "clean")?.watchlist).toMatchObject({ status: "pass" });
    expect(screening.find((r) => r.caseId === "watchlist")?.watchlist).toBeNull();
    const rules = (await get("/rules")) as RuleBook;
    expect(rules.approval.find((r) => r.rule === "RISK_FLAG")?.used).toBe(1);
    expect(rules.approval.find((r) => r.rule === "MODE_REQUIRES_APPROVAL")?.used).toBe(0);

    expect(await (await post("/screening/check", { name: "Any Name" })).json()).toEqual({ status: "clear" });
    expect((await post("/screening/check", { name: "" })).status).toBe(400);
    expect(await get("/tracing")).toEqual({ url: null });
  });

  it("answers bad input with a clear status", async () => {
    const { base, post, start } = await startApi({ modelMode: "openai" as never });
    expect((await post("/cases", "{oops")).status).toBe(400);
    expect((await post("/cases", { notes: "x".repeat(120_000) })).status).toBe(413);
    expect((await start("nope")).status).toBe(404);
    expect((await start("clean", { simulateFailure: { agent: "risk", kind: "outage" } })).status).toBe(400);
    for (const path of ["/reviews/not-an-id", "/reviews/00000000-0000-4000-8000-000000000000/stream", "/nothing"]) expect((await fetch(base + path)).status).toBe(404);
  });
});
