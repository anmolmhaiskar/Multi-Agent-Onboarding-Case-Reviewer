import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Icon, PageTitle, PrimaryButton, QuietButton } from "../../components/ui.tsx";
import { infoQuery } from "../../lib/queries.ts";
import { usePreferences } from "../../lib/store.ts";
import { ModeChoice } from "../cases/mode-choice.tsx";

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="Settings" text="Your preferences are kept in this browser only." />
      <PreferencesForm />
      <About />
    </div>
  );
}

/** Changes stay in the form until they are saved, so the rest of the app never uses a half-typed name. */
function PreferencesForm() {
  const saved = usePreferences();
  const [reviewer, setReviewer] = useState(saved.reviewer);
  const [mode, setMode] = useState(saved.mode);
  const [justSaved, setJustSaved] = useState(false);
  const changed = reviewer.trim() !== saved.reviewer || mode !== saved.mode;
  return (
    <form
      className="card mb-6"
      onSubmit={(e) => {
        e.preventDefault();
        saved.save({ reviewer: reviewer.trim(), mode });
        setReviewer(reviewer.trim());
        setJustSaved(true);
      }}
    >
      <div className="grid gap-6 p-5 sm:p-6">
        <label className="max-w-sm">
          <span className="block font-bold">Your name</span>
          <span className="mb-2 block text-sm text-soft">Filled in for you when you make a decision.</span>
          <input maxLength={100} autoComplete="name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="field" />
        </label>
        <ModeChoice legend="Who decides, for new reviews" mode={mode} onChange={setMode} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-5 py-4 sm:px-6">
        <p role="status" className="mr-auto flex items-center gap-1.5 text-sm font-semibold">
          {changed ? <span className="text-warn">You have unsaved changes.</span> : justSaved && <span className="flex items-center gap-1.5 text-good"><Icon name="check" className="size-4" />Preferences saved.</span>}
        </p>
        {changed && <QuietButton type="button" onClick={() => { setReviewer(saved.reviewer); setMode(saved.mode); }}>Undo changes</QuietButton>}
        <PrimaryButton type="submit" disabled={!changed}>Save preferences</PrimaryButton>
      </div>
    </form>
  );
}

function About() {
  const { data: info } = useQuery(infoQuery);
  const facts: [string, string][] = [
    ["Data", "Synthetic only. Never enter details of a real person."],
    ["AI", !info ? "Loading…" : info.modelMode === "mock" ? "Simulated. The answers are prepared, so no AI service is contacted." : "Live. Case details are sent to the AI service."],
  ];
  return (
    <section aria-labelledby="about" className="card p-5 sm:p-6">
      <h2 id="about" className="mb-3 font-bold">About this application</h2>
      <dl className="grid gap-3 text-sm">{facts.map(([label, value]) => <div key={label} className="grid gap-x-4 sm:grid-cols-[9rem_1fr]"><dt className="font-semibold">{label}</dt><dd className="text-soft">{value}</dd></div>)}</dl>
    </section>
  );
}
