/**
 * Page by page typesetting for the PDF and the print view (印刷ビュー): the engine (Vivliostyle) lays out the text, and
 * the notes that belong at the top and bottom of a page get a band there (NTF, shared/note-bands.ts).
 *
 * Which notes are on a page depends on how much text fits, and that depends on the bands. So the text is laid out, the
 * calls are found, the bands are worked out from the page size, and the text is laid out again with that room taken from
 * its pages, until every page has room for its notes. Pages before the first one that was wrong are never touched again,
 * and the rest is estimated from where the calls are, so a few rounds are usually enough. A long document gets less and
 * less exact answers as time passes (RELAX_MS, SETTLE_MS), but every note is always set somewhere.
 */
import { CoreViewer, ReadyState } from "@vivliostyle/core";
import type { NoteBandKind, NoteBandSpec } from "../shared/note-bands";

const PX_PER_MM = 96 / 25.4;
const PX_PER_PT = 96 / 72;
/** Between a band's notes and the text. */
const GAP = 10;
/** Kept free below a call when the band has to leave it on its page. */
const CALL_LINES = 40;
/** A band smaller than this holds too little to be worth starting. */
const SMALLEST_BAND = 50;
const MAX_ROUNDS = 20;
/** Long documents: after this long a note may go on on the next page although its page could have held it all. */
const RELAX_MS = 10_000;
/** After this long, or MAX_ROUNDS, the bands stay as estimated and notes wait for the next one with room. */
const SETTLE_MS = 30_000;
const PAGE = "[data-vivliostyle-page-container]";
const KINDS: readonly NoteBandKind[] = ["head", "foot"];
/** A continued note must not start with one of these (kinsoku). */
const NOT_AT_START = /[、。，．・：；？！」』）】〕》〉”’ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ)\],.:;?!]/u;
const UNBREAKABLE = "ruby, .note-number, .note-call, img";

type Sizes = Record<NoteBandKind, number>;
type Notes = readonly HTMLElement[];
interface Call { readonly kind: NoteBandKind; readonly note: HTMLElement; readonly page: number; readonly progress: number }

export interface TypesetOptions {
  readonly viewport: HTMLElement;
  readonly viewer?: ConstructorParameters<typeof CoreViewer>[1];
}

/** One run of the engine over the whole document. */
function layOut(source: Document, { viewport, viewer: options }: TypesetOptions): Promise<number> {
  return new Promise((resolve, reject) => {
    viewport.replaceChildren();
    const viewer = new CoreViewer({ viewportElement: viewport, window }, {
      renderAllPages: true, autoResize: false, allowScripts: false, pageBorderWidth: 0, ...options
    });
    let pages = 0;
    viewer.addListener("error", (payload) => {
      const content = payload.content as { error?: { message?: string } } | undefined;
      reject(new Error(content?.error?.message ?? "Vivliostyle could not lay out the document."));
    });
    viewer.addListener("nav", (payload) => { if (typeof payload.epageCount === "number") pages = payload.epageCount; });
    viewer.addListener("readystatechange", () => {
      if (viewer.readyState === ReadyState.COMPLETE) resolve(Math.max(pages, viewport.querySelectorAll(PAGE).length));
    });
    viewer.loadDocument({ url: new URL("resolved.html", window.location.href).href }, { documentObject: source });
  });
}

class BandTypesetter {
  private readonly measure: HTMLElement;
  private readonly needs = new Map<string, number>();
  private readonly ids = new WeakMap<Node, string>();
  private nextId = 0;

  public constructor(private readonly spec: NoteBandSpec) {
    this.measure = document.createElement("div");
    this.measure.style.cssText = "position: absolute; left: 0; top: 0; visibility: hidden;";
    document.body.append(this.measure);
  }

  public dispose(): void { this.measure.remove(); }

  public max(kind: NoteBandKind): number { return this.spec[kind].max * PX_PER_MM; }

  /** The room `notes` want, gap included, up to the band's limit. */
  public need(kind: NoteBandKind, notes: Notes): number {
    if (notes.length === 0) return 0;
    const key = kind + notes.map((note) => this.id(note)).join();
    const known = this.needs.get(key);
    if (known !== undefined) return known;
    const max = this.max(kind);
    let need: number;
    if (this.spec.vertical) {
      // Lines run down the band: the shortest line length, in whole characters, that keeps the notes on the page.
      const em = this.spec[kind].fontSize * PX_PER_PT;
      const box = this.box(kind, notes);
      let low = 6;
      let high = Math.max(low, Math.floor((max - GAP) / em));
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (this.fits(box, middle * em + 1)) high = middle; else low = middle + 1;
      }
      need = Math.min(max, high * em + 1 + GAP);
    } else {
      need = Math.min(max, Math.ceil(this.box(kind, notes).getBoundingClientRect().height) + GAP);
    }
    this.needs.set(key, need);
    return need;
  }

  /** What of `notes` goes into a band of this size, and what is left for the next page. */
  public fill(kind: NoteBandKind, notes: Notes, size: number): { readonly placed: Notes; readonly rest: Notes } {
    const room = size - GAP;
    if (notes.length === 0 || size <= 0) return { placed: [], rest: notes };
    const box = this.box(kind, notes);
    if (this.fits(box, room)) return { placed: notes, rest: [] };
    let count = notes.length;
    while (count > 0) {
      count -= 1;
      box.lastChild!.remove();
      if (count === 0 || this.fits(box, room)) break;
    }
    const cut = this.split(box, notes[count]!, room);
    if (cut !== null) return { placed: [...notes.slice(0, count), cut.head], rest: [cut.tail, ...notes.slice(count + 1)] };
    // Something that cannot be cut and is larger than the band (a picture) goes in alone: it must go somewhere.
    if (count === 0) return { placed: [notes[0]!], rest: notes.slice(1) };
    return { placed: notes.slice(0, count), rest: notes.slice(count) };
  }

  private id(note: HTMLElement): string {
    let id = this.ids.get(note);
    if (id === undefined) this.ids.set(note, id = `/${this.nextId++}`);
    return id;
  }

  private box(kind: NoteBandKind, notes: Notes): HTMLElement {
    const box = document.createElement("div");
    box.className = `note-band note-band-${kind}`;
    if (!this.spec.vertical) box.style.width = `${this.spec.width}mm`;
    box.append(...notes.map((note) => note.cloneNode(true)));
    this.measure.replaceChildren(box);
    return box;
  }

  /** `room` is along the page's height in both directions. */
  private fits(box: HTMLElement, room: number): boolean {
    // A hair less than the real band: a line that fits only exactly may break earlier there.
    if (this.spec.vertical) box.style.height = `${room - 0.5}px`;
    const { width, height } = box.getBoundingClientRect();
    return this.spec.vertical ? width <= this.spec.width * PX_PER_MM + 0.5 : height <= room + 0.5;
  }

  /** As much of `note` as fits after what is in the box; null when not even its beginning does. */
  private split(box: HTMLElement, note: HTMLElement, room: number): { readonly head: HTMLElement; readonly tail: HTMLElement } | null {
    const text = note.textContent ?? "";
    const labelLength = note.querySelector(".band-label")?.textContent?.length ?? 0;
    const at = (offset: number): HTMLElement => cutNote(note, 0, offset);
    let low = 0;
    let high = text.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const head = at(middle);
      box.append(head);
      if (this.fits(box, room)) low = middle; else high = middle - 1;
      head.remove();
    }
    let offset = low;
    while (offset > 0 && (NOT_AT_START.test(text[offset]!) || /[\uDC00-\uDFFF]/u.test(text[offset]!) || insideUnbreakable(note, offset))) offset -= 1;
    // Nor is a last word alone on the next page.
    if (text.length - offset < 8) offset = Math.max(0, text.length - 8);
    while (offset > 0 && insideUnbreakable(note, offset)) offset -= 1;
    // A label with a character or two after it is worse than starting on the next page.
    if (offset < labelLength + 4) return null;
    return { head: at(offset), tail: cutNote(note, offset, text.length) };
  }
}

function textPoint(root: Node, offset: number): { readonly node: Node; readonly offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Node = root;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const length = node.nodeValue!.length;
    if (left <= length) return { node, offset: left };
    left -= length;
    last = node;
  }
  return { node: last, offset: last.nodeValue?.length ?? 0 };
}

function insideUnbreakable(note: HTMLElement, offset: number): boolean {
  const point = textPoint(note, offset);
  const holder = point.node.parentElement?.closest(UNBREAKABLE) ?? null;
  return holder !== null && note.contains(holder);
}

/** A copy of the note with only the text between two offsets, inside the same markup. */
function cutNote(note: HTMLElement, from: number, to: number): HTMLElement {
  const copy = note.cloneNode(true) as HTMLElement;
  const end = textPoint(copy, to);
  const after = document.createRange();
  after.setStart(end.node, end.offset);
  after.setEnd(copy, copy.childNodes.length);
  after.deleteContents();
  if (from > 0) {
    const start = textPoint(copy, from);
    const before = document.createRange();
    before.setStart(copy, 0);
    before.setEnd(start.node, start.offset);
    before.deleteContents();
    for (const empty of [...copy.querySelectorAll("*")]) if (empty.textContent === "" && !empty.matches("img, br") && empty.querySelector("img") === null) empty.remove();
  }
  return copy;
}

function readBands(source: Document): { readonly spec: NoteBandSpec; readonly notes: ReadonlyMap<string, HTMLElement> } | null {
  const json = source.body.getAttribute("data-note-bands");
  if (json === null) return null;
  source.body.removeAttribute("data-note-bands");
  const notes = new Map<string, HTMLElement>();
  for (const note of source.querySelectorAll<HTMLElement>("[data-band-note]")) notes.set(note.dataset.bandNote!, document.importNode(note, true));
  for (const list of source.querySelectorAll("aside.note-band")) list.remove();
  const style = source.getElementById("note-band-style");
  if (style !== null) {
    document.getElementById(style.id)?.remove();
    document.head.append(document.importNode(style, true));
    style.remove();
  }
  return { spec: JSON.parse(json) as NoteBandSpec, notes };
}

/** The document with each page's bands taken from its text, and empty pages at the end for notes that need them. */
function withBands(source: Document, sizes: readonly Sizes[], extraPages: number): Document {
  const copy = source.cloneNode(true) as Document;
  const style = copy.createElement("style");
  style.textContent = sizes.map(({ head, foot }, index) =>
    head + foot > 0 ? `@page :nth(${index + 1}) { padding-top: ${head}px; padding-bottom: ${foot}px; }` : "").join("\n");
  copy.head.append(style);
  for (let count = 0; count < extraPages; count += 1) {
    const page = copy.createElement("div");
    page.setAttribute("style", "break-before: page; block-size: 1px;");
    copy.body.append(page);
  }
  return copy;
}

/** Where the calls are: the page, and how far down its text (0 to 1). A repeated table header calls once. */
function findCalls(viewport: HTMLElement, spec: NoteBandSpec, notes: ReadonlyMap<string, HTMLElement>): Call[] {
  // The engine shows one page at a time; a hidden page has no positions.
  const showAll = document.createElement("style");
  showAll.textContent = `${PAGE}, [data-vivliostyle-spread-container], [data-vivliostyle-outer-zoom-box] { display: block !important; }`;
  document.head.append(showAll);
  const calls: Call[] = [];
  const seen = new Set<string>();
  [...viewport.querySelectorAll(PAGE)].forEach((page, index) => {
    const area = page.querySelector("[data-vivliostyle-page-area-container]")?.getBoundingClientRect();
    for (const element of page.querySelectorAll<HTMLElement>("[data-band-call]")) {
      const id = element.dataset.bandCall!;
      const note = notes.get(id);
      if (note === undefined || seen.has(id)) continue;
      seen.add(id);
      let progress = 0;
      if (area !== undefined && area.width > 0 && area.height > 0) {
        const rect = element.getBoundingClientRect();
        const across = (rect.left - area.left) / area.width;
        const down = (rect.top - area.top) / area.height;
        const [along, column] = spec.vertical ? [1 - across, down] : [down, across];
        progress = (Math.min(spec.columns - 1, Math.max(0, Math.floor(column * spec.columns))) + along) / spec.columns;
      }
      calls.push({ kind: id.startsWith("head") ? "head" : "foot", note, page: index, progress: Math.min(1, Math.max(0, progress)) });
    }
  });
  showAll.remove();
  return calls;
}

const NONE: Sizes = { head: 0, foot: 0 };

/** Lays out the document in the viewport and returns the number of pages. Rejects with the engine's message. */
export async function typesetPages(source: Document, options: TypesetOptions): Promise<number> {
  const found = readBands(source);
  if (found === null) return layOut(source, options);
  const { spec, notes } = found;
  const setter = new BandTypesetter(spec);
  const textHeight = spec.height * PX_PER_MM;
  let sizes: Sizes[] = [];
  let extraPages = 0;
  let lastWrong = -1;
  /** Pages whose bands are decided although their notes want more. */
  const pinned = new Set<number>();
  /** Pages whose band was once taken back. */
  const takenBack = new Set<number>();
  const started = performance.now();
  try {
    for (let round = 0; ; round += 1) {
      const pages = await layOut(withBands(source, sizes, extraPages), options);
      const elapsed = performance.now() - started;
      const settled = round >= MAX_ROUNDS || elapsed > SETTLE_MS;
      const calls = findCalls(options.viewport, spec, notes);
      const size = (page: number): Sizes => sizes[page] ?? NONE;
      const room = (page: number): number => textHeight - size(page).head - size(page).foot;

      // Is there room on every page for its notes?
      const carry: Record<NoteBandKind, Notes> = { head: [], foot: [] };
      const placed: Record<NoteBandKind, Notes>[] = [];
      let wrong = -1;
      let wanted: Record<NoteBandKind, number> = NONE;
      let takeBack = false;
      let carried = { ...carry };
      for (let page = 0; page < pages && wrong < 0; page += 1) {
        carried = { ...carry };
        const here = { head: [] as Notes, foot: [] as Notes };
        const need = { ...NONE };
        for (const kind of KINDS) {
          const all = [...carry[kind], ...calls.filter((call) => call.page === page && call.kind === kind).map((call) => call.note)];
          need[kind] = setter.need(kind, all);
          const filled = setter.fill(kind, all, size(page)[kind]);
          here[kind] = filled.placed;
          carry[kind] = filled.rest;
        }
        placed.push(here);
        if (settled) continue;
        const short = KINDS.some((kind) => need[kind] > size(page)[kind] + 0.5
          && !(elapsed > RELAX_MS && carry[kind].length <= 1 && here[kind].length > 0));
        const spare = page < pages - extraPages && KINDS.some((kind) => need[kind] === 0 && size(page)[kind] > 0);
        if (pinned.has(page)) {
          // Still too large: the call left again. Half of it, down to none; then the whole note is on the next page.
          if (KINDS.some((kind) => need[kind] === 0 && size(page)[kind] > 0)) {
            const smaller = (kind: NoteBandKind): number =>
              need[kind] > 0 ? size(page)[kind] : size(page)[kind] / 2 < SMALLEST_BAND ? 0 : size(page)[kind] / 2;
            wrong = page;
            wanted = { head: smaller("head"), foot: smaller("foot") };
            takeBack = true;
          }
          continue;
        }
        if (short && takenBack.has(page)) {
          // The band pushes the call to the next page, and without it the call comes back. The call stays: the band
          // gets what is left below it, and the note goes on on the next page.
          pinned.add(page);
          const last = Math.max(...calls.filter((call) => call.page === page).map((call) => call.progress));
          let left = room(page) * (1 - last) * 0.85 - CALL_LINES;
          wanted = { ...size(page) };
          for (const kind of KINDS) {
            const more = Math.min(need[kind] - wanted[kind], left);
            if (more <= 0 || wanted[kind] + more < SMALLEST_BAND) continue;
            wanted[kind] += more;
            left -= more;
          }
          if (KINDS.some((kind) => wanted[kind] > size(page)[kind])) { wrong = page; takeBack = true; }
        }
        else if (short) { wrong = page; wanted = need; }
        else if (spare && !takenBack.has(page) && elapsed < RELAX_MS) {
          takenBack.add(page);
          wrong = page;
          wanted = need;
          takeBack = true;
        }
      }
      if (wrong < 0 && KINDS.some((kind) => carry[kind].length > 0)) { wrong = pages; carried = { ...carry }; }
      if (wrong < 0) {
        placed.forEach((page, index) => placeBands(options.viewport, index, page, size(index), spec));
        return pages;
      }

      // Not yet. Keep the pages before the wrong one and work out the rest from where the calls are in the text.
      for (const decided of [takenBack, pinned]) for (const page of decided) if (page > wrong) decided.delete(page);
      const kept = Array.from({ length: wrong }, (_value, page) => size(page));
      const starts: number[] = [0];
      for (let page = 0; page < pages; page += 1) starts.push(starts[page]! + room(page));
      const textPages = pages - extraPages;
      const ahead = calls.filter((call) => call.page >= wrong).map((call) => ({ ...call, at: starts[call.page]! + call.progress * room(call.page) }));
      const end = starts[Math.max(wrong, textPages)]!;
      const next = [...kept];
      let from = starts[wrong]!;
      let left = carried;
      while (from < end || KINDS.some((kind) => left[kind].length > 0)) {
        let need: Sizes = { ...NONE };
        let all: Record<NoteBandKind, Notes> = left;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const until = from + textHeight - need.head - need.foot;
          const on = (kind: NoteBandKind): Notes => [...left[kind], ...ahead.filter((call) => call.kind === kind && call.at >= from && call.at < until).map((call) => call.note)];
          all = { head: on("head"), foot: on("foot") };
          const grown = { head: Math.max(need.head, setter.need("head", all.head)), foot: Math.max(need.foot, setter.need("foot", all.foot)) };
          const done = grown.head === need.head && grown.foot === need.foot;
          need = grown;
          if (done) break;
        }
        if (next.length === wrong && takeBack) need = wanted;
        // The same page wrong twice: the estimate was off, so it gets what the layout showed.
        if (next.length === wrong && wrong === lastWrong) need = { head: Math.max(need.head, wanted.head), foot: Math.max(need.foot, wanted.foot) };
        next.push(need);
        left = { head: setter.fill("head", all.head, need.head).rest, foot: setter.fill("foot", all.foot, need.foot).rest };
        from += textHeight - need.head - need.foot;
        if (from >= end) from = end;
      }
      extraPages = wrong >= textPages ? Math.max(extraPages + 1, next.length - textPages) : 0;
      if (round > MAX_ROUNDS * 4) throw new Error("頭注・脚注をページに収められませんでした。注の割合か文字の大きさを変えてください。");
      lastWrong = wrong;
      sizes = next;
    }
  } finally {
    setter.dispose();
  }
}

function placeBands(viewport: HTMLElement, index: number, notes: Record<NoteBandKind, Notes>, size: Sizes, spec: NoteBandSpec): void {
  const box = viewport.querySelectorAll(PAGE)[index]?.querySelector<HTMLElement>("[data-vivliostyle-page-box]");
  if (box === null || box === undefined) return;
  for (const kind of KINDS) {
    if (notes[kind].length === 0) continue;
    const holder = document.createElement("div");
    holder.dataset.noteBand = kind;
    holder.style.cssText = `position: absolute; left: ${spec.margins.left}mm; width: ${spec.width}mm; height: ${size[kind]}px; ${kind === "head" ? `top: ${spec.margins.top}mm` : `bottom: ${spec.margins.bottom}mm`}; writing-mode: horizontal-tb;`;
    const band = document.createElement("div");
    band.className = `note-band note-band-${kind}`;
    band.style.cssText = `position: absolute; ${kind === "head" ? "top" : "bottom"}: 0; right: 0; ${spec.vertical ? "" : "left: 0; "}height: ${size[kind] - GAP}px;`;
    band.append(...notes[kind].map((note) => note.cloneNode(true)));
    const rule = document.createElement("div");
    rule.className = "note-band-rule";
    rule.style[kind === "head" ? "bottom" : "top"] = `${GAP / 2}px`;
    holder.append(band, rule);
    box.append(holder);
  }
}
