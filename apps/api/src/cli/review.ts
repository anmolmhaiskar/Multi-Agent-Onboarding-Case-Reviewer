import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { AgentNameSchema, type AgentReport } from "@onboarding/contracts";
import { MemorySaver } from "@langchain/langgraph";
import { MemoryOutcomeRecorder } from "../actions/record-outcome.ts";
import { modelFromEnv } from "../config/env.ts";
import { MemoryTrace } from "../events/trace.ts";
import { MockModel } from "../llm/mock-model.ts";
import { DecisionError, ReviewRunner, type ReviewResult } from "../orchestration/review-runner.ts";
import { loadSampleCases } from "../sample-cases.ts";

const { values: args } = parseArgs({
  options: { case: { type: "string", default: "clean" }, mode: { type: "string", default: "exception" }, fail: { type: "string" }, json: { type: "boolean", default: false } },
});

const cases = loadSampleCases();
const selected = cases.find((c) => c.id === args.case);
if (!selected) exit(`Unknown case. Choose one of: ${cases.map((c) => c.id).join(", ")}`);
if (args.mode !== "exception" && args.mode !== "approval") exit("Unknown mode. Choose exception or approval.");
const failing = AgentNameSchema.optional().safeParse(args.fail);
if (!failing.success) exit(`Unknown agent. Choose one of: ${AgentNameSchema.options.join(", ")}`);

const envFile = new URL("../../../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

let model;
try {
  model = failing.data ? new MockModel({ delayMs: 250, failing: { [failing.data]: "unavailable" } }) : modelFromEnv(process.env);
} catch (error) {
  exit(error instanceof Error ? error.message : "Could not read the settings.");
}

const log = (line = "") => { if (!args.json) console.log(line); };
const heading = (text: string) => log(`\n${text}\n${"-".repeat(text.length)}`);
const trace = new MemoryTrace((e) => log(`  ${e.at.slice(11, 23)}  ${e.message}`));
const runner = new ReviewRunner({ model, trace, outcomes: new MemoryOutcomeRecorder(), checkpointer: new MemorySaver() });
const reviewId = randomUUID();

heading(`${selected.title} (${args.mode} mode, ${model.mode === "mock" ? "simulated AI" : "OpenAI"})`);
let result = await runner.start(reviewId, selected, args.mode === "exception" ? "human_review_on_exception" : "human_approval_required");
if (!args.json) showReview(result);

if (result.status === "awaiting_approval" && process.stdin.isTTY && !args.json) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  while (result.status === "awaiting_approval") {
    const decision = (await prompt.question("\nYour decision (approve, reject, return): ")).trim();
    if (!["approve", "reject", "return"].includes(decision)) continue;
    const comment = (await prompt.question("Comment (needed if you disagree or return it): ")).trim() || null;
    try {
      result = await runner.decide(reviewId, { decision, comment, reviewer: "Command-line reviewer" });
    } catch (error) {
      if (!(error instanceof DecisionError)) throw error;
      log(error.message);
    }
  }
  prompt.close();
}
if (args.json) console.log(JSON.stringify({ status: result.status, state: result.state, trace: trace.events }, null, 2));
else log(`\nStatus: ${result.status}${result.outcome ? ` (${result.outcome.exitReason})` : ""}`);

function showReview({ state }: ReviewResult) {
  for (const report of [state.documentReport, state.identityReport, state.riskReport]) if (report) showReport(report);
  if (state.recommendation) {
    const r = state.recommendation;
    heading(`Recommendation: ${r.decision}`);
    log(r.rationale);
    log(`Why not the others: ${r.whyNotOthers}`);
    for (const step of r.nextSteps) log(`  Next: ${step}`);
  }
  if (state.policyOutcome) {
    heading(`Policy: ${state.policyOutcome.requiresHuman ? "a person must decide" : "automatic approval allowed"}`);
    for (const { rule, reason } of state.policyOutcome.firedRules) log(`  ${rule}: ${reason}`);
  }
}

function showReport(report: AgentReport) {
  heading(`${report.agent} agent: ${report.status} (${report.meta.model}, ${report.meta.attempts} attempt${report.meta.attempts === 1 ? "" : "s"})`);
  if (report.status === "failed") return log(report.error.message);
  log(report.summary);
  if ("riskLevel" in report) log(`Risk level: ${report.riskLevel}`);
  for (const f of report.findings) {
    log(`  [${f.severity}] ${f.description}`);
    for (const e of f.evidence) log(`      ${e.field}: ${e.observed ?? "missing"}${e.expected === null ? "" : ` (expected ${e.expected})`}`);
  }
}

function exit(message: string): never {
  console.error(message);
  process.exit(1);
}
