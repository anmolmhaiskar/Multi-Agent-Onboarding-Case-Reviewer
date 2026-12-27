import type { CaseDocument, Evidence, OnboardingCase } from "@onboarding/contracts";
import { formatAmount, formatDate, humanise } from "../../lib/format.ts";

/** Turns technical field names and values into words a reviewer uses. */

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const DOCUMENT_FIELDS: Record<string, string> = {
  type: "Type", issuedOn: "Issue date", expiresOn: "Expiry date", holderName: "Name", dateOfBirth: "Date of birth", address: "Address", employerName: "Company", notes: "Note",
};
const CASE_FIELDS: Record<string, string> = {
  documents: "Documents", "customer.fullName": "Customer name", "identity.fullName": "Name on the identity record", "identity.dateOfBirth": "Date of birth on the identity record",
  "financial.expectedAnnualDeposits": "Expected yearly deposits", "financial.annualIncome": "Yearly income", "financial.sourceOfFunds": "Source of funds",
  "riskIndicators.sanctions": "Sanctions", "riskIndicators.politicallyExposed": "Politically exposed", "riskIndicators.suspiciousActivity": "Suspicious activity",
};

export const documentName = (d: Pick<CaseDocument, "type">) => humanise(d.type);

/**
 * Replaces document ids with their names, and formats dates, in every sentence of a saved result.
 * Ids inside check ids ("NAME:DOC-2") and field names ("documents.DOC-2.address") are left alone, because code looks them up.
 */
export function inPlainWords<T>(saved: T, documents: readonly CaseDocument[]): T {
  const names = documents.map((d) => {
    const name = documentName(d).toLowerCase();
    // With two documents of one type, only the id tells them apart.
    return { id: d.id, name: documents.filter((other) => other.type === d.type).length > 1 ? `${name} ${d.id}` : name };
  });
  const rewrite = (sentence: string) => {
    let text = sentence;
    for (const { id, name } of names) {
      text = text.replaceAll(` (${id})`, "").replaceAll(new RegExp(`(?<![\\w:.#/-])(?:the )?${id}(?![\\w-])`, "gi"), (_, at: number) => (at === 0 ? `The ${name}` : `the ${name}`));
    }
    return text.replaceAll(ISO_DATE, (iso) => formatDate(iso));
  };
  const visit = (value: unknown): unknown =>
    typeof value === "string" ? rewrite(value)
    : Array.isArray(value) ? value.map(visit)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, visit(v)]))
    : value;
  return visit(saved) as T;
}

/** The document a field belongs to, or `null` when it is part of the application itself. */
export const documentOfField = (field: string): string | null => /^documents\.([^.]+)\./.exec(field)?.[1] ?? null;

function value(field: string, raw: string): string {
  if (raw === "true") return "yes";
  if (raw === "false") return "no";
  if (field.startsWith("financial.") && /^\d+(\.\d+)?$/.test(raw)) return formatAmount(Number(raw));
  if (/^[a-z]+(_[a-z]+)+$/.test(raw)) return humanise(raw).toLowerCase();
  return raw.replaceAll(ISO_DATE, (iso) => formatDate(iso));
}

export function describeEvidence({ documents }: Pick<OnboardingCase, "documents">, { field, observed, expected }: Evidence): string {
  const documentId = documentOfField(field);
  const document = documents.find((d) => d.id === documentId);
  const part = DOCUMENT_FIELDS[field.split(".").at(-1) ?? ""];
  const label = document && part ? `${part} on the ${documentName(document).toLowerCase()}` : CASE_FIELDS[field] ?? field;
  const wanted = expected !== null && expected !== observed ? ` (expected: ${value(field, expected)})` : "";
  return `${label}: ${observed === null ? "missing" : value(field, observed)}${wanted}`;
}
