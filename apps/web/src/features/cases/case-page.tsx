import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ErrorNote, Loading } from "../../components/ui.tsx";
import { casesQuery } from "../../lib/queries.ts";
import { CasePanel } from "./case-panel.tsx";

export default function CasePage({ id }: { id: string }) {
  const { data: cases, error, refetch } = useQuery(casesQuery);
  if (!cases) return error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Loading label="Loading the case" />;
  const item = cases.find((c) => c.case.id === id);
  return item ? <CasePanel item={item} /> : <p className="card p-8 text-center text-soft">There is no such case. <Link href="/" className="font-semibold text-brand underline">See all cases</Link></p>;
}
