import type { ReviewDetail, StepName } from "@onboarding/contracts";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ErrorNote, Icon, Loading, ReviewPill } from "../../components/ui.tsx";
import { formatDuration } from "../../lib/format.ts";
import { ActivityLog, AgentMessages } from "./activity.tsx";
import { AgentPipeline } from "./agent-pipeline.tsx";
import { OutcomeCard } from "./outcome-card.tsx";
import { defaultStage, isFinished, totalTokens, workingTime } from "./review-model.ts";
import { StepDetail } from "./step-detail.tsx";
import { useReview } from "./use-review.ts";

export default function ReviewPage({ id }: { id: string }) {
  const { review, error, retry, reconnecting } = useReview(id);
  const [chosen, setChosen] = useState<StepName | null>(null);
  if (!review) return error ? <ErrorNote error={error} onRetry={retry} /> : <Loading label="Loading the review" />;

  const selected = chosen ?? defaultStage(review);
  return (
    <>
      <ReviewHeader review={review} />
      {reconnecting && <p role="status" className="mb-4 rounded-2xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn">The live connection was lost. Reconnecting. The review continues on the server.</p>}
      <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[18rem_minmax(0,1fr)_20rem]">
        {/* On small screens the outcome comes first, because it is what a reviewer needs. */}
        <div className="min-w-0 max-lg:order-2 lg:sticky lg:top-4">
          <AgentPipeline review={review} selected={selected} onSelect={setChosen} />
        </div>
        <div className="contents lg:grid lg:min-w-0 lg:gap-5">
          {(review.recommendation || isFinished(review.status)) && <div className="min-w-0 max-lg:order-1"><OutcomeCard review={review} /></div>}
          <div className="min-w-0 max-lg:order-3"><StepDetail review={review} step={selected} /></div>
        </div>
        <div className="grid min-w-0 gap-5 max-lg:order-4 lg:max-xl:col-start-2">
          <AgentMessages review={review} />
          <ActivityLog events={review.events} />
        </div>
      </div>
    </>
  );
}

function ReviewHeader({ review }: { review: ReviewDetail }) {
  const { caseSnapshot: c } = review;
  const time = workingTime(review);
  const tokens = totalTokens(review);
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
      <dl className="flex flex-wrap gap-3">
        <Metric label="Who decides" value={review.mode === "human_approval_required" ? "Always a person" : "Person on exception"} />
        {time && <Metric label="Agent time" value={time.to === null ? <Ticking from={time.from} /> : formatDuration(time.to - time.from)} />}
        {tokens > 0 && <Metric label="Tokens" value={tokens.toLocaleString("en-GB")} />}
      </dl>
    </section>
  );
}

const Metric = ({ label, value }: { label: string; value: React.ReactNode }) => (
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
