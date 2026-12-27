import type { Attempt, CheckResult, Evidence, ReviewDetail, Severity, SpecialistName, StepName } from "@onboarding/contracts";
import type { ReactNode } from "react";
import { Icon, Pill, type Tone } from "../../components/ui.tsx";
import { formatDuration, humanise } from "../../lib/format.ts";
import { StagePill } from "./agent-pipeline.tsx";
import { describeFinding, outputOf, STAGES, stageStatus, stepOf } from "./review-model.ts";

/** What one step was asked, what it found and how it got there. */
export function StepDetail({ review, step }: { review: ReviewDetail; step: StepName }) {
  const stage = STAGES.find((s) => s.step === step)!;
  const record = stepOf(review, step);
  const status = stageStatus(review, stage);
  const model = record?.attempts.at(-1)?.model;
  return (
    <section aria-labelledby="step-title" className="card overflow-hidden">
      <header className="flex items-start gap-4 border-b border-line p-5 sm:px-6">
        <span className={`grid size-12 shrink-0 place-items-center rounded-2xl text-white ${stage.color}`}><Icon name={stage.icon} className="size-6" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 id="step-title" className="text-lg font-bold">{stage.title}</h2><StagePill status={status} /></div>
          <p className="text-soft">{stage.goal}</p>
          {record && <p className="mt-1 text-xs text-soft">{[model ? `Model ${model}` : stage.agent ? null : "No AI is used here", record.promptVersion && `prompt ${record.promptVersion}`, formatDuration(record.durationMs)].filter(Boolean).join(" · ")}</p>}
        </div>
      </header>
      <div className="grid gap-6 p-5 sm:p-6">
        {!record && <p className="text-soft">{status === "running" || status === "retrying" ? "Working on it now. The result appears here as soon as it is saved." : status === "waiting" ? "This step has not started yet." : status === "failed" ? "This step was interrupted before it could save a result." : "This step did not run, because the review stopped earlier."}</p>}
        {record?.error && <div role="alert" className="rounded-2xl bg-bad-bg p-4 text-bad"><p className="font-semibold">This step failed, so nothing it said was used.</p><p className="text-sm break-words">{record.error.message}</p></div>}
        <StepBody review={review} step={step} />
        {record && record.attempts.some((a) => a.result !== "accepted") && <Attempts attempts={record.attempts} />}
      </div>
    </section>
  );
}

function StepBody({ review, step }: { review: ReviewDetail; step: StepName }) {
  switch (step) {
    case "coded_checks": {
      const checks = outputOf(review, step);
      return checks && <Checks checks={checks} />;
    }
    case "supervisor_briefing": {
      const briefing = outputOf(review, step);
      if (!briefing) return null;
      return <><p>{briefing.reason}</p>{(["document", "identity", "risk"] as const).map((agent) => <Part key={agent} title={`Task for the ${agent} agent`}><Task {...briefing.tasks[agent]} /></Part>)}</>;
    }
    case "document": case "identity": case "risk":
      return <SpecialistBody review={review} agent={step} />;
    case "supervisor_review": {
      const handover = outputOf(review, step);
      if (!handover) return null;
      return (
        <>
          <p>{handover.reason}</p>
          <Part title="Conflicts between reports">
            {handover.conflicts.length === 0 ? <p className="text-soft">None found.</p> : <Bullets items={handover.conflicts.map((c) => c.description)} />}
          </Part>
        </>
      );
    }
    case "recommendation": {
      const advice = outputOf(review, step);
      if (!advice) return null;
      return (
        <>
          <p>{advice.rationale}</p>
          {advice.supportingFindingIds.length > 0 && <Part title="Based on these findings"><Bullets items={advice.supportingFindingIds.map((id) => describeFinding(review, id))} /></Part>}
          <Part title="Why not another outcome?"><p>{advice.whyNotOthers}</p></Part>
          {advice.limitations.length > 0 && <Part title="Limits of this review"><Bullets items={advice.limitations} /></Part>}
        </>
      );
    }
    case "policy": {
      const policy = outputOf(review, step);
      if (!policy) return null;
      return policy.requiresHuman
        ? <Part title="Rules that ask for a person"><Bullets items={[...new Set(policy.firedRules.map((r) => r.reason))]} /></Part>
        : <p>Every condition for automatic approval was met, so no person was needed.</p>;
    }
  }
}

function SpecialistBody({ review, agent }: { review: ReviewDetail; agent: SpecialistName }) {
  const task = outputOf(review, "supervisor_briefing")?.tasks[agent];
  const checks = outputOf(review, "coded_checks")?.filter((c) => c.agent === agent) ?? [];
  const report = outputOf(review, agent);
  const risk = agent === "risk" ? outputOf(review, "risk") : null;
  return (
    <>
      {report && <p className="text-[1.05rem]">{report.summary}</p>}
      {risk && <Part title="Risk level set by the agent"><div className="flex flex-wrap items-center gap-2"><Pill tone={risk.riskLevel === "low" ? "good" : risk.riskLevel === "medium" ? "warn" : "bad"}>{humanise(risk.riskLevel)}</Pill><span className="text-sm text-soft">The policy may raise this level, but never lower it.</span></div><div className="mt-2"><Bullets items={risk.riskReasons} /></div></Part>}
      {report && (
        <Part title="The agent's judgement">
          {report.judgements.length === 0 ? <p className="text-soft">Nothing to add to the coded checks.</p> : (
            <ul className="grid gap-3">
              {report.judgements.map((j, i) => (
                <li key={`${j.code}-${i}`} className="rounded-2xl border border-line p-4">
                  <div className="mb-1 flex flex-wrap items-center gap-2"><SeverityPill severity={j.severity} /><span className="font-semibold">{humanise(j.code)}</span></div>
                  <p>{j.explanation}</p>
                  {j.checkIds.length + j.fields.length > 0 && <p className="mt-1 text-xs break-words text-soft">Evidence: {[...j.checkIds, ...j.fields].join(", ")}</p>}
                </li>
              ))}
            </ul>
          )}
        </Part>
      )}
      {report && report.uncertainties.length > 0 && <Part title="Open questions"><Bullets items={report.uncertainties.map((u) => (u.material ? `${u.question} (needs a person)` : u.question))} /></Part>}
      {checks.length > 0 && <Part title="Facts it received from the coded checks"><Checks checks={checks} /></Part>}
      {task && <Part title="Its task from the supervisor"><Task {...task} /></Part>}
    </>
  );
}

const CHECK_TONES: Record<CheckResult["status"], { tone: Tone; text: string }> = {
  fail: { tone: "bad", text: "Problem" }, unknown: { tone: "warn", text: "Unknown" }, borderline: { tone: "warn", text: "Unclear" }, pass: { tone: "good", text: "Passed" },
};

/** Open checks are shown in full. Passed ones are folded away. */
function Checks({ checks }: { checks: CheckResult[] }) {
  const open = checks.filter((c) => c.status !== "pass");
  const passed = checks.filter((c) => c.status === "pass");
  return (
    <div className="grid gap-3">
      {open.map((c) => (
        <div key={`${c.agent}/${c.id}`} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-2xl border border-line p-4">
          <Pill tone={CHECK_TONES[c.status].tone}>{CHECK_TONES[c.status].text}</Pill>
          <div className="min-w-0 flex-1 basis-56"><p className="font-semibold">{c.summary}</p><EvidenceLines evidence={c.evidence} /></div>
        </div>
      ))}
      {passed.length > 0 && (
        <details open={open.length === 0} className="rounded-2xl bg-mist px-4 py-3">
          <summary className="font-semibold">{passed.length} passed</summary>
          <ul className="mt-2 grid gap-1.5 text-sm">{passed.map((c) => <li key={`${c.agent}/${c.id}`} className="flex gap-2"><Icon name="check" className="mt-0.5 size-4 shrink-0 text-good" />{c.summary}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

const EvidenceLines = ({ evidence }: { evidence: Evidence[] }) => (
  <ul className="mt-0.5 text-sm text-soft">
    {evidence.map((e) => <li key={e.field} className="break-words">{e.field}: {e.observed ?? "missing"}{e.expected !== null && ` (expected: ${e.expected})`}</li>)}
  </ul>
);

const SEVERITY_TONES: Record<Severity, Tone> = { low: "quiet", medium: "warn", high: "bad", critical: "bad" };
const SeverityPill = ({ severity }: { severity: Severity }) => <Pill tone={SEVERITY_TONES[severity]}>{humanise(severity)}</Pill>;

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h3 className="mb-2 font-bold">{title}</h3>{children}</section>;
export const Bullets = ({ items }: { items: readonly string[] }) => <ul className="grid list-disc gap-1 pl-5 marker:text-violet">{items.map((item, i) => <li key={i} className="break-words">{item}</li>)}</ul>;
const Task = ({ objective, focusPoints }: { objective: string; focusPoints: string[] }) => <div className="rounded-2xl bg-mist p-4"><p>{objective}</p>{focusPoints.length > 0 && <div className="mt-2 text-sm"><Bullets items={focusPoints} /></div>}</div>;

const RESULTS = { accepted: { tone: "good", text: "Accepted" }, rejected: { tone: "bad", text: "Answer rejected" }, error: { tone: "bad", text: "No answer" } } as const;

/** Failed tries are shown openly, so a reviewer can judge how reliable the result is. */
function Attempts({ attempts }: { attempts: Attempt[] }) {
  return (
    <Part title="Tries">
      <ol className="grid gap-3">
        {attempts.map((a) => (
          <li key={a.attempt} className="rounded-2xl border border-line p-4">
            <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">Try {a.attempt}</span><Pill tone={RESULTS[a.result].tone}>{RESULTS[a.result].text}</Pill><span className="text-xs text-soft">{[a.model, formatDuration(a.durationMs)].filter(Boolean).join(" · ")}</span></div>
            {a.reasons.length > 0 && <div className="mt-2 text-sm"><Bullets items={a.reasons} /></div>}
            {a.rejectedAnswer && <details className="mt-2 text-sm"><summary className="font-semibold">Show the rejected answer</summary><pre className="mt-2 max-h-60 overflow-auto rounded-xl bg-mist p-3 text-xs whitespace-pre-wrap">{a.rejectedAnswer}</pre></details>}
          </li>
        ))}
      </ol>
    </Part>
  );
}
