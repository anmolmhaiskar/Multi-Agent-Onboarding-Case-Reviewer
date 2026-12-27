import type { ReviewDetail, StepName } from "@onboarding/contracts";
import { memo } from "react";
import { Icon, Pill, type Tone } from "../../components/ui.tsx";
import { formatDuration } from "../../lib/format.ts";
import { STAGES, stageStatus, stepOf, type StageInfo, type StageStatus } from "./review-model.ts";

const LABELS: Record<StageStatus, { tone: Tone; text: string }> = {
  waiting: { tone: "quiet", text: "Waiting" },
  running: { tone: "info", text: "Working" },
  retrying: { tone: "warn", text: "Retrying" },
  done: { tone: "good", text: "Done" },
  failed: { tone: "bad", text: "Failed" },
  not_run: { tone: "quiet", text: "Not run" },
};

export function StagePill({ status }: { status: StageStatus }) {
  const { tone, text } = LABELS[status];
  return <Pill tone={tone}>{(status === "running" || status === "retrying") && <span className="size-1.5 animate-working rounded-full bg-current" />}{text}</Pill>;
}

export function AgentPipeline({ review, selected, onSelect }: { review: ReviewDetail; selected: StepName; onSelect: (step: StepName) => void }) {
  return (
    <section aria-labelledby="pipeline" className="card p-4">
      <h2 id="pipeline" className="mb-3 px-1 font-bold">Agent pipeline</h2>
      <ol className="grid grid-cols-1 gap-2">
        {STAGES.map((stage) => {
          const record = stepOf(review, stage.step);
          return <Stage key={stage.step} stage={stage} status={stageStatus(review, stage)} durationMs={record?.durationMs ?? null} attempts={record?.attempts.length ?? 0} selected={selected === stage.step} onSelect={onSelect} />;
        })}
      </ol>
    </section>
  );
}

const PARALLEL = new Set<StepName>(["document", "identity", "risk"]);

/** Memoised, so a new log line does not draw all eight stages again. */
const Stage = memo(function Stage({ stage, status, durationMs, attempts, selected, onSelect }: { stage: StageInfo; status: StageStatus; durationMs: number | null; attempts: number; selected: boolean; onSelect: (step: StepName) => void }) {
  const idle = status === "waiting" || status === "not_run";
  return (
    <li className={PARALLEL.has(stage.step) ? "ml-4 border-l-2 border-line pl-3" : ""}>
      <button type="button" aria-pressed={selected} onClick={() => onSelect(stage.step)} className="flex w-full items-center gap-3 rounded-2xl border border-transparent bg-mist p-2.5 text-left transition hover:border-line aria-pressed:border-brand aria-pressed:bg-info-bg/60">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl text-white ${stage.color} ${idle ? "opacity-45" : ""}`}><Icon name={stage.icon} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-tight font-semibold">{stage.title}</span>
          {durationMs !== null && <span className="text-xs text-soft">{formatDuration(durationMs)}{attempts > 1 ? `, ${attempts} tries` : ""}</span>}
        </span>
        <StagePill status={status} />
      </button>
    </li>
  );
});
