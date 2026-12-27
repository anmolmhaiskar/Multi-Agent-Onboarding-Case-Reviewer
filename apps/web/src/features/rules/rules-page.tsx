import type { RuleBook } from "@onboarding/contracts";
import { useQuery } from "@tanstack/react-query";
import { ErrorNote, Loading, PageTitle } from "../../components/ui.tsx";
import { rulesQuery } from "../../lib/queries.ts";

const GROUPS: RuleBook["checks"][number]["group"][] = ["Documents", "Identity", "Risk"];

export default function RulesPage() {
  const { data: book, error, refetch } = useQuery(rulesQuery);
  if (!book) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading the rules" />;
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle title="Risk Rules" text="Fixed rules, not the AI, decide when a person must make the decision. They can be read here but not changed." />
      <section aria-labelledby="approval" className="card mb-6 overflow-hidden">
        <h2 id="approval" className="border-b border-line px-5 py-4 text-lg font-bold">A person must decide when…</h2>
        <ul className="divide-y divide-line">
          {book.approval.map((r) => (
            <li key={r.rule} className="flex items-center gap-5 px-5 py-3.5">
              <div className="min-w-0 flex-1"><p className="font-semibold">{r.title}</p><p className="text-sm text-soft">{r.text}</p></div>
              <p className="w-20 shrink-0 text-center text-xs text-soft"><span className={`block text-xl font-bold tabular-nums ${r.used > 0 ? "text-brand" : ""}`}>{r.used}</span>{r.used === 1 ? "review" : "reviews"}</p>
            </li>
          ))}
        </ul>
      </section>
      <h2 className="mb-3 text-lg font-bold">What is checked in every case</h2>
      <div className="grid items-start gap-5 xl:grid-cols-3">
        {GROUPS.map((group) => (
          <section key={group} aria-label={group} className="card p-5">
            <h3 className="mb-3 font-bold text-teal">{group}</h3>
            <dl className="grid gap-3 text-sm">{book.checks.filter((c) => c.group === group).map((c) => <div key={c.title}><dt className="font-semibold">{c.title}</dt><dd className="text-soft">{c.text}</dd></div>)}</dl>
          </section>
        ))}
      </div>
    </div>
  );
}
