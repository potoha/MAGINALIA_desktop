/** What core offers about the length of the manuscript, and the words it is shown with. An exo only draws these. */
import type { ExoStatusPart } from "@maginalia/exo-protocol";
import type { ProjectDocumentType } from "../../../project-metadata";
import { MANUSCRIPT_COUNT_OPEN, MANUSCRIPT_COUNT_PAGES } from "../manifest";
import type { GenkoSheets } from "./count";

export interface PageCount {
  readonly state: "none" | "measuring" | "ready" | "error";
  readonly count: number | null;
  /** The manuscript or the export settings changed after counting. */
  readonly stale: boolean;
  readonly settingsLabel: string;
  readonly message?: string;
}
export interface FileCount {
  readonly body: number;
  readonly quotes: number;
  readonly notes: number;
  /** body + quotes: the number in the footer. */
  readonly main: number;
  readonly total: number;
  readonly quoteCount: number;
  readonly unresolvedQuotes: number;
  readonly genko: GenkoSheets;
  readonly pages: PageCount;
}
export interface ProjectCount {
  /** Without memos. */
  readonly main: number;
  readonly byType: Readonly<Record<ProjectDocumentType, { readonly files: number; readonly main: number }>>;
  readonly updating: boolean;
  readonly partial: boolean;
}
export interface ManuscriptCountSnapshot { readonly file: FileCount | null; readonly project: ProjectCount | null }

export const formatCount = (value: number): string => value.toLocaleString("ja-JP");

function pagesPart(pages: PageCount): ExoStatusPart {
  const action = { label: "ページ数を数える", command: MANUSCRIPT_COUNT_PAGES };
  switch (pages.state) {
    case "measuring": return { label: "数えています…", title: "印刷したときのページ数を数えています", action };
    case "ready": return pages.stale
      ? { label: `${formatCount(pages.count ?? 0)} ページ`, title: "原稿を直したあとの数です。押すと数え直します", dim: true, action }
      : { label: `${formatCount(pages.count ?? 0)} ページ`, title: `印刷したときのページ数（${pages.settingsLabel}）。押すと数え直します`, action };
    case "error": return { label: "— ページ", title: "ページ数を数えられませんでした。押すともう一度数えます", action };
    default: return { label: "— ページ", title: "押すと、印刷したときのページ数を数えます", action };
  }
}

/** The footer line in pressable parts; empty without a document. */
export function countParts(snapshot: ManuscriptCountSnapshot): readonly ExoStatusPart[] {
  const { file, project } = snapshot;
  if (file === null) return [];
  const open = { label: "文字数の内訳を見る", command: MANUSCRIPT_COUNT_OPEN };
  return [
    { label: `${formatCount(file.main)} 字・原稿用紙 ${formatCount(file.genko.sheets)} 枚`, title: "このファイルの文字数（本文と引用）と、400 字詰めの枚数。押すと内訳を見ます", action: open },
    pagesPart(file.pages),
    ...(project === null ? [] : [{ label: `プロジェクト ${formatCount(project.main)} 字`, title: "メモを除いた、プロジェクト全体の文字数。押すと内訳を見ます", action: open }])
  ];
}

/** One line for a screen that only shows text. Pages appear once there is a number. */
export function countLine(snapshot: ManuscriptCountSnapshot): string | undefined {
  const { file, project } = snapshot;
  if (file === null) return undefined;
  const { state, count, stale } = file.pages;
  const pages = state === "ready" ? `・${formatCount(count ?? 0)} ページ${stale ? "（直す前）" : ""}` : state === "measuring" ? "・数えています…" : "";
  return `${formatCount(file.main)} 字・原稿用紙 ${formatCount(file.genko.sheets)} 枚${pages}${project === null ? "" : `｜プロジェクト ${formatCount(project.main)} 字`}`;
}
