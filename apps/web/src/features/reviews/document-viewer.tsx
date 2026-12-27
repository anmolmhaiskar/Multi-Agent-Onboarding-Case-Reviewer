import type { CaseDocument, ReviewDetail } from "@onboarding/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, QuietButton } from "../../components/ui.tsx";
import { formatDate } from "../../lib/format.ts";
import { Bullets, CheckList } from "./check-list.tsx";
import { documentName } from "./plain-language.ts";
import { documentPoints } from "./review-model.ts";

const ZOOM = { min: 1, max: 3, step: 0.5 };

interface ViewerProps {
  caseId: string;
  documents: readonly CaseDocument[];
  originals: readonly string[];
  documentId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Without a review next to it, the document can use the whole screen. */
  fullWidth?: boolean;
  /** Shown below the document. */
  children?: ReactNode;
}

/** The original document: the left 60% of a large screen, or the whole of a small one. */
export function DocumentViewer({ caseId, documents, originals, documentId, onSelect, onClose, fullWidth = false, children }: ViewerProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(ZOOM.min);
  const current = documents.find((d) => d.id === documentId);

  useEffect(() => {
    const opener = document.activeElement;
    closeButton.current?.focus();
    // The two halves scroll by themselves, so the page behind them must not.
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!current) return null;
  return (
    <section aria-label="Original document" className={`fixed inset-y-0 left-0 z-30 flex w-full flex-col border-r border-line bg-[#e9ebf4] ${fullWidth ? "" : "lg:w-[60vw]"}`}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-white px-4 py-3">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto p-0.5 max-xl:order-last max-xl:basis-full">
          {documents.map((d) => (
            <button key={d.id} type="button" aria-pressed={d.id === documentId} onClick={() => { onSelect(d.id); setZoom(ZOOM.min); }} className="rounded-full border border-line px-4 py-1.5 text-sm font-semibold whitespace-nowrap transition hover:border-brand aria-pressed:border-brand aria-pressed:bg-info-bg aria-pressed:text-brand">{documentName(d)}</button>
          ))}
        </div>
        <div className="flex items-center gap-1 max-xl:mr-auto">
          <ZoomButton label="Zoom out" icon="dash" disabled={zoom <= ZOOM.min} onClick={() => setZoom((z) => z - ZOOM.step)} />
          <span className="w-12 text-center text-sm tabular-nums">{Math.round(zoom * 100)}%</span>
          <ZoomButton label="Zoom in" icon="plus" disabled={zoom >= ZOOM.max} onClick={() => setZoom((z) => z + ZOOM.step)} />
        </div>
        <button ref={closeButton} type="button" onClick={onClose} className="flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-white"><Icon name="cross" className="size-4" />Close</button>
      </header>
      <div key={documentId} tabIndex={0} role="group" aria-label="Document, scrollable" className={`flex-1 overflow-auto overscroll-contain p-4 sm:p-6 ${fullWidth ? "lg:px-[20%]" : ""}`}>
        {originals.includes(documentId)
          ? <Original src={`/api/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`} name={documentName(current)} zoom={zoom} />
          : <NoOriginal document={current} />}
        {children}
      </div>
    </section>
  );
}

const ZoomButton = ({ label, icon, ...props }: { label: string; icon: "dash" | "plus"; disabled: boolean; onClick: () => void }) => (
  <button type="button" aria-label={label} {...props} className="grid size-8 place-items-center rounded-full border border-line transition hover:border-brand disabled:opacity-40"><Icon name={icon} className="size-4" /></button>
);

function Original({ src, name, zoom }: { src: string; name: string; zoom: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div role="alert" className="card p-6 text-center"><p className="mb-3 font-semibold">The document could not be loaded.</p><QuietButton type="button" onClick={() => setFailed(false)}>Try again</QuietButton></div>;
  return <img src={src} alt={`Original ${name.toLowerCase()}`} onError={() => setFailed(true)} style={{ width: `${zoom * 100}%` }} className="mx-auto h-auto max-w-none rounded-lg bg-white shadow-card" />;
}

/** Cases added as JSON have no files. Saying so matters: these details are not independent proof. */
function NoOriginal({ document: d }: { document: CaseDocument }) {
  const rows: [string, string | null][] = [["Name", d.holderName], ["Date of birth", d.dateOfBirth && formatDate(d.dateOfBirth)], ["Address", d.address], ["Company", d.employerName], ["Issue date", d.issuedOn && formatDate(d.issuedOn)], ["Expiry date", d.expiresOn && formatDate(d.expiresOn)], ["Note", d.notes]];
  return (
    <div className="card p-6">
      <p className="font-semibold">No original file was added for this document.</p>
      <p className="mb-4 text-sm text-soft">Only these details were supplied with the case. Ask for the original before you rely on them.</p>
      <dl className="grid gap-2 text-sm">{rows.filter(([, v]) => v).map(([label, v]) => <div key={label} className="grid grid-cols-[8rem_1fr] gap-2"><dt className="text-soft">{label}</dt><dd className="break-words">{v}</dd></div>)}</dl>
    </div>
  );
}

/** What the review found about the open document. */
export function DocumentPoints({ review, documentId }: { review: ReviewDetail; documentId: string }) {
  const current = review.caseSnapshot.documents.find((d) => d.id === documentId);
  const { checks, remarks } = documentPoints(review, documentId);
  if (!current) return null;
  return (
    <section aria-labelledby="document-points" className="card p-5">
      <h2 id="document-points" className="mb-3 text-lg font-bold">{documentName(current)}: what was checked</h2>
      {checks.length === 0 ? <p className="text-soft">Nothing has been checked yet.</p> : <CheckList checks={checks} caseData={review.caseSnapshot} />}
      {remarks.length > 0 && <div className="mt-4 rounded-2xl bg-info-bg/60 p-4 text-sm"><p className="mb-1 font-bold">What the AI says</p><Bullets items={remarks} /></div>}
    </section>
  );
}
