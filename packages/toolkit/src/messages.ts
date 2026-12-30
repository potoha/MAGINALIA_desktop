/** What core says about the document, in plain Japanese. Anything unknown is shown as core says it. */
import { wordsForSaveState } from "./words";

const PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^Exported [^:]+: (.+)$/u, "書き出しました：$1"],
  [/^Exporting .+…$/u, "書き出しています…"],
  [/^Export canceled\.$/u, "書き出しをやめました。"],
  [/^Command failed: (.+)$/u, "うまくいきませんでした：$1"]
];

export function plainMessage(text: string): string {
  const trimmed = text.trim();
  for (const [pattern, words] of PATTERNS) if (pattern.test(trimmed)) return trimmed.replace(pattern, words);
  return wordsForSaveState(trimmed);
}
