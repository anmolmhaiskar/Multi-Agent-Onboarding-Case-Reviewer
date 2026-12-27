import type { Monitoring, TraceLink } from "@onboarding/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ErrorNote, Icon, Loading, PageTitle, QuietButton } from "../../components/ui.tsx";
import { api, RequestFailed } from "../../lib/api.ts";
import { formatDuration, formatMoment } from "../../lib/format.ts";
import { infoQuery, monitoringQuery } from "../../lib/queries.ts";
import { FAILURE_TEXT, STAGES } from "../reviews/review-model.ts";
import { WorkflowGraph } from "./workflow-graph.tsx";

const titleOf = (step: string | null) => STAGES.find((s) => s.step === step)?.title;

export default function MonitoringPage() {
  // Refreshes while the page is open, so failures appear without a reload.
  const { data, error, refetch } = useQuery({ ...monitoringQuery, refetchInterval: 10_000 });
  const { data: info } = useQuery(infoQuery);
  if (!data) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading the monitoring data" />;
  const total = Object.values(data.reviews).reduce((sum, n) => sum + n, 0);
  const failed = data.reviews.failed ?? 0;
  const tracing = info?.tracing ?? false;
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle title="Monitoring" text="How reliably reviews run, and what went wrong.">
        {tracing && <TraceButton label="Open LangSmith" load={() => api.projectTraces()} />}
      </PageTitle>
      {error && <div className="mb-4"><ErrorNote error={error} onRetry={() => void refetch()} /></div>}
      <dl className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Tile label="Reviews" value={total} />
        <Tile label="Failed" value={failed} color={failed > 0 ? "text-bad" : "text-good"} />
        <Tile label="Finished without a fault" value={total === 0 ? "–" : `${Math.floor(((total - failed) / total) * 100)}%`} />
        <Tile label="Average review time" value={data.averageMs === null ? "–" : formatDuration(data.averageMs)} />
      </dl>
      <section aria-labelledby="workflow" className="card mb-6 p-5">
        <h2 id="workflow" className="text-lg font-bold">How a review works</h2>
        <p className="mb-3 text-sm text-soft">Drawn from the running workflow. A dashed line is taken only when it is needed. Steps with failures are red.</p>
        <WorkflowGraph data={data} />
      </section>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Steps steps={data.steps} />
        <Failures failures={data.failures} tracing={tracing} />
      </div>
      {info && !tracing && <p className="mt-6 rounded-2xl border border-line bg-white px-5 py-4 text-sm text-soft"><span className="font-semibold text-ink">Detailed traces are off.</span> With LangSmith, every step of a failed review can be opened and inspected. The README explains how to switch it on.</p>}
    </div>
  );
}

const Tile = ({ label, value, color = "text-brand" }: { label: string; value: string | number; color?: string }) => (
  <div className="card flex flex-col-reverse px-4 py-5 text-center"><dt className="text-sm text-soft">{label}</dt><dd className={`text-3xl font-bold tabular-nums ${color}`}>{value}</dd></div>
);

function Steps({ steps }: { steps: Monitoring["steps"] }) {
  const rows = STAGES.flatMap((stage) => steps.filter((s) => s.step === stage.step).map((s) => ({ ...s, title: stage.title })));
  return (
    <section aria-labelledby="steps" className="card overflow-hidden">
      <h2 id="steps" className="border-b border-line px-5 py-4 text-lg font-bold">Steps</h2>
      {rows.length === 0 ? <p className="p-5 text-soft">No review has run yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-soft"><tr><th scope="col" className="px-5 py-2.5 font-medium">Step</th>{["Runs", "Tried again", "Failed", "Average"].map((h) => <th key={h} scope="col" className="px-3 py-2.5 text-right font-medium whitespace-nowrap last:pr-5">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line border-t border-line tabular-nums">
              {rows.map((s) => (
                <tr key={s.step}>
                  <th scope="row" className="px-5 py-2.5 text-left font-semibold">{s.title}</th>
                  <td className="px-3 text-right">{s.runs}</td>
                  <td className={`px-3 text-right ${s.retried > 0 ? "font-semibold text-warn" : ""}`}>{s.retried}</td>
                  <td className={`px-3 text-right ${s.failed > 0 ? "font-semibold text-bad" : ""}`}>{s.failed}</td>
                  <td className="py-2.5 pr-5 pl-3 text-right whitespace-nowrap">{formatDuration(s.averageMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Failures({ failures, tracing }: { failures: Monitoring["failures"]; tracing: boolean }) {
  return (
    <section aria-labelledby="failures" className="card overflow-hidden">
      <h2 id="failures" className="border-b border-line px-5 py-4 text-lg font-bold">Latest failures</h2>
      {failures.length === 0 && <p className="flex items-center gap-2 p-5 text-good"><Icon name="check" />No review has failed.</p>}
      <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
        {failures.map((f) => (
          <li key={`${f.reviewId}/${f.step}`} className="px-5 py-3.5">
            <div className="flex flex-wrap justify-between gap-x-4"><p className="font-semibold">{f.customer}</p><p className="text-sm text-soft">{formatMoment(f.at)}</p></div>
            <p className="text-sm break-words text-bad">{titleOf(f.step) ? `${titleOf(f.step)}: ` : ""}{f.message ?? (f.code ? FAILURE_TEXT[f.code] : FAILURE_TEXT.internal)}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              <Link href={`/reviews/${f.reviewId}`} className="font-semibold text-brand underline underline-offset-2">Open the review</Link>
              {tracing && <TraceButton small label="Open the trace" load={() => api.reviewTrace(f.reviewId)} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The server asks LangSmith for the address only after a click, so this page never waits for LangSmith. */
function TraceButton({ label, load, small = false }: { label: string; load: () => Promise<TraceLink>; small?: boolean }) {
  const open = useMutation({
    mutationFn: async () => {
      // Browsers allow a new tab only directly after a click, so it is opened first and filled later.
      const tab = window.open("", "_blank");
      try {
        const { url } = await load();
        if (!url) throw new RequestFailed("LangSmith does not have this trace yet, or cannot be reached. Try again in a moment.", 0);
        if (!tab) throw new RequestFailed("The browser blocked the new tab. Allow pop-ups for this page.", 0);
        tab.opener = null;
        tab.location.href = url;
      } catch (error) {
        tab?.close();
        throw error;
      }
    },
  });
  const click = { type: "button", disabled: open.isPending, onClick: () => open.mutate() } as const;
  return (
    <div className={small ? "" : "grid justify-items-end gap-2"}>
      {small ? <button {...click} className="font-semibold text-brand underline underline-offset-2">{label}</button> : <QuietButton {...click}>{label}</QuietButton>}
      {open.error && <p role="alert" className="text-sm text-bad">{open.error.message}</p>}
    </div>
  );
}
