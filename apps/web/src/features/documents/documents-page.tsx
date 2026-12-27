import type { CaseDocument, CaseListItem } from "@onboarding/contracts";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Link } from "wouter";
import { ErrorNote, Icon, Loading, PageTitle, Pill } from "../../components/ui.tsx";
import { formatDate } from "../../lib/format.ts";
import { casesQuery } from "../../lib/queries.ts";
import { DocumentViewer } from "../reviews/document-viewer.tsx";
import { documentName } from "../reviews/plain-language.ts";

/** Every document of every case in one place. */
export default function DocumentsPage() {
  const { data: cases, error, refetch } = useQuery(casesQuery);
  const [open, setOpen] = useState<{ caseId: string; documentId: string } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (!cases) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading documents" />;
  const current = cases.find((c) => c.case.id === open?.caseId);
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle title="Documents" text="The documents of every case. Open one to see the original." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {cases.map((item) => <CaseDocuments key={item.case.id} item={item} onOpen={(documentId) => setOpen({ caseId: item.case.id, documentId })} />)}
      </div>
      {cases.length === 0 && <p className="card p-8 text-center text-soft">There are no cases yet.</p>}
      {open && current && <DocumentViewer fullWidth caseId={open.caseId} documents={current.case.documents} originals={current.originals} documentId={open.documentId} onSelect={(documentId) => setOpen({ ...open, documentId })} onClose={close} />}
    </div>
  );
}

function CaseDocuments({ item: { case: c, originals }, onOpen }: { item: CaseListItem; onOpen: (documentId: string) => void }) {
  return (
    <section aria-label={c.customer.fullName} className="card overflow-hidden">
      <h2 className="border-b border-line px-5 py-3.5 font-bold"><Link href={`/cases/${c.id}`} className="hover:underline">{c.customer.fullName}</Link></h2>
      {c.documents.length === 0 && <p className="px-5 py-4 text-soft">No documents were supplied.</p>}
      <ul className="divide-y divide-line">
        {c.documents.map((d) => (
          <li key={d.id}>
            <button type="button" onClick={() => onOpen(d.id)} className="flex w-full items-center gap-3.5 px-5 py-3 text-left transition hover:bg-mist">
              <Icon name="document" className="size-6 shrink-0 text-brand" />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{documentName(d)}</span><span className="block truncate text-sm text-soft">{dates(d)}</span></span>
              {d.expiresOn !== null && d.expiresOn < c.submittedOn ? <Pill tone="bad">Expired</Pill> : !originals.includes(d.id) && <Pill tone="quiet">No original</Pill>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const dates = (d: CaseDocument) => [d.issuedOn ? `Issued ${formatDate(d.issuedOn)}` : "Issue date unknown", d.expiresOn && `expires ${formatDate(d.expiresOn)}`].filter(Boolean).join(", ");
