import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { Link, Route, Switch } from "wouter";
import { Loading, Pill, PrimaryButton } from "./components/ui.tsx";
import { CasesPage } from "./features/cases/cases-page.tsx";
import { infoQuery } from "./lib/queries.ts";

// Loaded only when needed, so the first page stays small.
const ReviewPage = lazy(() => import("./features/reviews/review-page.tsx"));
const NewCaseDialog = lazy(() => import("./features/cases/new-case-dialog.tsx"));

export function App() {
  const [adding, setAdding] = useState(false);
  return (
    <div className="mx-auto max-w-[88rem] px-4 pb-16 sm:px-6 lg:px-10">
      <a href="#main" className="sr-only rounded-full bg-white px-4 py-2 focus:not-sr-only focus:absolute focus:z-20">Skip to content</a>
      <Header onAdd={() => setAdding(true)} />
      <main id="main">
        <Suspense fallback={<Loading label="Loading the page" />}>
          <Switch>
            <Route path="/reviews/:id">{({ id }) => <ReviewPage key={id} id={id} />}</Route>
            <Route path="/cases/:id">{({ id }) => <CasesPage selectedId={id} />}</Route>
            <Route path="/"><CasesPage /></Route>
            <Route>
              <p className="py-16 text-center text-soft">There is no such page. <Link href="/" className="font-semibold text-brand underline">See all cases</Link></p>
            </Route>
          </Switch>
        </Suspense>
      </main>
      {adding && <Suspense fallback={null}><NewCaseDialog onClose={() => setAdding(false)} /></Suspense>}
    </div>
  );
}

function Header({ onAdd }: { onAdd: () => void }) {
  const { data: info } = useQuery(infoQuery);
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4 sm:py-6">
      <Link href="/" className="flex items-center gap-3 rounded-xl text-lg font-bold tracking-tight">
        <img src="/icon.svg" alt="" width="36" height="36" />
        Onboarding Reviewer
      </Link>
      <div className="flex items-center gap-2 rounded-[1.6rem] bg-white p-2 sm:pl-4 shadow-[0_12px_40px_rgb(27_17_71/9%)] sm:gap-3">
        <Pill tone="quiet">Synthetic data only</Pill>
        {info && <Pill tone={info.modelMode === "mock" ? "warn" : "good"}>{info.modelMode === "mock" ? "Simulated AI" : "Live AI"}</Pill>}
        <PrimaryButton type="button" onClick={onAdd} className="px-4! py-2! text-sm sm:px-5!">New case</PrimaryButton>
      </div>
    </header>
  );
}
