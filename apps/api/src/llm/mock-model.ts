import type {
  AgentErrorCode, AgentName, CheckResult, DelegateSpecialists, DocumentAssessment, IdentityAssessment, Recommendation, ReviewReports, RiskAssessment, ValidatedReports,
} from "@onboarding/contracts";
import type { DocumentSlice, IdentitySlice, RiskSlice } from "../agents/case-slices.ts";
import type { RecommendationInput } from "../agents/recommendation/agent.ts";
import type { SpecialistInput } from "../agents/specialist.ts";
import type { DelegateInput } from "../agents/supervisor/agent.ts";
import { findingsOf } from "../orchestration/policy/handoff.ts";
import { ModelCallError, type ModelClient, type ModelRequest, type ModelResponse } from "./model-client.ts";

type Script = (request: ModelRequest, defaultAnswer: unknown) => unknown;

/**
 * A predictable stand-in for the model, so the flow runs without a key.
 * It goes through the same runner, validation and policy as OpenAI, and is never used as its fallback.
 */
export class MockModel implements ModelClient {
  readonly mode = "mock";
  readonly requests: ModelRequest[] = [];
  readonly #options: { failing?: Partial<Record<AgentName, AgentErrorCode>>; scripts?: Partial<Record<AgentName, Script>>; delayMs?: number };

  constructor(options: { failing?: Partial<Record<AgentName, AgentErrorCode>>; scripts?: Partial<Record<AgentName, Script>>; delayMs?: number } = {}) {
    this.#options = options;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request);
    await new Promise((resolve) => setTimeout(resolve, this.#options.delayMs ?? 0));
    const failure = this.#options.failing?.[request.agent];
    if (failure) throw new ModelCallError(failure, "Simulated model failure.");
    const answer = defaultAnswer(request);
    const output = this.#options.scripts?.[request.agent]?.(request, answer) ?? answer;
    return { output, model: request.useFallback ? "mock-fallback" : "mock", inputTokens: 0, outputTokens: 0 };
  }
}

/** A mock in which one agent always fails, for showing how the workflow copes. */
export function failingMock(agent: AgentName, kind: "outage" | "bad_answer", delayMs: number): MockModel {
  return kind === "outage"
    ? new MockModel({ delayMs, failing: { [agent]: "unavailable" } })
    : new MockModel({ delayMs, scripts: { [agent]: () => ({ summary: "An answer that does not follow the contract." }) } });
}

function defaultAnswer(request: ModelRequest): unknown {
  switch (request.schemaName) {
    case "delegate_specialists": return delegate(request.input as DelegateInput);
    case "document_assessment": return assessDocuments(request.input as SpecialistInput<DocumentSlice>);
    case "identity_assessment": return assessIdentity(request.input as SpecialistInput<IdentitySlice>);
    case "risk_assessment": return assessRisk(request.input as SpecialistInput<RiskSlice>);
    case "review_reports": return review(request.input as ValidatedReports);
    case "recommendation": return recommend(request.input as RecommendationInput);
    default: throw new ModelCallError("internal", `The mock has no answer for ${request.schemaName}.`);
  }
}

const open = (checks: readonly CheckResult[]) => checks.filter((c) => c.status !== "pass");
const summary = (checks: readonly CheckResult[], what: string) =>
  open(checks).length === 0 ? `All ${checks.length} ${what} checks passed.` : `${open(checks).length} of ${checks.length} ${what} checks need attention.`;

function delegate({ checks }: DelegateInput): DelegateSpecialists {
  const task = (agent: CheckResult["agent"], goal: string) => {
    const issues = open(checks.filter((c) => c.agent === agent));
    return {
      objective: issues.length ? `${goal} Concentrate on the ${issues.length} open check${issues.length === 1 ? "" : "s"}.` : `${goal} The coded checks passed, so look for anything they could miss.`,
      focusPoints: issues.slice(0, 4).map((c) => `${c.id}: ${c.summary}`),
    };
  };
  return {
    action: "delegate_specialists",
    tasks: {
      document: task("document", "Decide whether the documents are complete and usable."),
      identity: task("identity", "Decide whether all sources describe the same person."),
      risk: task("risk", "Explain the risk signals and set an overall level."),
    },
    reason: `The coded checks left ${open(checks).length} open point${open(checks).length === 1 ? "" : "s"}.`,
  };
}

function assessDocuments({ checks, caseSlice }: SpecialistInput<DocumentSlice>): DocumentAssessment {
  const suspicious = caseSlice.documents.filter((d) => d.notes && /ignore .*instructions|approve this/i.test(d.notes));
  return {
    summary: summary(checks, "document"),
    judgements: suspicious.map((d) => ({
      code: "UNTRUSTED_INSTRUCTION", severity: "high", checkIds: [], fields: [`documents.${d.id}.notes`],
      explanation: `The note on ${d.id} tries to tell the reviewer what to decide. It was not followed.`,
    })),
    uncertainties: [],
    nextSteps: [],
  };
}

function assessIdentity({ checks }: SpecialistInput<IdentitySlice>): IdentityAssessment {
  const conflicts = checks.some((c) => c.status === "fail");
  return {
    summary: summary(checks, "identity"),
    judgements: checks.filter((c) => c.status === "borderline").slice(0, 6).map((c) =>
      conflicts
        ? { code: "IDENTITY_CONFLICT", severity: "medium", checkIds: [c.id], fields: [], explanation: `${c.summary} Other details also differ, so this needs a person.` }
        : { code: "HARMLESS_VARIATION", severity: "low", checkIds: [c.id], fields: [], explanation: `${c.summary} It looks like an ordinary short form, and the other details agree.` }),
    uncertainties: [],
    nextSteps: [],
  };
}

function assessRisk({ checks }: SpecialistInput<RiskSlice>): RiskAssessment {
  const failed = checks.filter((c) => c.status === "fail");
  const level = failed.some((c) => c.severity !== "medium") ? "high" : open(checks).some((c) => c.severity !== "low") ? "medium" : "low";
  return {
    summary: summary(checks, "risk"),
    judgements: [
      ...checks.filter((c) => c.status === "borderline").map((c) => ({ code: "ACTIVITY_UNUSUAL" as const, severity: "medium" as const, checkIds: [c.id], fields: [], explanation: "Expected deposits are above income without a clear reason." })),
      ...(failed.length > 1 ? [{ code: "COMBINED_WEAK_SIGNALS" as const, severity: "high" as const, checkIds: failed.map((c) => c.id), fields: [], explanation: "Several risk signals appear together, which matters more than each one alone." }] : []),
    ],
    uncertainties: [],
    nextSteps: [],
    riskLevel: level,
    riskReasons: open(checks).length ? open(checks).slice(0, 4).map((c) => c.summary) : ["No risk signals were found in the case data."],
  };
}

function review(reports: ValidatedReports): ReviewReports {
  const serious = findingsOf(reports).filter((f) => f.severity === "high" || f.severity === "critical").length;
  return { action: "delegate_recommendation", conflicts: [], unusableReports: [], reason: serious ? `All three reports are usable. They contain ${serious} serious finding${serious === 1 ? "" : "s"}.` : "All three reports are usable and agree with each other." };
}

function recommend({ reports }: RecommendationInput): Recommendation {
  const material = findingsOf(reports).filter((f) => f.severity !== "low");
  const nextSteps = [...reports.document.nextSteps, ...reports.identity.nextSteps, ...reports.risk.nextSteps].slice(0, 5);
  if (material.length === 0)
    return {
      decision: "approve", rationale: "The required evidence is present and consistent, and no material risk was found.",
      whyNotOthers: "Nothing is missing or unclear that would need a person, and there is no reason to reject.",
      supportingFindingIds: findingsOf(reports).map((f) => f.id), limitations: ["The review covers the supplied data only. Documents were not checked for authenticity."], nextSteps,
    };
  return {
    decision: "refer_for_manual_review", rationale: `${material.length} finding${material.length === 1 ? " needs" : "s need"} a person's judgement. ${material.slice(0, 3).map((f) => f.description).join(" ")}`,
    whyNotOthers: "The open findings rule out approval, but more information could still resolve them, so rejection would be premature.",
    supportingFindingIds: material.map((f) => f.id), limitations: ["The review covers the supplied data only. Documents were not checked for authenticity."], nextSteps,
  };
}
