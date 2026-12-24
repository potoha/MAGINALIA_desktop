/** Titles of natural's child windows. Pure. */
import type { ExoServiceViewId } from "@maginalia/exo-protocol";

const APP = "MAGINALIA";
const WORK_TITLES: Readonly<Record<ExoServiceViewId, string>> = {
  export: "書き出し",
  reviewer: "レビュワー",
  settings: "設定",
  mods: "MOD 管理"
};

/** A window of panels, named after its panels in tab order. */
export function panelWindowTitle(panelTitles: readonly string[]): string {
  return panelTitles.length === 0 ? APP : `${panelTitles.join("・")} — ${APP}`;
}

/** A work window; only the export window names the open document. */
export function workWindowTitle(view: ExoServiceViewId, documentTitle?: string): string {
  const named = view === "export" && documentTitle !== undefined && documentTitle !== "" ? `：${documentTitle}` : "";
  return `${WORK_TITLES[view]}${named} — ${APP}`;
}
