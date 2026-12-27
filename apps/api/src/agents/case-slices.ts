import type { OnboardingCase, SpecialistName } from "@onboarding/contracts";

type Section = Exclude<keyof OnboardingCase, "id" | "title" | "synthetic" | "submittedOn">;

/** Every section of a case has an owner. Adding a section without one is a compile error. */
export const SECTION_OWNERS = {
  customer: ["identity"],
  identity: ["identity"],
  address: ["identity"],
  employment: ["document", "identity", "risk"],
  financial: ["risk"],
  documents: ["document", "identity"],
  riskIndicators: ["risk"],
} as const satisfies Record<Section, readonly SpecialistName[]>;

/** Each specialist sees only what its own goal needs. */
export const documentSlice = (c: OnboardingCase) => ({
  submittedOn: c.submittedOn,
  employment: { type: c.employment.type },
  documents: c.documents,
});
export const identitySlice = (c: OnboardingCase) => ({
  customer: { fullName: c.customer.fullName, dateOfBirth: c.customer.dateOfBirth },
  identity: c.identity,
  address: c.address,
  employment: { companyName: c.employment.companyName },
  // Notes are the Document Agent's job, so they are left out here.
  documents: c.documents.map(({ id, type, holderName, dateOfBirth, address, employerName }) => ({
    id, type, holderName, dateOfBirth, address, employerName,
  })),
});
export const riskSlice = (c: OnboardingCase) => ({
  employment: { type: c.employment.type, occupation: c.employment.occupation },
  financial: c.financial,
  riskIndicators: c.riskIndicators,
});

export type DocumentSlice = ReturnType<typeof documentSlice>;
export type IdentitySlice = ReturnType<typeof identitySlice>;
export type RiskSlice = ReturnType<typeof riskSlice>;

/**
 * Flattens a slice into `path -> value`, for example `documents.DOC-2.address`.
 * Agents cite these paths, and code looks the values up, so evidence cannot be invented.
 */
export function toFacts(value: unknown, prefix = ""): Map<string, string | null> {
  const facts = new Map<string, string | null>();
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const name = Array.isArray(value) && hasId(child) ? child.id : key;
      for (const [path, leaf] of toFacts(child, prefix ? `${prefix}.${name}` : name)) facts.set(path, leaf);
    }
  } else {
    facts.set(prefix, value === null ? null : String(value));
  }
  return facts;
}
const hasId = (v: unknown): v is { id: string } =>
  typeof v === "object" && v !== null && "id" in v && typeof v.id === "string";
