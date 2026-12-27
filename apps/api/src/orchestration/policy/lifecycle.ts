import { REVIEW_STATUSES, type ReviewStatus } from "@onboarding/contracts";

/** Every allowed status change. Anything not listed is refused. */
const ALLOWED: Record<ReviewStatus, readonly ReviewStatus[]> = {
  queued: ["running", "failed"],
  running: ["awaiting_approval", "completed", "failed"],
  awaiting_approval: ["running", "expired", "failed"],
  completed: [],
  expired: [],
  failed: [],
};

export const ACTIVE_STATUSES = REVIEW_STATUSES.filter((s) => ALLOWED[s].length > 0);

export function assertTransition(from: ReviewStatus, to: ReviewStatus): void {
  if (!ALLOWED[from].includes(to)) throw new Error(`A review cannot go from ${from} to ${to}.`);
}
