/**
 * natural: the two values the Spectrum theme follows, and how they are read. No Spectrum import here, so index.ts
 * can load this file eagerly and the unit tests can run without a DOM or Lit.
 *
 * - color: the active theme's scheme (exo.theme), "light" or "dark".
 * - scale: core writes `data-exo-scale="medium|large"` on <html> (the setting "文字とボタンの大きさ"); natural only reads it.
 */
export type NaturalScale = "medium" | "large";
export type NaturalScheme = "light" | "dark";

/** Attribute on <html> through which core hands the size setting to an exo. */
export const SCALE_ATTRIBUTE = "data-exo-scale";

/** "medium" unless the value is exactly "large". Anything else (missing, misspelled) is the normal size. */
export function parseScale(value: string | null | undefined): NaturalScale {
  return value === "large" ? "large" : "medium";
}

/** Light or dark for sp-theme, from the theme's scheme. */
export function colorForScheme(scheme: string | null | undefined): NaturalScheme {
  return scheme === "dark" ? "dark" : "light";
}

/** Reads the size setting core wrote on <html>. */
export function readScale(doc: Pick<Document, "documentElement">): NaturalScale {
  return parseScale(doc.documentElement.getAttribute(SCALE_ATTRIBUTE));
}
