import type { AgentName, CaseListItem, OnboardingCase, SimulatedFailure } from "@onboarding/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ErrorNote, Icon, PrimaryButton, ReviewPill } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { formatAmount, formatDate, formatMoment, humanise } from "../../lib/format.ts";
import { caseReviewsQuery, casesQuery, infoQuery } from "../../lib/queries.ts";
import { usePreferences } from "../../lib/store.ts";
import { ModeChoice, MODES } from "./mode-choice.tsx";
import { RiskFlags } from "./risk-flags.tsx";

export function CasePanel({ item: { case: c, latestReview } }: { item: CaseListItem }) {
  const active = latestReview !== null && ["queued", "running", "awaiting_approval"].includes(latestReview.status);
  return (
    <article className="card mx-auto max-w-6xl">
      <header className="border-b border-line p-5 sm:p-6">
        <Link href="/" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand"><Icon name="back" className="size-4" />All cases</Link>
        <h1 className="text-2xl font-semibold tracking-tight">{c.customer.fullName}</h1>
        <p className="text-soft">{c.title}</p>
        {latestReview && (
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <ReviewPill {...latestReview} />
            {active && <Link href={`/reviews/${latestReview.id}`} className="font-semibold text-brand underline underline-offset-2">Open the current review</Link>}
          </p>
        )}
      </header>
      <div className="grid xl:grid-cols-[5fr_7fr] xl:divide-x xl:divide-line">
        <div className="empty:hidden xl:*:last:border-b-0">
          {!active && <StartReview caseId={c.id} again={latestReview !== null} />}
          {latestReview && <ReviewHistory caseId={c.id} />}
        </div>
        <CaseFacts data={c} />
      </div>
    </article>
  );
}

/** Every review of this case stays available, not only the last one. */
function ReviewHistory({ caseId }: { caseId: string }) {
  const { data: reviews, error, refetch } = useQuery(caseReviewsQuery(caseId));
  return (
    <section aria-labelledby="history" className="border-b border-line p-5 sm:p-6">
      <h2 id="history" className="mb-2 font-bold">Reviews of this case{reviews ? ` (${reviews.length})` : ""}</h2>
      {error && !reviews && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!error && !reviews && <p role="status" className="text-sm text-soft">Loading the reviews…</p>}
      <ul className="grid max-h-80 gap-2 overflow-y-auto empty:hidden">
        {reviews?.map((r) => (
          <li key={r.id}>
            <Link href={`/reviews/${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-mist px-4 py-3 text-sm transition hover:bg-info-bg">
              <span className="font-semibold">{formatMoment(r.createdAt)}</span>
              <span className="text-soft">{MODES.find((m) => m.value === r.mode)?.title}</span>
              <span className="ml-auto flex items-center gap-3"><ReviewPill {...r} /><span className="font-semibold text-brand">See details</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FAILING: { agent: AgentName; label: string }[] = [
  { agent: "document", label: "Document check" }, { agent: "identity", label: "Identity check" }, { agent: "risk", label: "Risk check" },
  { agent: "supervisor", label: "Review plan" }, { agent: "recommendation", label: "AI recommendation" },
];

function StartReview({ caseId, again }: { caseId: string; again: boolean }) {
  // Starts with the choice from the settings. A change here counts for this review only.
  const [mode, setMode] = useState(() => usePreferences.getState().mode);
  const [failure, setFailure] = useState("");
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const { data: info } = useQuery(infoQuery);
  const start = useMutation({
    mutationFn: () => {
      const [agent, kind] = failure.split("/") as [SimulatedFailure["agent"], SimulatedFailure["kind"]];
      return api.startReview({ caseId, mode, simulateFailure: failure ? { agent, kind } : null });
    },
    onSuccess: ({ reviewId }) => {
      void client.invalidateQueries(casesQuery);
      navigate(`/reviews/${reviewId}`);
    },
  });
  return (
    <form className="border-b border-line p-5 sm:p-6" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
      <ModeChoice legend="Who decides?" mode={mode} onChange={setMode} />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        {info?.modelMode === "mock" && (
          <label className="text-sm">
            <span className="mb-1 block text-soft">Simulate a failure (demo only)</span>
            <select value={failure} onChange={(e) => setFailure(e.target.value)} className="field py-2!">
              <option value="">None</option>
              <optgroup label="AI provider is down">{FAILING.map((f) => <option key={f.agent} value={`${f.agent}/outage`}>{f.label}</option>)}</optgroup>
              <optgroup label="AI gives an invalid answer">{FAILING.map((f) => <option key={f.agent} value={`${f.agent}/bad_answer`}>{f.label}</option>)}</optgroup>
            </select>
          </label>
        )}
        <PrimaryButton type="submit" disabled={start.isPending} className="max-sm:w-full">{start.isPending ? "Starting…" : again ? "Review again" : "Start review"}</PrimaryButton>
      </div>
      {start.error && <div className="mt-4"><ErrorNote error={start.error} /></div>}
    </form>
  );
}

function CaseFacts({ data: c }: { data: OnboardingCase }) {
  return (
    <div className="grid gap-x-8 gap-y-6 content-start p-5 sm:grid-cols-2 sm:p-6">
      <Section title="Customer" rows={[["Date of birth", formatDate(c.customer.dateOfBirth)], ["Nationality", c.customer.nationality], ["Address", c.address.registered]]} />
      <Section title="Identity record" rows={[["Name", c.identity.fullName], ["Date of birth", formatDate(c.identity.dateOfBirth)], ["Document number", c.identity.documentNumber]]} />
      <Section title="Employment" rows={[["Type", humanise(c.employment.type)], ["Occupation", c.employment.occupation ?? "Not given"], ["Company", c.employment.companyName ?? "Not given"]]} />
      <Section title="Money" rows={[["Yearly income", formatAmount(c.financial.annualIncome)], ["Expected yearly deposits", formatAmount(c.financial.expectedAnnualDeposits)], ["Source of funds", c.financial.sourceOfFunds ?? "Not given"]]} />
      <section className="sm:col-span-2">
        <h2 className="mb-2 font-bold">Risk indicators</h2>
        <RiskFlags indicators={c.riskIndicators} />
      </section>
      <section className="sm:col-span-2">
        <h2 className="mb-2 font-bold">Documents</h2>
        {c.documents.length === 0 && <p className="text-soft">No documents were supplied.</p>}
        <ul className="grid gap-2">
          {c.documents.map((d) => (
            <li key={d.id} className="rounded-xl bg-mist px-4 py-3 text-sm">
              <span className="font-semibold">{humanise(d.type)}</span> <span className="text-soft">{d.id}</span>
              <span className="block text-soft">{d.holderName ?? "No name readable"}, issued {formatDate(d.issuedOn).toLowerCase() === "not given" ? "on an unknown date" : formatDate(d.issuedOn)}{d.expiresOn ? `, expires ${formatDate(d.expiresOn)}` : ""}</span>
              {d.notes && <span className="mt-1 block break-words">Note: “{d.notes}”</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <section>
      <h2 className="mb-2 font-bold">{title}</h2>
      <dl className="grid gap-1.5 text-sm">
        {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[8.5rem_1fr] gap-2"><dt className="text-soft">{label}</dt><dd className="break-words">{value}</dd></div>)}
      </dl>
    </section>
  );
}
