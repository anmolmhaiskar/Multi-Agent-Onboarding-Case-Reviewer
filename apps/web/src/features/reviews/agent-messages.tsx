import type { ReviewDetail } from "@onboarding/contracts";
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
      <ol className="grid max-h-[42rem] gap-2.5 overflow-y-auto p-4 empty:hidden">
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
