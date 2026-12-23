/**
 * 「引用の一部を挿入」dialog (0.2.7, #126, QIN-05). Deliberately minimal: the quotation is shown in a
 * read-only text area, the writer selects a span (mouse or Shift+arrows) and adds it; several spans may
 * be added. 前略／後略 are suggested from the first and last span and can be changed. The full insertion UI
 * is 0.2.8 (#160). The dialog never edits the quotation and never writes the text into the manuscript.
 */
import { createQuoteExcerpt, type QuoteRefDisplay, type QuoteRefExcerpt } from "@maginalia/writing-core";
import { previewExcerptText } from "../shared/plan";

export interface PartDialogQuotation {
  readonly annotationId: string;
  readonly quote: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly page?: number;
}

/** 0.2.15: re-cut a quotation already in the manuscript (the same dialog, prefilled). */
export interface PartDialogOptions {
  readonly heading?: string;
  readonly confirmLabel?: string;
  readonly initialRanges?: readonly (readonly [number, number])[];
  readonly initialLead?: boolean;
  readonly initialTail?: boolean;
  readonly initialDisplay?: QuoteRefDisplay;
  /** Show「全文に戻す」, which resolves with the whole quotation (excerpt undefined). */
  readonly allowWhole?: boolean;
  /** A line shown above the quotation, e.g. why the earlier ranges could not be kept. */
  readonly note?: string;
}

export interface PartDialogResult {
  readonly display: QuoteRefDisplay;
  readonly excerpt: QuoteRefExcerpt | undefined;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Open the dialog; resolves with the chosen shape, or null when cancelled. */
export function openPartDialog(doc: Document, quotation: PartDialogQuotation, dialogOptions: PartDialogOptions = {}): Promise<PartDialogResult | null> {
  const dialog = el(doc, "dialog", "quote-part-dialog");
  dialog.setAttribute("aria-labelledby", "quote-part-title");
  const title = el(doc, "h2", "quote-part-title", dialogOptions.heading ?? "引用の一部を挿入");
  title.id = "quote-part-title";
  const meta = el(doc, "p", "quote-part-meta", [quotation.authors.join("、"), `『${quotation.title}』`, quotation.page === undefined ? "" : `p.${quotation.page}`].filter(Boolean).join("、"));
  const help = el(doc, "p", "quote-part-help", "引用文の中を選んで「選んだ範囲を加える」を押します。いくつでも加えられ、範囲の間には（中略）が入ります。");
  const sourceLabel = el(doc, "label", "quote-part-label", "引用文（編集はできません）");
  const source = el(doc, "textarea", "quote-part-source");
  source.id = "quote-part-source";
  source.readOnly = true;
  source.value = quotation.quote;
  source.rows = Math.min(10, Math.max(3, Math.ceil(quotation.quote.length / 40)));
  sourceLabel.htmlFor = source.id;
  const add = el(doc, "button", "quote-part-button quote-part-add", "選んだ範囲を加える");
  add.type = "button";
  const list = el(doc, "ol", "quote-part-ranges");
  list.setAttribute("aria-label", "加えた範囲");
  const options = el(doc, "div", "quote-part-options");
  const lead = el(doc, "input"); lead.type = "checkbox"; lead.id = "quote-part-lead";
  const leadLabel = el(doc, "label", undefined, "（前略）を付ける"); leadLabel.htmlFor = lead.id;
  const tail = el(doc, "input"); tail.type = "checkbox"; tail.id = "quote-part-tail";
  const tailLabel = el(doc, "label", undefined, "（後略）を付ける"); tailLabel.htmlFor = tail.id;
  const display = el(doc, "select", "quote-part-display");
  display.setAttribute("aria-label", "挿入の形");
  for (const [value, label] of [["block", "段落として挿入"], ["inline", "文中に挿入"]] as const) {
    const option = el(doc, "option", undefined, label); option.value = value; display.append(option);
  }
  options.append(lead, leadLabel, tail, tailLabel, display);
  const previewLabel = el(doc, "p", "quote-part-label", "挿入される引用");
  const preview = el(doc, "p", "quote-part-preview");
  preview.setAttribute("aria-live", "polite");
  const error = el(doc, "p", "quote-part-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const actions = el(doc, "div", "quote-part-actions");
  const insert = el(doc, "button", "quote-part-button quote-part-insert", dialogOptions.confirmLabel ?? "挿入");
  insert.type = "button";
  const cancel = el(doc, "button", "quote-part-button", "キャンセル");
  cancel.type = "button";
  const whole = el(doc, "button", "quote-part-button quote-part-whole", "全文に戻す");
  whole.type = "button";
  actions.append(insert, ...(dialogOptions.allowWhole === true ? [whole] : []), cancel);
  const note = el(doc, "p", "quote-part-note", dialogOptions.note ?? "");
  note.hidden = dialogOptions.note === undefined;
  dialog.append(title, meta, note, help, sourceLabel, source, add, list, options, previewLabel, preview, error, actions);

  const ranges: [number, number][] = (dialogOptions.initialRanges ?? []).map(([start, end]) => [start, end]);
  if (dialogOptions.initialDisplay !== undefined) display.value = dialogOptions.initialDisplay;
  const prefilled = ranges.length > 0;
  if (prefilled) { lead.checked = dialogOptions.initialLead === true; tail.checked = dialogOptions.initialTail === true; }
  let touchedLead = prefilled;
  let touchedTail = prefilled;
  const excerpt = (): QuoteRefExcerpt | null => createQuoteExcerpt(quotation.quote, ranges, { lead: lead.checked, tail: tail.checked });
  const refresh = (): void => {
    list.replaceChildren();
    const current = excerpt();
    for (const range of current?.ranges ?? []) {
      const item = el(doc, "li", "quote-part-range");
      item.append(el(doc, "span", "quote-part-range-text", `「${quotation.quote.slice(range[0], range[1])}」`));
      const remove = el(doc, "button", "quote-part-button quote-part-remove", "外す");
      remove.type = "button";
      remove.setAttribute("aria-label", `範囲「${quotation.quote.slice(range[0], range[1]).slice(0, 20)}」を外す`);
      remove.addEventListener("click", () => {
        for (let index = ranges.length - 1; index >= 0; index -= 1) {
          if (ranges[index]![0] >= range[0] && ranges[index]![1] <= range[1]) ranges.splice(index, 1);
        }
        suggest(); refresh(); source.focus();
      });
      item.append(remove);
      list.append(item);
    }
    const shape = current === null ? undefined : current;
    preview.textContent = previewExcerptText(quotation.quote, { quoteId: quotation.annotationId, mode: "normal", ...(shape === undefined ? {} : { excerpt: shape }) });
  };
  const suggest = (): void => {
    const current = createQuoteExcerpt(quotation.quote, ranges, { lead: false, tail: false });
    if (current === null) return;
    if (!touchedLead) lead.checked = current.ranges[0]![0] > 0;
    if (!touchedTail) tail.checked = current.ranges[current.ranges.length - 1]![1] < quotation.quote.length;
  };
  add.addEventListener("click", () => {
    const start = Math.min(source.selectionStart, source.selectionEnd);
    const end = Math.max(source.selectionStart, source.selectionEnd);
    if (end <= start) {
      error.textContent = "引用文の中で範囲を選んでから押してください。";
      error.hidden = false;
      source.focus();
      return;
    }
    error.hidden = true;
    ranges.push([start, end]);
    suggest(); refresh();
    source.focus();
    source.setSelectionRange(end, end);
  });
  lead.addEventListener("change", () => { touchedLead = true; refresh(); });
  tail.addEventListener("change", () => { touchedTail = true; refresh(); });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: PartDialogResult | null): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    insert.addEventListener("click", () => {
      const chosen = excerpt();
      if (ranges.length === 0) {
        error.textContent = "範囲が一つもありません。引用文の中を選んで「選んだ範囲を加える」を押してください。";
        error.hidden = false;
        return;
      }
      finish({ display: display.value === "inline" ? "inline" : "block", excerpt: chosen ?? undefined });
    });
    whole.addEventListener("click", () => finish({ display: display.value === "inline" ? "inline" : "block", excerpt: undefined }));
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); insert.click(); }
    });
    doc.body.append(dialog);
    refresh();
    dialog.showModal();
    source.focus();
  });
}
