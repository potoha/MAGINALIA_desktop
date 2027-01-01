// 仕様: PRJ-07
import { describe, expect, it } from "vitest";
import {
  ancestorFolderPaths,
  buildExplorerRows,
  canMoveExplorerEntry,
  creationParentId,
  explorerKeyAction,
  isExplorerEntryVisible,
  remapExpandedPaths,
  type ExplorerTreeEntry
} from "./explorer-tree-model";

const folder = (id: string, relativeName: string, parentId: string | null = null): ExplorerTreeEntry =>
  ({ entryId: id, parentId, displayName: relativeName.split("/").at(-1)!, relativeName, kind: "folder" });
const md = (id: string, relativeName: string, parentId: string | null = null): ExplorerTreeEntry =>
  ({ entryId: id, parentId, displayName: relativeName.split("/").at(-1)!, relativeName, kind: "markdown" });
const file = (id: string, relativeName: string, parentId: string | null = null): ExplorerTreeEntry =>
  ({ entryId: id, parentId, displayName: relativeName.split("/").at(-1)!, relativeName, kind: "file" });

const entries: ExplorerTreeEntry[] = [
  md("m10", "第10章.md"),
  md("m2", "第2章.md"),
  folder("f-notes", "資料"),
  md("m-inner", "資料/メモ.md", "f-notes"),
  file("img", "資料/図1.png", "f-notes"),
  file("pdf", "資料/論文.pdf", "f-notes"),
  folder("f-sub", "資料/下書き", "f-notes"),
  md("m-deep", "資料/下書き/案.md", "f-sub"),
  file("csv", "data.csv")
];

const names = (rows: ReturnType<typeof buildExplorerRows>) => rows.map((row) => `${row.level}:${row.entry.displayName}`);

// NFL-01, NFL-03, NFL-05: order and visibility, the keys and what may be moved.
describe("explorer tree model", () => {
  it("lists folders first, natural order, collapsed by default, openable files only", () => {
    expect(names(buildExplorerRows(entries, { expanded: new Set(), showAll: false })))
      .toEqual(["1:資料", "1:第2章.md", "1:第10章.md"]);
  });

  it("shows children of expanded folders with levels; images are visible, other files only with showAll", () => {
    const rows = buildExplorerRows(entries, { expanded: new Set(["資料", "資料/下書き"]), showAll: false });
    expect(names(rows)).toEqual(["1:資料", "2:下書き", "3:案.md", "2:メモ.md", "2:図1.png", "1:第2章.md", "1:第10章.md"]);
    expect(rows[0]!.expanded).toBe(true);
    expect(rows[0]!.hasChildren).toBe(true);
    const all = buildExplorerRows(entries, { expanded: new Set(["資料"]), showAll: true });
    expect(names(all)).toContain("2:論文.pdf");
    expect(names(all)).toContain("1:data.csv");
  });

  it("visibility rules", () => {
    expect(isExplorerEntryVisible(file("a", "x.JPG"), false)).toBe(true);
    expect(isExplorerEntryVisible(file("a", "x.docx"), false)).toBe(false);
    expect(isExplorerEntryVisible(file("a", "x.docx"), true)).toBe(true);
    expect(isExplorerEntryVisible(file("a", "Thumbs.db"), true)).toBe(false);
    expect(isExplorerEntryVisible(file("a", "desktop.ini"), true)).toBe(false);
    expect(isExplorerEntryVisible(file("a", "~$下書き.docx"), true)).toBe(false);
  });

  it("computes ancestors, creation parent and expansion remapping", () => {
    expect(ancestorFolderPaths("a/b/c.md")).toEqual(["a", "a/b"]);
    expect(creationParentId(entries, "f-sub")).toBe("f-sub");
    expect(creationParentId(entries, "m-inner")).toBe("f-notes");
    expect(creationParentId(entries, "m2")).toBeNull();
    expect([...remapExpandedPaths(new Set(["資料", "資料/下書き", "other"]), "資料", "史料")])
      .toEqual(["史料", "史料/下書き", "other"]);
  });

  it("refuses moving a folder into itself or where it already is", () => {
    expect(canMoveExplorerEntry(entries, "f-notes", "f-sub")).toBe(false);
    expect(canMoveExplorerEntry(entries, "m-inner", "f-notes")).toBe(false);
    expect(canMoveExplorerEntry(entries, "m-inner", null)).toBe(true);
    expect(canMoveExplorerEntry(entries, "m2", "f-sub")).toBe(true);
    expect(canMoveExplorerEntry(entries, "m2", "m10")).toBe(false);
  });

  it("follows the ARIA tree keyboard model", () => {
    const collapsed = buildExplorerRows(entries, { expanded: new Set(), showAll: false });
    expect(explorerKeyAction(collapsed, "f-notes", "ArrowRight")).toEqual({ kind: "expand", entryId: "f-notes" });
    expect(explorerKeyAction(collapsed, "f-notes", "ArrowDown")).toEqual({ kind: "select", entryId: "m2" });
    expect(explorerKeyAction(collapsed, null, "ArrowDown")).toEqual({ kind: "select", entryId: "f-notes" });
    const open = buildExplorerRows(entries, { expanded: new Set(["資料"]), showAll: false });
    expect(explorerKeyAction(open, "f-notes", "ArrowRight")).toEqual({ kind: "select", entryId: "f-sub" });
    expect(explorerKeyAction(open, "f-notes", "ArrowLeft")).toEqual({ kind: "collapse", entryId: "f-notes" });
    expect(explorerKeyAction(open, "m-inner", "ArrowLeft")).toEqual({ kind: "select", entryId: "f-notes" });
    expect(explorerKeyAction(open, "m2", "End")).toEqual({ kind: "select", entryId: "m10" });
    expect(explorerKeyAction(open, "m2", "F2")).toEqual({ kind: "rename", entryId: "m2" });
    expect(explorerKeyAction(open, "m2", "Delete")).toEqual({ kind: "delete", entryId: "m2" });
  });
});
