/** What the search panel says about the number of matches (EDT-17). No DOM. */
import type { SearchQuery } from "@codemirror/search";
import type { EditorState } from "@codemirror/state";

export type Matches = readonly { readonly from: number; readonly to: number }[];

/** Counting stops here; the panel then says "1000 件以上". */
export const COUNT_LIMIT = 1_000;

/** The matches in document order, at most `limit`. */
export function countMatches(query: SearchQuery, state: EditorState, limit: number): Matches {
  if (!query.valid) return [];
  const found: { from: number; to: number }[] = [];
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done && found.length < limit; next = cursor.next()) found.push({ from: next.value.from, to: next.value.to });
  return found;
}

/** "3 / 12" on a match, "12 件" elsewhere. `problem`: nothing can be found with these words. */
export function statusOf(query: Pick<SearchQuery, "search" | "valid">, matches: Matches, selection: { readonly from: number; readonly to: number }): { readonly text: string; readonly problem: boolean } {
  if (query.search === "") return { text: "", problem: false };
  if (!query.valid) return { text: "書き方の誤り", problem: true };
  if (matches.length === 0) return { text: "見つかりません", problem: true };
  if (matches.length >= COUNT_LIMIT) return { text: `${COUNT_LIMIT} 件以上`, problem: false };
  const at = matches.findIndex((match) => match.from === selection.from && match.to === selection.to);
  return { text: at < 0 ? `${matches.length} 件` : `${at + 1} / ${matches.length}`, problem: false };
}
