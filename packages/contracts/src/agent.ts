import { z } from "zod";

export const SPECIALISTS = ["document", "identity", "risk"] as const;
export const SpecialistNameSchema = z.enum(SPECIALISTS);
export const AgentNameSchema = z.enum(["supervisor", ...SPECIALISTS, "recommendation"]);
export type SpecialistName = z.infer<typeof SpecialistNameSchema>;
export type AgentName = z.infer<typeof AgentNameSchema>;

export const SeveritySchema = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof SeveritySchema>;
export const RiskLevelSchema = z.enum(["low", "medium", "high"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const EvidenceSchema = z.strictObject({
  field: z.string(),
  observed: z.string().nullable(),
  expected: z.string().nullable(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

/**
 * A fact established by code. Models can read checks but never write them.
 * `borderline` means the rule cannot settle it, so the specialist must judge it.
 */
export const CheckResultSchema = z.strictObject({
  id: z.string(),
  agent: SpecialistNameSchema,
  status: z.enum(["pass", "borderline", "fail", "unknown"]),
  severity: SeveritySchema,
  summary: z.string(),
  evidence: z.array(EvidenceSchema),
  nextStep: z.string().nullable(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

// ---------------------------------------------------------------------------
// What a specialist MODEL returns. Small on purpose: code adds ids and evidence.
// ---------------------------------------------------------------------------

export const JUDGEMENT_CODES = {
  document: ["NOTES_CONTRADICT_DOCUMENT", "DOCUMENT_UNCLEAR", "UNTRUSTED_INSTRUCTION", "NO_CONCERN"],
  identity: ["HARMLESS_VARIATION", "IDENTITY_CONFLICT", "ADDRESS_CONFLICT", "EMPLOYER_CONFLICT"],
  risk: ["FUNDS_NOT_EXPLAINED", "ACTIVITY_UNUSUAL", "COMBINED_WEAK_SIGNALS", "ACTIVITY_EXPLAINED"],
} as const satisfies Record<SpecialistName, readonly string[]>;

const sentence = z.string().trim().min(1).max(600);

const assessment = <const Codes extends readonly [string, ...string[]]>(codes: Codes) =>
  z.strictObject({
    summary: sentence,
    judgements: z
      .array(
        z.strictObject({
          code: z.enum(codes),
          severity: SeveritySchema,
          explanation: sentence,
          checkIds: z.array(z.string()),
          fields: z.array(z.string()),
        }),
      )
      .max(6),
    uncertainties: z.array(z.strictObject({ question: sentence, material: z.boolean() })).max(4),
    nextSteps: z.array(sentence).max(4),
  });

export const DocumentAssessmentSchema = assessment(JUDGEMENT_CODES.document);
export const IdentityAssessmentSchema = assessment(JUDGEMENT_CODES.identity);
export const RiskAssessmentSchema = assessment(JUDGEMENT_CODES.risk).extend({
  riskLevel: RiskLevelSchema,
  riskReasons: z.array(sentence).min(1).max(4),
});
export type DocumentAssessment = z.infer<typeof DocumentAssessmentSchema>;
export type IdentityAssessment = z.infer<typeof IdentityAssessmentSchema>;
export type RiskAssessment = z.infer<typeof RiskAssessmentSchema>;
export type SpecialistAssessment = DocumentAssessment | IdentityAssessment | RiskAssessment;

// ---------------------------------------------------------------------------
// What goes into workflow STATE. Built by code from validated model output.
// ---------------------------------------------------------------------------

export const FindingSchema = z.strictObject({
  id: z.string(),
  agent: SpecialistNameSchema,
  /** `check`: a rule failed. `judgement`: the agent's own interpretation. */
  origin: z.enum(["check", "judgement"]),
  code: z.string(),
  severity: SeveritySchema,
  description: z.string(),
  checkIds: z.array(z.string()),
  evidence: z.array(EvidenceSchema),
});
export type Finding = z.infer<typeof FindingSchema>;

export const AgentMetaSchema = z.strictObject({
  model: z.string(),
  promptVersion: z.string(),
  attempts: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});
export type AgentMeta = z.infer<typeof AgentMetaSchema>;

export const AgentErrorCodeSchema = z.enum([
  "timeout", "rate_limited", "unavailable", "auth", "refused", "invalid_output", "time_limit", "internal",
]);
export type AgentErrorCode = z.infer<typeof AgentErrorCodeSchema>;
export const AgentErrorSchema = z.strictObject({ code: AgentErrorCodeSchema, message: z.string() });
export type AgentError = z.infer<typeof AgentErrorSchema>;

const usable = <const A extends SpecialistName>(agent: A) =>
  z.strictObject({
    status: z.enum(["completed", "needs_review"]),
    agent: z.literal(agent),
    summary: z.string(),
    checks: z.array(CheckResultSchema),
    findings: z.array(FindingSchema),
    uncertainties: z.array(z.strictObject({ question: z.string(), material: z.boolean() })),
    nextSteps: z.array(z.string()),
    meta: AgentMetaSchema,
  });

/** Has no `findings` field, so code cannot mistake a failure for a clean report. */
const failed = <const A extends SpecialistName>(agent: A) =>
  z.strictObject({
    status: z.literal("failed"),
    agent: z.literal(agent),
    checks: z.array(CheckResultSchema),
    error: AgentErrorSchema,
    meta: AgentMetaSchema,
  });

const usableRisk = usable("risk").extend({ riskLevel: RiskLevelSchema, riskReasons: z.array(z.string()) });

export const DocumentReportSchema = z.discriminatedUnion("status", [usable("document"), failed("document")]);
export const IdentityReportSchema = z.discriminatedUnion("status", [usable("identity"), failed("identity")]);
export const RiskReportSchema = z.discriminatedUnion("status", [usableRisk, failed("risk")]);
export type DocumentReport = z.infer<typeof DocumentReportSchema>;
export type IdentityReport = z.infer<typeof IdentityReportSchema>;
export type RiskReport = z.infer<typeof RiskReportSchema>;
export type AgentReport = DocumentReport | IdentityReport | RiskReport;

/** The only input the Recommendation Agent accepts. Produced by the hand-off gate. */
export const ValidatedReportsSchema = z.strictObject({
  document: usable("document"),
  identity: usable("identity"),
  risk: usableRisk,
});
export type ValidatedReports = z.infer<typeof ValidatedReportsSchema>;

export const RecommendationSchema = z.strictObject({
  decision: z.enum(["approve", "reject", "refer_for_manual_review"]),
  rationale: z.string().trim().min(1).max(1200),
  whyNotOthers: sentence,
  supportingFindingIds: z.array(z.string()),
  limitations: z.array(sentence).max(5),
  nextSteps: z.array(sentence).max(5),
});
export type Recommendation = z.infer<typeof RecommendationSchema>;
