import type { AutonomyMode } from "@onboarding/contracts";
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface Preferences {
  reviewer: string;
  mode: AutonomyMode;
  save: (changes: { reviewer?: string; mode?: AutonomyMode }) => void;
}

/**
 * State that several pages share and the server does not own. Data from the server stays in the query cache,
 * so there is never a second copy of it.
 */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      reviewer: "",
      mode: "human_review_on_exception",
      save: (changes) => set(changes),
    }),
    { name: "preferences", partialize: ({ reviewer, mode }) => ({ reviewer, mode }) },
  ),
);

/** The search field is in the top bar, and the case list uses what was typed. */
export const useSearch = create<{ search: string; setSearch: (search: string) => void }>()((set) => ({ search: "", setSearch: (search) => set({ search }) }));
