import type { CaseListItem } from "@onboarding/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { ErrorNote, Loading, ReviewPill } from "../../components/ui.tsx";
import { initials } from "../../lib/format.ts";
import { casesQuery } from "../../lib/queries.ts";
import { CasePanel } from "./case-panel.tsx";

const count = (cases: CaseListItem[], ...statuses: string[]) => cases.filter((c) => c.latestReview && statuses.includes(c.latestReview.status)).length;

/** Large screens show the list and one case side by side. Small screens show one of them at a time. */
export function CasesPage({ selectedId }: { selectedId?: string }) {
  const { data: cases, error, refetch } = useQuery(casesQuery);
  if (!cases) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading cases" />;

  const selected = selectedId ? cases.find((c) => c.case.id === selectedId) : cases[0];
  return (
    <>
      <div className={`mb-6 flex-wrap items-end justify-between gap-6 pt-2 sm:pt-6 lg:flex ${selectedId ? "hidden" : "flex"}`}>
        <h1 className="text-3xl leading-[1.12] font-semibold tracking-tight sm:text-[2.6rem]">
          Review onboarding cases<br /><span className="brand-text">with specialised AI agents.</span>
        </h1>
        <dl className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4 lg:w-auto">
          <Stat label="Cases" value={cases.length} color="text-ink" />
          <Stat label="In review" value={count(cases, "queued", "running")} color="text-brand" />
          <Stat label="Need a decision" value={count(cases, "awaiting_approval")} color="text-warn" />
          <Stat label="Completed" value={count(cases, "completed")} color="text-good" />
        </dl>
      </div>
      {error && <div className="mb-4"><ErrorNote error={error} onRetry={() => void refetch()} /></div>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className={selectedId ? "hidden lg:block" : ""}><CaseList cases={cases} selectedId={selected?.case.id} /></div>
        <div className={selectedId ? "" : "hidden lg:block"}>
          {selected
            ? <CasePanel key={selected.case.id} item={selected} />
            : <p className="card p-8 text-center text-soft">There is no such case. <Link href="/" className="font-semibold text-brand underline">See all cases</Link></p>}
        </div>
      </div>
    </>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="card flex flex-col-reverse px-4 py-3 text-center lg:min-w-32">
      <dt className="text-sm text-soft">{label}</dt>
      <dd className={`text-2xl font-bold tabular-nums ${color}`}>{value}</dd>
    </div>
  );
}

const AVATARS = ["bg-good-bg text-good", "bg-warn-bg text-warn", "bg-info-bg text-brand", "bg-[#f0e8fd] text-violet"];

function CaseList({ cases, selectedId }: { cases: CaseListItem[]; selectedId: string | undefined }) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const shown = wanted ? cases.filter(({ case: c }) => `${c.customer.fullName} ${c.title}`.toLowerCase().includes(wanted)) : cases;
  return (
    <section aria-labelledby="case-list" className="card overflow-hidden">
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id="case-list" className="font-bold">Cases</h2>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search cases" aria-label="Search cases" className="field max-w-56 rounded-full! py-1.5! text-sm" />
      </div>
      <ul className="divide-y divide-line">
        {shown.map(({ case: c, latestReview }, i) => (
          <li key={c.id}>
            <Link href={`/cases/${c.id}`} aria-current={c.id === selectedId ? "true" : undefined} className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-mist lg:aria-[current]:bg-info-bg/60">
              <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-xs font-bold ${AVATARS[i % AVATARS.length]}`}>{initials(c.customer.fullName)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{c.customer.fullName}</span>
                <span className="block text-sm text-soft">{c.title}</span>
              </span>
              {latestReview ? <ReviewPill {...latestReview} /> : <span className="text-sm whitespace-nowrap text-soft">Not reviewed</span>}
            </Link>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="p-8 text-center text-soft">{cases.length === 0 ? "There are no cases yet. Add one to begin." : "No case matches your search."}</p>}
    </section>
  );
}
