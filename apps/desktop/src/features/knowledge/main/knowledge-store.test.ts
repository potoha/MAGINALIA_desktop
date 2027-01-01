import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildDocx, buildTextPdf, paragraph } from "../fixtures.test-helper";
import { KNOWLEDGE_RELATIVE_ROOT, validateNormalizedDocument } from "../shared/normalized-document";
import { createKnowledgeStore, writeRawDocumentForTest } from "./knowledge-store";

const temporary: string[] = [];
async function project(): Promise<{ root: string; source: string }> {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-knowledge-"));
  temporary.push(base);
  const root = path.join(base, "project");
  const source = path.join(base, "source");
  await import("node:fs/promises").then((fs) => Promise.all([fs.mkdir(root), fs.mkdir(source)]));
  return { root, source };
}
afterEach(async () => {
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

const fixed = () => new Date("2026-12-07T01:00:00.000Z");

// KNW-01, KNW-02, KNW-06, KNW-07
describe("knowledge store (KNW-02, KNW-06, KNW-07)", () => {
  it("imports Markdown, DOCX and PDF, keeps a byte-identical original and a valid document", async () => {
    const { root, source } = await project();
    const md = path.join(source, "note.md");
    const docx = path.join(source, "paper.docx");
    const pdf = path.join(source, "scan.pdf");
    await writeFile(md, "# 覚え書き\n\n明治の新聞について。\n");
    const docxBytes = buildDocx(paragraph("新聞史", "Heading1") + paragraph("新聞の発行部数。"));
    await writeFile(docx, docxBytes);
    await writeFile(pdf, buildTextPdf([["Newspaper circulation in Meiji"]]));
    const store = createKnowledgeStore(root, { now: fixed });
    const outcomes = [await store.importFile(md), await store.importFile(docx), await store.importFile(pdf)];
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["imported", "imported", "imported"]);
    const listed = await store.list();
    expect(listed.kind).toBe("ok");
    if (listed.kind !== "ok") return;
    expect(listed.documents.map((document) => document.format).sort()).toEqual(["docx", "markdown", "pdf"]);
    expect(listed.damaged).toBe(0);
    const docxId = (outcomes[1] as { id: string }).id;
    const folder = path.join(root, ...KNOWLEDGE_RELATIVE_ROOT.split("/"), docxId);
    expect(new Uint8Array(await readFile(path.join(folder, "original.docx")))).toEqual(docxBytes);
    const stored = JSON.parse(await readFile(path.join(folder, "document.json"), "utf8"));
    expect(validateNormalizedDocument(stored).ok).toBe(true);
    expect(stored.provenance).toMatchObject({ adapter: "docx@1", importedAt: "2026-12-07T01:00:00.000Z" });
    expect(stored.source.fileName).toBe("paper.docx");
    // No staging folders are left behind.
    const entries = await readdir(path.join(root, ...KNOWLEDGE_RELATIVE_ROOT.split("/")));
    expect(entries.filter((name) => name.startsWith(".staging-"))).toEqual([]);
  });

  it("is idempotent: the same bytes are reported as already imported", async () => {
    const { root, source } = await project();
    const file = path.join(source, "a.md");
    await writeFile(file, "本文\n");
    const store = createKnowledgeStore(root);
    const first = await store.importFile(file);
    const copy = path.join(source, "copy.md");
    await writeFile(copy, "本文\n");
    const second = await store.importFile(copy);
    expect(first.kind).toBe("imported");
    expect(second).toMatchObject({ kind: "already-imported", id: (first as { id: string }).id });
  });

  it("refuses unsupported, mismatched and unreadable files without writing anything", async () => {
    const { root, source } = await project();
    const store = createKnowledgeStore(root);
    const txt = path.join(source, "a.txt");
    const fakePdf = path.join(source, "fake.pdf");
    const fakeDocx = path.join(source, "fake.docx");
    await writeFile(txt, "x");
    await writeFile(fakePdf, "hello");
    await writeFile(fakeDocx, "hello");
    expect((await store.importFile(txt)).kind).toBe("failed");
    expect((await store.importFile(fakePdf)).kind).toBe("failed");
    expect((await store.importFile(fakeDocx)).kind).toBe("failed");
    expect((await store.importFile(path.join(source, "missing.md"))).kind).toBe("failed");
    const listed = await store.list();
    expect(listed).toEqual({ kind: "ok", documents: [], damaged: 0 });
  });

  it("marks partial imports and keeps the issue list", async () => {
    const { root, source } = await project();
    const file = path.join(source, "scan.pdf");
    await writeFile(file, buildTextPdf([[]]));
    const outcome = await createKnowledgeStore(root).importFile(file);
    expect(outcome).toMatchObject({ kind: "imported", status: "partial" });
  });

  it("searches across documents (NFKC, case-insensitive) with page and excerpt; the index follows new imports", async () => {
    const { root, source } = await project();
    const store = createKnowledgeStore(root);
    const pdf = path.join(source, "p.pdf");
    await writeFile(pdf, buildTextPdf([["Intro"], ["The Meiji press grew quickly"]], "Press"));
    await store.importFile(pdf);
    const hits = await store.search("ＭＥＩＪＩ");
    expect(hits.total).toBe(1);
    expect(hits.hits[0]).toMatchObject({ title: "Press", page: 2, kind: "paragraph" });
    expect(hits.hits[0]!.excerpt).toContain("Meiji press");
    expect((await store.search("新聞")).total).toBe(0);
    const md = path.join(source, "n.md");
    await writeFile(md, "新聞の話。\n");
    await store.importFile(md);
    expect((await store.search("新聞")).total).toBe(1);
    expect(await store.search("   ")).toEqual({ hits: [], total: 0 });
  });

  it("counts damaged records, does not trust them, and replaces them on re-import", async () => {
    const { root, source } = await project();
    const file = path.join(source, "a.md");
    await writeFile(file, "本文\n");
    const store = createKnowledgeStore(root);
    const first = await store.importFile(file) as { id: string };
    await writeRawDocumentForTest(root, first.id, "{ broken");
    const listed = await store.list();
    expect(listed).toMatchObject({ kind: "ok", documents: [], damaged: 1 });
    expect(await store.get(first.id)).toBeNull();
    const again = await store.importFile(file);
    expect(again.kind).toBe("imported");
    const entries = await readdir(path.join(root, ...KNOWLEDGE_RELATIVE_ROOT.split("/")));
    expect(entries.some((name) => name.startsWith(`${first.id}.corrupt-`))).toBe(true);
    expect((await store.get(first.id))?.id).toBe(first.id);
  });

  it("get refuses ids that are not document ids", async () => {
    const { root } = await project();
    const store = createKnowledgeStore(root);
    expect(await store.get("../../etc")).toBeNull();
  });
});
