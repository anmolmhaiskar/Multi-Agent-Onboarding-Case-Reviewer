import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { AgentNameSchema, type TraceEvent } from "@onboarding/contracts";
import { z } from "zod";
import { approvalTtlFromEnv, databaseUrlFromEnv, loadEnvFile, modelFromEnv, tracingFromEnv } from "../config/env.ts";
import { connect } from "../db/client.ts";
import { failingMock } from "../llm/mock-model.ts";
import { DecisionError } from "../orchestration/review-runner.ts";
import { WatchlistScreener } from "../screening/name-screener.ts";
import { flushTraces, startTracing } from "../observability/tracing.ts";
import { ReviewService } from "../services/review-service.ts";
import { renderDetails, renderShort } from "./render.ts";

const HELP = `pnpm review --case <id> [--mode exception|approval] [--details]   run a review
pnpm review --list                                                see saved reviews
pnpm review --show <review id> [--details]                        read a saved review
pnpm review --decide <review id>                                  decide a waiting review
pnpm review --recover                                             clean up reviews interrupted by a crash or Ctrl+C
Add --fail <agent> to simulate a failure, and --how outage|bad-answer to choose the kind.`;

const { values: args } = parseArgs({
  options: {
    case: { type: "string" }, mode: { type: "string", default: "exception" }, details: { type: "boolean", default: false }, list: { type: "boolean", default: false },
    show: { type: "string" }, decide: { type: "string" }, recover: { type: "boolean", default: false }, fail: { type: "string" }, how: { type: "string", default: "outage" }, help: { type: "boolean", default: false },
  },
});

const print = (lines: string[]) => console.log(lines.join("\n"));
const SHORT_EVENTS: TraceEvent["type"][] = ["checks_completed", "agent_completed", "agent_retry", "agent_failed"];
const interactive = Boolean(process.stdin.isTTY);

function chooseModel() {
  if (!args.fail) return modelFromEnv(process.env);
  const agent = AgentNameSchema.safeParse(args.fail);
  if (!agent.success) throw new UsageError(`Unknown agent. Choose one of: ${AgentNameSchema.options.join(", ")}`);
  if (args.how === "outage") return failingMock(agent.data, "outage", 250);
  if (args.how === "bad-answer") return failingMock(agent.data, "bad_answer", 250);
  throw new UsageError("Unknown failure. Choose outage or bad-answer.");
}
class UsageError extends Error {}

async function main() {
  if (args.help || !(args.case || args.list || args.show || args.decide || args.recover)) return console.log(HELP);
  if (args.mode !== "exception" && args.mode !== "approval") throw new UsageError("Unknown mode. Choose exception or approval.");
  for (const id of [args.show, args.decide]) if (id !== undefined && !z.uuid().safeParse(id).success) throw new UsageError("That is not a review id. Use --list to find one.");
  loadEnvFile();
  startTracing(tracingFromEnv(process.env));
  const model = chooseModel();
  const connection = connect(databaseUrlFromEnv(process.env));
  const screener = new WatchlistScreener();
  try {
    const service = new ReviewService({
      ...connection, model, screener, approvalTtlMs: approvalTtlFromEnv(process.env),
      onMessage: (_id, m) => { if (m.kind === "event" && (args.details || SHORT_EVENTS.includes(m.event.type))) console.log(`  ${m.event.message}`); },
    });
    await service.expireOverdue();

    if (args.recover) {
      const { finished, failed } = await service.recover();
      return console.log(`${finished} finished from a saved decision, ${failed} marked as failed.`);
    }
    if (args.list) {
      const rows = await service.list();
      return print(rows.length === 0 ? ["No reviews yet."] : rows.map((r) => `${r.id}  ${r.createdAt.toISOString().slice(0, 16).replace("T", " ")}  ${r.caseId.padEnd(15)} ${r.status}${r.outcome ? ` (${r.outcome.exitReason})` : ""}`));
    }

    let reviewId = args.show ?? args.decide;
    if (!reviewId && args.case) {
      const { review, created } = await service.create(args.case, args.mode === "exception" ? "human_review_on_exception" : "human_approval_required");
      reviewId = review.id;
      if (created) {
        console.log(`${review.caseSnapshot.title} (${args.mode} mode, ${model.mode === "mock" ? "simulated AI" : "OpenAI"})\n`);
        await service.run(reviewId);
      } else {
        console.log(`This case already has a review in progress (${review.status}), so here it is.`);
      }
    }
    if (!reviewId) return;

    let history = await service.history(reviewId);
    print([...(args.details ? renderDetails(history) : []), ...renderShort(history)]);
    if (history.review.status === "awaiting_approval" && interactive && !args.show) {
      await askForDecision(service, reviewId);
      history = await service.history(reviewId);
      print(renderShort(history).slice(-3));
    }
    console.log(`\nReview id: ${reviewId}${args.details ? "" : `\nFull record: pnpm review --show ${reviewId} --details`}`);
    if (history.review.status === "awaiting_approval") console.log(`Decide later: pnpm review --decide ${reviewId}`);
  } finally {
    await flushTraces();
    await screener.close();
    await connection.close();
  }
}

/** Leaving the answer empty keeps the review waiting. It is saved, so it can be decided later. */
async function askForDecision(service: ReviewService, reviewId: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const decision = (await prompt.question("\nYour decision (approve, reject, return, or Enter to decide later): ")).trim();
      if (!decision) return;
      if (!["approve", "reject", "return"].includes(decision)) continue;
      const comment = (await prompt.question("Comment (needed if you disagree or return it): ")).trim() || null;
      try {
        await service.decide(reviewId, { decision, comment, reviewer: userInfo().username });
        return;
      } catch (error) {
        if (!(error instanceof DecisionError)) throw error;
        console.log(error.message);
      }
    }
  } finally {
    prompt.close();
  }
}

main().catch((error: unknown) => {
  const code = (error as { cause?: { code?: string }; code?: string }).cause?.code ?? (error as { code?: string }).code;
  if (code === "ECONNREFUSED") console.error("Postgres is not running. Start it with: pnpm db:setup");
  else if (code === "42P01") console.error("The tables do not exist yet. Create them with: pnpm db:setup");
  else console.error(error instanceof Error ? error.message : "Something went wrong.");
  process.exitCode = 1;
});
