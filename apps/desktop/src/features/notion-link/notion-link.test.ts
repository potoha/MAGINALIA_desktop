import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APPLICATION_MENU_MANIFEST } from "../../application-menu-contract";
import { commitShelfQuote } from "../../shelf-write-coordination";
import type { ShelfCaptureWriteRequest } from "../shelf-capture/main/shelf-capture-main";
import { NOTION_LINK_COMMANDS, NOTION_LINK_READINGS } from "./manifest";
import { NotionClient, NotionClientError, NOTION_API_VERSION, type NotionFetch } from "./main/notion-client";
import { createNotionLinkHandlers, NOTION_STATE_FILE } from "./main/notion-link-main";
import { looksLikeNotionSecret, NotionTokenStore, type SafeStorageLike } from "./main/notion-token-store";
import { blocksText, guessMapping, itemComment, pageToItem, parseMapping, propertyText, summariseProperties } from "./shared/notion-values";
import { reportMessage } from "./renderer/notion-dialog";

const SECRET = `ntn_${"a1B2c3D4e5".repeat(4)}`;
const SOURCE_ID = "3d95c86e-4c2e-8023-979b-000b7945ff15";
const sender = {};
const trusted = (value: object): boolean => value === sender;

const rt = (text: string) => [{ type: "text", plain_text: text }];

/** A Kotobako-like schema (column names are a guess; Kotobako does not publish them). */
const KOTOBAKO_PROPERTIES = {
  言葉: { id: "a", type: "title", title: {} },
  タイトル: { id: "b", type: "rich_text", rich_text: {} },
  著者名: { id: "c", type: "rich_text", rich_text: {} },
  引用元: { id: "d", type: "select", select: {} },
  URL: { id: "e", type: "url", url: {} },
  メモ: { id: "f", type: "rich_text", rich_text: {} },
  タグ: { id: "g", type: "multi_select", multi_select: {} }
};

function page(id: string, words: string, extra: Record<string, unknown> = {}) {
  return {
    object: "page",
    id,
    url: `https://www.notion.so/${id.replace(/-/gu, "")}`,
    created_time: "2026-12-01T03:04:00.000Z",
    archived: false,
    properties: {
      言葉: { type: "title", title: rt(words) },
      タイトル: { type: "rich_text", rich_text: rt("存在と時間") },
      著者名: { type: "rich_text", rich_text: rt("ハイデガー、熊野純彦") },
      引用元: { type: "select", select: { name: "Kindle" } },
      URL: { type: "url", url: "https://read.amazon.co.jp/?asin=B000000000" },
      メモ: { type: "rich_text", rich_text: rt("現存在の分析") },
      タグ: { type: "multi_select", multi_select: [{ name: "哲学" }] },
      ...extra
    }
  };
}

describe("Notion values (pure)", () => {
  it("reads text from the usual property types", () => {
    expect(propertyText({ type: "title", title: rt("一行") })).toBe("一行");
    expect(propertyText({ type: "multi_select", multi_select: [{ name: "A" }, { name: "B" }] })).toBe("A、B");
    expect(propertyText({ type: "number", number: 42 })).toBe("42");
    expect(propertyText({ type: "url", url: null })).toBe("");
    expect(propertyText({ type: "formula", formula: { type: "string", string: "式" } })).toBe("式");
    expect(blocksText([{ type: "paragraph", paragraph: { rich_text: rt("一段落") } }, { type: "quote", quote: { rich_text: rt("引用ブロック") } }, { type: "divider", divider: {} }])).toBe("一段落\n引用ブロック");
  });

  it("guesses the Kotobako-like columns, and keeps 引用元 out of the quotation", () => {
    const mapping = guessMapping(summariseProperties(KOTOBAKO_PROPERTIES));
    expect(mapping).toEqual({
      quote: { kind: "property", name: "言葉" },
      title: { kind: "property", name: "タイトル" },
      authors: { kind: "property", name: "著者名" },
      url: { kind: "property", name: "URL" },
      memo: { kind: "property", name: "メモ" },
      location: { kind: "none" }
    });
  });

  it("falls back to the title column, then to the page body, for the quotation", () => {
    expect(guessMapping([{ name: "名前", type: "title" }]).quote).toEqual({ kind: "property", name: "名前" });
    expect(guessMapping([]).quote).toEqual({ kind: "page-body" });
  });

  it("validates a mapping from the renderer against the real columns", () => {
    const properties = summariseProperties(KOTOBAKO_PROPERTIES);
    const good = guessMapping(properties);
    expect(parseMapping(JSON.parse(JSON.stringify(good)), properties)).toEqual(good);
    expect(parseMapping({ ...good, quote: { kind: "property", name: "無い列" } }, properties)).toBeNull();
    expect(parseMapping({ ...good, quote: { kind: "none" } }, properties)).toBeNull();
    expect(parseMapping({ ...good, title: { kind: "page-body" } }, properties)).toBeNull();
    expect(parseMapping({ ...good, extra: { kind: "none" } }, properties)).toBeNull();
  });

  it("turns a page into an item; the source is the row URL, else the Notion page", () => {
    const mapping = guessMapping(summariseProperties(KOTOBAKO_PROPERTIES));
    const id = randomUUID();
    const item = pageToItem(page(id, "存在の意味への問い"), mapping);
    expect(item).toEqual({ pageId: id, quote: "存在の意味への問い", url: "https://read.amazon.co.jp/?asin=B000000000", title: "存在と時間", authors: ["ハイデガー", "熊野純彦"], memo: "現存在の分析" });
    const noUrl = pageToItem(page(id, "本文", { URL: { type: "url", url: "kindle://book?x" } }), mapping);
    expect(noUrl?.url).toBe(`https://www.notion.so/${id.replace(/-/gu, "")}`);
    expect(pageToItem(page(id, "   "), mapping)).toBeNull();
    expect(itemComment({ pageId: id, quote: "q", url: "https://x.test", memo: "メモ", location: "123" })).toBe("メモ\n位置: 123");
  });
});

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (name: string) => headers[name.toLowerCase()] ?? null }, json: async () => body };
}

describe("Notion client", () => {
  it("sends the pinned version and the secret only in the Authorization header; errors never carry it", async () => {
    const seen: { url: string; headers: Record<string, string>; body?: string }[] = [];
    const fetch: NotionFetch = async (url, init) => { seen.push({ url, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }) }); return response(401, { message: "bad" }); };
    const client = new NotionClient({ fetch, token: SECRET });
    const error = await client.me().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(NotionClientError);
    expect((error as NotionClientError).code).toBe("token-invalid");
    expect(String((error as Error).message)).not.toContain(SECRET);
    expect(seen[0]).toMatchObject({ url: "https://api.notion.com/v1/users/me", headers: { Authorization: `Bearer ${SECRET}`, "Notion-Version": NOTION_API_VERSION } });
  });

  it("maps 403/404 to not-shared, retries 429 once, and refuses malformed ids before calling", async () => {
    let calls = 0;
    const waits: number[] = [];
    const fetch: NotionFetch = async () => { calls += 1; return calls === 1 ? response(429, {}, { "retry-after": "2" }) : response(404, {}); };
    const client = new NotionClient({ fetch, token: SECRET, wait: async (ms) => { waits.push(ms); } });
    await expect(client.retrieveDataSource(SOURCE_ID)).rejects.toMatchObject({ code: "notion-not-shared" });
    expect(waits).toEqual([2000]);
    await expect(client.queryDataSource("../../users")).rejects.toMatchObject({ code: "notion-not-shared" });
    expect(calls).toBe(2);
  });
});

class FakeSafeStorage implements SafeStorageLike {
  public constructor(public available = true, public backend = "gnome_libsecret") {}
  public isEncryptionAvailable(): boolean { return this.available; }
  public encryptString(plain: string): Buffer { return Buffer.from(`enc:${Buffer.from(plain).toString("base64")}`); }
  public decryptString(encrypted: Buffer): string {
    const text = encrypted.toString();
    if (!text.startsWith("enc:")) throw new Error("bad");
    return Buffer.from(text.slice(4), "base64").toString();
  }
  public getSelectedStorageBackend(): string { return this.backend; }
}

const created: string[] = [];
afterEach(async () => { while (created.length > 0) await rm(created.pop()!, { recursive: true, force: true }); });

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "maginalia-notion-日本語-"));
  created.push(dir);
  return dir;
}

describe("token store", () => {
  it("stores the secret encrypted and never in plain text; refuses when the OS cannot encrypt", async () => {
    const dir = await tempDir();
    const store = new NotionTokenStore(dir, new FakeSafeStorage());
    expect(await store.has()).toBe(false);
    expect(await store.save(SECRET)).toBe(true);
    expect(await store.read()).toBe(SECRET);
    expect((await readFile(path.join(dir, "notion-secret.bin"))).toString()).not.toContain(SECRET);
    await store.clear();
    expect(await store.has()).toBe(false);
    const plainLinux = new NotionTokenStore(dir, new FakeSafeStorage(true, "basic_text"));
    expect(await plainLinux.save(SECRET)).toBe(false);
    expect((await readdir(dir)).filter((name) => name.startsWith("notion-secret"))).toEqual([]);
    expect(await new NotionTokenStore(dir, new FakeSafeStorage(false)).save(SECRET)).toBe(false);
    expect(looksLikeNotionSecret(SECRET)).toBe(true);
    expect(looksLikeNotionSecret("hello")).toBe(false);
  });
});

async function shelfFixture() {
  const base = await tempDir();
  const shelfId = randomUUID();
  const shelfRoot = path.join(base, "本棚");
  const coordinationRoot = path.join(base, "coordination");
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await mkdir(coordinationRoot, { recursive: true });
  await writeFile(path.join(shelfRoot, "shelf.magi"), `version = 1\ntype = shelf\nid = ${shelfId}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "本棚", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  return { base, target: { shelfRoot, expectedShelfId: shelfId, coordinationRoot } };
}

async function jsonFiles(directory: string): Promise<Record<string, unknown>[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(names.map(async (name) => JSON.parse(await readFile(path.join(directory, name), "utf8")) as Record<string, unknown>));
}

/** A tiny in-memory Notion: one data source with the given pages. */
function fakeNotion(pages: unknown[]): { fetch: NotionFetch; calls: string[] } {
  const calls: string[] = [];
  const fetch: NotionFetch = async (url, init) => {
    calls.push(`${init.method} ${url.replace("https://api.notion.com/v1", "")}`);
    if (init.headers.Authorization !== `Bearer ${SECRET}`) return response(401, {});
    if (url.endsWith("/users/me")) return response(200, { object: "user", type: "bot", bot: { workspace_name: "ししょーの Notion" } });
    if (url.endsWith("/search")) return response(200, { results: [{ object: "data_source", id: SOURCE_ID, title: rt("コトバコ"), properties: KOTOBAKO_PROPERTIES }], has_more: false, next_cursor: null });
    if (url.endsWith(`/data_sources/${SOURCE_ID}`)) return response(200, { object: "data_source", id: SOURCE_ID, title: rt("コトバコ"), properties: KOTOBAKO_PROPERTIES });
    if (url.endsWith(`/data_sources/${SOURCE_ID}/query`)) {
      const body = JSON.parse(init.body ?? "{}") as { start_cursor?: string };
      const start = body.start_cursor === undefined ? 0 : Number(body.start_cursor);
      const slice = pages.slice(start, start + 2);
      const more = start + 2 < pages.length;
      return response(200, { object: "list", results: slice, has_more: more, next_cursor: more ? String(start + 2) : null });
    }
    return response(404, {});
  };
  return { fetch, calls };
}

describe("main handlers with the shared Shelf writer", () => {
  it("registers a key, lists sources, previews, imports new rows once, and reports later edits without rewriting", async () => {
    const { base, target } = await shelfFixture();
    const userData = path.join(base, "userData");
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const pages: Record<string, unknown>[] = [page(ids[0]!, "一つ目の言葉"), page(ids[1]!, "二つ目の言葉"), page(ids[2]!, "  ")];
    const notion = fakeNotion(pages);
    let refreshed = 0;
    const handlers = createNotionLinkHandlers({
      tokens: new NotionTokenStore(userData, new FakeSafeStorage()),
      fetch: notion.fetch,
      userData,
      resolveTarget: async () => target,
      writeQuote: (request: ShelfCaptureWriteRequest) => commitShelfQuote(request),
      isTrustedSender: trusted,
      onAdded: () => { refreshed += 1; }
    });
    expect(await handlers.status({ sender })).toEqual({ kind: "status", hasToken: false, secureStorage: true });
    expect(await handlers.listSources({ sender })).toMatchObject({ kind: "error", code: "no-token" });
    expect(await handlers.setToken({ sender }, "ntn_short")).toMatchObject({ kind: "error", code: "token-invalid" });
    expect(await handlers.setToken({ sender }, SECRET)).toEqual({ kind: "saved", workspaceName: "ししょーの Notion" });

    const sources = await handlers.listSources({ sender });
    expect(sources).toEqual({ kind: "sources", sources: [{ id: SOURCE_ID, title: "コトバコ", looksLikeKotobako: true }] });
    const preview = await handlers.preview({ sender }, SOURCE_ID);
    expect(preview.kind).toBe("preview");
    if (preview.kind !== "preview") throw new Error("no preview");
    expect(preview.preview.rows.map((row) => row.quote)).toEqual(["一つ目の言葉", "二つ目の言葉"]);
    expect(JSON.stringify(preview)).not.toContain(SECRET);

    const first = await handlers.runImport({ sender }, SOURCE_ID, preview.preview.mapping);
    expect(first).toEqual({ kind: "imported", report: { added: 2, alreadyImported: 0, changedSinceImport: 0, skippedEmpty: 1, failed: 0, incomplete: false } });
    expect(refreshed).toBe(1);
    const annotations = await jsonFiles(path.join(target.shelfRoot, "annotations"));
    const books = await jsonFiles(path.join(target.shelfRoot, "books"));
    expect(annotations).toHaveLength(2);
    expect(annotations.map((record) => record.quote).sort()).toEqual(["一つ目の言葉", "二つ目の言葉"]);
    expect(annotations[0]).toMatchObject({ url: "https://read.amazon.co.jp/?asin=B000000000", privateMemo: "現存在の分析", get: { date: expect.stringMatching(/^20261201\d{4}$/u) } });
    expect(books.length).toBeGreaterThanOrEqual(1);
    expect(books[0]).toMatchObject({ title: "存在と時間", authors: ["ハイデガー", "熊野純彦"] });

    // Edit one row in Notion, add a new one: only the new one is written.
    pages[0] = page(ids[0]!, "一つ目の言葉（直した）");
    pages.push(page(randomUUID(), "四つ目の言葉"));
    const second = await handlers.runImport({ sender }, SOURCE_ID, preview.preview.mapping);
    expect(second).toEqual({ kind: "imported", report: { added: 1, alreadyImported: 1, changedSinceImport: 1, skippedEmpty: 1, failed: 0, incomplete: false } });
    expect(await jsonFiles(path.join(target.shelfRoot, "annotations"))).toHaveLength(3);

    // The remembered mapping comes back in the next preview; the state file holds no secret.
    const state = await readFile(path.join(userData, NOTION_STATE_FILE), "utf8");
    expect(state).not.toContain(SECRET);
    expect(JSON.parse(state).sources[SOURCE_ID].mapping.quote).toEqual({ kind: "property", name: "言葉" });
    expect(notion.calls.every((call) => !call.includes(SECRET))).toBe(true);

    expect(await handlers.clearToken({ sender })).toEqual({ kind: "cleared" });
    expect(await handlers.listSources({ sender })).toMatchObject({ kind: "error", code: "no-token" });
  });

  it("refuses untrusted senders, bad ids and bad mappings, and never writes then", async () => {
    const { base, target } = await shelfFixture();
    const userData = path.join(base, "userData");
    const store = new NotionTokenStore(userData, new FakeSafeStorage());
    await store.save(SECRET);
    const handlers = createNotionLinkHandlers({
      tokens: store,
      fetch: fakeNotion([page(randomUUID(), "言葉")]).fetch,
      userData,
      resolveTarget: async () => target,
      writeQuote: async () => { throw new Error("must not write"); },
      isTrustedSender: trusted
    });
    expect(await handlers.runImport({ sender: {} }, SOURCE_ID, {})).toMatchObject({ code: "untrusted-sender" });
    expect(await handlers.setToken({ sender: {} }, SECRET)).toMatchObject({ code: "untrusted-sender" });
    expect(await handlers.runImport({ sender }, "../etc", {})).toMatchObject({ code: "invalid-request" });
    expect(await handlers.runImport({ sender }, SOURCE_ID, { quote: { kind: "property", name: "無い列" } })).toMatchObject({ code: "invalid-request" });
    expect(await jsonFiles(path.join(target.shelfRoot, "annotations"))).toHaveLength(0);
  });

  it("stops on a Shelf that is busy or unavailable and keeps what was imported", async () => {
    const { base, target } = await shelfFixture();
    const userData = path.join(base, "userData");
    const store = new NotionTokenStore(userData, new FakeSafeStorage());
    await store.save(SECRET);
    const handlers = createNotionLinkHandlers({
      tokens: store,
      fetch: fakeNotion([page(randomUUID(), "言葉")]).fetch,
      userData,
      resolveTarget: async () => target,
      writeQuote: async () => { throw Object.assign(new Error("x"), { code: "native-mutex-unavailable" }); },
      isTrustedSender: trusted
    });
    const mapping = guessMapping(summariseProperties(KOTOBAKO_PROPERTIES));
    expect(await handlers.runImport({ sender }, SOURCE_ID, mapping)).toMatchObject({ kind: "error", code: "shelf-unavailable" });
  });
});

describe("renderer text", () => {
  it("explains the import result in plain words", () => {
    expect(reportMessage({ added: 3, alreadyImported: 2, changedSinceImport: 1, skippedEmpty: 0, failed: 0, incomplete: false }))
      .toBe("3 件を Shelf に取り込みました。2 件は取り込み済みなので飛ばしました。1 件は取り込んだ後に Notion で書き換えられています（Shelf の方は変えていません）。");
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

describe("module boundary and entry points", () => {
  it("no Electron imports; shared has no DOM/Node; renderer has no Node; one registration each", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      expect(text, file).not.toMatch(/console\./u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/from "node:|\bwindow\.|\bdocument\./u);
      if (file.includes(`${path.sep}renderer${path.sep}`)) expect(text, file).not.toMatch(/from "node:|from "\.\.\/main/u);
    }
    const srcRoot = path.resolve(__dirname, "../..");
    expect(readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8").match(/registerNotionLink\(/gu)).toHaveLength(1);
    expect(readFileSync(path.join(srcRoot, "main.ts"), "utf8").match(/registerNotionLinkMain\(/gu)).toHaveLength(1);
    expect(readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8")).toContain("notion: createNotionPreloadApi(invoke),");
  });

  it("every command has a File-menu entry (mouse) and romaji keywords (palette)", () => {
    const items: readonly { readonly kind: string; readonly id?: string }[] = APPLICATION_MENU_MANIFEST.flatMap((menu) => [...(menu.items as readonly { readonly kind: string; readonly id?: string }[])]);
    const menuIds = items.flatMap((item) => (item.kind === "command" && item.id !== undefined ? [item.id] : []));
    for (const command of NOTION_LINK_COMMANDS) {
      expect(menuIds, command.id).toContain(command.id);
      expect(command.keywords.some((keyword) => /^[a-z]+$/u.test(keyword) && keyword !== "notion"), command.id).toBe(true);
      expect(NOTION_LINK_READINGS[command.id].length).toBeGreaterThan(0);
    }
  });
});
