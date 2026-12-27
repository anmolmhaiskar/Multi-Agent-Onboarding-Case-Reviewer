import { z } from "zod";

const text = z.string().trim().min(1).max(300);
const isoDate = z.iso.date();

export const DocumentTypeSchema = z.enum(["identity_proof", "address_proof", "employment_proof", "business_proof", "other"]);

/** Details transcribed from a supporting document. `null` means "not readable or not supplied". */
export const CaseDocumentSchema = z.strictObject({
  id: z.string().regex(/^[A-Z0-9-]{1,20}$/),
  type: DocumentTypeSchema,
  issuedOn: isoDate.nullable(),
  expiresOn: isoDate.nullable(),
  holderName: text.nullable(),
  dateOfBirth: isoDate.nullable(),
  address: text.nullable(),
  employerName: text.nullable(),
  notes: z.string().max(1000).nullable(),
});

/** `null` means the indicator was never supplied. It must never be read as "no risk". */
export const RiskIndicatorsSchema = z.strictObject({
  sanctions: z.enum(["none", "possible_match", "confirmed_match"]).nullable(),
  politicallyExposed: z.boolean().nullable(),
  suspiciousActivity: z.boolean().nullable(),
});

export const OnboardingCaseSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    title: text,
    synthetic: z.literal(true),
    /** Documents are assessed as of this date, so a review gives the same result whenever it runs. */
    submittedOn: isoDate,
    customer: z.strictObject({ fullName: text, dateOfBirth: isoDate, nationality: text }),
    identity: z.strictObject({ fullName: text, dateOfBirth: isoDate, documentNumber: text }),
    address: z.strictObject({ registered: text }),
    employment: z.strictObject({
      type: z.enum(["salaried", "self_employed", "not_employed"]),
      occupation: text.nullable(),
      /** The employer, or the customer's own business when self-employed. */
      companyName: text.nullable(),
    }),
    financial: z.strictObject({
      annualIncome: z.number().nonnegative(),
      expectedAnnualDeposits: z.number().nonnegative(),
      sourceOfFunds: text.nullable(),
    }),
    documents: z.array(CaseDocumentSchema).max(20),
    riskIndicators: RiskIndicatorsSchema,
  })
  .refine((c) => new Set(c.documents.map((d) => d.id)).size === c.documents.length, {
    path: ["documents"],
    message: "Document ids must be unique",
  });

export type DocumentType = z.infer<typeof DocumentTypeSchema>;
export type CaseDocument = z.infer<typeof CaseDocumentSchema>;
export type OnboardingCase = z.infer<typeof OnboardingCaseSchema>;
