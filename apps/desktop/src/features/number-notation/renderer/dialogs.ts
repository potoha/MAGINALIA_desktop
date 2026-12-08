/**
 * Dialogs of the number notation commands (0.2.18). Minimal on purpose (the UI is refreshed once every feature
 * exists). Every dialog is a modal <dialog>; Escape closes it.
 */
import type { Candidate, CandidateOption } from "../shared/candidates";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(doc: Document, text: string, className = ""): HTMLButtonElement {
  const element = el(doc, "button", `notation-button ${className}`.trim(), text);
  element.type = "button";
  return element;
}

function shell(doc: Document, titleText: string): { dialog: HTMLDialogElement; body: HTMLDivElement; actions: HTMLDivElement } {
  const dialog = el(doc, "dialog", "notation-dialog");
  const id = `notation-title-${Math.random().toString(36).slice(2)}`;
  dialog.setAttribute("aria-labelledby", id);
  const title = el(doc, "h2", "notation-title", titleText);
  title.id = id;
  const body = el(doc, "div", "notation-body");
  const actions = el(doc, "div", "notation-actions");
  dialog.append(title, body, actions);
  return { dialog, body, actions };
}

function settle<T>(dialog: HTMLDialogElement, fallback: T): { finish: (value: T) => void; promise: Promise<T> } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  let settled = false;
  const finish = (value: T): void => {
    if (settled) return;
    settled = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    resolve(value);
  };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(fallback); });
  dialog.addEventListener("close", () => finish(fallback));
  return { finish, promise };
}

// ---------------------------------------------------------------- options

export interface ChoiceField {
  readonly kind: "choice";
  readonly key: string;
  readonly label: string;
  readonly choices: readonly { readonly value: string; readonly label: string }[];
  readonly value: string;
}
export interface NumberField {
  readonly kind: "number";
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
}
export type OptionField = ChoiceField | NumberField;

/** Resolves with the chosen values, or null when cancelled. */
export function openOptionsDialog(doc: Document, titleText: string, intro: string, fields: readonly OptionField[], startLabel = "始める"): Promise<Record<string, string | number> | null> {
  const { dialog, body, actions } = shell(doc, titleText);
  body.append(el(doc, "p", "notation-intro", intro));
  const values: Record<string, string | number> = {};
  for (const field of fields) {
    values[field.key] = field.value;
    const set = el(doc, "fieldset", "notation-field");
    set.append(el(doc, "legend", undefined, field.label));
    if (field.kind === "choice") {
      for (const choice of field.choices) {
        const label = el(doc, "label", "notation-choice");
        const input = el(doc, "input");
        input.type = "radio";
        input.name = `notation-${field.key}`;
        input.value = choice.value;
        input.checked = choice.value === field.value;
        input.dataset.key = field.key;
        input.addEventListener("change", () => { if (input.checked) values[field.key] = choice.value; });
        label.append(input, doc.createTextNode(choice.label));
        set.append(label);
      }
    } else {
      const input = el(doc, "input", "notation-number");
      input.type = "number";
      input.min = String(field.min);
      input.max = String(field.max);
      input.value = String(field.value);
      input.dataset.key = field.key;
      input.addEventListener("input", () => {
        const n = Number(input.value);
        if (Number.isInteger(n) && n >= field.min && n <= field.max) values[field.key] = n;
      });
      set.append(input);
    }
    body.append(set);
  }
  const start = button(doc, startLabel, "notation-primary notation-start");
  const cancel = button(doc, "やめる", "notation-cancel");
  actions.append(cancel, start);
  const { finish, promise } = settle<Record<string, string | number> | null>(dialog, null);
  start.addEventListener("click", () => finish({ ...values }));
  cancel.addEventListener("click", () => finish(null));
  doc.body.append(dialog);
  dialog.showModal();
  start.focus();
  return promise;
}

// ---------------------------------------------------------------- review

export type ReviewAnswer =
  | { readonly kind: "replace"; readonly option: CandidateOption }
  | { readonly kind: "keep" }
  | { readonly kind: "exclude"; readonly word: string }
  | { readonly kind: "bulk" }
  | { readonly kind: "stop" };

export interface ReviewStep {
  readonly candidate: Candidate;
  readonly index: number;
  readonly total: number;
  /** The current text around the place: before, the place itself, after. */
  readonly context: { readonly before: string; readonly target: string; readonly after: string };
}

export interface ReviewSummary { readonly replaced: number; readonly kept: number; readonly excluded: number; readonly stopped: boolean }

/** One dialog that stays open while the places are reviewed one by one. */
export class ReviewDialog {
  private readonly dialog: HTMLDialogElement;
  private readonly body: HTMLDivElement;
  private readonly actions: HTMLDivElement;
  private pending: ((answer: ReviewAnswer) => void) | null = null;

  public constructor(private readonly doc: Document, titleText: string, private readonly options: { readonly allowExclude: boolean; readonly allowBulk: boolean }) {
    ({ dialog: this.dialog, body: this.body, actions: this.actions } = shell(doc, titleText));
    this.dialog.classList.add("notation-review");
    this.dialog.addEventListener("cancel", (event) => { event.preventDefault(); this.answer({ kind: "stop" }); });
    doc.body.append(this.dialog);
    this.dialog.showModal();
  }

  private answer(value: ReviewAnswer): void {
    const pending = this.pending;
    this.pending = null;
    pending?.(value);
  }

  public ask(step: ReviewStep): Promise<ReviewAnswer> {
    const { doc, candidate } = { doc: this.doc, candidate: step.candidate };
    this.body.replaceChildren();
    this.actions.replaceChildren();
    const progress = el(doc, "p", "notation-progress", `${step.index + 1} / ${step.total} 件目`);
    progress.setAttribute("role", "status");
    const context = el(doc, "p", "notation-context");
    const mark = el(doc, "mark", "notation-target", step.context.target);
    context.append(doc.createTextNode(`…${step.context.before}`), mark, doc.createTextNode(`${step.context.after}…`));
    this.body.append(progress, context);
    if (candidate.note !== undefined) {
      const note = el(doc, "p", "notation-note", candidate.note);
      note.dataset.verdict = candidate.verdict;
      this.body.append(note);
    }
    const choices = el(doc, "div", "notation-choices");
    const optionButtons = candidate.options.map((option) => {
      const b = button(doc, `「${option.label ?? option.replacement}」にする`, "notation-replace");
      b.dataset.replacement = option.replacement;
      b.addEventListener("click", () => this.answer({ kind: "replace", option }));
      return b;
    });
    const keep = button(doc, "そのまま", "notation-keep");
    keep.addEventListener("click", () => this.answer({ kind: "keep" }));
    choices.append(...optionButtons, keep);
    this.body.append(choices);
    if (this.options.allowExclude) {
      const row = el(doc, "div", "notation-exclude");
      const input = el(doc, "input", "notation-exclude-word");
      input.type = "text";
      input.value = candidate.word ?? candidate.original;
      input.setAttribute("aria-label", "除外辞書に入れる語");
      const add = button(doc, "この語を除外辞書に入れて飛ばす", "notation-exclude-add");
      add.addEventListener("click", () => {
        const word = input.value.trim();
        if (word !== "" && word.includes(candidate.original)) this.answer({ kind: "exclude", word });
        else {
          input.setCustomValidity("いまの箇所を含む語にしてください。");
          input.reportValidity();
        }
      });
      input.addEventListener("input", () => input.setCustomValidity(""));
      row.append(input, add);
      this.body.append(row);
    }
    if (this.options.allowBulk) {
      const bulk = button(doc, "残りの確かな箇所をまとめて置き換える", "notation-bulk");
      bulk.title = "尋ねる箇所（熟語かもしれない・単位がないなど）はこのあと 1 件ずつ出ます。";
      bulk.addEventListener("click", () => this.answer({ kind: "bulk" }));
      this.actions.append(bulk);
    }
    const stop = button(doc, "やめる", "notation-cancel");
    stop.addEventListener("click", () => this.answer({ kind: "stop" }));
    this.actions.append(stop);
    (candidate.verdict === "ask" ? keep : optionButtons[0] ?? keep).focus();
    return new Promise((resolve) => { this.pending = resolve; });
  }

  /** Replace the content with the summary; resolves when closed. */
  public finish(summary: ReviewSummary, extra = ""): Promise<void> {
    const doc = this.doc;
    this.body.replaceChildren();
    this.actions.replaceChildren();
    const parts = [`置き換え ${summary.replaced} 件`, `そのまま ${summary.kept} 件`];
    if (summary.excluded > 0) parts.push(`辞書で除外 ${summary.excluded} 件`);
    const text = `${summary.stopped ? "途中でやめました" : "終わりました"}：${parts.join("、")}。${extra}`;
    const p = el(doc, "p", "notation-summary", text);
    p.setAttribute("role", "status");
    this.body.append(p);
    const close = button(doc, "閉じる", "notation-primary notation-close");
    this.actions.append(close);
    close.focus();
    return new Promise((resolve) => {
      const done = (): void => { if (this.dialog.open) this.dialog.close(); this.dialog.remove(); resolve(); };
      close.addEventListener("click", done);
      this.dialog.addEventListener("cancel", (event) => { event.preventDefault(); done(); }, { once: true });
    });
  }

  public close(): void {
    if (this.dialog.open) this.dialog.close();
    this.dialog.remove();
  }
}

// ---------------------------------------------------------------- era

/** Resolves with the chosen replacement, or null. */
export function openEraDialog(doc: Document, original: string, options: readonly { replacement: string; label: string }[], note?: string): Promise<string | null> {
  const { dialog, body, actions } = shell(doc, "和暦・西暦を換算");
  body.append(el(doc, "p", "notation-intro", `「${original}」をどう書き換えますか。`));
  if (note !== undefined) body.append(el(doc, "p", "notation-note", note));
  const list = el(doc, "div", "notation-choices notation-era-choices");
  const { finish, promise } = settle<string | null>(dialog, null);
  for (const option of options) {
    const b = button(doc, option.label, "notation-replace notation-era-option");
    b.dataset.replacement = option.replacement;
    b.addEventListener("click", () => finish(option.replacement));
    list.append(b);
  }
  body.append(list);
  const cancel = button(doc, "やめる", "notation-cancel");
  cancel.addEventListener("click", () => finish(null));
  actions.append(cancel);
  doc.body.append(dialog);
  dialog.showModal();
  (list.querySelector("button") ?? cancel).focus();
  return promise;
}

// ---------------------------------------------------------------- dictionary

export interface DictionaryDraft { readonly exclude: string; readonly ask: string }

export function openDictionaryDialog(doc: Document, draft: DictionaryDraft, builtin: { readonly exclude: readonly string[]; readonly ask: readonly string[] }): Promise<DictionaryDraft | null> {
  const { dialog, body, actions } = shell(doc, "数字の除外辞書");
  body.append(el(doc, "p", "notation-intro", "1 行に 1 語。「漢数字を算用数字にする」「漢数字の書き方を揃える」で使います。組み込みの語を外すときは「-一度」のように先頭に - を付けます。"));
  const area = (label: string, value: string, key: string, builtinWords: readonly string[]): HTMLTextAreaElement => {
    const wrap = el(doc, "label", "notation-area");
    wrap.append(el(doc, "span", undefined, label));
    const textarea = el(doc, "textarea", "notation-textarea");
    textarea.value = value;
    textarea.rows = 6;
    textarea.dataset.key = key;
    wrap.append(textarea);
    const details = el(doc, "details", "notation-builtin");
    details.append(el(doc, "summary", undefined, `組み込みの語（${builtinWords.length} 語）`), el(doc, "p", undefined, builtinWords.join("、")));
    body.append(wrap, details);
    return textarea;
  };
  const exclude = area("除外する語（飛ばす）", draft.exclude, "exclude", builtin.exclude);
  const ask = area("尋ねる語（どちらにも読める）", draft.ask, "ask", builtin.ask);
  const save = button(doc, "保存", "notation-primary notation-save");
  const cancel = button(doc, "やめる", "notation-cancel");
  actions.append(cancel, save);
  const { finish, promise } = settle<DictionaryDraft | null>(dialog, null);
  save.addEventListener("click", () => finish({ exclude: exclude.value, ask: ask.value }));
  cancel.addEventListener("click", () => finish(null));
  doc.body.append(dialog);
  dialog.showModal();
  exclude.focus();
  return promise;
}
