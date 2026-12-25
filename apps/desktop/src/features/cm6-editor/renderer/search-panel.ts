/**
 * The search and replace panel of the editor (EDT-17). It replaces the look of CodeMirror's own panel only: the search
 * itself, the replacing and the keys are CodeMirror's functions, called in the same places as its panel calls them.
 * The number of matches is counted here, for display, and never changes what is found.
 */
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, selectMatches, setSearchQuery } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from "@codemirror/view";
import { COUNT_LIMIT, countMatches, statusOf, type Matches } from "./search-count";

/** The count waits until the typing stops, so a long manuscript is not read through at every key. */
const COUNT_DELAY_MS = 150;
const SVG = "http://www.w3.org/2000/svg";
const ARROWS = { up: "M10 16V4.5M5 9.5l5-5 5 5", down: "M10 4v11.5M5 10.5l5 5 5-5", close: "M5 5l10 10M15 5 5 15" } as const;

/** What CodeMirror reads aloud while searching. */
export const searchPhrases: Extension = EditorState.phrases.of({
  "current match": "見つかった所",
  "on line": "行",
  "replaced match on line $": "$ 行目を置き換えました",
  "replaced $ matches": "$ 件を置き換えました"
});

export function createSearchPanel(view: EditorView): Panel {
  const doc = view.dom.ownerDocument;
  let query = getSearchQuery(view.state);
  let matches: Matches = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function box(className: string, ...children: Node[]): HTMLElement {
    const made = doc.createElement("div");
    made.className = className;
    made.append(...children);
    return made;
  }
  function field(name: string, label: string, value: string): HTMLInputElement {
    const made = doc.createElement("input");
    made.name = name;
    made.value = value;
    made.placeholder = label;
    made.setAttribute("aria-label", label);
    made.addEventListener("change", commit);
    made.addEventListener("keyup", commit);
    return made;
  }
  function button(name: string, title: string, press: () => void, content: Node | string): HTMLButtonElement {
    const made = doc.createElement("button");
    made.type = "button";
    made.name = name;
    made.title = title;
    made.append(content);
    if (typeof content !== "string") {
      made.className = "mg-search-icon";
      made.setAttribute("aria-label", title);
    }
    made.addEventListener("click", press);
    return made;
  }
  function icon(path: string): Element {
    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const line = doc.createElementNS(SVG, "path");
    line.setAttribute("d", path);
    svg.append(line);
    return svg;
  }
  /** A check box drawn as a button that stays pressed. */
  function option(name: string, title: string, sign: string, checked: boolean): { readonly label: HTMLElement; readonly input: HTMLInputElement } {
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.name = name;
    input.checked = checked;
    input.setAttribute("aria-label", title);
    input.addEventListener("change", commit);
    const shown = doc.createElement("span");
    shown.textContent = sign;
    shown.setAttribute("aria-hidden", "true");
    const label = doc.createElement("label");
    label.className = "mg-search-icon";
    label.title = title;
    label.append(input, shown);
    return { label, input };
  }

  const searchField = field("search", "本文内を検索", query.search);
  searchField.setAttribute("main-field", "true");
  const replaceField = field("replace", "置き換える文字", query.replace);
  const caseBox = option("case", "大文字と小文字を区別する", "Aa", query.caseSensitive);
  const wordBox = option("word", "単語ごとに探す（英単語向け）", "ab", query.wholeWord);
  const regexpBox = option("re", "正規表現で探す", ".*", query.regexp);
  const status = doc.createElement("span");
  status.className = "mg-search-status";
  status.setAttribute("role", "status");

  const panel = box("cm-search mg-search",
    box("mg-search-field", searchField, status),
    box("mg-search-tools",
      // 次へ stands first: it is where Tab goes from the field, as in CodeMirror's panel.
      button("next", "次へ（Enter）", () => findNext(view), icon(ARROWS.down)),
      button("prev", "前へ（Shift+Enter）", () => findPrevious(view), icon(ARROWS.up)),
      box("mg-search-options", caseBox.label, wordBox.label, regexpBox.label),
      button("select", "見つかった所をすべて選ぶ", () => selectMatches(view), "すべて選ぶ")),
    ...(view.state.readOnly ? [] : [
      box("mg-search-field", replaceField),
      box("mg-search-tools",
        button("replace", "いま選んでいる所を置き換えて次へ（置き換える欄で Enter）", () => replaceNext(view), "置換"),
        button("replaceAll", "見つかった所をすべて置き換える", () => replaceAll(view), "すべて置換"))
    ]),
    button("close", "検索を閉じる（Esc）", () => closeSearchPanel(view), icon(ARROWS.close)));
  panel.setAttribute("role", "search");
  panel.setAttribute("aria-label", "本文内の検索と置換");
  panel.addEventListener("keydown", keydown);

  function commit(): void {
    const next = new SearchQuery({
      search: searchField.value,
      caseSensitive: caseBox.input.checked,
      regexp: regexpBox.input.checked,
      wholeWord: wordBox.input.checked,
      replace: replaceField.value
    });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
  }
  // keyCode, not key: while the IME is converting, Enter arrives as 229 and must not search.
  function keydown(event: KeyboardEvent): void {
    if (runScopeHandlers(view, event, "search-panel")) event.preventDefault();
    else if (event.keyCode === 13 && event.target === searchField) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.keyCode === 13 && event.target === replaceField) {
      event.preventDefault();
      replaceNext(view);
    }
  }
  function show(): void {
    const { text, problem } = statusOf(query, matches, view.state.selection.main);
    status.textContent = text;
    status.toggleAttribute("data-problem", problem);
  }
  function count(): void {
    timer = undefined;
    matches = countMatches(query, view.state, COUNT_LIMIT);
    show();
  }
  function countSoon(): void {
    clearTimeout(timer);
    timer = setTimeout(count, COUNT_DELAY_MS);
  }

  return {
    dom: box("mg-search-panel", panel),
    top: true,
    mount() { searchField.select(); count(); },
    update(update: ViewUpdate) {
      let asked = false;
      for (const effect of update.transactions.flatMap((tr) => tr.effects)) {
        if (!effect.is(setSearchQuery)) continue;
        asked = true;
        if (effect.value.eq(query)) continue;
        query = effect.value;
        searchField.value = query.search;
        replaceField.value = query.replace;
        caseBox.input.checked = query.caseSensitive;
        regexpBox.input.checked = query.regexp;
        wordBox.input.checked = query.wholeWord;
      }
      if (asked || update.docChanged) countSoon();
      else if (update.selectionSet && timer === undefined) show();
      if (update.transactions.some((tr) => tr.isUserEvent("input.replace.all"))) {
        let replaced = 0;
        update.changes.iterChanges(() => { replaced += 1; }, true);
        clearTimeout(timer);
        timer = undefined;
        matches = countMatches(query, update.state, COUNT_LIMIT);
        status.textContent = `${replaced} 件を置換`;
        status.removeAttribute("data-problem");
      }
    },
    destroy() { clearTimeout(timer); }
  };
}
