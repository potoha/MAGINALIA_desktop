/**
 * Pure Explorer tree logic: which entries are shown, in which order, how deep,
 * and what the arrow keys do. No DOM, no IPC, so it is unit-tested directly.
 *
 * Folder expansion is keyed by the Project-relative path (not the opaque entry
 * ID) so a rename can carry it over and it survives a restart.
 */

export type ExplorerEntryKind = "folder" | "markdown" | "file";

export interface ExplorerTreeEntry {
  readonly entryId: string;
  readonly parentId: string | null;
  readonly displayName: string;
  readonly relativeName: string;
  readonly kind: ExplorerEntryKind;
}

export interface ExplorerRow {
  readonly entry: ExplorerTreeEntry;
  /** 1 for the root level, matching aria-level. */
  readonly level: number;
  /** Folders only: whether its children are shown. */
  readonly expanded: boolean;
  /** Folders only: whether it has any visible child. */
  readonly hasChildren: boolean;
}

/** Image types MAGINALIA can show in a document; shown even when "all files" is off. */
export const EXPLORER_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"
]);

export function isExplorerImageName(name: string): boolean {
  const extension = /\.([^.]+)$/u.exec(name)?.[1]?.toLowerCase();
  return extension !== undefined && EXPLORER_IMAGE_EXTENSIONS.has(extension);
}

/**
 * Files the OS or office apps create on their own. They are never shown, even
 * with "show all files": a writer did not make them and should not have to
 * wonder about them. (Dot-files are already left out by the main process.)
 */
export function isExplorerSystemFile(entry: ExplorerTreeEntry): boolean {
  if (entry.kind === "folder") return /^(?:\$RECYCLE\.BIN|System Volume Information|__MACOSX)$/iu.test(entry.displayName);
  return /^(?:thumbs\.db|desktop\.ini|ehthumbs\.db|icon\r)$/iu.test(entry.displayName) || entry.displayName.startsWith("~$");
}

/**
 * Default view (Obsidian-like): folders, Markdown and images. With showAll
 * (VS Code-like) every listed entry; hidden dot-files are never listed by main.
 */
export function isExplorerEntryVisible(entry: ExplorerTreeEntry, showAll: boolean): boolean {
  if (isExplorerSystemFile(entry)) return false;
  if (showAll || entry.kind === "folder" || entry.kind === "markdown") return true;
  return isExplorerImageName(entry.displayName);
}

const collator = new Intl.Collator(["ja", "en"], { numeric: true, sensitivity: "base" });

/** Folders first, then files; names in natural order (2 before 10). */
export function compareExplorerEntries(left: ExplorerTreeEntry, right: ExplorerTreeEntry): number {
  const leftFolder = left.kind === "folder" ? 0 : 1;
  const rightFolder = right.kind === "folder" ? 0 : 1;
  return leftFolder - rightFolder
    || collator.compare(left.displayName, right.displayName)
    || (left.displayName < right.displayName ? -1 : left.displayName > right.displayName ? 1 : 0);
}

export interface ExplorerRowOptions {
  /** Relative paths of expanded folders. */
  readonly expanded: ReadonlySet<string>;
  readonly showAll: boolean;
}

/** Depth-first visible rows. Children of a collapsed folder are left out. */
export function buildExplorerRows(entries: readonly ExplorerTreeEntry[], options: ExplorerRowOptions): ExplorerRow[] {
  const children = new Map<string | null, ExplorerTreeEntry[]>();
  const ids = new Set(entries.map((entry) => entry.entryId));
  for (const entry of entries) {
    if (!isExplorerEntryVisible(entry, options.showAll)) continue;
    // An orphan (parent filtered out by main) is shown at the root rather than lost.
    const parent = entry.parentId !== null && ids.has(entry.parentId) ? entry.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(entry);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort(compareExplorerEntries);
  const rows: ExplorerRow[] = [];
  const visit = (parentId: string | null, level: number): void => {
    for (const entry of children.get(parentId) ?? []) {
      const isFolder = entry.kind === "folder";
      const expanded = isFolder && options.expanded.has(entry.relativeName);
      rows.push({ entry, level, expanded, hasChildren: isFolder && (children.get(entry.entryId)?.length ?? 0) > 0 });
      if (expanded) visit(entry.entryId, level + 1);
    }
  };
  visit(null, 1);
  return rows;
}

/** Relative paths of every folder above a path, nearest last ("a/b/c.md" → ["a", "a/b"]). */
export function ancestorFolderPaths(relativeName: string): string[] {
  const segments = relativeName.split("/");
  const result: string[] = [];
  for (let index = 1; index < segments.length; index += 1) result.push(segments.slice(0, index).join("/"));
  return result;
}

/** Where "New file/folder" goes: the selected folder itself, else the selected entry's folder. */
export function creationParentId(entries: readonly ExplorerTreeEntry[], selectedId: string | null): string | null {
  if (selectedId === null) return null;
  const entry = entries.find((candidate) => candidate.entryId === selectedId);
  if (!entry) return null;
  return entry.kind === "folder" ? entry.entryId : entry.parentId;
}

/** True when `candidate` is the path itself or lies under the folder path. */
export function isPathAtOrUnder(candidate: string, relativeName: string): boolean {
  return candidate === relativeName || candidate.startsWith(`${relativeName}/`);
}

/** Rewrite a path after its own or an ancestor's rename/move. */
export function replacePathPrefix(candidate: string, from: string, to: string): string {
  if (candidate === from) return to;
  return candidate.startsWith(`${from}/`) ? `${to}${candidate.slice(from.length)}` : candidate;
}

/** Carry expanded folders across a rename/move of `from` to `to`. */
export function remapExpandedPaths(expanded: ReadonlySet<string>, from: string, to: string): Set<string> {
  return new Set([...expanded].map((value) => replacePathPrefix(value, from, to)));
}

/** A folder cannot be dropped into itself or below itself; dropping where it already is does nothing. */
export function canMoveExplorerEntry(
  entries: readonly ExplorerTreeEntry[], entryId: string, targetFolderId: string | null
): boolean {
  const entry = entries.find((candidate) => candidate.entryId === entryId);
  if (!entry || entry.parentId === targetFolderId) return false;
  if (targetFolderId === null) return true;
  const target = entries.find((candidate) => candidate.entryId === targetFolderId);
  if (!target || target.kind !== "folder") return false;
  return !(entry.kind === "folder" && isPathAtOrUnder(target.relativeName, entry.relativeName));
}

export type ExplorerKeyAction =
  | { readonly kind: "select"; readonly entryId: string }
  | { readonly kind: "expand"; readonly entryId: string }
  | { readonly kind: "collapse"; readonly entryId: string }
  | { readonly kind: "activate"; readonly entryId: string }
  | { readonly kind: "rename"; readonly entryId: string }
  | { readonly kind: "delete"; readonly entryId: string };

/** The keys below that are not already a press of the row (Enter is). */
export const EXPLORER_KEYS: readonly string[] = ["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft", "F2", "Delete"];

/** WAI-ARIA tree keyboard model, plus F2 rename and Delete. */
export function explorerKeyAction(rows: readonly ExplorerRow[], currentId: string | null, key: string): ExplorerKeyAction | null {
  if (rows.length === 0) return null;
  const index = rows.findIndex((row) => row.entry.entryId === currentId);
  const current = index >= 0 ? rows[index]! : null;
  const select = (row: ExplorerRow | undefined): ExplorerKeyAction | null => row ? { kind: "select", entryId: row.entry.entryId } : null;
  switch (key) {
    case "ArrowDown": return select(current === null ? rows[0] : rows[Math.min(rows.length - 1, index + 1)]);
    case "ArrowUp": return select(current === null ? rows[0] : rows[Math.max(0, index - 1)]);
    case "Home": return select(rows[0]);
    case "End": return select(rows[rows.length - 1]);
    case "ArrowRight": {
      if (!current || current.entry.kind !== "folder") return null;
      if (!current.expanded) return { kind: "expand", entryId: current.entry.entryId };
      const child = rows[index + 1];
      return child && child.level > current.level ? select(child) : null;
    }
    case "ArrowLeft": {
      if (!current) return null;
      if (current.entry.kind === "folder" && current.expanded) return { kind: "collapse", entryId: current.entry.entryId };
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        if (rows[cursor]!.level < current.level) return select(rows[cursor]);
      }
      return null;
    }
    case "Enter": return current ? { kind: "activate", entryId: current.entry.entryId } : null;
    case "F2": return current ? { kind: "rename", entryId: current.entry.entryId } : null;
    case "Delete": return current ? { kind: "delete", entryId: current.entry.entryId } : null;
    default: return null;
  }
}
