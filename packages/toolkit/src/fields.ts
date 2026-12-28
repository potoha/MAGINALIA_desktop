/**
 * The settings of a panel (`ExoPanelContent.fields`) as form rows. Every row is made once and then only updated, so
 * a redraw never takes the focus or what is being typed. An exo gives the class prefix and styles the parts itself.
 */
import type { ExoAction, ExoPanelField } from "@maginalia/exo-protocol";

export interface FieldList {
  readonly element: HTMLElement;
  update(fields: readonly ExoPanelField[]): void;
}

type Input = HTMLInputElement | HTMLSelectElement;
interface Row { readonly element: HTMLElement; readonly input: Input; readonly shape: string; field: ExoPanelField; drawn: string }

export function createFieldList(doc: Document, prefix: string, run: (action: ExoAction) => unknown): FieldList {
  const element = doc.createElement("div");
  element.className = `${prefix}-fields`;
  const rows = new Map<string, Row>();
  const shapeOf = (field: ExoPanelField): string => JSON.stringify([field.kind, field.options]);

  function show(row: Row): void {
    const { field, input } = row;
    if (field.kind === "switch") (input as HTMLInputElement).checked = field.value === "true";
    else input.value = field.value;
    row.drawn = field.value;
  }

  function make(field: ExoPanelField): Row {
    const label = doc.createElement("label");
    label.className = `${prefix}-field`;
    if (field.description !== undefined) label.title = field.description;
    const name = doc.createElement("span");
    name.className = `${prefix}-field-name`;
    name.textContent = field.label;
    let input: Input;
    if (field.kind === "select") {
      input = doc.createElement("select");
      for (const option of field.options ?? []) {
        const item = doc.createElement("option");
        item.value = option.value;
        item.textContent = option.label;
        input.append(item);
      }
    } else {
      input = doc.createElement("input");
      input.type = field.kind === "switch" ? "checkbox" : field.kind;
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      if (field.step !== undefined) input.step = String(field.step);
    }
    input.className = `${prefix}-field-input`;
    input.setAttribute("data-field", field.id);
    label.setAttribute("data-kind", field.kind);
    if (field.kind === "switch") label.append(input, name); else label.append(name, input);
    const row: Row = { element: label, input, shape: shapeOf(field), field, drawn: "" };
    input.addEventListener("change", () => {
      const value = input.type === "checkbox" ? String((input as HTMLInputElement).checked) : input.value;
      const { action } = row.field;
      // A value core refuses is said by the exo; the row goes back to the one in effect.
      void (async () => {
        await run({ ...action, args: { ...action.args, value } });
        if (row.field.value !== value) show(row);
      })();
    });
    show(row);
    return row;
  }

  return {
    element,
    update(fields) {
      const ids = new Set(fields.map((field) => field.id));
      for (const [id, row] of rows) if (!ids.has(id)) { row.element.remove(); rows.delete(id); }
      fields.forEach((field, index) => {
        let row = rows.get(field.id);
        if (row === undefined || row.shape !== shapeOf(field)) {
          const made = make(field);
          if (row === undefined) element.insertBefore(made.element, element.children[index] ?? null); else row.element.replaceWith(made.element);
          rows.set(field.id, row = made);
        }
        row.field = field;
        if (row.drawn !== field.value) show(row);
      });
    }
  };
}
