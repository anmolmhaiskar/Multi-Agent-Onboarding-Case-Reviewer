import type { ReviewDetail, SpecialistName, StepName } from "@onboarding/contracts";
import { Icon } from "../../components/ui.tsx";
import { formatDuration, humanise } from "../../lib/format.ts";
import { Bullets, CheckList, MarkIcon, markText, Part, type OpenDocument } from "./check-list.tsx";
import { checksOf, describeFinding, outputOf, STAGES, stageResult, stepOf } from "./review-model.ts";

/** The whole review as one list: what was checked, how it went, and the details behind each row. */
export function ReviewChecklist({ review, onOpenDocument }: { review: ReviewDetail; onOpenDocument: OpenDocument }) {
  const rows = STAGES.map((stage) => ({ stage, ...stageResult(review, stage) }));
  const working = rows.filter((r) => r.mark === "running" || r.mark === "retrying").map((r) => r.stage.title);
  return (
    <section aria-labelledby="checklist" className="card overflow-hidden">
      <h2 id="checklist" className="border-b border-line px-5 py-4 text-lg font-bold">What was checked</h2>
      <p aria-live="polite" className="sr-only">{working.length > 0 ? `Working on: ${working.join(", ")}` : ""}</p>
      <ol className="divide-y divide-line">
        {rows.map(({ stage, mark, line }) => {
          const record = stepOf(review, stage.step);
          const heading = (
            <>
              <MarkIcon mark={mark} />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{stage.title}</span><span className="block text-sm break-words text-soft">{line}</span></span>
            </>
          );
          return (
            <li key={stage.step}>
              {record ? (
                <details className="group">
                  <summary className="flex list-none items-center gap-3.5 px-5 py-3.5 transition hover:bg-mist [&::-webkit-details-marker]:hidden">
                    {heading}
                    <Icon name="chevron" className="size-5 shrink-0 text-soft transition group-open:rotate-180" />
                  </summary>
                  <div className="grid gap-4 bg-mist/60 px-5 pt-3 pb-5 sm:pl-16">
                    <p className="text-sm text-soft">{stage.about} Took {formatDuration(record.durationMs)}.</p>
                    {record.error ? <p className="text-sm font-semibold text-bad">{markText("failed")}. Nothing from this step was used.</p> : <Details review={review} step={stage.step} />}
                    {isSpecialist(stage.step) && <Facts review={review} agent={stage.step} onOpenDocument={onOpenDocument} />}
                  </div>
                </details>
              ) : <div className="flex items-center gap-3.5 px-5 py-3.5">{heading}</div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const isSpecialist = (step: StepName): step is SpecialistName => step === "document" || step === "identity" || step === "risk";

function Facts({ review, agent, onOpenDocument }: { review: ReviewDetail; agent: SpecialistName; onOpenDocument: OpenDocument }) {
  return <Part title="Checked points"><CheckList checks={checksOf(review, agent)} caseData={review.caseSnapshot} onOpenDocument={onOpenDocument} /></Part>;
}

function Details({ review, step }: { review: ReviewDetail; step: StepName }) {
  switch (step) {
    case "coded_checks": return <p>The results are listed under the document, identity and risk checks.</p>;
    case "supervisor_briefing": {
      const tasks = outputOf(review, step)?.tasks;
      return tasks && <Bullets items={[`Documents: ${tasks.document.objective}`, `Identity: ${tasks.identity.objective}`, `Risk: ${tasks.risk.objective}`]} />;
    }
    case "document": case "identity": case "risk": {
      const report = outputOf(review, step);
      if (!report) return null;
      const risk = step === "risk" ? outputOf(review, "risk") : null;
      return (
        <>
          <Part title="What the AI says">
            <p>{report.summary}</p>
            {report.judgements.length > 0 && <div className="mt-2"><Bullets items={report.judgements.map((j) => j.explanation)} /></div>}
          </Part>
          {risk && <Part title={`Risk level: ${humanise(risk.riskLevel)}`}><Bullets items={risk.riskReasons} /></Part>}
          {report.uncertainties.length > 0 && <Part title="Open questions"><Bullets items={report.uncertainties.map((u) => u.question)} /></Part>}
        </>
      );
    }
    case "supervisor_review": {
      const result = outputOf(review, step);
      return result && <><p>{result.reason}</p>{result.conflicts.length > 0 && <Bullets items={result.conflicts.map((c) => c.description)} />}</>;
    }
    case "recommendation": {
      const advice = outputOf(review, step);
      if (!advice) return null;
      return (
        <>
          <p>{advice.rationale}</p>
          {advice.supportingFindingIds.length > 0 && <Part title="Based on"><Bullets items={advice.supportingFindingIds.map((id) => describeFinding(review, id))} /></Part>}
          <Part title="Why not another outcome?"><p>{advice.whyNotOthers}</p></Part>
          {advice.limitations.length > 0 && <Part title="Limits of this review"><Bullets items={advice.limitations} /></Part>}
        </>
      );
    }
    case "policy": {
      const policy = outputOf(review, step);
      if (!policy) return null;
      return policy.requiresHuman ? <Part title="Why a person must decide"><Bullets items={[...new Set(policy.firedRules.map((r) => r.reason))]} /></Part> : <p>Every condition for automatic approval was met.</p>;
    }
  }
}
