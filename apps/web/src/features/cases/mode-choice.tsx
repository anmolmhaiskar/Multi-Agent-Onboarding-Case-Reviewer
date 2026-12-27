import type { AutonomyMode } from "@onboarding/contracts";

export const MODES: { value: AutonomyMode; title: string; text: string }[] = [
  { value: "human_review_on_exception", title: "Review on exception", text: "A clean case is approved automatically. Anything unclear waits for a person." },
  { value: "human_approval_required", title: "Always ask a person", text: "Every case waits for a person, even a clean one." },
];

export function ModeChoice({ legend, mode, onChange }: { legend: string; mode: AutonomyMode; onChange: (mode: AutonomyMode) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 font-bold">{legend}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {MODES.map((m) => (
          <label key={m.value} className="flex gap-3 rounded-2xl border border-line bg-white p-4 transition has-checked:border-brand has-checked:bg-info-bg/50">
            <input type="radio" name="mode" checked={mode === m.value} onChange={() => onChange(m.value)} className="mt-1 size-4 shrink-0 accent-brand" />
            <span><span className="block font-semibold">{m.title}</span><span className="text-sm text-soft">{m.text}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
