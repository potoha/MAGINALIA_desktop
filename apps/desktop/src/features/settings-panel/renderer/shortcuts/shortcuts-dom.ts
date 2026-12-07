/** DOM helpers shared by the shortcuts and cheat-sheet categories (U7a). */

export function makeElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className !== undefined) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export interface SearchBoxOptions {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  /** Id of the element the search filters, for aria-controls. */
  readonly controls: string;
  /** Called with the full text after a typed edit settles (never mid IME composition). */
  readonly onQuery: (query: string) => void;
}

export interface SearchBox {
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
}

/**
 * A labelled search input. While an IME composition is open, the half-typed
 * reading would filter the list to nothing, so the query is applied on
 * `compositionend` (and on every plain `input` outside a composition).
 */
export function createSearchBox(doc: Document, options: SearchBoxOptions): SearchBox {
  const label = makeElement(doc, "label", "shortcuts-search");
  label.htmlFor = options.id;
  label.append(makeElement(doc, "span", "shortcuts-search-label", options.label));
  const input = makeElement(doc, "input", "shortcuts-search-input");
  input.type = "search";
  input.id = options.id;
  input.setAttribute("placeholder", options.placeholder);
  input.setAttribute("autocomplete", "off");
  input.setAttribute("aria-controls", options.controls);
  input.addEventListener("input", (event: Event) => {
    if ((event as InputEvent).isComposing === true) return;
    options.onQuery(input.value);
  });
  input.addEventListener("compositionend", () => options.onQuery(input.value));
  label.append(input);
  return { element: label, input };
}
