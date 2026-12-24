/** The four steps of a report, and which one the screen shows when core changes under it. Pure. */
import type { ExoServiceViewId, ExoUiSnapshot } from "@maginalia/exo-protocol";

export const STEPS = [
  { id: "choose", label: "文書をえらぶ", command: "simple.step.choose" },
  { id: "write", label: "書く", command: "simple.step.write" },
  { id: "check", label: "仕上がりを見る", command: "simple.step.check" },
  { id: "submit", label: "提出する", command: "simple.step.submit" }
] as const;
export type Step = typeof STEPS[number]["id"];

/** A page over the steps; 「もどる」 goes back to the step below it. */
export type Page = "functions" | ExoServiceViewId;
export interface Place { readonly step: Step; readonly page: Page | null }

export const PAGE_TITLES: Readonly<Record<Page, string>> = {
  functions: "すべての機能",
  settings: "設定",
  export: "書き出しの設定",
  mods: "MOD の管理",
  reviewer: "引用の取り込みと確認"
};

/** `project`: the Project of the document in front; without one, that of the last document. */
export type Seen = Pick<ExoUiSnapshot, "documents" | "viewMode"> & { readonly project: string | null };
const activeOf = (seen: Pick<Seen, "documents">): string | null => seen.documents.find((document) => document.active)?.id ?? null;
export const isReading = (seen: Pick<Seen, "viewMode">): boolean => seen.viewMode === "preview" || seen.viewMode === "print";

/** Only choosing works without a document. */
export const canGo = (step: Step, seen: Pick<Seen, "documents">): boolean => step === "choose" || activeOf(seen) !== null;

/** Where the screen is after core changed: a document opened, closed, or was switched to another view by a command. */
export function follow(place: Place, before: Seen | null, now: Seen): Place {
  const active = activeOf(now);
  if (active === null) return place.step === "choose" ? place : { ...place, step: "choose" };
  // Core opens a document by itself with a Project: the person has yet to choose one.
  if (before !== null && before.project !== now.project) return { step: "choose", page: null };
  if (before === null || activeOf(before) !== active) return { step: isReading(now) ? "check" : "write", page: null };
  if (isReading(before) !== isReading(now)) {
    if (isReading(now)) return { step: "check", page: null };
    if (place.step === "check") return { ...place, step: "write" };
  }
  return place;
}
