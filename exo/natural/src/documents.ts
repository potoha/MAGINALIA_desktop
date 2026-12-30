/** Ids of the document frames: `doc:<documentId>`, and `doc:<documentId>~<n>` for a further view of the same one. Pure. */
export const EMPTY_DOCUMENT_ID = "doc:none";

export const isDocumentId = (id: string): boolean => id.startsWith("doc:");
export const documentIdOf = (panelId: string): string => panelId.slice(4).replace(/~\d+$/u, "");

/**
 * The existing frame the editor belongs in: a view of `documentId` (the focused document when undefined), keeping
 * the focused view if it still is one. Falls back to any document frame when that document has none.
 */
export function resolveDocumentPanel(panelIds: readonly string[], focused: string, documentId?: string): string | undefined {
  const frames = panelIds.filter(isDocumentId);
  const wanted = documentId ?? documentIdOf(focused);
  if (frames.includes(focused) && documentIdOf(focused) === wanted) return focused;
  return frames.find((id) => id === `doc:${wanted}`)
    ?? frames.find((id) => documentIdOf(id) === wanted)
    ?? (frames.includes(focused) ? focused : frames[0]);
}
