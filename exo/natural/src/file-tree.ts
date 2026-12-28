/**
 * The file list of the ファイル panel, drawn as a tree. Which rows there are, what a key or a drop does and how a name is
 * taken all come from core (`ExoFileTree`, `ExoFileDrag`), the same as in classic; this file only draws and reports.
 */
import type { ExoAction, ExoFileDrag, ExoFileTree, ExoNaming, ExoPanelRow } from "@maginalia/exo-protocol";
import { FILE_ICONS, iconElement } from "./icons";
import { el } from "./ui";

export interface FileTreeHost {
  readonly run: (action: ExoAction) => unknown;
  readonly drag: ExoFileDrag | undefined;
  openMenu(row: ExoPanelRow, x: number, y: number): void;
}

export interface FileTree {
  /** A name is being typed in the list, for this same entry: drawing again would cut it off. */
  typing(tree: ExoFileTree | undefined): boolean;
  /** The parts above and below the panel's buttons. */
  draw(tree: ExoFileTree, rows: readonly ExoPanelRow[], disabled: ReadonlySet<string>): { readonly place: HTMLElement; readonly list: readonly HTMLElement[] };
  /** Call before the old rows go; the result puts the focus back into the new ones. */
  keepFocus(): () => void;
}

const INDENT = 14;

export function createFileTree(doc: Document, host: FileTreeHost): FileTree {
  let list: HTMLElement | null = null;
  let input: HTMLInputElement | null = null;
  let named = "";

  const rowsOf = (): HTMLElement[] => [...(list?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])];
  const focusSelected = (): void => {
    const rows = rowsOf();
    (rows.find((row) => row.getAttribute("aria-selected") === "true") ?? rows[0])?.focus();
  };

  function nameInput(naming: ExoNaming, depth: number): HTMLElement {
    const item = el(doc, "li", "exo-natural-naming");
    item.setAttribute("role", "none");
    item.style.paddingInlineStart = `${8 + depth * INDENT}px`;
    const field = el(doc, "input", "exo-natural-search");
    field.type = "text";
    field.value = naming.value;
    field.maxLength = 240;
    field.autocomplete = "off";
    field.placeholder = naming.label;
    field.setAttribute("aria-label", naming.label);
    let settled = false;
    const finish = async (commit: boolean, back: boolean): Promise<void> => {
      if (settled) return;
      settled = true;
      await host.run(commit ? { label: naming.label, command: naming.commit, args: { name: field.value } } : { label: naming.label, command: naming.cancel });
      if (back) focusSelected();
    };
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); void finish(true, true); }
      else if (event.key === "Escape") { event.preventDefault(); void finish(false, true); }
    });
    // Leaving keeps the name, as in a file manager.
    field.addEventListener("blur", () => { void finish(true, false); });
    item.append(iconElement(doc, naming.mode === "new-folder" ? FILE_ICONS.folder : "rename"), field);
    input = field;
    return item;
  }

  function bindDrop(target: HTMLElement, folderId: string | null): void {
    const action = (event: DragEvent): ExoAction | null => (event.dataTransfer === null ? null : host.drag?.drop(folderId, event.dataTransfer) ?? null);
    target.addEventListener("dragover", (event) => {
      if (action(event) === null) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "move";
      target.setAttribute("data-drop", "");
    });
    target.addEventListener("dragleave", (event) => {
      // Not when only going from one part of the row to another.
      if (!target.contains(event.relatedTarget as Node | null)) target.removeAttribute("data-drop");
    });
    target.addEventListener("drop", (event) => {
      target.removeAttribute("data-drop");
      const move = action(event);
      if (move === null) return;
      event.preventDefault();
      event.stopPropagation();
      host.drag?.end();
      void host.run(move);
    });
  }

  function drawRow(row: ExoPanelRow, first: boolean, disabled: ReadonlySet<string>): HTMLElement {
    const { file, action } = row;
    const depth = row.depth ?? 0;
    const item = el(doc, "li");
    item.setAttribute("role", "none");
    const face = el(doc, "button", "exo-natural-row exo-natural-file");
    face.type = "button";
    face.setAttribute("role", "treeitem");
    face.setAttribute("aria-level", String(depth + 1));
    face.style.paddingInlineStart = `${8 + depth * INDENT}px`;
    face.title = file?.path ?? row.label;
    if (action !== undefined) {
      face.disabled = disabled.has(action.command);
      face.addEventListener("click", () => { void host.run(action); });
    }
    if (row.menu !== undefined && row.menu.length > 0) {
      face.setAttribute("aria-haspopup", "menu");
      face.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        host.openMenu(row, event.clientX, event.clientY);
      });
    }
    const mark = el(doc, "span", "exo-natural-file-mark", file?.expanded === undefined ? "" : file.expanded ? "▾" : "▸");
    mark.setAttribute("aria-hidden", "true");
    face.append(mark, iconElement(doc, FILE_ICONS[file?.kind ?? "project"]), el(doc, "span", "exo-natural-row-label", file?.name ?? row.label));
    const detail = file === undefined ? row.detail : file.documentType;
    if (detail !== undefined) face.append(el(doc, "span", "exo-natural-row-detail", detail));
    if (file !== undefined) {
      face.setAttribute("data-entry", row.id);
      // One stop for Tab; the arrow keys go through the rows.
      face.tabIndex = file.selected || first ? 0 : -1;
      face.setAttribute("aria-selected", String(file.selected));
      if (file.expanded !== undefined) face.setAttribute("aria-expanded", String(file.expanded));
      if (file.active) face.setAttribute("aria-current", "true");
      if (host.drag !== undefined) {
        face.draggable = true;
        face.addEventListener("dragstart", (event) => { if (event.dataTransfer !== null) host.drag?.start(row.id, event.dataTransfer); });
        face.addEventListener("dragend", () => host.drag?.end());
        if (file.kind === "folder") bindDrop(face, row.id);
      }
    }
    item.append(face);
    return item;
  }

  return {
    typing: (tree) => input !== null && input.isConnected && tree?.naming !== undefined && JSON.stringify(tree.naming) === named,

    draw(tree, rows, disabled) {
      const place = el(doc, "nav", "exo-natural-file-place");
      place.setAttribute("aria-label", "現在の場所");
      const { back } = tree.location;
      if (back !== undefined) {
        const home = el(doc, "button", "exo-natural-panel-action exo-natural-file-back", `‹ ${back.label}`);
        home.type = "button";
        home.title = `${back.label}（Research Table）に戻る`;
        home.setAttribute("aria-label", home.title);
        home.disabled = disabled.has(back.command);
        home.addEventListener("click", () => { void host.run(back); });
        const separator = el(doc, "span", undefined, "›");
        separator.setAttribute("aria-hidden", "true");
        place.append(home, separator);
      }
      const here = el(doc, "span", "exo-natural-row-label", tree.location.label);
      here.title = tree.location.label;
      place.append(here);

      const all = el(doc, "label", "exo-natural-file-all");
      all.title = tree.showAll.title;
      const check = el(doc, "input");
      check.type = "checkbox";
      check.checked = tree.showAll.checked;
      check.addEventListener("change", () => { void host.run(tree.showAll.action); });
      all.append(check, el(doc, "span", undefined, tree.showAll.action.label));

      const { naming } = tree;
      input = null;
      named = naming === undefined ? "" : JSON.stringify(naming);
      const ul = el(doc, "ul", "exo-natural-rows exo-natural-files");
      ul.setAttribute("role", "tree");
      ul.setAttribute("aria-label", tree.label);
      const anySelected = rows.some((row) => row.file?.selected === true);
      const firstFile = rows.find((row) => row.file !== undefined);
      const drawRows = (shown: readonly ExoPanelRow[]): void => {
        for (const row of shown) {
          if (naming?.mode === "rename" && naming.rowId === row.id) { ul.append(nameInput(naming, row.depth ?? 0)); continue; }
          ul.append(drawRow(row, !anySelected && row === firstFile, disabled));
          if (naming?.mode === "new-folder" && naming.rowId === row.id) ul.append(nameInput(naming, (row.depth ?? 0) + 1));
        }
      };
      const newAtTop = naming?.mode === "new-folder" && naming.rowId === null ? naming : null;
      for (const section of tree.sections) {
        const heading = el(doc, "li");
        heading.setAttribute("role", "none");
        const toggle = el(doc, "button", "exo-natural-file-section", `${section.expanded ? "▾" : "▸"} ${section.label}`);
        toggle.type = "button";
        toggle.setAttribute("data-section", section.id);
        toggle.setAttribute("aria-expanded", String(section.expanded));
        toggle.addEventListener("click", () => { void host.run(section.toggle); });
        heading.append(toggle);
        ul.append(heading);
        if (!section.expanded) continue;
        if (section.id === "files" && newAtTop !== null) ul.append(nameInput(newAtTop, 0));
        drawRows(rows.filter((row) => row.section === section.id));
      }
      if (tree.sections.length === 0) {
        if (newAtTop !== null) ul.append(nameInput(newAtTop, 0));
        drawRows(rows);
      }
      ul.addEventListener("keydown", (event) => {
        const row = (event.target as Element).closest("[data-entry]");
        if (row === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !tree.keys.includes(event.key)) return;
        event.preventDefault();
        void host.run({ label: event.key, command: tree.keyCommand, args: { entryId: row.getAttribute("data-entry")!, key: event.key } });
      });
      if (host.drag !== undefined) bindDrop(ul, null);
      list = ul;
      return { place, list: [all, ul] };
    },

    keepFocus() {
      const active = doc.activeElement;
      const inside = active !== null && list?.contains(active) === true;
      const section = inside ? active.getAttribute("data-section") : null;
      const drawn = input;
      return () => {
        if (input !== null && input !== drawn) {
          input.focus();
          // The name without its extension, like a file manager.
          const dot = input.value.lastIndexOf(".");
          input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
        } else if (section !== null) list?.querySelector<HTMLElement>(`[data-section="${section}"]`)?.focus();
        else if (inside) focusSelected();
      };
    }
  };
}
