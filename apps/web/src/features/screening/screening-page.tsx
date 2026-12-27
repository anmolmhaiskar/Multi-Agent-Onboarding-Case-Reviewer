import type { NameCheck, ScreeningRow } from "@onboarding/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "wouter";
import { ErrorNote, Loading, PageTitle, Pill, PrimaryButton, type Tone } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { formatMoment } from "../../lib/format.ts";
import { screeningQuery } from "../../lib/queries.ts";
import { RiskFlags } from "../cases/risk-flags.tsx";

const RESULT: Record<NonNullable<ScreeningRow["watchlist"]>["status"], { tone: Tone; text: string }> = {
  pass: { tone: "good", text: "No match" }, fail: { tone: "bad", text: "Possible match" }, borderline: { tone: "warn", text: "Unclear" }, unknown: { tone: "warn", text: "Not checked" },
};

export default function ScreeningPage() {
  const { data: rows, error, refetch } = useQuery(screeningQuery);
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle title="AML Screening" text="Every review compares the customer's name with a watchlist of invented names." />
      <NameCheckForm />
      {error && <div className="mb-4"><ErrorNote error={error} onRetry={() => void refetch()} /></div>}
      {!rows && !error && <Loading label="Loading the screening results" />}
      {rows && (
        <section aria-labelledby="customers" className="card overflow-hidden">
          <h2 id="customers" className="border-b border-line px-5 py-4 text-lg font-bold">Customers</h2>
          <ul className="divide-y divide-line">
            {rows.map(({ caseId, customer, nationality, indicators, watchlist }) => (
              <li key={caseId} className="grid gap-x-6 gap-y-3 px-5 py-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
                <div>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Link href={`/cases/${caseId}`} className="font-semibold hover:underline">{customer}</Link>{watchlist ? <Pill tone={RESULT[watchlist.status].tone}>{RESULT[watchlist.status].text}</Pill> : <Pill tone="quiet">Not reviewed</Pill>}</p>
                  <p className="text-sm text-soft">{nationality}{watchlist && <>. Checked {formatMoment(watchlist.at)}. <Link href={`/reviews/${watchlist.reviewId}`} className="font-semibold text-brand underline underline-offset-2">See the review</Link></>}</p>
                  {watchlist && watchlist.status !== "pass" && <p className="mt-1 text-sm">{watchlist.summary}</p>}
                </div>
                <RiskFlags indicators={indicators} />
              </li>
            ))}
          </ul>
          {rows.length === 0 && <p className="p-8 text-center text-soft">There are no cases yet.</p>}
        </section>
      )}
    </div>
  );
}

function NameCheckForm() {
  const [name, setName] = useState("");
  const check = useMutation({ mutationFn: api.checkName });
  return (
    <section aria-labelledby="name-check" className="card mb-6 p-5">
      <h2 id="name-check" className="text-lg font-bold">Check a name</h2>
      <p className="mb-3 text-sm text-soft">Small spelling differences are found too. Nothing is saved.</p>
      <form className="flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); check.mutate(name.trim()); }}>
        <input required minLength={2} maxLength={100} value={name} onChange={(e) => { setName(e.target.value); check.reset(); }} placeholder="Full name" aria-label="Name to check" className="field max-w-md flex-1 basis-56" />
        <PrimaryButton type="submit" disabled={check.isPending} className="max-sm:w-full">{check.isPending ? "Checking…" : "Check"}</PrimaryButton>
      </form>
      <div aria-live="polite" className="mt-3 empty:hidden">{check.data ? <NameResult result={check.data} /> : check.error ? <ErrorNote error={check.error} /> : null}</div>
    </section>
  );
}

function NameResult({ result }: { result: NameCheck }) {
  if (result.status === "clear") return <p className="rounded-xl bg-good-bg px-4 py-3 text-sm font-semibold text-good">No match on the watchlist.</p>;
  if (result.status === "unavailable") return <p className="rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn">The check could not run. This does not mean the name is safe. Try again.</p>;
  return <p className="rounded-xl bg-bad-bg px-4 py-3 text-sm font-semibold text-bad">Possible match: “{result.name}”, {Math.round(result.score * 100)}% similar. A person must compare the details.</p>;
}
