import { Component, type ReactNode } from "react";
import { QuietButton } from "./ui.tsx";

/** Keeps the menu usable when one page breaks, for example because its code could not be loaded. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="card mx-auto mt-10 max-w-lg p-8 text-center">
        <h1 className="text-xl font-bold">This page could not be shown</h1>
        <p className="mt-1 mb-5 text-soft">Nothing was lost. Reviews continue on the server.</p>
        <QuietButton type="button" onClick={() => location.reload()}>Load the page again</QuietButton>
      </div>
    );
  }
}
