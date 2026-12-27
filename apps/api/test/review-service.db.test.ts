import type { ReviewOutcome } from "@onboarding/contracts";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, setUpDatabase, type Connection } from "../src/db/client.ts";
import { actions, approvalDecisions, reviews } from "../src/db/schema.ts";
import { MockModel } from "../src/llm/mock-model.ts";
import { ReviewService } from "../src/services/review-service.ts";
import { APPROVAL, EXCEPTION } from "./helpers.ts";

const SERVER = process.env["TEST_DATABASE_SERVER"] ?? "postgres://onboarding:onboarding@127.0.0.1:5433";
// A new database for each run, so tests never touch your own reviews.
const NAME = `onboarding_test_${process.pid}`;
let connection: Connection;

async function admin(statement: string) {
  const client = new pg.Client(`${SERVER}/postgres`);
  await client.connect();
  try { await client.query(statement); } finally { await client.end(); }
}

beforeAll(async () => {
  await admin(`create database ${NAME}`);
  connection = connect(`${SERVER}/${NAME}`);
  await setUpDatabase(connection);
});
afterAll(async () => {
  await connection.close();
  await admin(`drop database ${NAME}`);
});
beforeEach(() => connection.db.execute(sql`truncate reviews cascade`));

const HOUR = 3_600_000;
const service = (options: { model?: MockModel; ttl?: number } = {}) => {
  const model = options.model ?? new MockModel();
  return { model, service: new ReviewService({ db: connection.db, checkpointer: connection.checkpointer, model, approvalTtlMs: options.ttl ?? HOUR }) };
};
const start = async (s: ReviewService, caseId: string, mode: typeof APPROVAL | typeof EXCEPTION = EXCEPTION) => s.run((await s.create(caseId, mode)).review.id);
const approve = { decision: "approve", comment: "Checked by hand", reviewer: "Asha" };
const actionCount = async () => (await connection.db.select().from(actions)).length;

describe("saved reviews", () => {
  it("keep every step, the timeline and the checkpointed state", async () => {
    const { service: s } = service();
    const review = await start(s, "clean");
    expect(review).toMatchObject({ status: "completed", outcome: { exitReason: "auto_approved" }, recommendation: { decision: "approve" } });
    const history = await service().service.history(review.id);
    expect(history.steps).toHaveLength(8);
    expect(history.steps[0]?.step).toBe("coded_checks");
    expect(history.events[0]?.type).toBe("review_started");
    expect(history.events.at(-1)?.type).toBe("review_completed");
    expect(history.state.steps?.toSorted((a, b) => a.step.localeCompare(b.step))).toEqual(history.steps.toSorted((a, b) => a.step.localeCompare(b.step)));
    expect(await actionCount()).toBe(1);
  });

  it("explain a failure with the rejected answer and the reason", async () => {
    const model = new MockModel({ scripts: { document: (_r, a) => ({ ...(a as object), judgements: [{ code: "DOCUMENT_UNCLEAR", severity: "low", explanation: "Invented.", checkIds: ["MADE_UP"], fields: [] }] }) } });
    const { service: s } = service({ model });
    const review = await start(s, "clean");
    expect(review).toMatchObject({ status: "failed", outcome: { exitReason: "agent_failed" } });
    const { steps } = await s.history(review.id);
    const failed = steps.find((x) => x.status === "failed");
    expect(failed).toMatchObject({ step: "document", attempts: [{ result: "rejected", model: "mock" }, { result: "rejected" }] });
    expect(failed?.attempts[0]?.reasons).toEqual(['judgements[0] cites unknown check id "MADE_UP".']);
    expect(failed?.attempts[0]?.rejectedAnswer).toContain("Invented.");
    expect(await actionCount()).toBe(0);
  });
});

describe("approval", () => {
  it("survives a restart and repeats no agent", async () => {
    const review = await start(service().service, "risk");
    expect(review.status).toBe("awaiting_approval");
    const restarted = service();
    const done = await restarted.service.decide(review.id, approve);
    expect(done).toMatchObject({ status: "completed", outcome: { exitReason: "human_approved" }, approvalExpiresAt: null });
    expect(restarted.model.requests).toHaveLength(0);
    expect(await actionCount()).toBe(1);
  });

  it("accepts the same decision twice, refuses a different one, and acts once", async () => {
    const { service: s } = service();
    const { id } = await start(s, "risk");
    const results = await Promise.allSettled([s.decide(id, approve), s.decide(id, { ...approve, decision: "reject" }), s.decide(id, approve)]);
    expect(results.some((r) => r.status === "rejected")).toBe(true);
    const [saved] = await connection.db.select().from(approvalDecisions);
    const other = saved?.decision === "approve" ? "reject" : "approve";
    await expect(s.decide(id, { ...approve, decision: saved?.decision })).resolves.toMatchObject({ status: "completed" });
    await expect(s.decide(id, { ...approve, decision: other })).rejects.toThrow(/already decided/);
    expect(await actionCount()).toBe(1);
  });

  it("changes nothing when a required comment is missing", async () => {
    const { service: s } = service();
    const { id } = await start(s, "risk");
    await expect(s.decide(id, { ...approve, comment: null })).rejects.toThrow(/comment/);
    expect((await s.history(id)).review.status).toBe("awaiting_approval");
  });

  it("expires after the time limit, and then no action can run", async () => {
    const { service: s } = service({ ttl: 1 });
    const { id } = await start(s, "risk");
    await new Promise((r) => setTimeout(r, 10));
    await expect(s.decide(id, approve)).rejects.toThrow(/expired/);
    const { review, events } = await s.history(id);
    expect(review.status).toBe("expired");
    expect(events.at(-1)?.type).toBe("review_expired");
    expect(await actionCount()).toBe(0);
    expect((await s.create("risk", EXCEPTION)).created).toBe(true);
  });
});

describe("starting and recovering", () => {
  it("allows one active review per case, even with simultaneous requests", async () => {
    const { service: s } = service();
    const results = await Promise.all(Array.from({ length: 5 }, () => s.create("clean", APPROVAL)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.review.id)).size).toBe(1);
    await expect(s.create("nope", APPROVAL)).rejects.toThrow(/no case/);
  });

  it("carries out a saved decision after a crash, without repeating agents", async () => {
    const { service: s } = service();
    const { id } = await start(s, "risk");
    // The state left behind when the process stops just after saving a decision.
    await connection.db.insert(approvalDecisions).values({ reviewId: id, decision: "reject", comment: "No", reviewer: "Asha" });
    await connection.db.update(reviews).set({ status: "running" }).where(eq(reviews.id, id));
    const restarted = service();
    expect(await restarted.service.recover()).toEqual({ finished: 1, failed: 0 });
    expect((await s.history(id)).review.outcome).toMatchObject({ exitReason: "human_rejected" } satisfies Partial<ReviewOutcome>);
    expect(restarted.model.requests).toHaveLength(0);
    expect(await actionCount()).toBe(1);
  });

  it("marks a review stopped during agent work as failed, so the case can be reviewed again", async () => {
    const { service: s } = service();
    const { review } = await s.create("clean", EXCEPTION);
    await connection.db.update(reviews).set({ status: "running" }).where(eq(reviews.id, review.id));
    expect(await s.recover()).toEqual({ finished: 0, failed: 1 });
    expect((await s.history(review.id)).review.outcome).toMatchObject({ exitReason: "system_error" });
    expect((await s.create("clean", EXCEPTION)).created).toBe(true);
  });
});
