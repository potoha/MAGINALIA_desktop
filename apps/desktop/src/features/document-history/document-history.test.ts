import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { serializeFolderMarker } from "@maginalia/repository-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownFileService, sessionKeyForPath } from "../../markdown-file-service";
import { DocumentHistory } from "./main/document-history";
import { createDocumentHistoryHandlers } from "./main/document-history-main";
import { findDocumentHome } from "./main/document-home";
import { HistoryStore, type DocumentHome } from "./main/history-store";
import { openHistoryDialog } from "./renderer/history-dialog";
import { droppedLength, KEEP_INTERVAL_MS, reasonToKeep, statesOverLimit, statesToThin, TOTAL_LIMIT_BYTES } from "./shared/policy";
import { createDocumentHistoryPreloadApi } from "./shared/preload-api";
import { comparedLines, historyDays } from "./shared/view";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-24T12:00:00.000Z");

describe("what is kept (DHI-01, DHI-05, #64)", () => {
  const moment = { previousText: "前の本文", nextText: "前の本文。", previousSavedAt: NOW - 1000, now: NOW, lastKeptAt: NOW - 1000 };
  it("keeps the first state, then one about every 3 minutes, and the end of an earlier sitting", () => {
    expect(reasonToKeep({ ...moment, lastKeptAt: null })).toBe("auto");
    expect(reasonToKeep(moment)).toBeNull();
    expect(reasonToKeep({ ...moment, lastKeptAt: NOW - 1000 - KEEP_INTERVAL_MS })).toBe("auto");
    expect(reasonToKeep({ ...moment, previousSavedAt: NOW - DAY, lastKeptAt: NOW - DAY - MINUTE })).toBe("auto");
  });
  it("keeps the state before a large part disappears, whenever that is; an empty state is not kept", () => {
    const long = "あ".repeat(500);
    expect(reasonToKeep({ ...moment, previousText: `頭${long}尾`, nextText: "頭尾" })).toBe("cut");
    expect(reasonToKeep({ ...moment, previousText: long, nextText: "い".repeat(500) })).toBe("cut");
    expect(reasonToKeep({ ...moment, previousText: "\n", nextText: "書き出し", lastKeptAt: null })).toBeNull();
    expect(droppedLength("頭ああ尾", "頭あ尾")).toBe(1);
  });
  it("does not stop when the clock was set back", () => {
    expect(reasonToKeep({ ...moment, lastKeptAt: NOW + DAY })).toBe("auto");
  });
  it("thins to hours after a day and to days after 30 days, and is stable", () => {
    const states = Array.from({ length: 60 * 24 * 2 }, (_, index) => ({ at: NOW - index * 30 * MINUTE, reason: index === 101 ? "restore" as const : "auto" as const }));
    const drop = new Set(statesToThin(states, NOW));
    const kept = states.filter((state) => !drop.has(state));
    expect(kept.filter((state) => NOW - state.at < DAY)).toHaveLength(48);
    expect(kept.some((state) => state.reason === "restore")).toBe(true);
    const old = kept.filter((state) => NOW - state.at >= 30 * DAY);
    expect(new Set(old.map((state) => Math.floor(state.at / DAY))).size).toBe(old.length);
    expect(old.length).toBeGreaterThan(20);
    expect(statesToThin(kept, NOW)).toEqual([]);
  });
  it("DHI-05: from a day to 30 days keeps only the last one of each hour", () => {
    // Four states in each of two hours, two days ago (NOW is on the hour).
    const states = [1, 2].flatMap((hour) => [0, 1, 2, 3].map((quarter) => ({ at: NOW - 2 * DAY - hour * HOUR + quarter * 10 * MINUTE, reason: "auto" as const })));
    const drop = new Set(statesToThin(states, NOW));
    expect(states.filter((state) => !drop.has(state))).toEqual([states[3], states[7]]);
  });
  it("DHI-05: keeps every marked state of that time, also several in one hour", () => {
    const reasons = ["cut", "restore", "outside", "branch", "auto", "auto"] as const;
    const states = reasons.map((reason, index) => ({ at: NOW - 2 * DAY - HOUR + index * MINUTE, reason }));
    expect(statesToThin(states, NOW)).toEqual([states[4]]);
  });
  it("holds the total by letting the oldest go, but never the newest state of a document", () => {
    const states = ["甲", "乙"].flatMap((document, side) => Array.from({ length: 20 }, (_, index) => ({ document, at: NOW - (side * 100 + index) * HOUR, bytes: 10 })));
    const drop = statesOverLimit(states, 250);
    expect(drop).toHaveLength(15);
    expect(Math.max(...drop.filter((state) => state.document === "乙").map((state) => state.at))).toBeLessThan(NOW - 109 * HOUR);
    const last = statesOverLimit(states, 0);
    expect(states.length - last.length).toBe(2);
    expect(statesOverLimit(states, 400)).toEqual([]);
  });
});

describe("the dialog's words", () => {
  it("DHI-05: writes the rule on the screen (D-DHI-05)", () => {
    // Enough of a document for the empty dialog; the test environment has no DOM.
    const written: string[] = [];
    const element = () => {
      let text = "";
      return {
        set textContent(value: string) { text = value; written.push(value); },
        get textContent() { return text; },
        append: () => undefined, setAttribute: () => undefined, addEventListener: () => undefined,
        showModal: () => undefined, focus: () => undefined
      };
    };
    const doc = { createElement: element, body: element() } as unknown as Document;
    void openHistoryDialog(doc, { displayName: "本稿.md", currentText: "", entries: [], failing: false, read: async () => ({ kind: "error", message: "" }) });
    const screen = written.join("\n");
    expect(screen).toContain("1 日より前は 1 時間ごと、30 日より前は 1 日ごとにまとめます。");
    expect(screen).toContain(`全体で ${TOTAL_LIMIT_BYTES / 1024 / 1024} MB を超えると、古いものから消えます。`);
  });
  it("groups by day and says why a state was kept", () => {
    const days = historyDays([
      { id: "a", at: "2026-12-24T03:00:00.000Z", reason: "restore", characters: 1234 },
      { id: "b", at: "2026-12-22T03:00:00.000Z", reason: "auto", characters: 5 }
    ]);
    expect(days.map((day) => day.rows.map((row) => row.detail))).toEqual([["1,234 字・前の状態に戻す前"], ["5 字"]]);
  });
  it("marks only the lines the current text no longer has", () => {
    expect(comparedLines("\uFEFF一\r\n\r\n二", "一\n三")).toEqual([
      { text: "一", missing: false }, { text: "", missing: false }, { text: "二", missing: true }
    ]);
  });
});

describe("keeping and going back", () => {
  let base: string;
  let root: string;
  let file: string;
  let now: number;
  let homes: Map<string, DocumentHome>;
  const owner = {};
  const make = (options: { limitBytes?: number } = {}) => {
    const store = new HistoryStore({ root, now: () => now, findHome: async (target) => homes.get(target) ?? null, ...options });
    const history = new DocumentHistory(store, () => now);
    return { store, history, service: new MarkdownFileService(history) };
  };
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), "maginalia-document-history-日本語-"));
    root = path.join(base, "document-history");
    file = path.join(base, "本稿.md");
    now = Date.now();
    homes = new Map();
    await writeFile(file, "はじめの本文。\n", "utf8");
    await utimes(file, new Date(now - DAY), new Date(now - DAY));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  });
  const openFile = async (service: MarkdownFileService, target = file) => {
    const opened = await service.openForOwner(owner, target);
    if (opened.kind !== "opened") throw new Error("not opened");
    return opened.sessionId;
  };

  it("DHI-01: keeps the state a save replaces, under the time it was written, and reads it back exactly", async () => {
    const { store, service } = make();
    const sessionId = await openFile(service);
    await service.saveForOwner(owner, { sessionId, text: "はじめの本文。続き。\n" });
    await service.saveForOwner(owner, { sessionId, text: "はじめの本文。続き。さらに。\n" });
    const key = await sessionKeyForPath(file);
    const entries = await store.list(key);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ reason: "auto", characters: 7 });
    expect(Math.abs(Date.parse(entries[0]!.at) - (now - DAY))).toBeLessThan(2000);
    expect(await store.read(key, entries[0]!.id)).toBe("はじめの本文。\n");
    expect(await readdir(base)).toEqual(expect.arrayContaining(["本稿.md", "document-history"]));
    expect(await readdir(base)).toHaveLength(2);
  });

  it("DHI-01, DHI-04: keeps the whole manuscript before it is wiped, and a restore can itself be taken back", async () => {
    const { store, history, service } = make();
    const sessionId = await openFile(service);
    const long = `${"長い本文。".repeat(100)}\r\n終わり\r\n`;
    await service.saveForOwner(owner, { sessionId, text: long });
    await service.saveForOwner(owner, { sessionId, text: "あ" });
    const handlers = createDocumentHistoryHandlers({ store, history, savedState: (who, id) => service.getSavedStateForOwner(who, id), isTrustedSender: () => true });
    const listed = await handlers.list({ sender: owner }, sessionId);
    if (listed.kind !== "listed") throw new Error("not listed");
    expect(listed.entries[0]!.reason).toBe("cut");
    expect(await handlers.read({ sender: owner }, { sessionId, entryId: listed.entries[0]!.id })).toEqual({ kind: "read", text: long });
    expect(await handlers.keepCurrent({ sender: owner }, sessionId)).toEqual({ kind: "kept" });
    await service.saveForOwner(owner, { sessionId, text: long });
    const after = await store.list(await sessionKeyForPath(file));
    expect(after[0]!.reason).toBe("restore");
    expect(await store.read(await sessionKeyForPath(file), after[0]!.id)).toBe("あ");
  });

  it("DHI-07: refuses strangers, unknown sessions, odd IDs and damaged states", async () => {
    const { store, history, service } = make();
    const sessionId = await openFile(service);
    await service.saveForOwner(owner, { sessionId, text: "かわった\n" });
    const options = { store, history, savedState: (who: object, id: string) => service.getSavedStateForOwner(who, id) };
    const handlers = createDocumentHistoryHandlers({ ...options, isTrustedSender: () => true });
    expect((await createDocumentHistoryHandlers({ ...options, isTrustedSender: () => false }).list({ sender: owner }, sessionId)).kind).toBe("error");
    expect((await handlers.list({ sender: {} }, sessionId)).kind).toBe("error");
    expect((await handlers.read({ sender: owner }, { sessionId, entryId: "../document" })).kind).toBe("error");
    expect((await handlers.read({ sender: owner }, null)).kind).toBe("error");
    const directory = path.join(root, (await readdir(root))[0]!);
    const name = (await readdir(directory)).find((entry) => entry.endsWith(".md.gz"))!;
    await writeFile(path.join(directory, name), "broken");
    expect((await handlers.read({ sender: owner }, { sessionId, entryId: name.slice(0, -6) })).kind).toBe("error");
  });

  it("DHI-02: saves the manuscript even when nothing can be kept, says so, and does not restore then", async () => {
    await writeFile(root, "a file where the folder should be");
    const { store, history, service } = make();
    const sessionId = await openFile(service);
    expect((await service.saveForOwner(owner, { sessionId, text: "保存は続く\n" })).kind).toBe("saved");
    expect(await readFile(file, "utf8")).toBe("保存は続く\n");
    expect(history.failing(await sessionKeyForPath(file))).toBe(true);
    const handlers = createDocumentHistoryHandlers({ store, history, savedState: (who, id) => service.getSavedStateForOwner(who, id), isTrustedSender: () => true });
    expect((await handlers.keepCurrent({ sender: owner }, sessionId)).kind).toBe("error");
  });

  it("DHI-02: does not hold a save up when the history folder does not answer", async () => {
    const stuck = { list: () => new Promise<never>(() => undefined) } as unknown as HistoryStore;
    const service = new MarkdownFileService(new DocumentHistory(stuck, () => now, 20));
    const sessionId = await openFile(service);
    expect((await service.saveForOwner(owner, { sessionId, text: "進む\n" })).kind).toBe("saved");
  });

  it("DHI-01: keeps what the app had saved when another program changes the file, and the last state at quit", async () => {
    const { store, history, service } = make();
    const sessionId = await openFile(service);
    await service.saveForOwner(owner, { sessionId, text: "アプリで書いた。\n" });
    await writeFile(file, "同期で上書き\n", "utf8");
    expect((await service.saveForOwner(owner, { sessionId, text: "アプリで書いた。続き\n" })).kind).toBe("conflict");
    const key = await sessionKeyForPath(file);
    expect((await store.list(key))[0]).toMatchObject({ reason: "outside", characters: 8 });
    now += MINUTE;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const again = await openFile(service);
    await service.saveForOwner(owner, { sessionId: again, text: "終わりの状態\n" });
    await history.flush();
    expect(await store.read(key, (await store.list(key))[0]!.id)).toBe("終わりの状態\n");
  });

  it("DHI-06: follows a file and a folder renamed in the app", async () => {
    const { store, history } = make();
    const at = (...parts: string[]) => path.join(base, ...parts);
    await store.keep(at("章", "一.md"), "一", now - 5, "auto");
    await store.keep(at("章二.md"), "別", now - 5, "auto");
    await history.moved(at("章"), at("部", "章"));
    expect(await store.list(at("部", "章", "一.md"))).toHaveLength(1);
    expect(await store.list(at("章", "一.md"))).toHaveLength(0);
    expect(await store.list(at("章二.md"))).toHaveLength(1);
    await history.moved(at("章二.md"), at("部", "章", "一.md"));
    expect(await store.list(at("部", "章", "一.md"))).toHaveLength(2);
  });

  it("DHI-06: finds the history again after the Project folder was moved, but a copy starts its own", async () => {
    const { store } = make();
    const before = path.join(base, "研究", "本稿.md");
    const after = path.join(base, "移した研究", "本稿.md");
    for (const target of [before, after]) homes.set(target, { projectId: "project:1", relativePath: "本稿.md" });
    await mkdir(path.dirname(before));
    await writeFile(before, "本文");
    await store.keep(before, "本文", now, "auto");
    expect(await store.list(after)).toHaveLength(0);
    await rename(path.dirname(before), path.dirname(after));
    expect(await store.list(after)).toHaveLength(1);
    expect(await store.read(after, (await store.list(after))[0]!.id)).toBe("本文");
  });

  it("keeps undo steps beside the states, takes them along, and lets them go after 30 days", async () => {
    const { store } = make();
    expect(await store.readUndo(file)).toBeNull();
    await store.writeUndo(file, "手順");
    const moved = path.join(base, "改稿.md");
    await store.moved(file, moved);
    expect(await store.readUndo(file)).toBeNull();
    expect(await store.readUndo(moved)).toBe("手順");
    await store.sweep();
    expect(await store.readUndo(moved)).toBe("手順");
    now += 31 * DAY;
    await store.sweep();
    expect(await store.readUndo(moved)).toBeNull();
  });

  it("clears stale undo and tree snapshots when renaming over a deleted path", async () => {
    const { store } = make();
    const aPath = path.join(base, "a.md");
    const bPath = path.join(base, "b.md");
    await store.keep(aPath, "A本文", now, "auto");
    await store.writeUndo(bPath, "削除済みB");
    await store.writeTree(bPath, "Bのツリー");
    await store.moved(aPath, bPath);
    expect(await store.readUndo(bPath)).toBeNull();
    expect(await store.readTree(bPath)).toBeNull();
    expect(await store.list(bPath)).toHaveLength(1);
  });

  it("clears stale undo and tree snapshots even when the moved file had no history record yet", async () => {
    const { store } = make();
    const aPath = path.join(base, "new.md");
    const bPath = path.join(base, "deleted.md");
    await store.writeUndo(bPath, "削除済み");
    await store.writeTree(bPath, "削除済みツリー");
    await store.moved(aPath, bPath);
    expect(await store.readUndo(bPath)).toBeNull();
    expect(await store.readTree(bPath)).toBeNull();
  });

  it("clears stale undo and tree snapshots under a folder moved over a deleted folder path", async () => {
    const { store } = make();
    const dirA = path.join(base, "dirA");
    const dirB = path.join(base, "dirB");
    const staleChild = path.join(dirB, "sub.md");
    const movedChild = path.join(dirA, "sub.md");
    await store.writeUndo(staleChild, "削除済み子");
    await store.writeTree(staleChild, "削除済み子ツリー");
    await store.keep(movedChild, "Aの子", now, "auto");
    await store.moved(dirA, dirB);
    expect(await store.readUndo(staleChild)).toBeNull();
    expect(await store.readTree(staleChild)).toBeNull();
    expect(await store.list(staleChild)).toHaveLength(1);
  });

  it("DHI-05: holds the size limit over all documents", async () => {
    const { store } = make({ limitBytes: 3000 });
    const noise = (): string => Array.from({ length: 1000 }, () => String.fromCharCode(0x4e00 + Math.floor(Math.random() * 20000))).join("");
    for (let index = 0; index < 5; index += 1) await store.keep(file, noise(), now - (5 - index) * 1000, "auto");
    await store.sweep();
    const entries = await store.list(file);
    expect(entries).toHaveLength(1);
    const directory = path.join(root, (await readdir(root))[0]!);
    expect((await stat(path.join(directory, `${entries[0]!.id}.md.gz`))).size).toBeLessThan(3000);
  });

  it("DHI-01: keeps the replaced state before the file is written, and the same text only once", async () => {
    const { store, service } = make();
    const onDiskWhenKept: string[] = [];
    const keep = store.keep.bind(store);
    vi.spyOn(store, "keep").mockImplementation(async (...args) => {
      onDiskWhenKept.push(await readFile(file, "utf8"));
      return keep(...args);
    });
    const sessionId = await openFile(service);
    await service.saveForOwner(owner, { sessionId, text: "書きかえた。\n" });
    expect(onDiskWhenKept).toEqual(["はじめの本文。\n"]);
    const key = await sessionKeyForPath(file);
    await keep(key, "はじめの本文。\n", now, "auto");
    expect(await store.list(key)).toHaveLength(1);
  });

  it("DHI-02: waits 2 seconds for the history and no longer, and the list says a state was not kept", async () => {
    vi.useFakeTimers();
    const stuck = { list: () => new Promise<never>(() => undefined) } as unknown as HistoryStore;
    let done = false;
    void new DocumentHistory(stuck, () => now).beforeSave(file, "前", now, "後").then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    vi.useRealTimers();

    const { store, history, service } = make();
    vi.spyOn(store, "keep").mockRejectedValue(new Error("ENOSPC"));
    const sessionId = await openFile(service);
    expect((await service.saveForOwner(owner, { sessionId, text: "保存は続く\n" })).kind).toBe("saved");
    const handlers = createDocumentHistoryHandlers({ store, history, savedState: (who, id) => service.getSavedStateForOwner(who, id), isTrustedSender: () => true });
    expect(await handlers.list({ sender: owner }, sessionId)).toEqual({ kind: "listed", entries: [], failing: true });
  });

  it("DHI-05: tidies at the first state kept and then every hour, without the save waiting for it", async () => {
    const { store } = make();
    const sweep = vi.spyOn(store, "sweep").mockImplementation(() => new Promise<never>(() => undefined));
    await store.keep(file, "一", now, "auto");
    expect(sweep).toHaveBeenCalledTimes(1);
    now += HOUR - 1;
    await store.keep(file, "二", now, "auto");
    expect(sweep).toHaveBeenCalledTimes(1);
    now += 1;
    await store.keep(file, "三", now, "auto");
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it("DHI-06: knows a Project document by the Project's ID and its place inside it", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const project = path.join(base, "研究");
    await mkdir(path.join(project, "章"), { recursive: true });
    await writeFile(path.join(project, "project.magi"), serializeFolderMarker({ version: 1, type: "project", id, parent: null }), "utf8");
    const home = await findDocumentHome(path.join(project, "章", "一.md"));
    expect(home?.relativePath).toBe("章/一.md");
    expect(home?.projectId).toContain(id);
    expect(await findDocumentHome(file)).toBeNull();
  });

  it("DHI-07: hands the renderer no path, and no way to change or delete a kept state", async () => {
    const { store, history, service } = make();
    const sessionId = await openFile(service);
    await service.saveForOwner(owner, { sessionId, text: "かわった\n" });
    const handlers = createDocumentHistoryHandlers({ store, history, savedState: (who, id) => service.getSavedStateForOwner(who, id), isTrustedSender: () => true });
    const listed = await handlers.list({ sender: owner }, sessionId);
    if (listed.kind !== "listed") throw new Error("not listed");
    expect(Object.keys(listed.entries[0]!).sort()).toEqual(["at", "characters", "id", "reason"]);
    expect(JSON.stringify(listed)).not.toContain("本稿");
    expect(Object.keys(createDocumentHistoryPreloadApi(async () => null)).sort()).toEqual(
      ["keepBranch", "keepCurrent", "list", "read", "readTree", "readUndo", "writeTree", "writeUndo"]
    );
  });

  it("DHI-12: takes the history tree along with a renamed document", async () => {
    const { store } = make();
    const moved = path.join(base, "改稿.md");
    await store.writeTree(file, "ツリー");
    await store.moved(file, moved);
    expect(await store.readTree(moved)).toBe("ツリー");
    expect(await store.readTree(file)).toBeNull();
  });

  it("DHI-12: keeps trees to half of the size limit, letting the one written longest ago go", async () => {
    const { store } = make({ limitBytes: 6000 });
    const noise = (): string => Array.from({ length: 800 }, () => String.fromCharCode(0x4e00 + Math.floor(Math.random() * 20000))).join("");
    const older = path.join(base, "古い.md");
    const newer = path.join(base, "新しい.md");
    await store.writeTree(older, noise());
    const [directory] = await readdir(root);
    await utimes(path.join(root, directory!, "tree.json.gz"), new Date(now - DAY), new Date(now - DAY));
    await store.writeTree(newer, noise());
    await store.sweep();
    expect(await store.readTree(older)).toBeNull();
    expect(await store.readTree(newer)).not.toBeNull();
  });

  it("lets a write go ahead of the rest of a sweep", async () => {
    const { store } = make();
    for (const name of ["a.md", "b.md", "c.md"]) await store.keep(path.join(base, name), `${name}の本文`, now, "auto");
    const done: string[] = [];
    const sweep = store.sweep().then(() => done.push("sweep"));
    const write = store.writeUndo(path.join(base, "a.md"), "手順").then(() => done.push("write"));
    await Promise.all([sweep, write]);
    expect(done).toEqual(["write", "sweep"]);
  });
});
