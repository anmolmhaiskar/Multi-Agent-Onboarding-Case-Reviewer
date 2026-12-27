import type { AgentName, AutonomyMode, CaseListItem, OnboardingCase, SimulatedFailure } from "@onboarding/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ErrorNote, Icon, Pill, PrimaryButton, ReviewPill, type Tone } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { formatAmount, formatDate, formatMoment, humanise } from "../../lib/format.ts";
import { caseReviewsQuery, casesQuery, infoQuery } from "../../lib/queries.ts";

export function CasePanel({ item: { case: c, latestReview } }: { item: CaseListItem }) {
  const active = latestReview !== null && ["queued", "running", "awaiting_approval"].includes(latestReview.status);
  return (
    <article className="card">
      <header className="border-b border-line p-5 sm:p-6">
        <Link href="/" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand lg:hidden"><Icon name="back" className="size-4" />All cases</Link>
        <h2 className="text-2xl font-semibold tracking-tight">{c.customer.fullName}</h2>
        <p className="text-soft">{c.title}</p>
        {latestReview && (
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <ReviewPill {...latestReview} />
            {active && <Link href={`/reviews/${latestReview.id}`} className="font-semibold text-brand underline underline-offset-2">Open the current review</Link>}
          </p>
        )}
      </header>
      {!active && <StartReview caseId={c.id} again={latestReview !== null} />}
      {latestReview && <ReviewHistory caseId={c.id} />}
      <CaseFacts data={c} />
    </article>
  );
}

/** Every review of this case stays available, not only the last one. */
function ReviewHistory({ caseId }: { caseId: string }) {
  const { data: reviews, error, refetch } = useQuery(caseReviewsQuery(caseId));
  return (
    <section aria-labelledby="history" className="border-b border-line p-5 sm:p-6">
      <h3 id="history" className="mb-2 font-bold">Reviews of this case{reviews ? ` (${reviews.length})` : ""}</h3>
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

const MODES: { value: AutonomyMode; title: string; text: string }[] = [
  { value: "human_review_on_exception", title: "Review on exception", text: "A clean case is approved automatically. Anything unclear waits for a person." },
  { value: "human_approval_required", title: "Always ask a person", text: "Every case waits for a person, even a clean one." },
];
const FAILING: { agent: AgentName; label: string }[] = [
  { agent: "document", label: "Document Agent" }, { agent: "identity", label: "Identity Agent" }, { agent: "risk", label: "Risk Agent" },
  { agent: "supervisor", label: "Supervisor" }, { agent: "recommendation", label: "Recommendation Agent" },
];

function StartReview({ caseId, again }: { caseId: string; again: boolean }) {
  const [mode, setMode] = useState<AutonomyMode>("human_review_on_exception");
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
      <fieldset>
        <legend className="mb-2 font-bold">Who decides?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {MODES.map((m) => (
            <label key={m.value} className="flex gap-3 rounded-2xl border border-line p-4 transition has-checked:border-brand has-checked:bg-info-bg/50">
              <input type="radio" name="mode" checked={mode === m.value} onChange={() => setMode(m.value)} className="mt-1 size-4 shrink-0 accent-brand" />
              <span><span className="block font-semibold">{m.title}</span><span className="text-sm text-soft">{m.text}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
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
  const { sanctions, politicallyExposed, suspiciousActivity } = c.riskIndicators;
  return (
    <div className="grid gap-x-8 gap-y-6 p-5 sm:grid-cols-2 sm:p-6">
      <Section title="Customer" rows={[["Date of birth", formatDate(c.customer.dateOfBirth)], ["Nationality", c.customer.nationality], ["Address", c.address.registered]]} />
      <Section title="Identity record" rows={[["Name", c.identity.fullName], ["Date of birth", formatDate(c.identity.dateOfBirth)], ["Document number", c.identity.documentNumber]]} />
      <Section title="Employment" rows={[["Type", humanise(c.employment.type)], ["Occupation", c.employment.occupation ?? "Not given"], ["Company", c.employment.companyName ?? "Not given"]]} />
      <Section title="Money" rows={[["Yearly income", formatAmount(c.financial.annualIncome)], ["Expected yearly deposits", formatAmount(c.financial.expectedAnnualDeposits)], ["Source of funds", c.financial.sourceOfFunds ?? "Not given"]]} />
      <section className="sm:col-span-2">
        <h3 className="mb-2 font-bold">Risk indicators</h3>
        <ul className="flex flex-wrap gap-2">
          <Flag label="Sanctions" value={sanctions === null ? null : sanctions !== "none"} text={sanctions === null ? "" : sanctions === "none" ? "none" : humanise(sanctions).toLowerCase()} />
          <Flag label="Politically exposed" value={politicallyExposed} />
          <Flag label="Suspicious activity" value={suspiciousActivity} />
        </ul>
      </section>
      <section className="sm:col-span-2">
        <h3 className="mb-2 font-bold">Documents</h3>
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
      <h3 className="mb-2 font-bold">{title}</h3>
      <dl className="grid gap-1.5 text-sm">
        {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[8.5rem_1fr] gap-2"><dt className="text-soft">{label}</dt><dd className="break-words">{value}</dd></div>)}
      </dl>
    </section>
  );
}

/** A missing value is shown as unknown, never as "no". */
function Flag({ label, value, text }: { label: string; value: boolean | null; text?: string }) {
  const tone: Tone = value === null ? "warn" : value ? "bad" : "good";
  return <li><Pill tone={tone}>{label}: {value === null ? "unknown" : text ?? (value ? "yes" : "no")}</Pill></li>;
}
