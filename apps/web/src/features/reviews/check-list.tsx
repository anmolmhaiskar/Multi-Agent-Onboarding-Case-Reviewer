import type { CheckResult, OnboardingCase } from "@onboarding/contracts";
import type { ReactNode } from "react";
import { Icon, type IconName } from "../../components/ui.tsx";
import { describeEvidence, documentOfField } from "./plain-language.ts";
import type { Mark } from "./review-model.ts";

const MARKS: Record<Mark, { icon: IconName | null; style: string; text: string }> = {
  ok: { icon: "check", style: "bg-good text-white", text: "Fine" },
  problem: { icon: "cross", style: "bg-bad text-white", text: "Problem found" },
  attention: { icon: "alert", style: "bg-warn text-white", text: "Needs attention" },
  running: { icon: null, style: "border-3 border-info-bg border-t-brand animate-spin", text: "Working" },
  retrying: { icon: null, style: "border-3 border-warn-bg border-t-warn animate-spin", text: "Trying again" },
  waiting: { icon: null, style: "border-2 border-line", text: "Waiting" },
  failed: { icon: "cross", style: "bg-bad text-white", text: "Could not finish" },
  not_run: { icon: "dash", style: "bg-mist text-soft", text: "Not done" },
};
export const markText = (mark: Mark) => MARKS[mark].text;

export function MarkIcon({ mark, className = "size-7" }: { mark: Mark; className?: string }) {
  const { icon, style, text } = MARKS[mark];
  return <span className={`grid shrink-0 place-items-center rounded-full ${style} ${className}`}><span className="sr-only">{text}: </span>{icon && <Icon name={icon} className="size-[68%]" />}</span>;
}

const CHECK_MARKS: Record<CheckResult["status"], Mark> = { pass: "ok", fail: "problem", unknown: "attention", borderline: "attention" };

export type OpenDocument = (documentId: string) => void;

/** Single facts with a tick, a cross or a warning. Open points come first. */
export function CheckList({ checks, caseData, onOpenDocument }: { checks: readonly CheckResult[]; caseData: OnboardingCase; onOpenDocument?: OpenDocument }) {
  const order = (c: CheckResult) => ["fail", "unknown", "borderline", "pass"].indexOf(c.status);
  return (
    <ul className="grid gap-2.5">
      {checks.toSorted((a, b) => order(a) - order(b)).map((c) => {
        const documentId = c.evidence.map((e) => documentOfField(e.field)).find(Boolean);
        return (
          <li key={`${c.agent}/${c.id}`} className="flex gap-2.5 text-sm">
            <MarkIcon mark={CHECK_MARKS[c.status]} className="mt-px size-4.5" />
            <div className="min-w-0 flex-1">
              <p className={c.status === "pass" ? "" : "font-semibold"}>{c.summary}</p>
              {c.status !== "pass" && c.evidence.map((e) => <p key={e.field} className="break-words text-soft">{describeEvidence(caseData, e)}</p>)}
            </div>
            {onOpenDocument && documentId && c.status !== "pass" && <button type="button" onClick={() => onOpenDocument(documentId)} className="shrink-0 self-start font-semibold text-brand underline underline-offset-2">View document</button>}
          </li>
        );
      })}
    </ul>
  );
}

export const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h4 className="mb-1.5 text-sm font-bold">{title}</h4>{children}</section>;
export const Bullets = ({ items }: { items: readonly string[] }) => <ul className="grid list-disc gap-1 pl-5 marker:text-violet">{items.map((item, i) => <li key={i} className="break-words">{item}</li>)}</ul>;
