/** 「すべての機能」: every function by group, with a box to narrow them. Made when it is opened. */
import type { ExoProtocol } from "@maginalia/exo-protocol";
import { functionGroups, wordsForCommand } from "@maginalia/toolkit";
import { button, el, redraw } from "./dom";

export interface FunctionsPage { readonly element: HTMLElement; update(): void; focus(): void }

/** Titles that contain the query, and what core's own search finds (readings, romaji, keywords). */
export function matching(exo: Pick<ExoProtocol, "commands">, query: string): ((id: string, title: string) => boolean) {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return () => true;
  const found = new Set(exo.commands.search(wanted).map((result) => result.descriptor.id));
  return (id, title) => found.has(id) || title.toLowerCase().includes(wanted);
}

export function createFunctionsPage(exo: ExoProtocol, doc: Document, run: (command: string) => void, showPanel: (id: string) => void): FunctionsPage {
  const element = el(doc, "div", "exo-simple-functions");
  const input = el(doc, "input", "exo-simple-search-input");
  input.type = "search";
  input.placeholder = "したいことを入れて、しぼりこむ（例：注、表、保存）";
  input.setAttribute("aria-label", "機能をしぼりこむ");
  const list = el(doc, "div", "exo-simple-function-groups");
  element.append(input, list);
  let signature = "";

  function update(): void {
    const keep = matching(exo, input.value);
    const panels = exo.state.ui.panels().filter((panel) => panel.id !== "screen" && keep("", panel.title));
    const groups = functionGroups(exo, wordsForCommand)
      .map((group) => ({ ...group, entries: group.entries.filter((entry) => keep(entry.id, entry.title)) }))
      .filter((group) => group.entries.length > 0);
    const next = JSON.stringify([panels, groups]);
    if (next === signature) return;
    signature = next;
    const section = (title: string, buttons: readonly HTMLButtonElement[]): HTMLElement => {
      const box = el(doc, "section", "exo-simple-function-group");
      const bar = el(doc, "div", "exo-simple-actions");
      bar.append(...buttons);
      box.append(el(doc, "h2", undefined, title), bar);
      return box;
    };
    const children = groups.map((group) => section(`${group.menu}・${group.group}`, group.entries.map((entry) => {
      const made = button(doc, entry.title, () => run(entry.id));
      made.disabled = entry.disabled;
      made.dataset.function = entry.id;
      made.dataset.key = entry.id;
      return made;
    })));
    if (panels.length > 0) {
      children.unshift(section("原稿の横に開く", panels.map((panel) => {
        const made = button(doc, panel.title, () => showPanel(panel.id));
        made.dataset.key = `panel:${panel.id}`;
        return made;
      })));
    }
    if (children.length === 0) children.push(el(doc, "p", "exo-simple-message", "見つかりませんでした。別の言葉でお試しください。"));
    redraw(list, children);
  }
  input.addEventListener("input", (event) => { if (!(event as InputEvent).isComposing) update(); });
  input.addEventListener("compositionend", update);
  return { element, update, focus: () => input.focus() };
}
