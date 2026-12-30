/** From a resolution of the markers to the text each one shows. Shared by main and renderer. */
import type { QuoteRef } from "@maginalia/writing-core" with { "resolution-mode": "import" };
import type { ReviewerResolutionResult } from "../../../reviewer-resolution";

type QuoteTextFor = (quote: string, ref: QuoteRef) => { readonly kind: string; readonly text?: string };

/** The document handed to the resolver: every marker once and nothing else, so a long manuscript is never sent. */
export const markersOnly = (markers: Iterable<string>): string => [...new Set(markers)].join("\n\n");

/** `quoteTextFor` is writing-core's; main loads that package asynchronously, so it is passed in. */
export function shownQuotes(resolution: ReviewerResolutionResult, quoteTextFor: QuoteTextFor): ReadonlyMap<string, string> | null {
  if (resolution.kind !== "resolved") return null;
  const shown = new Map<string, string>();
  for (const item of resolution.resolved) {
    const text = quoteTextFor(item.quotation.quote, item.quoteRef);
    if (text.kind === "text" && text.text !== undefined) shown.set(item.occurrence.marker, text.text);
  }
  return shown;
}
