/**
 * "ショートカット一覧" category (U7a): the read-only cheat sheet that
 * `maginalia.help.cheatSheet` opens. A separate category from the editable
 * "ショートカット" one (SET-09 note). It lists the commands that are enabled in
 * the current context with their effective and default chords, like the 0.2.0
 * cheat-sheet tab, and has no recorder or reset controls.
 */
import type { CommandContext } from "../../../../renderer/command-context";
import { formatKeybinding, type KeybindingPlatform, type KeybindingService } from "../../../../renderer/keybinding-service";
import type { PanelCategoryProvider } from "../panel/category-provider";
import { createSearchBox, makeElement } from "./shortcuts-dom";
import {
  CHEATSHEET_CATEGORY_ID,
  CHEATSHEET_CATEGORY_LABEL,
  NO_DEFAULT_TEXT,
  NO_MATCH_TEXT,
  UNASSIGNED_TEXT,
  filterCommandEntries
} from "./shortcuts-model";

export type CheatsheetKeybindings = Pick<KeybindingService, "listBindings" | "onDidChange">;

export interface CheatsheetCategoryDeps {
  readonly keybindings: CheatsheetKeybindings;
  readonly getContext: () => CommandContext;
  /** Only for tests; defaults to the platform detected by the keybinding service. */
  readonly platform?: KeybindingPlatform;
}

export function createCheatsheetCategory(deps: CheatsheetCategoryDeps): PanelCategoryProvider {
  return {
    id: CHEATSHEET_CATEGORY_ID,
    label: CHEATSHEET_CATEGORY_LABEL,
    mount({ document: doc, container }) {
      const format = (binding: string): string => formatKeybinding(binding, deps.platform);
      let query = "";
      let disposed = false;
      const listId = "cheatsheet-list";
      const search = createSearchBox(doc, {
        id: "cheatsheet-search",
        label: "ショートカット一覧を検索",
        placeholder: "コマンド名・コマンド ID・キーで検索",
        controls: listId,
        onQuery: (next) => {
          query = next;
          render();
        }
      });
      const list = makeElement(doc, "div", "cheatsheet-list");
      list.id = listId;
      container.append(search.element, list);

      function render(): void {
        if (disposed) return;
        list.replaceChildren();
        const rows = filterCommandEntries(deps.keybindings.listBindings(deps.getContext(), false), query, format);
        for (const entry of rows) {
          const row = makeElement(doc, "article", "cheatsheet-row");
          row.dataset.commandId = entry.commandId;
          row.append(makeElement(doc, "h4", "cheatsheet-row-title", entry.title));
          if (entry.category !== undefined) row.append(makeElement(doc, "small", "cheatsheet-row-category", entry.category));
          row.append(
            makeElement(doc, "span", "cheatsheet-row-current", `現在: ${entry.keybinding === null ? UNASSIGNED_TEXT : format(entry.keybinding)}`),
            makeElement(doc, "span", "cheatsheet-row-default", `既定: ${entry.defaultKeybinding === null ? NO_DEFAULT_TEXT : format(entry.defaultKeybinding)}`)
          );
          list.append(row);
        }
        if (rows.length === 0) list.append(makeElement(doc, "p", "cheatsheet-empty", NO_MATCH_TEXT));
      }

      const unsubscribe = deps.keybindings.onDidChange(render);
      render();
      return {
        dispose(): void {
          disposed = true;
          unsubscribe();
        }
      };
    }
  };
}
