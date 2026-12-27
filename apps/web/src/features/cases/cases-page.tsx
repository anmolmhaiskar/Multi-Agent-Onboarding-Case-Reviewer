import type { CaseListItem } from "@onboarding/contracts";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { Link } from "wouter";
import { ErrorNote, Icon, Loading, ReviewPill } from "../../components/ui.tsx";
import { formatDuration, initials } from "../../lib/format.ts";
import { casesQuery, monitoringQuery } from "../../lib/queries.ts";
import { useSearch } from "../../lib/store.ts";
import { inPlainWords } from "../reviews/plain-language.ts";

const NewCaseDialog = lazy(() => import("./new-case-dialog.tsx"));

const FILTERS = {
  open: { label: "Open cases", color: "text-brand", test: (c: CaseListItem) => c.latestReview?.status !== "completed" },
  decision: { label: "Need a decision", color: "text-warn", test: (c: CaseListItem) => c.latestReview?.status === "awaiting_approval" },
  completed: { label: "Completed", color: "text-good", test: (c: CaseListItem) => c.latestReview?.status === "completed" },
};
type Filter = keyof typeof FILTERS;

export function CasesPage() {
  const { data: cases, error, refetch } = useQuery(casesQuery);
  const { data: monitoring } = useQuery(monitoringQuery);
  const { search, setSearch } = useSearch();
  const [filter, setFilter] = useState<Filter | null>(null);
  const [adding, setAdding] = useState(false);
  if (!cases) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading cases" />;

  const wanted = search.trim().toLowerCase();
  const shown = cases.filter((c) => (!filter || FILTERS[filter].test(c)) && `${c.case.customer.fullName} ${c.case.title}`.toLowerCase().includes(wanted));
  const averageMs = monitoring?.averageMs ?? null;
  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="sr-only">Cases</h1>
      <div className="mb-7 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {(Object.keys(FILTERS) as Filter[]).map((key) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(filter === key ? null : key)} className="card px-4 py-5 text-center transition hover:border-brand aria-pressed:border-brand aria-pressed:bg-info-bg/60">
            <span className={`block text-3xl font-bold tabular-nums ${FILTERS[key].color}`}>{cases.filter(FILTERS[key].test).length}</span>
            <span className="text-sm text-soft">{FILTERS[key].label}</span>
          </button>
        ))}
        <div className="card px-4 py-5 text-center">
          <span className="block text-3xl font-bold text-violet tabular-nums">{averageMs === null ? "–" : formatDuration(averageMs)}</span>
          <span className="text-sm text-soft">Average review time</span>
        </div>
      </div>
      {error && <div className="mb-4"><ErrorNote error={error} onRetry={() => void refetch()} /></div>}
      <section aria-labelledby="case-list" className="card overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h2 id="case-list" className="text-lg font-bold">{filter ? FILTERS[filter].label : "Cases"}{shown.length < cases.length && <span className="ml-2 text-sm font-normal text-soft">{shown.length} of {cases.length}</span>}</h2>
          <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1 font-semibold text-brand hover:underline"><Icon name="plus" className="size-4" />New case</button>
        </div>
        <ul className="divide-y divide-line">{shown.map((c) => <CaseRow key={c.case.id} item={c} />)}</ul>
        {shown.length === 0 && (
          <div className="p-8 text-center text-soft">
            <p>{cases.length === 0 ? "There are no cases yet. Add one to begin." : "No case matches."}</p>
            {cases.length > 0 && <button type="button" onClick={() => { setSearch(""); setFilter(null); }} className="mt-1 font-semibold text-brand underline">Show all cases</button>}
          </div>
        )}
      </section>
      <NextDecision cases={cases} />
      {adding && <Suspense fallback={null}><NewCaseDialog onClose={() => setAdding(false)} /></Suspense>}
    </div>
  );
}

const AVATARS = ["bg-good-bg text-good", "bg-warn-bg text-warn", "bg-info-bg text-brand", "bg-[#f0e8fd] text-violet"];
/** The color follows the case, so it does not change when the list is filtered. */
const avatar = (id: string) => AVATARS[[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % AVATARS.length];

function CaseRow({ item: { case: c, latestReview } }: { item: CaseListItem }) {
  return (
    <li>
      <Link href={`/cases/${c.id}`} className="flex items-center gap-3.5 px-5 py-3.5 transition hover:bg-mist">
        <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-xs font-bold ${avatar(c.id)}`}>{initials(c.customer.fullName)}</span>
        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.customer.fullName}</span><span className="block truncate text-sm text-soft">{c.title}</span></span>
        {latestReview ? <ReviewPill {...latestReview} /> : <span className="text-sm whitespace-nowrap text-soft">Not reviewed</span>}
      </Link>
    </li>
  );
}

/** What the AI concluded for the case that has been waiting the longest for a person. */
function NextDecision({ cases }: { cases: CaseListItem[] }) {
  const next = cases.filter(FILTERS.decision.test).toSorted((a, b) => (a.latestReview?.createdAt ?? "").localeCompare(b.latestReview?.createdAt ?? ""))[0];
  if (!next?.latestReview) return null;
  const { rationale, id } = next.latestReview;
  return (
    <aside aria-label="Next decision" className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-mint bg-linear-to-r from-[#eefaf6] to-[#f3effd] px-5 py-4">
      <div className="min-w-0 flex-1 basis-72">
        <p className="font-bold text-teal">AI: {next.case.customer.fullName} needs your decision</p>
        {rationale && <p className="line-clamp-2 text-sm">{inPlainWords(rationale, next.case.documents)}</p>}
      </div>
      <Link href={`/reviews/${id}`} className="font-semibold text-brand underline underline-offset-2">Open the review</Link>
    </aside>
  );
}
