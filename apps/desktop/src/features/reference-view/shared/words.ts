/** What the side view says, and how a document is found by name (MPV-02, MPV-06). Pure. */
import type { ReferenceDocument, ReferenceFailureCode } from "./ipc-contract";

export const NOT_EDITABLE = "ここは見るだけです。書き直すには「この Project に切り替える」を押してください。";
export const NO_SOURCE = "コピーした文章に出典は付きません。";

const FAILURES: Readonly<Record<ReferenceFailureCode, string>> = {
  "invalid-request": "この文書は開けませんでした。「ほかの文書…」から選び直してください。",
  "project-unavailable": "この Project が見つかりません。フォルダーが移動していないか確かめて、「読み直す」を押してください。",
  "document-missing": "この文書が見つかりません。名前が変わったか、消された可能性があります。「ほかの文書…」から選び直してください。",
  "document-too-large": "この文書は大きすぎて表示できません（5 MB まで）。文書を分けると表示できます。",
  "document-unreadable": "この文書を読めませんでした。ほかのアプリが使っていないか確かめて、「読み直す」を押してください。"
};
export const failureWords = (code: ReferenceFailureCode): string => FAILURES[code];

/** Windows may give names with "\\" or another Unicode form; they are compared the same way. */
const plain = (name: string): string => name.replace(/\\/gu, "/").normalize("NFC");

export function documentNamed(documents: readonly ReferenceDocument[], relativePath: string): ReferenceDocument | undefined {
  const wanted = plain(relativePath);
  return documents.find((entry) => plain(entry.displayName) === wanted);
}

/** Documents whose name holds every typed word. */
export function documentsMatching(documents: readonly ReferenceDocument[], typed: string): readonly ReferenceDocument[] {
  const fold = (value: string): string => value.normalize("NFKC").toLowerCase();
  const words = fold(typed).split(/\s+/u).filter((word) => word.length > 0);
  return documents.filter((entry) => words.every((word) => fold(entry.displayName).includes(word)));
}

/** A key that would write in an editor. Space is left to scrolling; chords are commands. */
export function isWritingKey(event: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean }): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.key === " ") return false;
  return [...event.key].length === 1 || ["Enter", "Backspace", "Delete", "Process"].includes(event.key);
}
