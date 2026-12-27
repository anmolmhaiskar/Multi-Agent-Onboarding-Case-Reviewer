import type { ReviewDetail, SavedEvent } from "@onboarding/contracts";
import { memo, useEffect, useRef } from "react";
import { Icon } from "../../components/ui.tsx";
import { formatClock } from "../../lib/format.ts";
import { agentMessages } from "./review-model.ts";

const COLORS: Record<string, string> = { Supervisor: "text-violet", Document: "text-[#2f6fd0]", Identity: "text-[#b0307f]", Risk: "text-[#b9480f]", Recommendation: "text-teal" };

export function AgentMessages({ review }: { review: ReviewDetail }) {
  const messages = agentMessages(review);
  return (
    <section aria-labelledby="messages" className="card">
      <h2 id="messages" className="border-b border-line px-5 py-3.5 font-bold">Agent messages</h2>
      {messages.length === 0 && <p className="p-5 text-sm text-soft">The agents have not exchanged anything yet.</p>}
      <ol className="grid max-h-[26rem] gap-2.5 overflow-y-auto p-4 empty:hidden">
        {messages.map((m) => (
          <li key={m.id} className="rounded-xl border-l-3 border-brand/60 bg-mist px-3.5 py-2.5 text-sm">
            <p className="flex flex-wrap items-center gap-1.5 text-xs font-bold"><span className={COLORS[m.from] ?? "text-soft"}>{m.from}</span><Icon name="arrow" className="size-3.5 text-soft" /><span className="sr-only">to</span><span className={COLORS[m.to] ?? "text-soft"}>{m.to}</span><time className="ml-auto font-normal text-soft">{formatClock(m.at)}</time></p>
            <p className="mt-1 break-words">{m.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const MARKS: Partial<Record<SavedEvent["type"], string>> = { agent_failed: "text-[#ff9db0]", review_failed: "text-[#ff9db0]", agent_retry: "text-[#ffd48a]", approval_requested: "text-[#ffd48a]", review_completed: "text-mint" };

export const ActivityLog = memo(function ActivityLog({ events }: { events: SavedEvent[] }) {
  const list = useRef<HTMLOListElement>(null);
  // Follows new lines, unless the reader has scrolled up to look at older ones.
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [events.length]);
  return (
    <section aria-labelledby="log" className="overflow-hidden rounded-[1.25rem] bg-navy text-white shadow-card">
      <h2 id="log" className="px-5 pt-4 font-bold">Execution log</h2>
      <ol ref={list} tabIndex={0} aria-labelledby="log" onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }} className="mt-2 grid max-h-80 gap-1.5 overflow-y-auto px-5 pb-5 font-mono text-xs leading-relaxed">
        {events.map((e) => <li key={e.id} className="break-words"><time className="text-white/65">{formatClock(e.at)}</time> <span className={MARKS[e.type] ?? "text-white/90"}>{e.message}</span></li>)}
      </ol>
    </section>
  );
});
