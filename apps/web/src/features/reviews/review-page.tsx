import type { ReviewDetail } from "@onboarding/contracts";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ErrorNote, Icon, Loading, PrimaryButton, ReviewPill } from "../../components/ui.tsx";
import { formatDuration } from "../../lib/format.ts";
import { DocumentPoints, DocumentViewer } from "./document-viewer.tsx";
import { OutcomeCard } from "./outcome-card.tsx";
import { ReviewChecklist } from "./review-checklist.tsx";
import { isFinished, workingTime } from "./review-model.ts";
import { useReview } from "./use-review.ts";

export default function ReviewPage({ id }: { id: string }) {
  const { review, error, retry, reconnecting } = useReview(id);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const closeDocument = useCallback(() => setDocumentId(null), []);
  if (!review) return error ? <ErrorNote error={error} onRetry={retry} /> : <Loading label="Loading the review" />;

  const split = documentId !== null;
  const firstDocument = review.caseSnapshot.documents[0]?.id;
  const hasOutcome = review.recommendation !== null || isFinished(review.status);
  return (
    <>
      {/* The review stays mounted when a document opens, so a half-written comment is kept. */}
      <div className={split ? "lg:fixed lg:inset-y-0 lg:right-0 lg:z-30 lg:w-[40vw] lg:overflow-y-auto lg:overscroll-contain lg:bg-[#fafaff] lg:p-5" : ""}>
        <ReviewHeader review={review} onViewDocuments={!split && firstDocument ? () => setDocumentId(firstDocument) : undefined} />
        {reconnecting && <p role="status" className="mb-4 rounded-2xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn">The live connection was lost. Reconnecting. The review continues on the server.</p>}
        {split && <div className="mb-5 max-lg:hidden"><DocumentPoints review={review} documentId={documentId} /></div>}
        <div className={`grid grid-cols-1 items-start gap-5 ${hasOutcome && !split ? "lg:grid-cols-2" : ""}`}>
          {hasOutcome && <OutcomeCard review={review} compact={split} />}
          <ReviewChecklist review={review} onOpenDocument={setDocumentId} />
        </div>
      </div>
      {split && (
        <DocumentViewer caseId={review.caseId} documents={review.caseSnapshot.documents} originals={review.originals} documentId={documentId} onSelect={setDocumentId} onClose={closeDocument}>
          <div className="mt-5 lg:hidden"><DocumentPoints review={review} documentId={documentId} /></div>
        </DocumentViewer>
      )}
    </>
  );
}

function ReviewHeader({ review, onViewDocuments }: { review: ReviewDetail; onViewDocuments: (() => void) | undefined }) {
  const { caseSnapshot: c } = review;
  const time = workingTime(review);
  return (
    <section className="card mb-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 p-5 sm:px-7">
      <div className="min-w-0">
        <Link href={`/cases/${review.caseId}`} className="mb-1 inline-flex items-center gap-1.5 text-sm font-semibold text-brand"><Icon name="back" className="size-4" />Back to the case</Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{c.customer.fullName}</h1>
          <span aria-live="polite"><ReviewPill status={review.status} outcome={review.outcome} /></span>
        </div>
        <p className="text-soft">{c.title}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
      <dl className="flex flex-wrap gap-3">
        <Metric label="Who decides" value={review.mode === "human_approval_required" ? "Always a person" : "Person on exception"} />
        {time && <Metric label="Review time" value={time.to === null ? <Ticking from={time.from} /> : formatDuration(time.to - time.from)} />}
      </dl>
      {onViewDocuments && <PrimaryButton type="button" onClick={onViewDocuments} className="flex items-center justify-center gap-2 max-sm:w-full"><Icon name="document" />View documents</PrimaryButton>}
      </div>
    </section>
  );
}

const Metric = ({ label, value }: { label: string; value: ReactNode }) => (
  <div className="flex flex-col-reverse rounded-2xl bg-mist px-4 py-2 text-center">
    <dt className="text-xs text-soft">{label}</dt>
    <dd className="font-bold tabular-nums">{value}</dd>
  </div>
);

/** Keeps its own clock, so only this number is drawn again and not the whole page. */
function Ticking({ from }: { from: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <>{formatDuration(Math.max(0, now - from))}</>;
}
