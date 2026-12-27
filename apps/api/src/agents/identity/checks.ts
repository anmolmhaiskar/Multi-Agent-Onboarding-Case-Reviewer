import type { CheckResult, Severity } from "@onboarding/contracts";
import type { IdentitySlice } from "../case-slices.ts";
import { checkBuilder, compareText, evidence } from "../check-helpers.ts";

const check = checkBuilder("identity");

/** Compares the application with the identity record and with every document, not only the ID. */
export function runIdentityChecks(slice: IdentitySlice): CheckResult[] {
  const results: CheckResult[] = [];

  const text = (id: string, what: string, field: string, observed: string | null, expected: string | null, severity: Severity) => {
    if (observed === null || expected === null) {
      results.push(check(id, "unknown", "medium", `The ${what} could not be compared because a value is missing.`, [evidence(field, observed, expected)], `Confirm the ${what}.`));
      return;
    }
    const outcome = compareText(observed, expected);
    results.push(
      outcome === "match" ? check(id, "pass", "low", `The ${what} matches.`, [evidence(field, observed, expected)])
      : outcome === "near" ? check(id, "borderline", "low", `The ${what} is similar but not identical.`, [evidence(field, observed, expected)])
      : check(id, "fail", severity, `The ${what} does not match.`, [evidence(field, observed, expected)], `Ask the customer to explain the different ${what}.`),
    );
  };
  const birthDate = (id: string, what: string, field: string, observed: string | null) => {
    const expected = slice.customer.dateOfBirth;
    const status = observed === null ? "unknown" : observed === expected ? "pass" : "fail";
    results.push(check(id, status, status === "fail" ? "high" : status === "unknown" ? "medium" : "low",
      status === "pass" ? `The ${what} matches.` : status === "fail" ? `The ${what} does not match.` : `The ${what} is missing.`,
      [evidence(field, observed, expected)], status === "pass" ? null : `Confirm the ${what}.`));
  };

  text("NAME:identity", "name on the identity record", "identity.fullName", slice.identity.fullName, slice.customer.fullName, "high");
  birthDate("BIRTH_DATE:identity", "birth date on the identity record", "identity.dateOfBirth", slice.identity.dateOfBirth);

  for (const d of slice.documents) {
    const at = (field: string) => `documents.${d.id}.${field}`;
    text(`NAME:${d.id}`, `name on ${d.id}`, at("holderName"), d.holderName, slice.customer.fullName, "high");
    if (d.type === "identity_proof" || d.dateOfBirth !== null) birthDate(`BIRTH_DATE:${d.id}`, `birth date on ${d.id}`, at("dateOfBirth"), d.dateOfBirth);
    if (d.type === "address_proof" || d.address !== null) text(`ADDRESS:${d.id}`, `address on ${d.id}`, at("address"), d.address, slice.address.registered, "high");
    if (d.type === "employment_proof" || d.type === "business_proof")
      text(`EMPLOYER:${d.id}`, `company name on ${d.id}`, at("employerName"), d.employerName, slice.employment.companyName, "medium");
  }
  return results;
}
