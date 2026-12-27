import type { AgentError, CheckResult, Monitoring, PolicyRule, RuleBook, ScreeningRow } from "@onboarding/contracts";
import { MemorySaver } from "@langchain/langgraph";
import { desc, eq, sql } from "drizzle-orm";
import { MemoryOutcomeRecorder } from "../actions/record-outcome.ts";
import type { Database } from "../db/client.ts";
import { cases, reviews, reviewSteps } from "../db/schema.ts";
import { MemoryLog } from "../events/review-log.ts";
import { MockModel } from "../llm/mock-model.ts";
import { buildReviewGraph } from "../orchestration/graph.ts";
import { ruleBook } from "../orchestration/policy/rulebook.ts";

const RECENT_FAILURES = 20;

/** Read-only summaries for the monitoring, screening and rules pages. */
export class Insights {
  readonly #db: Database;
  #graph: Promise<Monitoring["graph"]> | undefined;

  constructor(db: Database) {
    this.#db = db;
  }

  async monitoring(): Promise<Monitoring> {
    const [statuses, steps, [time], failures, graph] = await Promise.all([
      this.#db.select({ status: reviews.status, count: sql<number>`count(*)::int` }).from(reviews).groupBy(reviews.status),
      this.#db.select({
        step: reviewSteps.step,
        runs: sql<number>`count(*)::int`,
        failed: sql<number>`(count(*) filter (where ${reviewSteps.status} = 'failed'))::int`,
        retried: sql<number>`(count(*) filter (where jsonb_array_length(${reviewSteps.attempts}) > 1))::int`,
        averageMs: sql<number>`round(avg(${reviewSteps.durationMs}))::int`,
      }).from(reviewSteps).groupBy(reviewSteps.step),
      this.#averageReviewTime(),
      this.#db.select({ reviewId: reviews.id, caseId: reviews.caseId, snapshot: reviews.caseSnapshot, outcome: reviews.outcome, at: reviews.updatedAt, step: reviewSteps.step, error: reviewSteps.error })
        .from(reviews).leftJoin(reviewSteps, sql`${reviewSteps.reviewId} = ${reviews.id} and ${reviewSteps.status} = 'failed'`)
        .where(eq(reviews.status, "failed")).orderBy(desc(reviews.updatedAt)).limit(RECENT_FAILURES),
      (this.#graph ??= describeGraph()),
    ]);
    return {
      reviews: Object.fromEntries(statuses.map((s) => [s.status, s.count])),
      averageMs: time?.ms ?? null,
      steps,
      failures: failures.map(({ snapshot, outcome, at, error, ...rest }) => ({
        ...rest, customer: snapshot.customer.fullName, at: at.toISOString(), code: (error as AgentError | null)?.code ?? null,
        message: outcome?.status === "failed" && outcome.exitReason !== "agent_failed" ? outcome.message : null,
      })),
      graph,
    };
  }

  /** Every case with the watchlist result of its latest review. A case never reviewed has no result. */
  async screening(): Promise<ScreeningRow[]> {
    const [rows, latest] = await Promise.all([
      this.#db.select({ id: cases.id, payload: cases.payload }).from(cases).orderBy(desc(cases.createdAt), cases.id).limit(200),
      this.#db.selectDistinctOn([reviews.caseId], { caseId: reviews.caseId, reviewId: reviews.id, at: reviewSteps.startedAt, output: reviewSteps.output })
        .from(reviewSteps).innerJoin(reviews, eq(reviews.id, reviewSteps.reviewId)).where(eq(reviewSteps.step, "coded_checks")).orderBy(reviews.caseId, desc(reviews.createdAt)),
    ]);
    const byCase = new Map(latest.map((r) => [r.caseId, r]));
    return rows.map(({ id, payload }) => {
      const review = byCase.get(id);
      const check = (review?.output as CheckResult[] | null | undefined)?.find((c) => c.id === "WATCHLIST");
      return {
        caseId: id, customer: payload.customer.fullName, nationality: payload.customer.nationality, indicators: payload.riskIndicators,
        watchlist: review && check ? { status: check.status, summary: check.summary, reviewId: review.reviewId, at: review.at.toISOString() } : null,
      };
    });
  }

  /** The rules the code really uses, with how often each approval rule asked for a person. */
  async rules(): Promise<RuleBook> {
    const rule = sql<PolicyRule>`fired ->> 'rule'`;
    const counts = await this.#db.select({ rule, count: sql<number>`count(distinct ${reviews.id})::int` })
      .from(reviews).innerJoin(sql`jsonb_array_elements(${reviews.policyOutcome} -> 'firedRules') as fired`, sql`true`).groupBy(rule);
    const used = new Map(counts.map((c) => [c.rule, c.count]));
    const book = ruleBook();
    return { ...book, approval: book.approval.map((r) => ({ ...r, used: used.get(r.rule) ?? 0 })) };
  }

  /** From the start of a review until it ended or began to wait for a person. */
  #averageReviewTime() {
    return this.#db.select({ ms: sql<number | null>`round(avg(ms))::int` }).from(sql`(
      select extract(epoch from coalesce(min(at) filter (where type = 'approval_requested'), max(at) filter (where type = 'review_completed')) - min(at)) * 1000 as ms
      from review_events group by review_id) as times`);
  }
}

/** Read from the compiled workflow, so the picture can never differ from what runs. */
async function describeGraph(): Promise<Monitoring["graph"]> {
  const graph = await buildReviewGraph({
    reviewId: "drawing", model: new MockModel(), log: new MemoryLog(), outcomes: new MemoryOutcomeRecorder(),
    screener: { screen: async () => ({ status: "clear" }) }, signal: new AbortController().signal,
  }, new MemorySaver()).getGraphAsync();
  return {
    nodes: Object.keys(graph.nodes),
    edges: graph.edges.map((e) => ({ from: e.source, to: e.target, conditional: e.conditional ?? false })),
  };
}

