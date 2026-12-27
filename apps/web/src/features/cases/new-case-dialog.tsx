import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ErrorNote, PrimaryButton, QuietButton } from "../../components/ui.tsx";
import { api, RequestFailed } from "../../lib/api.ts";
import { casesQuery } from "../../lib/queries.ts";

const MAX_BYTES = 100_000;

export default function NewCaseDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const add = useMutation({
    mutationFn: async () => {
      let body: unknown;
      try { body = JSON.parse(text); } catch { throw new RequestFailed("This is not valid JSON. Check for a missing comma or quote.", 400); }
      return api.addCase(body);
    },
    onSuccess: async (added) => {
      await client.invalidateQueries(casesQuery);
      navigate(`/cases/${added.id}`);
      onClose();
    },
  });
  const change = (value: string) => { setText(value); setFileError(null); add.reset(); };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BYTES) return setFileError("This file is too large. The limit is 100 KB.");
    change(await file.text());
  };
  const useExample = async () => {
    try {
      const [first] = await client.ensureQueryData(casesQuery).then((cases) => cases.filter((c) => c.case.id === "clean").concat(cases));
      if (first) change(JSON.stringify({ ...first.case, id: `case-${Date.now().toString(36)}`, title: "My new synthetic case" }, null, 2));
    } catch {
      setFileError("The example could not be loaded. Check that the server is running.");
    }
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="new-case" className="card m-auto w-[min(46rem,calc(100vw-2rem))] p-5 backdrop:bg-navy/50 sm:p-7">
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <h2 id="new-case" className="text-2xl font-semibold tracking-tight">Add a case</h2>
        <p className="mt-1 text-soft">Upload a JSON file, or start from an example and change it. Use invented data only.</p>
        <div className="my-4 flex flex-wrap items-center gap-3">
          <QuietButton type="button" onClick={() => void useExample()} className="py-2! text-sm">Use an example</QuietButton>
          <label className="text-sm">
            <span className="sr-only">Upload a JSON file</span>
            <input type="file" accept="application/json,.json" onChange={(e) => void readFile(e.target.files?.[0])} className="max-w-full file:mr-3 file:rounded-full file:border file:border-solid file:border-line file:bg-white file:px-5 file:py-2 file:font-semibold" />
          </label>
        </div>
        <label>
          <span className="mb-1 block text-sm font-semibold">Case as JSON</span>
          <textarea required value={text} onChange={(e) => change(e.target.value)} spellCheck={false} rows={14} className="field font-mono text-[0.8rem] leading-relaxed" />
        </label>
        {(fileError ?? add.error) && <div className="mt-3"><ErrorNote error={fileError ? new Error(fileError) : add.error!} /></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <QuietButton type="button" onClick={() => dialog.current?.close()}>Cancel</QuietButton>
          <PrimaryButton type="submit" disabled={add.isPending || !text.trim()}>{add.isPending ? "Adding…" : "Add case"}</PrimaryButton>
        </div>
      </form>
    </dialog>
  );
}
