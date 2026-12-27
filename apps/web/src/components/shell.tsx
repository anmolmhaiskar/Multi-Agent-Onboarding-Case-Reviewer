import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { initials } from "../lib/format.ts";
import { infoQuery } from "../lib/queries.ts";
import { usePreferences, useSearch } from "../lib/store.ts";
import { Icon, Pill, type IconName } from "./ui.tsx";

const NAVIGATION: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Cases", icon: "cases" },
  { href: "/screening", label: "AML Screening", icon: "shield" },
  { href: "/documents", label: "Documents", icon: "document" },
  { href: "/rules", label: "Risk Rules", icon: "rules" },
  { href: "/monitoring", label: "Monitoring", icon: "pulse" },
  { href: "/settings", label: "Settings", icon: "settings" },
];
/** A case and its reviews belong to "Cases". */
const isActive = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/cases/") || path.startsWith("/reviews/") : path === href);

/** The frame around every page: navigation on the left, the title and the search on top. */
export function Shell({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  const main = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const section = NAVIGATION.find((n) => isActive(n.href, path))?.label ?? "Page not found";
  const detail = path.startsWith("/reviews/") ? "Review" : path.startsWith("/cases/") ? "Case" : null;

  useEffect(() => { document.title = `${detail ?? section} · Onboarding Reviewer`; }, [section, detail]);
  useEffect(() => {
    menu.current?.close();
    // Large screens scroll inside the frame, small ones scroll the page.
    main.current?.scrollTo(0, 0);
    scrollTo(0, 0);
  }, [path]);

  return (
    <div className="lg:h-dvh lg:p-5">
      <a href="#main" className="sr-only rounded-full bg-white px-4 py-2 focus:not-sr-only focus:absolute focus:z-40">Skip to content</a>
      <div className="mx-auto flex min-h-dvh max-w-[100rem] bg-white lg:h-full lg:min-h-0 lg:overflow-hidden lg:rounded-3xl lg:shadow-[0_24px_70px_rgb(27_17_71/16%)]">
        <aside className="hidden w-60 shrink-0 bg-navy lg:block"><Sidebar path={path} /></aside>
        <dialog ref={menu} aria-label="Menu" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-navy backdrop:bg-navy/50">
          <Sidebar path={path} onClose={() => menu.current?.close()} />
        </dialog>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="brand-fill sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 px-4 text-white sm:px-6 lg:static">
            <button type="button" aria-label="Open the menu" onClick={() => menu.current?.showModal()} className="-ml-1 grid size-10 shrink-0 place-items-center rounded-full transition hover:bg-white/15 lg:hidden"><Icon name="menu" /></button>
            <nav aria-label="Where you are" className="flex min-w-0 items-center gap-2 whitespace-nowrap">
              <span className="text-white/85 max-md:hidden">Onboarding Reviewer</span>
              <span aria-hidden className="text-white/60 max-md:hidden">/</span>
              {detail ? <><Link href="/" className="text-white/85 hover:underline max-sm:hidden">{section}</Link><span aria-hidden className="text-white/60 max-sm:hidden">/</span></> : null}
              <span aria-current="page" className="truncate font-bold">{detail ?? section}</span>
            </nav>
            <CaseSearch onCases={path === "/"} />
          </header>
          <main id="main" ref={main} tabIndex={-1} className="flex-1 bg-mist/50 p-4 outline-none sm:p-6 lg:overflow-y-auto">{children}</main>
        </div>
      </div>
    </div>
  );
}

/** Filters the list while typing. From another page it opens the list only on Enter, so nothing unfinished is lost. */
function CaseSearch({ onCases }: { onCases: boolean }) {
  const { search, setSearch } = useSearch();
  const [, navigate] = useLocation();
  return (
    <form role="search" className="relative ml-auto w-40 shrink-0 sm:w-60" onSubmit={(e) => { e.preventDefault(); if (!onCases) navigate("/"); }}>
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-white/80" />
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search cases…" aria-label="Search cases" className="w-full rounded-full bg-white/18 py-2 pr-3 pl-9 text-sm text-white placeholder:text-white/85 focus-visible:outline-white" />
    </form>
  );
}

function Sidebar({ path, onClose }: { path: string; onClose?: () => void }) {
  const reviewer = usePreferences((s) => s.reviewer);
  const { data: info } = useQuery(infoQuery);
  return (
    <div className="flex h-full flex-col overflow-y-auto p-3 text-white">
      <div className="mb-4 flex items-center justify-between border-b border-white/12 px-2 pt-2 pb-5">
        <Link href="/" className="flex items-center gap-3 rounded-lg leading-tight font-bold">
          <img src="/icon.svg" alt="" width="36" height="36" />
          <span>Onboarding<span className="block text-xs font-medium tracking-[0.18em] text-white/65 uppercase">Reviewer</span></span>
        </Link>
        {onClose && <button type="button" aria-label="Close the menu" onClick={onClose} className="grid size-10 place-items-center rounded-full hover:bg-white/10"><Icon name="cross" /></button>}
      </div>
      <nav aria-label="Main">
        <ul className="grid gap-1.5">
          {NAVIGATION.map(({ href, label, icon }) => (
            <li key={href}>
              <Link href={href} aria-current={isActive(href, path) ? "page" : undefined} className="flex items-center gap-3 rounded-xl border-l-4 border-transparent px-3 py-2.5 text-white/72 transition hover:bg-white/7 hover:text-white aria-[current]:border-mint aria-[current]:bg-white/12 aria-[current]:font-semibold aria-[current]:text-white">
                <Icon name={icon} className="size-5 shrink-0" />{label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto grid gap-3 pt-6">
        <div className="flex flex-wrap gap-2 px-2"><Pill tone="quiet">Synthetic data only</Pill>{info?.modelMode === "mock" && <Pill tone="warn">Simulated AI</Pill>}</div>
        <div className="border-t border-white/12 pt-2"><Link href="/settings" className="flex items-center gap-3 rounded-xl p-2 transition hover:bg-white/7">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-mint text-sm font-bold text-navy">{reviewer ? initials(reviewer) : <Icon name="user" />}</span>
          <span className="min-w-0"><span className="block truncate font-semibold">{reviewer || "Add your name"}</span><span className="block text-xs text-white/65">Case reviewer</span></span>
        </Link></div>
      </div>
    </div>
  );
}
