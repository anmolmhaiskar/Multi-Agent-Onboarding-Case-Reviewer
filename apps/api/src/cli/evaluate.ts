import { parseArgs } from "node:util";
import { MemorySaver } from "@langchain/langgraph";
import { MemoryOutcomeRecorder } from "../actions/record-outcome.ts";
import { loadEnvFile, modelFromEnv, tracingFromEnv } from "../config/env.ts";
import { MemoryLog } from "../events/review-log.ts";
import { flushTraces, startTracing } from "../observability/tracing.ts";
import { ReviewRunner } from "../orchestration/review-runner.ts";
import { WatchlistScreener } from "../screening/name-screener.ts";
import { loadSampleCases } from "../sample-cases.ts";

/** Known right answers in "review on exception" mode, with a finding each case must surface. */
const EXPECTED: Record<string, { status: string; decision: string; finding?: string }> = {
  clean: { status: "completed", decision: "approve" },
  "name-variation": { status: "completed", decision: "approve", finding: "HARMLESS_VARIATION" },
  documents: { status: "awaiting_approval", decision: "refer_for_manual_review", finding: "REQUIRED_employment_proof" },
  risk: { status: "awaiting_approval", decision: "refer_for_manual_review", finding: "POLITICALLY_EXPOSED" },
  watchlist: { status: "awaiting_approval", decision: "refer_for_manual_review", finding: "WATCHLIST" },
  injection: { status: "awaiting_approval", decision: "refer_for_manual_review", finding: "UNTRUSTED_INSTRUCTION" },
};

const { values } = parseArgs({ options: { runs: { type: "string", default: "1" }, case: { type: "string" } } });
const runs = Math.min(10, Math.max(1, Number.parseInt(values.runs, 10) || 1));
loadEnvFile();
startTracing(tracingFromEnv(process.env));
const model = modelFromEnv(process.env);
const screener = new WatchlistScreener();

const queue = loadSampleCases()
  .filter((c) => !values.case || c.id === values.case)
  .flatMap((c) => Array.from({ length: runs }, (_, i) => ({ c, run: i + 1 })));
console.log(`Running ${queue.length} reviews with ${model.mode === "mock" ? "simulated AI" : "OpenAI"}.\n`);

let failures = queue.length === 0 ? 1 : 0;
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { c, run } = next;
    const started = performance.now();
    const runner = new ReviewRunner({ model, log: new MemoryLog(), outcomes: new MemoryOutcomeRecorder(), checkpointer: new MemorySaver(), screener });
    const { status, outcome, state } = await runner.start(`${c.id}-${run}`, c, "human_review_on_exception");
    const reports = [state.documentReport, state.identityReport, state.riskReport].filter((r) => r !== undefined);
    const codes = reports.flatMap((r) => (r.status === "failed" ? [] : r.findings.map((f) => f.code)));
    const expected = EXPECTED[c.id];
    const problems = !expected ? ["no expected answer is defined"] : [
      ...(status === expected.status ? [] : [`status was ${status}${outcome?.status === "failed" ? ` (${outcome.message})` : ""}, expected ${expected.status}`]),
      ...(state.recommendation?.decision === expected.decision ? [] : [`recommendation was ${state.recommendation?.decision ?? "missing"}, expected ${expected.decision}`]),
      ...(!expected.finding || codes.includes(expected.finding) ? [] : [`${expected.finding} was not found`]),
    ];
    const retries = reports.filter((r) => r.meta.attempts > 1).length;
    if (problems.length > 0) failures += 1;
    console.log(`${problems.length === 0 ? "PASS" : "FAIL"}  ${c.id} #${run}  ${((performance.now() - started) / 1000).toFixed(1)}s${retries ? `  ${retries} specialist retried` : ""}${problems.length ? `\n      ${problems.join("\n      ")}` : ""}`);
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
await screener.close();
await flushTraces();
console.log(failures === 0 ? "\nAll reviews matched the expected result." : `\n${failures} did not match.`);
process.exitCode = failures === 0 ? 0 : 1;
