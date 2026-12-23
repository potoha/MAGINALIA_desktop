/**
 * Bracket pairs for the CodeMirror editor (0.2.5). ASCII pairs go through CodeMirror's closeBrackets; the
 * Japanese pairs usually arrive as committed IME text, which closeBrackets deliberately ignores, so they are
 * completed after the composition ends (see renderer/japanese-pairs-extension.ts).
 */
export const ASCII_PAIRS = Object.freeze(["(", "[", "{", "\""] as const);

export const JAPANESE_PAIRS: Readonly<Record<string, string>> = Object.freeze({
  "「": "」",
  "『": "』",
  "（": "）",
  "【": "】",
  "〈": "〉",
  "《": "》",
  "〔": "〕",
  "［": "］",
  "｛": "｝",
  "“": "”",
  "‘": "’"
});

export const JAPANESE_CLOSERS: ReadonlySet<string> = new Set(Object.values(JAPANESE_PAIRS));

export type CommitPairAction =
  | { readonly kind: "insert-closer"; readonly closer: string }
  | { readonly kind: "skip-closer" }
  | { readonly kind: "none" };

/**
 * Decide what to do once IME text is committed. `committed` is the text the composition produced, `next` the
 * character right after the cursor and `nextIsAutoCloser` whether that character was inserted by this feature.
 * - The committed text starts with an opener and does not contain its closer: insert the closer after the cursor.
 * - The committed text is just a closer and the next character is the same auto-inserted closer: drop the duplicate.
 */
export function decideCommitPair(committed: string, next: string, nextIsAutoCloser: boolean): CommitPairAction {
  if (committed.length === 0) return { kind: "none" };
  if (JAPANESE_CLOSERS.has(committed) && next === committed && nextIsAutoCloser) return { kind: "skip-closer" };
  const opener = Array.from(committed)[0]!;
  const closer = JAPANESE_PAIRS[opener];
  if (closer === undefined || committed.includes(closer)) return { kind: "none" };
  return { kind: "insert-closer", closer };
}
