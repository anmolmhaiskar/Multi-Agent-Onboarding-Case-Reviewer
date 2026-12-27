import type { ReviewDetail, ReviewStatus } from "@onboarding/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { OutcomeCard } from "../src/features/reviews/outcome-card.tsx";

beforeAll(() => { vi.stubGlobal("localStorage", { getItem: () => null }); });

const show = (status: ReviewStatus, compact = false) => {
  const review = { id: "r", status, outcome: null, decision: null, approvalExpiresAt: null, steps: [], events: [], caseSnapshot: { documents: [] } } as unknown as ReviewDetail;
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><OutcomeCard review={review} compact={compact} /></QueryClientProvider>);
};

describe("final decision", () => {
  it("offers the form exactly when a person must decide, also next to an open document", () => {
    expect(show("awaiting_approval")).toContain("Confirm decision");
    expect(show("awaiting_approval", true)).toContain("Confirm decision");
    for (const status of ["running", "expired", "failed", "completed"] as const) expect(show(status)).not.toContain("Confirm decision");
  });
});
