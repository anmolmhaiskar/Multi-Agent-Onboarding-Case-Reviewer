import { lazy, Suspense } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { ErrorBoundary } from "./components/error-boundary.tsx";
import { Shell } from "./components/shell.tsx";
import { Loading } from "./components/ui.tsx";
import { CasesPage } from "./features/cases/cases-page.tsx";

// Loaded only when needed, so the first page stays small.
const CasePage = lazy(() => import("./features/cases/case-page.tsx"));
const ReviewPage = lazy(() => import("./features/reviews/review-page.tsx"));
const ScreeningPage = lazy(() => import("./features/screening/screening-page.tsx"));
const DocumentsPage = lazy(() => import("./features/documents/documents-page.tsx"));
const RulesPage = lazy(() => import("./features/rules/rules-page.tsx"));
const MonitoringPage = lazy(() => import("./features/monitoring/monitoring-page.tsx"));
const SettingsPage = lazy(() => import("./features/settings/settings-page.tsx"));

export function App() {
  const [path] = useLocation();
  return (
    <Shell>
      <ErrorBoundary key={path}>
        <Suspense fallback={<Loading label="Loading the page" />}>
          <Switch>
            <Route path="/"><CasesPage /></Route>
            <Route path="/cases/:id">{({ id }) => <CasePage key={id} id={id} />}</Route>
            <Route path="/reviews/:id">{({ id }) => <ReviewPage key={id} id={id} />}</Route>
            <Route path="/screening"><ScreeningPage /></Route>
            <Route path="/documents"><DocumentsPage /></Route>
            <Route path="/rules"><RulesPage /></Route>
            <Route path="/monitoring"><MonitoringPage /></Route>
            <Route path="/settings"><SettingsPage /></Route>
            <Route>
              <p className="py-16 text-center text-soft">There is no such page. <Link href="/" className="font-semibold text-brand underline">See all cases</Link></p>
            </Route>
          </Switch>
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}
