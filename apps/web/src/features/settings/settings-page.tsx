import { useQuery } from "@tanstack/react-query";
import { PageTitle } from "../../components/ui.tsx";
import { infoQuery } from "../../lib/queries.ts";
import { usePreferences } from "../../lib/store.ts";
import { ModeChoice } from "../cases/mode-choice.tsx";

export default function SettingsPage() {
  const { reviewer, mode, setReviewer, setMode } = usePreferences();
  const { data: info } = useQuery(infoQuery);
  const facts: [string, string][] = [
    ["Data", "Synthetic only. Never enter details of a real person."],
    ["AI", !info ? "Loading…" : info.modelMode === "mock" ? "Simulated. The answers are prepared, so no AI service is contacted." : "Live. Case details are sent to the AI service."],
    ["Detailed traces", !info ? "Loading…" : info.tracing ? "On. Every review is recorded in LangSmith." : "Off. The README explains how to switch them on."],
  ];
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="Settings" text="Changes are saved immediately, in this browser only." />
      <section className="card mb-6 grid gap-6 p-5 sm:p-6">
        <label className="max-w-sm">
          <span className="block font-bold">Your name</span>
          <span className="mb-2 block text-sm text-soft">Saved with every decision you make.</span>
          <input maxLength={100} autoComplete="name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="field" />
        </label>
        <ModeChoice legend="Who decides, for new reviews" mode={mode} onChange={setMode} />
      </section>
      <section aria-labelledby="about" className="card p-5 sm:p-6">
        <h2 id="about" className="mb-3 font-bold">About this application</h2>
        <dl className="grid gap-3 text-sm">{facts.map(([label, value]) => <div key={label} className="grid gap-x-4 sm:grid-cols-[9rem_1fr]"><dt className="font-semibold">{label}</dt><dd className="text-soft">{value}</dd></div>)}</dl>
      </section>
    </div>
  );
}
