/**
 * User theme CSS (THM-06): "what a theme CSS can describe can mostly be changed". The CSS is the user's own
 * text, applied to their own window, so it is not a security boundary; the rules below keep a theme
 * portable and offline (AGENTS.md: no runtime dependency on remote design services):
 * - `@import` is removed (it would load another stylesheet, possibly remote);
 * - `url(...)` is allowed only for `data:` URLs (no remote or local file fetches);
 * - the text is capped at MAX_THEME_CSS_LENGTH.
 * The result says what was removed so the editor can tell the user.
 */
import { MAX_THEME_CSS_LENGTH } from "./theme-schema";

export interface SanitizedThemeCss {
  readonly css: string;
  readonly removedImports: number;
  readonly removedUrls: number;
  readonly truncated: boolean;
}

const IMPORT = /@import\b[^;]*;?/giu;
const URL = /url\(\s*(['"]?)(.*?)\1\s*\)/giu;

export function sanitizeThemeCss(raw: string): SanitizedThemeCss {
  let css = raw;
  let truncated = false;
  if (css.length > MAX_THEME_CSS_LENGTH) {
    css = css.slice(0, MAX_THEME_CSS_LENGTH);
    truncated = true;
  }
  let removedImports = 0;
  css = css.replace(IMPORT, () => {
    removedImports += 1;
    return "/* import removed */";
  });
  let removedUrls = 0;
  css = css.replace(URL, (match, _quote: string, target: string) => {
    if (/^data:/iu.test(target.trim())) return match;
    removedUrls += 1;
    return "none";
  });
  // A stray backslash-escaped "url(" (u\72l) or image-set() with remote strings would bypass the scan; refuse them outright.
  css = css.replace(/\\[0-9a-f]{1,6}\s?/giu, (escape) => {
    removedUrls += 1;
    return `/* escape ${escape.trim().slice(1)} removed */`;
  });
  css = css.replace(/image-set\([^)]*\)/giu, (match) => {
    const targets = [...match.matchAll(/(["'])(.*?)\1/gu)].map((part) => part[2]!.trim());
    if (targets.some((target) => !/^data:/iu.test(target))) {
      removedUrls += 1;
      return "none";
    }
    return match;
  });
  return { css, removedImports, removedUrls, truncated };
}
