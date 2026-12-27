import type { CheckResult, DocumentType } from "@onboarding/contracts";
import type { DocumentSlice } from "../case-slices.ts";
import { checkBuilder, evidence } from "../check-helpers.ts";

const check = checkBuilder("document");
export const ADDRESS_PROOF_MAX_AGE_DAYS = 92;
const label = (type: DocumentType) => type.replace("_", " ");

export function requiredDocuments(employment: DocumentSlice["employment"]["type"]): DocumentType[] {
  const required: DocumentType[] = ["identity_proof", "address_proof"];
  if (employment === "salaried") required.push("employment_proof");
  if (employment === "self_employed") required.push("business_proof");
  return required;
}

export function runDocumentChecks(slice: DocumentSlice): CheckResult[] {
  const results: CheckResult[] = [];

  for (const type of requiredDocuments(slice.employment.type)) {
    const found = slice.documents.find((d) => d.type === type);
    results.push(
      found
        ? check(`REQUIRED_${type}`, "pass", "low", `The required ${label(type)} was supplied.`, [evidence(`documents.${found.id}.type`, type)])
        : check(`REQUIRED_${type}`, "fail", "high", `The required ${label(type)} is missing.`, [evidence("documents", null, type)], `Request a valid ${label(type)}.`),
    );
  }

  for (const d of slice.documents) {
    const at = (field: string) => `documents.${d.id}.${field}`;
    const name = `${label(d.type)} (${d.id})`;

    if (d.expiresOn !== null) {
      const expired = d.expiresOn < slice.submittedOn;
      results.push(check(`EXPIRY:${d.id}`, expired ? "fail" : "pass", expired ? "high" : "low",
        expired ? `The ${name} expired on ${d.expiresOn}.` : `The ${name} is in date.`,
        [evidence(at("expiresOn"), d.expiresOn, `on or after ${slice.submittedOn}`)],
        expired ? `Request a new ${label(d.type)} that is in date.` : null));
    } else if (d.type === "identity_proof") {
      results.push(check(`EXPIRY:${d.id}`, "unknown", "medium", `The ${name} has no expiry date.`, [evidence(at("expiresOn"), null)], "Confirm the expiry date of the identity proof."));
    }

    if (d.issuedOn === null) {
      results.push(check(`ISSUED:${d.id}`, "unknown", "medium", `The ${name} has no issue date.`, [evidence(at("issuedOn"), null)], `Confirm when the ${label(d.type)} was issued.`));
    } else {
      const ageDays = (Date.parse(slice.submittedOn) - Date.parse(d.issuedOn)) / 86_400_000;
      const future = ageDays < 0;
      const stale = d.type === "address_proof" && ageDays > ADDRESS_PROOF_MAX_AGE_DAYS;
      results.push(check(`ISSUED:${d.id}`, future || stale ? "fail" : "pass", future ? "high" : stale ? "medium" : "low",
        future ? `The ${name} is dated after the application.` : stale ? `The ${name} is more than three months old.` : `The ${name} has an acceptable issue date.`,
        [evidence(at("issuedOn"), d.issuedOn)],
        future ? "Ask the customer to explain the issue date." : stale ? "Request an address proof issued in the last three months." : null));
    }

    const needed = (["holderName", ...(d.type === "identity_proof" ? ["dateOfBirth"] : []), ...(d.type === "address_proof" ? ["address"] : []),
      ...(d.type === "employment_proof" || d.type === "business_proof" ? ["employerName"] : [])] as const) as readonly ("holderName" | "dateOfBirth" | "address" | "employerName")[];
    const blank = needed.filter((field) => d[field] === null);
    results.push(check(`DETAILS:${d.id}`, blank.length ? "unknown" : "pass", blank.length ? "medium" : "low",
      blank.length ? `The ${name} is missing key details: ${blank.join(", ")}.` : `The ${name} shows the details we need.`,
      needed.map((field) => evidence(at(field), d[field])),
      blank.length ? `Request a readable copy of the ${label(d.type)}.` : null));
  }
  return results;
}
