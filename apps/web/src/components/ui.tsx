import type { ReviewOutcome, ReviewStatus } from "@onboarding/contracts";
import type { ComponentProps, ReactNode } from "react";
import { RequestFailed } from "../lib/api.ts";

export type Tone = "good" | "warn" | "bad" | "info" | "quiet";
const TONES: Record<Tone, string> = {
  good: "bg-good-bg text-good",
  warn: "bg-warn-bg text-warn",
  bad: "bg-bad-bg text-bad",
  info: "bg-info-bg text-brand",
  quiet: "bg-mist text-soft",
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

export function reviewLabel(status: ReviewStatus, outcome: ReviewOutcome | null): { tone: Tone; text: string } {
  switch (status) {
    case "queued": return { tone: "info", text: "Queued" };
    case "running": return { tone: "info", text: "In review" };
    case "awaiting_approval": return { tone: "warn", text: "Needs a decision" };
    case "expired": return { tone: "quiet", text: "Expired" };
    case "failed": return { tone: "bad", text: "Review failed" };
    case "completed":
      if (outcome?.finalDecision === "approved") return { tone: "good", text: "Approved" };
      if (outcome?.finalDecision === "rejected") return { tone: "bad", text: "Rejected" };
      return { tone: "quiet", text: "Returned" };
  }
}

export function ReviewPill({ status, outcome }: { status: ReviewStatus; outcome: ReviewOutcome | null }) {
  const { tone, text } = reviewLabel(status, outcome);
  const working = status === "queued" || status === "running";
  return <Pill tone={tone}>{working && <span className="size-1.5 animate-working rounded-full bg-current" />}{text}</Pill>;
}

export function PrimaryButton({ className = "", ...props }: ComponentProps<"button">) {
  return <button {...props} className={`brand-fill rounded-full whitespace-nowrap px-6 py-2.5 font-semibold text-white shadow-[0_8px_20px_rgb(74_53_207/22%)] transition hover:brightness-110 disabled:opacity-55 disabled:shadow-none ${className}`} />;
}

export function QuietButton({ className = "", ...props }: ComponentProps<"button">) {
  return <button {...props} className={`rounded-full border border-line bg-white px-5 py-2.5 font-semibold transition hover:border-brand hover:text-brand ${className}`} />;
}

export function ErrorNote({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const details = error instanceof RequestFailed ? error.details : [];
  return (
    <div role="alert" className="rounded-2xl bg-bad-bg p-4 text-sm text-bad">
      <p className="font-semibold">{error.message}</p>
      {details.length > 0 && <ul className="mt-1 list-disc pl-5">{details.map((d) => <li key={d} className="break-words">{d}</li>)}</ul>}
      {onRetry && <button type="button" onClick={onRetry} className="mt-2 font-semibold underline">Try again</button>}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].map((i) => <div key={i} className="h-16 animate-working rounded-2xl bg-white/80" />)}
    </div>
  );
}

const PATHS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  cross: "M7 7l10 10M17 7L7 17",
  arrow: "M5 12h14M13 6l6 6-6 6",
  back: "M19 12H5M11 6l-6 6 6 6",
  supervisor: "M12 4v5M12 9H6v5M12 9h6v5M12 9v5M4 14h4v5H4zM10 14h4v5h-4zM16 14h4v5h-4z",
  document: "M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12.5h5M10 16h5",
  identity: "M12 12a3.8 3.8 0 100-7.6 3.8 3.8 0 000 7.6zM4.8 20c.6-3.6 3.5-5.6 7.2-5.6s6.6 2 7.2 5.6",
  risk: "M12 4l9 16H3zM12 10v4.5M12 17.2v.1",
  recommendation: "M9 18h6M10 21h4M12 3a6 6 0 00-3.6 10.8c.7.6 1.1 1.2 1.1 2.2h5c0-1 .4-1.6 1.1-2.2A6 6 0 0012 3z",
  code: "M8.5 8L4.5 12l4 4M15.5 8l4 4-4 4",
  policy: "M12 3.5l7.5 3v5c0 4.6-3 7.8-7.5 9-4.500-1.200-7.500-4.400-7.500-9v-5zM9 12l2.200 2.200L15.200 10",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  return <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}><path d={PATHS[name]} /></svg>;
}
