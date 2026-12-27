import { REVIEW_STATUSES } from "@onboarding/contracts";
import { expect, it } from "vitest";
import { ACTIVE_STATUSES, assertTransition } from "../src/orchestration/policy/lifecycle.ts";

it("allows only the documented status changes", () => {
  const allowed = REVIEW_STATUSES.flatMap((from) => REVIEW_STATUSES.filter((to) => { try { assertTransition(from, to); return true; } catch { return false; } }).map((to) => `${from}>${to}`));
  expect(allowed).toEqual([
    "queued>running", "queued>failed", "running>awaiting_approval", "running>completed", "running>failed",
    "awaiting_approval>running", "awaiting_approval>expired", "awaiting_approval>failed",
  ]);
  // Must match the unique index in db/schema.ts.
  expect(ACTIVE_STATUSES).toEqual(["queued", "running", "awaiting_approval"]);
});
