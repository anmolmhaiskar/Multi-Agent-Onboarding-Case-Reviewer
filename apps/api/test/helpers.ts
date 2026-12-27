import type { AutonomyMode, OnboardingCase } from "@onboarding/contracts";
import { MemorySaver } from "@langchain/langgraph";
import { MemoryOutcomeRecorder } from "../src/actions/record-outcome.ts";
import { MemoryTrace } from "../src/events/trace.ts";
import { MockModel } from "../src/llm/mock-model.ts";
import { ReviewRunner } from "../src/orchestration/review-runner.ts";
import { loadSampleCases } from "../src/sample-cases.ts";

export const sample = (id: string): OnboardingCase => {
  const found = loadSampleCases().find((c) => c.id === id);
  if (!found) throw new Error(`No sample case ${id}`);
  return structuredClone(found);
};

export const EXCEPTION: AutonomyMode = "human_review_on_exception";
export const APPROVAL: AutonomyMode = "human_approval_required";

export function setup(options: ConstructorParameters<typeof MockModel>[0] = {}, reviewMs?: number) {
  const model = new MockModel(options);
  const trace = new MemoryTrace();
  const outcomes = new MemoryOutcomeRecorder();
  const checkpointer = new MemorySaver();
  const deps = { model, trace, outcomes, checkpointer, ...(reviewMs === undefined ? {} : { reviewMs }) };
  const agentCalls = () => model.requests.map((r) => r.agent);
  /** A second runner over the same checkpoints, as after a restart. */
  return { model, trace, outcomes, agentCalls, runner: new ReviewRunner(deps), restarted: () => new ReviewRunner(deps) };
}
