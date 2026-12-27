import type { HumanDecision, ReviewDetail } from "@onboarding/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNote, Pill, PrimaryButton, type Tone } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { formatMoment } from "../../lib/format.ts";
import { reviewQuery } from "../../lib/queries.ts";
import { usePreferences } from "../../lib/store.ts";
import { commentNeeded, describeFinding, failureReason, outputOf } from "./review-model.ts";
import { Bullets } from "./check-list.tsx";

const ADVICE: Record<"approve" | "reject" | "refer_for_manual_review", { tone: Tone; text: string }> = {
  approve: { tone: "good", text: "Approve" }, reject: { tone: "bad", text: "Reject" }, refer_for_manual_review: { tone: "warn", text: "Refer to a person" },
};

/** Keeps the AI's advice and the real decision visibly apart. Next to an open document it is `compact`, so the decision stays close. */
export function OutcomeCard({ review, compact }: { review: ReviewDetail; compact: boolean }) {
  const recommendation = outputOf(review, "recommendation");
  const findings = recommendation?.supportingFindingIds.map((id) => describeFinding(review, id)) ?? [];
  const reasons = [...new Set(outputOf(review, "policy")?.firedRules.map((r) => r.reason))].filter((reason) => !findings.includes(reason));
  return (
    <div className="card overflow-hidden">
      {recommendation && (
        <section aria-labelledby="advice" className="border-b border-line p-5 sm:p-6">
          <div className="mb-2 flex flex-wrap items-center gap-3"><h2 id="advice" className="text-lg font-bold">AI recommendation</h2><Pill tone={ADVICE[recommendation.decision].tone}>{ADVICE[recommendation.decision].text}</Pill></div>
          <p>{recommendation.rationale}</p>
          {!compact && <div className="mt-4 grid gap-5 empty:hidden sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {findings.length > 0 && <div><h3 className="mb-1.5 font-bold">Findings behind it</h3><Bullets items={findings} /></div>}
            {reasons.length > 0 && <div><h3 className="mb-1.5 font-bold">Why a person decides</h3><Bullets items={reasons} /></div>}
            {recommendation.nextSteps.length > 0 && <div><h3 className="mb-1.5 font-bold">Suggested next steps</h3><Bullets items={recommendation.nextSteps} /></div>}
          </div>}
        </section>
      )}
      <section aria-labelledby="final" className="bg-linear-to-r from-[#eefaf6] to-[#f3effd] p-5 sm:p-6">
        <h2 id="final" className="mb-2 text-lg font-bold">Final decision</h2>
        {review.status === "awaiting_approval" ? <DecisionForm review={review} /> : <FinalResult review={review} />}
      </section>
    </div>
  );
}

function FinalResult({ review }: { review: ReviewDetail }) {
  const { status, outcome, decision } = review;
  if (outcome?.status === "completed")
    return (
      <>
        <p className="font-semibold">{{ approved: "Approved", rejected: "Rejected", returned: "Returned for more information" }[outcome.finalDecision]}{outcome.decidedBy === "policy" ? " automatically. Every rule for automatic approval was met." : decision ? ` by ${decision.reviewer}, ${formatMoment(decision.decidedAt)}.` : " by a person."}</p>
        {decision?.comment && <p className="mt-1 break-words text-soft">“{decision.comment}”</p>}
        <p className="mt-2 text-sm text-soft">The action is simulated. No real account was opened or refused.</p>
      </>
    );
  if (outcome?.status === "failed") return <><p className="font-semibold">No decision was made, because the review failed.</p><p className="mt-1 break-words text-soft">{failureReason(review)}</p></>;
  if (status === "expired") return <p className="font-semibold">No decision was made in time, so this review expired. Start a new review from the case.</p>;
  return <p className="text-soft">Not decided yet.</p>;
}

const CHOICES: { value: HumanDecision["decision"]; label: string }[] = [{ value: "approve", label: "Approve" }, { value: "reject", label: "Reject" }, { value: "return", label: "Return for more information" }];

function DecisionForm({ review }: { review: ReviewDetail }) {
  const client = useQueryClient();
  const [decision, setDecision] = useState<HumanDecision["decision"] | null>(null);
  const [comment, setComment] = useState("");
  const [reviewer, setReviewer] = useState(() => usePreferences.getState().reviewer);
  const query = reviewQuery(review.id);
  const send = useMutation({
    mutationFn: (body: HumanDecision) => api.decide(review.id, body),
    onSuccess: (updated) => client.setQueryData(query.queryKey, updated),
    // Someone else may have decided first, so show the latest state.
    onError: () => void client.invalidateQueries({ queryKey: query.queryKey }),
  });
  const needed = decision !== null && commentNeeded(decision, review.recommendation);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!decision) return;
        usePreferences.getState().save({ reviewer: reviewer.trim() });
        send.mutate({ decision, comment: comment.trim() || null, reviewer: reviewer.trim() });
      }}
    >
      <p className="text-soft">The review is paused until you decide{review.approvalExpiresAt ? `. It expires on ${formatMoment(review.approvalExpiresAt)}` : ""}.</p>
      <fieldset className="mt-3">
        <legend className="sr-only">Your decision</legend>
        <div className="flex flex-wrap gap-2">
          {CHOICES.map((c) => (
            <label key={c.value} className="flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 font-semibold transition has-checked:border-brand has-checked:text-brand">
              <input type="radio" name="decision" required checked={decision === c.value} onChange={() => setDecision(c.value)} className="size-4 accent-brand" />{c.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_12rem] lg:grid-cols-1">
        <label><span className="mb-1 block text-sm font-semibold">Comment {needed ? "(required, because this differs from the AI or returns the case)" : "(optional)"}</span><textarea rows={2} maxLength={1000} required={needed} value={comment} onChange={(e) => setComment(e.target.value)} className="field" /></label>
        <label><span className="mb-1 block text-sm font-semibold">Your name</span><input required maxLength={100} autoComplete="name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="field" /></label>
      </div>
      {send.error && <div className="mt-3"><ErrorNote error={send.error} /></div>}
      <PrimaryButton type="submit" disabled={send.isPending} className="mt-4 max-sm:w-full">{send.isPending ? "Saving…" : "Confirm decision"}</PrimaryButton>
    </form>
  );
}
