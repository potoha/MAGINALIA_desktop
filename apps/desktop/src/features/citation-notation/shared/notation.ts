/**
 * 表記の自動補完（#123 §4 / #121、CNT-01〜06）。Pure module: no Node, no DOM.
 *
 * 引用は原稿に QuoteRef（ID）として入っていて、出典の表記は文字で確定していない。
 * 書き出しのたびに、組み上がった本文（同期ブロックを展開し、退避を除いた後）を
 * 先頭から順に読み、出典ごとに表記を決め直す。
 *
 * - 初出：完全な形（著者『題』出版社、年、p.N）。
 * - 2 回目以降：著者年方式なら「著者 2020」、前掲方式なら「著者、前掲書」。
 *   同じ著者・同じ年の別の本は 2020a・2020b と出てきた順に分ける（著者年方式）。
 * - 前掲方式だけ、直前の引用と同じ出典なら「同上」（ページが同じならページも省く）。
 *   見出しをまたぐと「同上」にしない（章・節が変わったら出典を名前で示し直す）。
 *   著者年方式は「同上」を使わず、続けて引いても「著者 2020、p.N」で示す（PO 2026-12-08、D-CNT-06）。
 *
 * 章を並べ替えても、並べ替えた後の順で読み直すので、初出・前掲・同上が付け直される。
 * 原稿・本棚・参考文献の一覧は変えない。
 */

export type CitationNotation = "author-date" | "ibid" | "full";

export const CITATION_NOTATIONS: readonly CitationNotation[] = Object.freeze(["author-date", "ibid", "full"]);

/** 仮置きの既定（D-CNT-01、要 PO 確認）：#123 の例「著者名(YYYY)」に合わせて著者年方式。 */
export const DEFAULT_CITATION_NOTATION: CitationNotation = "author-date";

export const CITATION_NOTATION_LABELS: Readonly<Record<CitationNotation, string>> = Object.freeze({
  "author-date": "著者年方式（著者 2020。同上は使わない）",
  ibid: "前掲方式（著者、前掲書。続けては同上）",
  full: "毎回完全な形"
});

export function isCitationNotation(value: unknown): value is CitationNotation {
  return value === "author-date" || value === "ibid" || value === "full";
}

/**
 * One resolved quotation, in document order. Text fields are already cleaned and escaped for Markdown by the
 * caller; this module only arranges them.
 */
export interface CitationOccurrence {
  /** Identity of the Source; equal ids are the same work. */
  readonly sourceKey: string;
  readonly authors: readonly string[];
  readonly title: string;
  readonly publisher: string;
  /** The published date as stored (e.g. "2020-04" or "2020年"); the year is read from it. */
  readonly publishedDate: string;
  readonly pageLabel: string;
  /** Offset in the composed text; used only to tell whether a heading lies between two quotations. */
  readonly offset: number;
}

export interface CitationNotationOptions {
  readonly notation: CitationNotation;
  /** Offsets (in the same text) where a Markdown heading line starts. */
  readonly headingOffsets?: readonly number[];
}

export type CitationForm = "full" | "short" | "ibid";

export interface PlannedCitation {
  readonly form: CitationForm;
  /** The provenance cue, including the surrounding （ ）, or "" when there is nothing to show. */
  readonly text: string;
}

/** The first four-digit year in a stored date, or "". */
export function yearOf(publishedDate: string): string {
  const match = /(\d{4})/u.exec(publishedDate.normalize("NFKC"));
  return match === null ? "" : match[1]!;
}

function page(pageLabel: string): string {
  return pageLabel.length > 0 ? `p.${pageLabel}` : "";
}

function wrap(parts: readonly string[], joiner = "、"): string {
  const body = parts.filter((part) => part.length > 0).join(joiner);
  return body.length === 0 ? "" : `（${body}）`;
}

/** 完全な形：著者『題』出版社、年、p.N。無い項目は飛ばす。 */
export function fullCitation(item: CitationOccurrence): string {
  let head = item.authors.join("、");
  if (item.title.length > 0) head += `『${item.title}』`;
  head += item.publisher;
  const year = yearOf(item.publishedDate);
  return wrap([head, year.length > 0 ? `${year}年` : "", page(item.pageLabel)]);
}

/** 著者の短い名前：一人目の著者。いなければ『題』。 */
function shortName(item: CitationOccurrence): string {
  const first = item.authors[0] ?? "";
  if (first.length > 0) return item.authors.length > 1 ? `${first}ほか` : first;
  return item.title.length > 0 ? `『${item.title}』` : "";
}

function shortAuthorDate(item: CitationOccurrence, yearLabel: string): string {
  const name = shortName(item);
  if (yearLabel.length === 0) {
    // No year: fall back to name + 『題』 so the work stays identifiable.
    const head = item.authors.length > 0 && item.title.length > 0 ? `${shortName(item)}『${item.title}』` : name;
    return wrap([head, page(item.pageLabel)]);
  }
  return wrap([name.length > 0 ? `${name} ${yearLabel}` : yearLabel, page(item.pageLabel)]);
}

function shortIbid(item: CitationOccurrence): string {
  const name = shortName(item);
  if (item.authors.length > 0) return wrap([name, "前掲書", page(item.pageLabel)]);
  return wrap([name, "前掲", page(item.pageLabel)]);
}

function headingBetween(headings: readonly number[], from: number, to: number): boolean {
  return headings.some((offset) => offset > from && offset < to);
}

/**
 * 著者年方式の年の札（2020a・2020b）。同じ「短い名前＋年」になる別の出典が 2 つ以上あるときだけ、
 * 出てきた順に a・b… を付ける。
 */
function yearLabels(items: readonly CitationOccurrence[]): ReadonlyMap<string, string> {
  const firstBySource = new Map<string, CitationOccurrence>();
  for (const item of items) if (!firstBySource.has(item.sourceKey)) firstBySource.set(item.sourceKey, item);
  const groups = new Map<string, string[]>();
  for (const [key, item] of firstBySource) {
    const year = yearOf(item.publishedDate);
    if (year.length === 0) continue;
    const group = `${shortName(item)}\u0000${year}`;
    const list = groups.get(group) ?? [];
    list.push(key);
    groups.set(group, list);
  }
  const labels = new Map<string, string>();
  for (const [key, item] of firstBySource) {
    const year = yearOf(item.publishedDate);
    if (year.length === 0) { labels.set(key, ""); continue; }
    const list = groups.get(`${shortName(item)}\u0000${year}`) ?? [key];
    const index = list.indexOf(key);
    labels.set(key, list.length > 1 && index >= 0 && index < 26 ? `${year}${String.fromCharCode(97 + index)}` : year);
  }
  return labels;
}

/**
 * Decide the provenance cue of every quotation, in the order given (document order). The result has the same
 * length and order as the input.
 */
export function planCitationNotations(
  items: readonly CitationOccurrence[],
  options: CitationNotationOptions
): readonly PlannedCitation[] {
  const notation = isCitationNotation(options.notation) ? options.notation : DEFAULT_CITATION_NOTATION;
  if (notation === "full") {
    return Object.freeze(items.map((item) => Object.freeze({ form: "full" as const, text: fullCitation(item) })));
  }
  const headings = [...(options.headingOffsets ?? [])].sort((a, b) => a - b);
  const labels = yearLabels(items);
  const seen = new Set<string>();
  const planned: PlannedCitation[] = [];
  let previous: CitationOccurrence | null = null;
  for (const item of items) {
    let result: PlannedCitation;
    if (!seen.has(item.sourceKey)) {
      result = { form: "full", text: fullCitation(item) };
    } else if (notation === "ibid"
      && previous !== null
      && previous.sourceKey === item.sourceKey
      && !headingBetween(headings, previous.offset, item.offset)) {
      const samePage = previous.pageLabel === item.pageLabel;
      result = { form: "ibid", text: wrap(["同上", samePage ? "" : page(item.pageLabel)]) };
    } else {
      result = {
        form: "short",
        text: notation === "author-date" ? shortAuthorDate(item, labels.get(item.sourceKey) ?? "") : shortIbid(item)
      };
    }
    seen.add(item.sourceKey);
    previous = item;
    planned.push(Object.freeze(result));
  }
  return Object.freeze(planned);
}
