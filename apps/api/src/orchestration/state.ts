import type {
  AutonomyMode, CheckResult, DocumentReport, HumanDecision, IdentityReport, OnboardingCase, PolicyOutcome,
  Recommendation, ReviewOutcome, RiskReport, StepRecord, SupervisorDecision, WorkflowError,
} from "@onboarding/contracts";
import { Annotation } from "@langchain/langgraph";

/** A field with one writer. A second write is a bug, so it stops the review instead of hiding it. */
const once = <T>(field: string) =>
  Annotation<T | undefined>({
    default: () => undefined,
    reducer: (current, next) => {
      if (next === undefined) return current;
      if (current !== undefined) throw new Error(`State field "${field}" was written twice.`);
      return next;
    },
  });

const list = <T>() => Annotation<T[]>({ default: () => [], reducer: (current, next) => [...current, ...next] });

/** The single source of truth for a running review. The comment names the only writer. */
export const ReviewState = Annotation.Root({
  reviewId: Annotation<string>(), //                             start
  caseData: Annotation<OnboardingCase>(), //                     start
  mode: Annotation<AutonomyMode>(), //                           start
  checks: once<CheckResult[]>("checks"), //                      initialize
  supervisorTurns: Annotation<number>({ default: () => 0, reducer: (_current, next) => next }), // supervisor
  supervisorDecisions: list<SupervisorDecision>(), //            supervisor
  documentReport: once<DocumentReport>("documentReport"), //     document_agent
  identityReport: once<IdentityReport>("identityReport"), //     identity_agent
  riskReport: once<RiskReport>("riskReport"), //                 risk_agent
  recommendation: once<Recommendation>("recommendation"), //     recommendation_agent
  policyOutcome: once<PolicyOutcome>("policyOutcome"), //        policy_evaluation
  humanDecision: once<HumanDecision>("humanDecision"), //        human_approval
  /** Every step's output, attempts and failure reasons, so a review can be understood later. */
  steps: list<StepRecord>(), //                                  each step adds its own record
  errors: list<WorkflowError>(), //                              any node
  outcome: once<ReviewOutcome>("outcome"), //                    finalize or fail_review
});

export type ReviewStateValue = typeof ReviewState.State;
export type ReviewStateUpdate = typeof ReviewState.Update;
