/**
 * Composition root of the number notation commands (0.2.18). The renderer entry calls it once.
 *
 * Bulk commands (漢数字⇔算用数字, 漢数字の書き方, 半角・全角) plan every place first, then go through them one by
 * one in a review dialog: each answer is applied at once as its own edit (so Undo steps back one place), and
 * later places are shifted by the length difference. A place whose text changed is never written.
 * 和暦・西暦 converts only the place at the cursor (PO 2026-12-08: from the context menu, never in bulk).
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import { NUMBER_NOTATION_CATEGORY, NUMBER_NOTATION_COMMANDS, NUMBER_NOTATION_MENU } from "../manifest";
import {
  DEFAULT_WIDTH_N, planArabicToKanji, planKanjiToArabic, planUnifyKanji, planWidth,
  type Candidate, type NotationPlan, type TextRange, type WidthMode
} from "../shared/candidates";
import { BUILTIN_ASK, BUILTIN_EXCLUDE, effectiveDictionary, parseDictionaryLines, restoreUserDictionary, type UserDictionary } from "../shared/dictionary";
import { findEraConversion } from "../shared/era";
import { openDictionaryDialog, openEraDialog, openOptionsDialog, ReviewDialog, type ReviewSummary } from "./dialogs";
import "./number-notation.css";

export interface NotationWritingPort {
  getDocumentState(): { readonly documentId: string; readonly revision: number; readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent?(target: CapturedInsertionTarget | null): boolean;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  revealRange(range: WritingTextRange): boolean;
  focus?(): void;
}

export interface NotationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RegisterNumberNotationDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: NotationWritingPort;
  /** Defaults to window.localStorage; the dictionary and the last options stay on this PC. */
  readonly storage?: NotationStorage;
}

export const DICTIONARY_STORAGE_KEY = "maginalia.numberNotation.dictionary.v1";
export const OPTIONS_STORAGE_KEY = "maginalia.numberNotation.options.v1";
const STALE = "原稿が変わったため、ここで止めました。もう一度実行してください。";
const CONTEXT = 14;

function readJson(storage: NotationStorage | undefined, key: string): unknown {
  try { return JSON.parse(storage?.getItem(key) ?? "null"); } catch { return null; }
}
function writeJson(storage: NotationStorage | undefined, key: string, value: unknown): void {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* storage full or unavailable: keep going */ }
}

export function registerNumberNotation(deps: RegisterNumberNotationDeps): () => void {
  const storage: NotationStorage | undefined = deps.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  const loadDictionary = (): UserDictionary => restoreUserDictionary(readJson(storage, DICTIONARY_STORAGE_KEY));
  const saveDictionary = (dictionary: UserDictionary): void => writeJson(storage, DICTIONARY_STORAGE_KEY, dictionary);
  const loadOptions = (): Record<string, string | number> => {
    const value = readJson(storage, OPTIONS_STORAGE_KEY);
    return typeof value === "object" && value !== null ? value as Record<string, string | number> : {};
  };
  const saveOptions = (scope: string, values: Record<string, string | number>): void => {
    const all = loadOptions();
    for (const [key, value] of Object.entries(values)) all[`${scope}.${key}`] = value;
    writeJson(storage, OPTIONS_STORAGE_KEY, all);
  };
  const remembered = <T extends string | number>(scope: string, key: string, fallback: T, valid: (value: unknown) => boolean): T => {
    const value = loadOptions()[`${scope}.${key}`];
    return valid(value) ? value as T : fallback;
  };

  /** The selection when there is one, so a command can be limited to part of the manuscript. */
  const selectionRange = (): TextRange | undefined => {
    const target = deps.writing.captureInsertionTarget();
    return target !== null && target.range.end > target.range.start ? target.range : undefined;
  };

  const review = async (title: string, plan: NotationPlan, settings: { allowExclude: boolean; allowBulk: boolean }): Promise<void> => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
    const initial = deps.writing.getDocumentState();
    if (initial === null) return;
    if (plan.candidates.length === 0) {
      const dialog = new ReviewDialog(deps.document, title, settings);
      await dialog.finish({ replaced: 0, kept: 0, excluded: plan.excluded, stopped: false }, "書き換える箇所は見つかりませんでした。");
      deps.writing.focus?.();
      return;
    }
    const dialog = new ReviewDialog(deps.document, title, settings);
    let shift = 0;
    let replaced = 0;
    let kept = 0;
    let excluded = plan.excluded;
    let stopped = false;
    let bulk = false;
    const skippedWords: string[] = [];
    const current = (candidate: Candidate): { start: number; end: number; text: string; revision: number } => {
      const state = deps.writing.getDocumentState();
      if (state === null || state.documentId !== initial.documentId) throw new Error(STALE);
      const start = candidate.start + shift;
      const end = candidate.end + shift;
      if (state.currentText.slice(start, end) !== candidate.original) throw new Error(STALE);
      return { start, end, text: state.currentText, revision: state.revision };
    };
    const apply = (candidate: Candidate, replacement: string): void => {
      const at = current(candidate);
      const result = deps.writing.applyCommandEdit(
        { documentId: initial.documentId, revision: at.revision, range: { start: at.start, end: at.end }, replacement } as WritingSourceEditTarget,
        { start: at.start, end: at.start + replacement.length }
      );
      if (result.kind !== "applied") throw new Error(result.code === "stale-target" ? STALE : result.message);
      shift += replacement.length - candidate.original.length;
      replaced += 1;
    };
    /** A word just added to the exclusion dictionary also skips its later occurrences. */
    const coveredBySkippedWord = (text: string, start: number, end: number): boolean => skippedWords.some((word) => {
      const from = Math.max(0, start - word.length + 1);
      const window = text.slice(from, end + word.length - 1);
      for (let index = window.indexOf(word); index >= 0; index = window.indexOf(word, index + 1)) {
        if (from + index < end && from + index + word.length > start) return true;
      }
      return false;
    });
    try {
      const total = plan.candidates.length;
      for (let index = 0; index < total; index += 1) {
        const candidate = plan.candidates[index]!;
        const at = current(candidate);
        if (coveredBySkippedWord(at.text, at.start, at.end)) { excluded += 1; continue; }
        if (bulk && candidate.verdict === "replace") { apply(candidate, candidate.options[0]!.replacement); continue; }
        deps.writing.revealRange({ start: at.start, end: at.end });
        const answer = await dialog.ask({
          candidate, index, total,
          context: { before: at.text.slice(Math.max(0, at.start - CONTEXT), at.start).replace(/\s+/gu, " "), target: candidate.original, after: at.text.slice(at.end, at.end + CONTEXT).replace(/\s+/gu, " ") }
        });
        if (answer.kind === "stop") { stopped = true; break; }
        if (answer.kind === "keep") { kept += 1; continue; }
        if (answer.kind === "replace") { apply(candidate, answer.option.replacement); continue; }
        if (answer.kind === "exclude") {
          const dictionary = loadDictionary();
          if (!dictionary.exclude.includes(answer.word)) saveDictionary({ ...dictionary, exclude: [...dictionary.exclude, answer.word] });
          skippedWords.push(answer.word);
          excluded += 1;
          continue;
        }
        // bulk: this place too when it is a sure one; ask-places still come one by one.
        bulk = true;
        if (candidate.verdict === "replace") apply(candidate, candidate.options[0]!.replacement);
        else index -= 1;
      }
    } catch (error) {
      dialog.close();
      deps.writing.focus?.();
      throw error;
    }
    const summary: ReviewSummary = { replaced, kept, excluded, stopped };
    await dialog.finish(summary, replaced > 0 ? "元に戻す（Ctrl+Z）で 1 件ずつ戻せます。" : "");
    deps.writing.focus?.();
  };

  const kanjiToArabic = async (): Promise<void> => {
    const state = deps.writing.getDocumentState();
    if (state === null) return;
    const range = selectionRange();
    const keep = remembered("kanjiToArabic", "large", "keep", (v) => v === "keep" || v === "expand");
    const values = await openOptionsDialog(deps.document, "漢数字を算用数字にする", `${range === undefined ? "原稿全体" : "選んだ範囲"}の漢数字を 1 件ずつ確かめます。熟語（一般・統一など）は除外辞書で飛ばします。`, [
      { kind: "choice", key: "large", label: "万・億の書き方", value: keep, choices: [{ value: "keep", label: "残す（2万5000）" }, { value: "expand", label: "すべて数字（25000）" }] }
    ]);
    if (values === null) { deps.writing.focus?.(); return; }
    saveOptions("kanjiToArabic", values);
    const fresh = deps.writing.getDocumentState();
    if (fresh === null) return;
    const plan = planKanjiToArabic(fresh.currentText, { keepLargeUnits: values.large === "keep", ...(range === undefined ? {} : { range }), dictionary: effectiveDictionary(loadDictionary()) });
    await review("漢数字を算用数字にする", plan, { allowExclude: true, allowBulk: false });
  };

  const styleChoices = [{ value: "positional", label: "位取り（一九四五・二九八〇）" }, { value: "named", label: "命数（千九百四十五・二千九百八十）" }] as const;
  const isStyle = (v: unknown): boolean => v === "positional" || v === "named";

  const arabicToKanji = async (): Promise<void> => {
    if (deps.writing.getDocumentState() === null) return;
    const range = selectionRange();
    const values = await openOptionsDialog(deps.document, "算用数字を漢数字にする", `${range === undefined ? "原稿全体" : "選んだ範囲"}の算用数字を 1 件ずつ確かめます。`, [
      { kind: "choice", key: "style", label: "漢数字の書き方", value: remembered("arabicToKanji", "style", "positional", isStyle), choices: styleChoices }
    ]);
    if (values === null) { deps.writing.focus?.(); return; }
    saveOptions("arabicToKanji", values);
    const fresh = deps.writing.getDocumentState();
    if (fresh === null) return;
    const plan = planArabicToKanji(fresh.currentText, { style: values.style as "positional" | "named", ...(range === undefined ? {} : { range }) });
    await review("算用数字を漢数字にする", plan, { allowExclude: false, allowBulk: false });
  };

  const unifyKanji = async (): Promise<void> => {
    if (deps.writing.getDocumentState() === null) return;
    const range = selectionRange();
    const values = await openOptionsDialog(deps.document, "漢数字の書き方を揃える", `${range === undefined ? "原稿全体" : "選んだ範囲"}の漢数字を、どちらかの書き方に揃えます。`, [
      { kind: "choice", key: "style", label: "揃える書き方", value: remembered("unifyKanji", "style", "positional", isStyle), choices: styleChoices }
    ]);
    if (values === null) { deps.writing.focus?.(); return; }
    saveOptions("unifyKanji", values);
    const fresh = deps.writing.getDocumentState();
    if (fresh === null) return;
    const plan = planUnifyKanji(fresh.currentText, { style: values.style as "positional" | "named", ...(range === undefined ? {} : { range }), dictionary: effectiveDictionary(loadDictionary()) });
    await review("漢数字の書き方を揃える", plan, { allowExclude: true, allowBulk: true });
  };

  const unifyWidth = async (): Promise<void> => {
    if (deps.writing.getDocumentState() === null) return;
    const range = selectionRange();
    const isMode = (v: unknown): boolean => v === "half" || v === "half-up-to-n" || v === "full-up-to-n" || v === "full";
    const values = await openOptionsDialog(deps.document, "英数字の半角・全角を揃える", `${range === undefined ? "原稿全体" : "選んだ範囲"}の英字・数字の幅を揃えます。n は字数（COVID-19 は 7 字と数えます）。`, [
      {
        kind: "choice", key: "mode", label: "揃え方", value: remembered("unifyWidth", "mode", "full-up-to-n", isMode), choices: [
          { value: "half", label: "すべて半角" },
          { value: "half-up-to-n", label: "n 字まで半角（それより長いものは全角）" },
          { value: "full-up-to-n", label: "n 字まで全角（それより長いものは半角）" },
          { value: "full", label: "すべて全角" }
        ]
      },
      { kind: "number", key: "n", label: "n（字数）", value: remembered("unifyWidth", "n", DEFAULT_WIDTH_N, (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 20), min: 1, max: 20 },
      { kind: "choice", key: "scope", label: "対象", value: remembered("unifyWidth", "scope", "letters-and-digits", (v) => v === "letters-and-digits" || v === "letters"), choices: [{ value: "letters-and-digits", label: "英字と数字" }, { value: "letters", label: "英字を含む語だけ" }] }
    ]);
    if (values === null) { deps.writing.focus?.(); return; }
    saveOptions("unifyWidth", values);
    const fresh = deps.writing.getDocumentState();
    if (fresh === null) return;
    const plan = planWidth(fresh.currentText, { mode: values.mode as WidthMode, n: Number(values.n), scope: values.scope as "letters-and-digits" | "letters", ...(range === undefined ? {} : { range }) });
    await review("英数字の半角・全角を揃える", plan, { allowExclude: false, allowBulk: true });
  };

  const convertEra = async (): Promise<void> => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const found = findEraConversion(state.currentText, target.range);
    if (found === null) throw new Error("カーソルの位置に和暦・西暦の年が見つかりません。「昭和20年」や「1945年」の上で右クリックしてください。");
    const replacement = await openEraDialog(deps.document, found.original, found.options, found.note);
    deps.writing.focus?.();
    if (replacement === null) return;
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
    if (deps.writing.isInsertionTargetCurrent !== undefined && !deps.writing.isInsertionTargetCurrent(target)) throw new Error(STALE);
    const result = deps.writing.applyCommandEdit(
      { ...target, range: { start: found.start, end: found.end }, replacement },
      { start: found.start, end: found.start + replacement.length }
    );
    if (result.kind !== "applied") throw new Error(result.code === "stale-target" ? STALE : result.message);
  };

  const editDictionary = async (): Promise<void> => {
    const current = loadDictionary();
    const draft = await openDictionaryDialog(deps.document, { exclude: current.exclude.join("\n"), ask: current.ask.join("\n") }, { exclude: BUILTIN_EXCLUDE, ask: BUILTIN_ASK });
    deps.writing.focus?.();
    if (draft === null) return;
    saveDictionary({ exclude: parseDictionaryLines(draft.exclude), ask: parseDictionaryLines(draft.ask) });
  };

  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.notation.kanjiToArabic": kanjiToArabic,
    "maginalia.notation.arabicToKanji": arabicToKanji,
    "maginalia.notation.unifyKanji": unifyKanji,
    "maginalia.notation.unifyWidth": unifyWidth,
    "maginalia.notation.convertEra": convertEra,
    "maginalia.notation.editDictionary": editDictionary
  };
  const disposers: (() => void)[] = [];
  for (const command of NUMBER_NOTATION_COMMANDS) {
    disposers.push(deps.commandRegistry.register({
      id: command.id, title: command.title, description: command.description,
      category: NUMBER_NOTATION_CATEGORY, keywords: command.keywords, ...("when" in command ? { when: command.when } : {})
    }, () => handlers[command.id]!()));
  }
  for (const entry of NUMBER_NOTATION_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
