import { describe, expect, it } from "vitest";
import { createExoUiState, type ExoUiSources } from "./exo-ui-state";

function sources(changes: Partial<ExoUiSources> = {}): ExoUiSources {
  const nothing = (() => null) as never;
  return {
    documents: () => [], projectName: () => "研究", files: () => [], selectedFileId: () => null, registeredProjects: () => null,
    fileList: () => ({ showAll: false, onlyHidden: false, projectsExpanded: true, filesExpanded: true, home: null, naming: null }),
    projectSearch: () => ({ query: "", message: "", results: [] }), repository: () => null, mods: () => [], notice: () => "",
    workdeskName: nothing, history: () => ({ canUndo: false, canRedo: false }),
    ...changes
  } as unknown as ExoUiSources;
}
const panel = (id: string, changes: Partial<ExoUiSources>) => createExoUiState(sources(changes)).panel(id);
const commands = (actions: readonly { readonly command: string }[] | undefined) => (actions ?? []).map((action) => action.command);

describe("what core tells an exo about its panels", () => {
  // NFL-01, NFL-02, NFL-04, NFL-06: folders, the way back and sections, names in the list and the right-click actions.
  it("files: folders open and close, documents open, and every row has its right-click actions", () => {
    const { rows, actions } = panel("workspace", {
      selectedFileId: () => "f1",
      files: () => [
        { id: "d1", name: "資料", kind: "folder", depth: 0, expanded: true, active: false },
        { id: "f1", name: "覚え.md", kind: "markdown", depth: 1, expanded: false, active: false }
      ] as never
    });
    expect(rows[0]).toMatchObject({ label: "▾ 資料", action: { command: "maginalia.explorer.select", args: { entryId: "d1", toggle: "true" } } });
    expect(rows[1]).toMatchObject({ label: "覚え.md", depth: 1, current: true, action: { command: "maginalia.project.openFile", args: { fileId: "f1" } } });
    expect(commands(rows[0]!.menu)).toEqual(["maginalia.explorer.newMemo", "maginalia.explorer.newFolder", "maginalia.explorer.rename", "maginalia.explorer.delete"]);
    expect(commands(rows[1]!.menu)).toContain("maginalia.explorer.insertSyncedBlock");
    expect(commands(actions)).toContain("maginalia.explorer.newBody");
  });

  it("files: the Workdesk's home lists its Projects and offers a new one instead of a body document", () => {
    const { rows, actions } = panel("workspace", { registeredProjects: () => [{ id: "p1", title: "卒論", available: true }] });
    expect(rows[0]).toMatchObject({ label: "卒論", action: { command: "maginalia.workdesk.openProject", args: { projectIdentityId: "p1" } } });
    expect(commands(rows[0]!.menu)).toContain("maginalia.workdesk.removeProject");
    expect(commands(actions)).toContain("maginalia.workdesk.createProject");
    expect(commands(actions)).not.toContain("maginalia.explorer.newBody");
  });

  it("files: the tree says what is selected, where one can go back to, and which commands take a name in the list", () => {
    const { rows, tree, actions } = panel("workspace", {
      selectedFileId: () => "f1",
      files: () => [{ id: "f1", name: "覚え.md", path: "資料/覚え.md", kind: "markdown", depth: 1, expanded: false, active: true, documentType: "memo" }],
      fileList: () => ({ showAll: true, onlyHidden: false, projectsExpanded: true, filesExpanded: true, home: "机", naming: { mode: "rename", rowId: "f1", value: "覚え.md" } })
    });
    expect(rows[0]!.file).toEqual({ name: "覚え.md", path: "資料/覚え.md", kind: "markdown", selected: true, active: true, documentType: "メモ" });
    expect(tree).toMatchObject({
      location: { label: "研究", back: { label: "机", command: "maginalia.workdesk.return" } },
      showAll: { checked: true, action: { command: "maginalia.explorer.toggleShowAll" } },
      sections: [],
      naming: { mode: "rename", rowId: "f1", value: "覚え.md", commit: "maginalia.explorer.commitName" }
    });
    expect(actions.filter((action) => action.asksName).map((action) => action.command)).toEqual(["maginalia.explorer.newFolder", "maginalia.explorer.rename"]);
  });

  it("files: a folded section keeps its rows, for a screen that does not draw sections", () => {
    const { rows, tree } = panel("workspace", {
      registeredProjects: () => [{ id: "p1", title: "卒論", available: true }],
      fileList: () => ({ showAll: false, onlyHidden: false, projectsExpanded: false, filesExpanded: true, home: null, naming: null })
    });
    expect(tree!.location.back).toBeUndefined();
    expect(tree!.sections.map((section) => [section.id, section.expanded])).toEqual([["projects", false], ["files", true]]);
    expect(rows[0]).toMatchObject({ label: "卒論", section: "projects" });
  });

  it("files: says how to see files of other kinds when there is nothing else", () => {
    const fileList = () => ({ showAll: false, onlyHidden: true, projectsExpanded: true, filesExpanded: true, home: null, naming: null });
    expect(panel("workspace", { fileList }).message).toContain("すべてのファイルを表示");
  });

  it("search: results open their document", () => {
    const { search, rows } = panel("search", { projectSearch: () => ({ query: "鴎外", message: "1 件", results: [{ fileId: "f1", name: "本稿.md", excerpt: "…鴎外…" }] }) });
    expect(search).toMatchObject({ command: "maginalia.search.projectMarkdown", value: "鴎外" });
    expect(rows[0]).toMatchObject({ detail: "…鴎外…", action: { command: "maginalia.project.openFile", args: { fileId: "f1" } } });
  });

  it("history: versions can be chosen, and an error is said instead of the guide", () => {
    const repository = { name: "写し", error: null, ready: true, versions: [{ id: "h1", label: "12/24 10:00", selected: true }] };
    expect(panel("history", { repository: () => repository }).rows[0]).toMatchObject({ current: true, action: { command: "maginalia.repository.history.select", args: { historyId: "h1" } } });
    expect(panel("history", { repository: () => ({ ...repository, error: "開けません" }) }).message).toBe("開けません");
    expect(panel("history", { repository: () => null }).actions).toEqual([]);
  });
});
