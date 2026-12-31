import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BibliographyListRow, EntryFormInput, EntryFormResult } from "./renderer/bibliography-dialogs";
import { createBibliographyService } from "./renderer/bibliography-service";
import { registerBibliography } from "./renderer/register";
import type { SourceLike } from "./shared/apply";
import { EMPTY_BIBLIOGRAPHY_FILE, type BibliographyFile } from "./shared/schema";

const dialogs = vi.hoisted(() => ({
  lists: [] as unknown[],
  forms: [] as unknown[],
  /** What the person does next; an empty queue closes the dialog. */
  picks: [] as number[],
  answers: [] as unknown[]
}));
vi.mock("./renderer/bibliography-dialogs", () => ({
  openBibliographyList: async (_document: unknown, _title: string, _summary: string, rows: readonly { value: unknown }[]) => {
    dialogs.lists.push(rows);
    const index = dialogs.picks.shift();
    return index === undefined ? null : rows[index]!.value;
  },
  openEntryForm: async (_document: unknown, input: unknown) => {
    dialogs.forms.push(input);
    return dialogs.answers.shift() ?? null;
  }
}));
beforeEach(() => { for (const queue of Object.values(dialogs)) queue.length = 0; });

const ID = `manual:${"a".repeat(32)}`;
const complete: SourceLike = { id: "source:complete", type: "book", title: "揃った本", authors: ["山田"], publisher: "出版社", publishedDate: "1990" };
const lacking: SourceLike = { id: "source:lacking", type: "book", title: "足りない本", authors: ["佐藤"] };
const manual: BibliographyFile = { version: 1, overrides: {}, manual: [{ id: ID, kind: "web", include: true, title: "URL の無いページ" }] };

function setup(initial: BibliographyFile = EMPTY_BIBLIOGRAPHY_FILE, sources: readonly SourceLike[] = []) {
  let file = initial;
  const handlers = new Map<string, () => Promise<void>>();
  const notices: string[] = [];
  registerBibliography({
    document: {} as Document,
    commandRegistry: { register: (command: { id: string }, handler: () => Promise<void>) => { handlers.set(command.id, handler); return () => undefined; } } as never,
    service: createBibliographyService({ load: async () => ({ kind: "ok", file }), save: async (_projectId, next) => { file = next; return { kind: "saved" }; } }),
    getProjectId: () => "p1",
    getDocumentText: () => "<!-- maginalia:quote-ref v1 {} -->",
    resolveSources: async () => sources,
    reportStatus: (notice) => { notices.push(notice.message); },
    newId: () => ID
  });
  return { notices, file: () => file, run: (command: string) => handlers.get(`maginalia.bibliography.${command}`)!() };
}

const listed = () => (dialogs.lists.at(-1) as BibliographyListRow<unknown>[]).map((row) => [row.label, row.missing]);
const save = (fields: Record<string, unknown>, extra: Partial<EntryFormResult> = {}): unknown => ({ action: "save", fields, ...extra });

describe("参考文献の不足を確かめる (BIB-03)", () => {
  it("lists only the document's sources and manual entries that lack a field", async () => {
    const app = setup(manual, [complete, lacking]);
    await app.run("check");
    expect(listed()).toEqual([["『足りない本』", ["publisher", "publishedDate"]], ["『URL の無いページ』（手で追加）", ["url"]]]);
  });
  it("corrects the picked reference on the spot", async () => {
    const app = setup(EMPTY_BIBLIOGRAPHY_FILE, [lacking]);
    dialogs.picks.push(0);
    dialogs.answers.push(save({ publisher: "新聞社", publishedDate: "2001" }));
    await app.run("check");
    expect(app.file().overrides).toEqual({ "source:lacking": { publisher: "新聞社", publishedDate: "2001" } });
    await app.run("check");
    expect(app.notices.at(-1)).toBe("参考文献に足りない項目はありません。");
  });
});

describe("参考文献を見る・直す / 手で追加 (BIB-04)", () => {
  it("adds a manual entry, and refuses one without a title or URL", async () => {
    const app = setup();
    dialogs.answers.push(save({ authors: ["佐藤"] }));
    await expect(app.run("addManual")).rejects.toThrow("題名か URL");
    expect(app.file()).toBe(EMPTY_BIBLIOGRAPHY_FILE);
    dialogs.answers.push(save({ title: "手で入れた本" }, { kind: "book", include: true }));
    await app.run("addManual");
    expect(app.file().manual).toEqual([{ id: ID, kind: "book", include: true, title: "手で入れた本" }]);
  });
  it("corrects an entry, leaves it out of exports, and removes it", async () => {
    const app = setup(manual);
    dialogs.picks.push(0);
    dialogs.answers.push(save({ title: "直した題名" }, { kind: "web", include: false }));
    await app.run("edit");
    expect((dialogs.forms.at(-1) as EntryFormInput).manual).toEqual({ kind: "web", include: true, removable: true });
    expect(app.file().manual).toEqual([{ id: ID, kind: "web", include: false, title: "直した題名" }]);
    dialogs.picks.push(0);
    dialogs.answers.push({ action: "remove" });
    await app.run("edit");
    expect(app.file().manual).toEqual([]);
  });
});
