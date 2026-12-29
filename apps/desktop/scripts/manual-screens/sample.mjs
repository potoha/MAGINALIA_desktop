// Copied from MAGINALIA_LP scripts/screens/sample.mjs, with a richer manuscript for the manual.
// The made-up report, books and quotations shown in the screenshots. Every title, author and sentence is
// fictional: no real person's writing or data. Change the story here, then run capture.mjs again.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { crc32 } from "node:zlib";
import { createHash } from "node:crypto";

export const HERO_QUOTE = "窓の外が流れはじめると、人は声を落として読んだ。";
const SECOND_QUOTE = "黙って読むことは、ひとりになるための技術でもあった。";
const HERO_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SECOND_ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAW";
const mark = (id) => `<!-- maginalia:quote-ref v1 {"quoteId":"${id}","mode":"normal"} -->`;

const BOOKS = [
  { id: "isbn:9784000001007", isbn13: "9784000001007", title: "汽車と読書", authors: ["水野あおい"], publisher: "見本書房", year: 2019 },
  { id: "isbn:9784000002004", isbn13: "9784000002004", title: "黙読の風景", authors: ["片桐透"], publisher: "余白社", year: 2021 }
];
const QUOTES = [
  { id: HERO_ID, book: 0, page: 48, quote: HERO_QUOTE },
  { id: SECOND_ID, book: 1, page: 112, quote: SECOND_QUOTE },
  { id: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAX", book: 0, page: 53, quote: "三等車の読者は、隣の席にも聞こえる声で新聞を読んだ。" },
  { id: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAY", book: 1, page: 27, quote: "声に出して読む人が減ると、本の置き場所も変わった。" }
];

const opening = [
  "# 汽車のなかの読者", "", "## はじめに", "",
  "本はどこで読まれてきたのか。書斎や図書館だけではなく、移動する汽車の座席もまた、読書の場所だった^[ここでは、新聞や雑誌を読むことも読書に含める。]。このレポートでは、車内で本を読む人びとの姿から、声に出す読書が黙って読む読書へと移っていく過程を考える。", "",
  "## 声を落とす", "", "水野は、車内の読者について次のように書いている。", ""
];
const closing = [
  "ここで注目したいのは、《《声を落とす》》という動作である。読むのをやめるのではなく、周りに合わせて読み方を変えている。", "",
  "## ひとりになる技術", "", "片桐もまた、黙読を個人の能力ではなく、場所との関係のなかでとらえている。", "", mark(SECOND_ID), "",
  "二つの記述を並べると、黙読は静かな部屋で生まれたのではなく、むしろ他人のいる場所で必要とされたのだと考えられる。", ""
];
const table = ["## 車内で読まれたもの", "", "| 読みもの | 読み方 | 読む人 |", "| --- | --- | --- |", "| 新聞 | 声に出して | 三等車の客 |", "| 雑誌 | 黙って | (旅行者)[りょこうしゃ] |", "| 小説 | 黙って | 学生 |", ""];
/** Shows a note, 傍点, ruby and a table in one window. */
export const MARKS = [
  "# 汽車のなかの読者", "", "## はじめに", "",
  "本はどこで読まれてきたのか。移動する(汽車)[きしゃ]の座席もまた、読書の場所だった^[ここでは、新聞や雑誌を読むことも読書に含める。]。ここで注目したいのは、《《声を落とす》》という動作である。", "",
  ...table, "%%ここに、駅の売店の話を足す。", ""
].join("\n");
export const DRAFT = [...opening, ...closing].join("\n");
export const FINISHED = [...opening, mark(HERO_ID), "", ...closing].join("\n");

function zip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, data] of entries) {
    const file = Buffer.from(name, "utf8"); const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(0x5c21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(file.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); local.copy(central, 6, 4, 30); central.writeUInt32LE(offset, 42);
    locals.push(local, file, data); centrals.push(central, file); offset += 30 + file.length + data.length;
  }
  const size = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** A Capture file (.magicap v3) with the photographed sample page and the first quotation. */
export async function magicap() {
  const image = await readFile(new URL("./sample-page.jpg", import.meta.url));
  const { width, height, region } = JSON.parse(await readFile(new URL("./sample-page.json", import.meta.url), "utf8"));
  const { id: _id, ...book } = BOOKS[0];
  const json = (value) => Buffer.from(JSON.stringify(value), "utf8");
  return zip([
    ["manifest.json", json({ format: "maginalia-capture-package", version: 3, packageId: "capkg:01TESTDATA0000000000000001", createdAt: "2026-12-01T05:00:00Z", source: { kind: "book", ...book }, get: { date: "202612011400" }, captureCount: 1 })],
    ["captures/sample-1.json", json({ id: "sample-1", ocrStatus: "pending", bookId: "phone-book:sample", pageImage: { id: "p048", path: "images/p048.jpg", mediaType: "image/jpeg", width, height }, selectedRegion: region, pageNumber: 48, quote: HERO_QUOTE, comment: "「声を落とす」に注目。黙読のはじまり？", createdAt: "2026-12-01T05:01:00Z" })],
    ["images/p048.jpg", image]
  ]);
}

/** Writes a Project, a Shelf and an app profile under root. */
export async function prepare(root, { exo, text }) {
  const project = path.join(root, "近代の読書"); const shelf = path.join(root, "本棚"); const profile = path.join(root, "profile");
  const put = async (file, value) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, typeof value === "string" ? value : JSON.stringify(value), "utf8"); };
  await put(path.join(project, "レポート本文.md"), text);
  await put(path.join(project, "考えたこと.md"), "# 考えたこと\n\n「声を落とす」は、読書のマナーの始まりかもしれない。\n");
  await put(path.join(project, "授業メモ.md"), "# 授業メモ\n\n次回までに、車内の読者について調べる。\n");
  await put(path.join(shelf, "library.json"), { type: "library", version: "0.1", name: "わたしの本棚", booksPath: "books", annotationsPath: "annotations" });
  await put(path.join(shelf, "shelf.magi"), `version = 1\ntype = shelf\nid = ${randomUUID()}\n`);
  for (const book of BOOKS) await put(path.join(shelf, "books", `${book.isbn13}.json`), { type: "book", version: "0.1", ...book });
  for (const [index, { id, book, page, quote }] of QUOTES.entries()) {
    await put(path.join(shelf, "annotations", `sample-${index}.json`), { type: "annotation", version: "0.1", id, source: BOOKS[book].id, location: { page }, quote,
      deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: `sample-${index}`, digest: `sha256:${createHash("sha256").update(quote).digest("hex")}` } } });
  }
  await put(path.join(profile, "settings", "user-settings.json"), { version: 1, values: { "maginalia.exo.active": exo }, keybindings: { overrides: {} } });
  await put(path.join(profile, "first-run-setup.json"), { schemaVersion: 1, stage: "complete" });
  const urls = ["  urls:", "    github: null", "    homepage: null", "    other: []", ""];
  await put(path.join(profile, "shelf_location.yml"), ["version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, ...urls, "public_shelf:", "  registry: null", ...urls].join("\n"));
  return { project, profile };
}
