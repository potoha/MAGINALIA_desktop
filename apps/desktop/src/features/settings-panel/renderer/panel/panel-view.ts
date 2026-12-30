/**
 * Settings panel DOM (U4). A thin adapter over view-model.ts: it builds the
 * elements, routes edits to SettingsRegistry.setValue, and re-renders when the
 * registry reports a change. Persistence is not its concern: the U3 sync layer
 * mirrors registry changes to the user / project files.
 *
 * Out of scope here (later units): inserting the panel into the central tab
 * (U5), confirmation dialogs and the reset commands (U6; this file only calls
 * the injected callbacks), accessibility polish (U8). Registers no command.
 *
 * Provider categories (U7a, category-provider.ts): sections whose body is built
 * by an injected provider, such as the shortcuts editor. They are mounted once
 * and kept out of the re-rendered setting list so their state survives it.
 */
import type { SettingMetadata, SettingValue, SettingWriteResult } from "../../../../renderer/settings-registry";
import type { PanelCategoryHandle, PanelCategoryProvider } from "./category-provider";
import {
  buildPanelView,
  describeOutcome,
  parseNumberInput,
  safeDomId,
  type NumberConstraints,
  type PanelView,
  type SettingRowView,
  type SettingsReader
} from "./view-model";

export interface SettingsPanelRegistry extends SettingsReader {
  setValue(id: string, value: unknown): SettingWriteResult;
  onDidChange(listener: () => void): () => void;
}

export interface SettingsPanelViewOptions {
  readonly document: Document;
  readonly registry: SettingsPanelRegistry;
  /** U6 entry point: called with a setting id when its row's reset button is pressed. The panel resets nothing itself. */
  readonly onResetSetting?: (settingId: string) => void;
  /** U6 entry point: called with a category name from the section header's reset button. */
  readonly onResetCategory?: (category: string) => void;
  readonly numberConstraints?: (setting: SettingMetadata) => NumberConstraints | undefined;
  readonly valueLabel?: (setting: SettingMetadata, value: SettingValue) => string | undefined;
  /** Provider categories (U7a), in nav order. Ids must be unique. */
  readonly categoryProviders?: readonly PanelCategoryProvider[];
  /** Actions and notices area (actions-bar.ts, U9), shown between the title and the body. Owned by the caller. */
  readonly toolbar?: HTMLElement;
  /** Heading of the panel; 「設定」 by default. */
  readonly title?: string;
  readonly themePlaceholder?: boolean;
}

export interface SettingsPanelView {
  readonly element: HTMLElement;
  /** Moves the list to the category's section and marks it selected. No-op for unknown, empty or placeholder ids. */
  selectCategory(category: string): void;
  setQuery(query: string): void;
  focusSearch(): void;
  /** Current selection (null when nothing is selectable). Useful for the U6 "reset current category" command. */
  getSelectedCategory(): string | null;
  /** Display label when `id` is a provider category (U7a), else null. */
  getProviderLabel(id: string): string | null;
  getView(): PanelView;
  render(): void;
  dispose(): void;
}

export function createSettingsPanelView(options: SettingsPanelViewOptions): SettingsPanelView {
  const { document: doc, registry } = options;
  const errors = new Map<string, string>();
  const drafts = new Map<string, string>();
  const sectionElements = new Map<string, HTMLElement>();
  const focusTargets = new Map<string, HTMLElement>();
  const providerSections = new Map<string, HTMLElement>();
  const providerHandles: PanelCategoryHandle[] = [];
  const providers = options.categoryProviders ?? [];
  let query = "";
  let selectedCategory: string | null = null;
  let view: PanelView = { nav: [], sections: [], providers: [], selectedCategory: null, emptyText: null };
  let disposed = false;

  function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  const root = make("section", "settings-panel");
  root.setAttribute("aria-labelledby", "settings-panel-title");
  const heading = make("h2", "settings-panel-title", options.title ?? "設定");
  heading.id = "settings-panel-title";
  const body = make("div", "settings-panel-body");
  const nav = make("nav", "settings-panel-nav");
  nav.setAttribute("aria-label", "設定カテゴリ");
  const main = make("div", "settings-panel-main");

  const searchLabel = make("label", "settings-panel-search");
  searchLabel.append(make("span", "settings-panel-search-label", "設定を検索"));
  const searchInput = make("input", "settings-panel-search-input");
  searchInput.type = "search";
  searchInput.id = "settings-panel-search";
  searchInput.setAttribute("placeholder", "タイトル・説明・IDで検索");
  searchLabel.htmlFor = searchInput.id;
  searchLabel.append(searchInput);

  const status = make("p", "settings-panel-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const list = make("div", "settings-panel-list");
  const providerList = make("div", "settings-panel-providers");
  main.append(searchLabel, status, list, providerList);
  body.append(nav, main);
  root.append(heading);
  if (options.toolbar !== undefined) root.append(options.toolbar);
  root.append(body);

  // Provider sections are built once and never re-rendered by the panel (focus and state live inside them).
  if (new Set(providers.map((provider) => provider.id)).size !== providers.length) {
    throw new Error("Settings panel category providers must have unique ids.");
  }
  try {
    for (const provider of providers) {
      const section = make("section", "settings-panel-section settings-panel-provider");
      section.dataset.category = provider.id;
      const sectionHeading = make("h3", "settings-panel-section-title", provider.label);
      sectionHeading.id = `settings-panel-provider-title-${safeDomId(provider.id)}`;
      section.setAttribute("aria-labelledby", sectionHeading.id);
      const container = make("div", "settings-panel-provider-body");
      // Same header structure as the registered sections (which add a reset button beside the heading).
      const sectionHeader = make("div", "settings-panel-section-header");
      sectionHeader.append(sectionHeading);
      section.append(sectionHeader, container);
      providerHandles.push(provider.mount({ document: doc, container }));
      providerSections.set(provider.id, section);
      providerList.append(section);
    }
  } catch (error) {
    for (const handle of providerHandles.splice(0)) handle.dispose();
    throw error;
  }

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    render();
  });

  function trackFocus(key: string, element: HTMLElement): void {
    element.dataset.focusKey = key;
    focusTargets.set(key, element);
  }

  /** Writes through the registry; a rejected value is kept as a draft with its error beside the row. */
  function commit(setting: SettingRowView, value: unknown, rawText?: string): void {
    errors.delete(setting.id);
    drafts.delete(setting.id);
    const result = registry.setValue(setting.id, value);
    if (result.kind !== "updated") {
      errors.set(setting.id, describeOutcome(result) ?? "値を保存できませんでした。");
      if (rawText !== undefined) drafts.set(setting.id, rawText);
    }
    // A successful write already re-rendered through onDidChange; failures and rejections need an explicit pass.
    render();
  }

  function rejectInput(setting: SettingRowView, message: string, rawText: string): void {
    errors.set(setting.id, message);
    drafts.set(setting.id, rawText);
    render();
  }

  function buildControl(row: SettingRowView, describedBy: string, labelledBy: string): HTMLElement {
    const control = row.control;
    let element: HTMLElement;
    switch (control.kind) {
      case "switch": {
        const toggle = make("button", "settings-panel-switch", control.checked ? "オン" : "オフ");
        toggle.type = "button";
        toggle.setAttribute("role", "switch");
        toggle.setAttribute("aria-checked", String(control.checked));
        toggle.addEventListener("click", () => commit(row, !control.checked));
        element = toggle;
        break;
      }
      case "select": {
        const select = make("select", "settings-panel-select");
        for (const option of control.options) {
          const node = make("option", undefined, option.label);
          node.value = option.value;
          select.append(node);
        }
        select.value = control.value;
        select.addEventListener("change", () => commit(row, select.value));
        element = select;
        break;
      }
      case "number": {
        const input = make("input", "settings-panel-input");
        input.type = "number";
        input.value = control.value;
        if (control.min !== undefined) input.min = String(control.min);
        if (control.max !== undefined) input.max = String(control.max);
        if (control.step !== undefined) input.step = String(control.step);
        input.addEventListener("change", () => {
          const parsed = parseNumberInput(input.value);
          if (parsed.ok) commit(row, parsed.value, input.value);
          else rejectInput(row, parsed.error, input.value);
        });
        element = input;
        break;
      }
      case "text": {
        const input = make("input", "settings-panel-input");
        input.type = "text";
        input.value = control.value;
        input.addEventListener("change", () => commit(row, input.value, input.value));
        element = input;
        break;
      }
    }
    element.id = `settings-control-${safeDomId(row.id)}`;
    element.dataset.settingControl = "true";
    element.dataset.settingId = row.id;
    element.setAttribute("aria-labelledby", labelledBy);
    element.setAttribute("aria-describedby", describedBy);
    if (row.error !== null) element.setAttribute("aria-invalid", "true");
    trackFocus(`setting:${row.id}`, element);
    return element;
  }

  function buildRow(row: SettingRowView): HTMLElement {
    const safe = safeDomId(row.id);
    const article = make("article", "settings-panel-row");
    article.dataset.settingId = row.id;
    if (row.changed) article.dataset.changed = "true";

    const titleId = `settings-row-title-${safe}`;
    const descriptionId = `settings-row-description-${safe}`;
    const errorId = `settings-row-error-${safe}`;
    const title = make("h4", "settings-panel-row-title", row.title);
    title.id = titleId;
    const description = make("p", "settings-panel-row-description", row.description);
    description.id = descriptionId;

    const meta = make("div", "settings-panel-row-meta");
    meta.append(make("span", "settings-panel-scope", `範囲: ${row.scopeLabel}`));
    meta.append(make("span", "settings-panel-default", `既定値: ${row.defaultLabel}`));
    if (row.changed) meta.append(make("span", "settings-panel-changed", "変更済み"));

    const describedBy = row.error === null ? descriptionId : `${descriptionId} ${errorId}`;
    const control = buildControl(row, describedBy, titleId);
    article.append(title, description, meta, control);

    if (row.error !== null) {
      const message = make("p", "settings-panel-row-error", row.error);
      message.id = errorId;
      message.setAttribute("role", "alert");
      article.append(message);
    }

    if (options.onResetSetting !== undefined) {
      const onReset = options.onResetSetting;
      const reset = make("button", "settings-panel-reset", "既定値に戻す");
      reset.type = "button";
      reset.dataset.action = "reset-setting";
      reset.dataset.settingId = row.id;
      reset.setAttribute("aria-label", `${row.title}を既定値に戻す`);
      reset.disabled = !row.changed && row.error === null;
      reset.addEventListener("click", () => {
        errors.delete(row.id);
        drafts.delete(row.id);
        onReset(row.id);
      });
      trackFocus(`reset:${row.id}`, reset);
      article.append(reset);
    }
    return article;
  }

  function renderNav(): void {
    nav.replaceChildren();
    const ul = make("ul", "settings-panel-nav-list");
    for (const item of view.nav) {
      const li = make("li");
      const button = make("button", "settings-panel-nav-item", item.label);
      button.type = "button";
      button.dataset.category = item.id;
      if (item.disabled) {
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
      } else {
        if (item.selected) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => selectCategory(item.id));
      }
      trackFocus(`nav:${item.id}`, button);
      li.append(button);
      ul.append(li);
    }
    nav.append(ul);
  }

  function renderList(): void {
    list.replaceChildren();
    sectionElements.clear();
    for (const section of view.sections) {
      const element = make("section", "settings-panel-section");
      element.id = section.anchorId;
      element.dataset.category = section.category;
      const header = make("div", "settings-panel-section-header");
      const title = make("h3", "settings-panel-section-title", section.category);
      title.id = `${section.anchorId}-title`;
      element.setAttribute("aria-labelledby", title.id);
      header.append(title);
      if (options.onResetCategory !== undefined) {
        const onReset = options.onResetCategory;
        const reset = make("button", "settings-panel-reset", "カテゴリをリセット");
        reset.type = "button";
        reset.dataset.action = "reset-category";
        reset.dataset.category = section.category;
        reset.setAttribute("aria-label", `${section.category}カテゴリをリセット`);
        reset.addEventListener("click", () => {
          for (const row of section.rows) {
            errors.delete(row.id);
            drafts.delete(row.id);
          }
          onReset(section.category);
        });
        trackFocus(`reset-category:${section.category}`, reset);
        header.append(reset);
      }
      element.append(header);
      for (const row of section.rows) element.append(buildRow(row));
      sectionElements.set(section.category, element);
      list.append(element);
    }
    if (view.emptyText !== null) list.append(make("p", "settings-panel-empty", view.emptyText));
  }

  function render(): void {
    if (disposed) return;
    const activeKey = (doc.activeElement as HTMLElement | null)?.dataset?.focusKey;
    focusTargets.clear();
    view = buildPanelView({
      settings: registry,
      query,
      selectedCategory,
      errors,
      drafts,
      ...(options.numberConstraints === undefined ? {} : { numberConstraints: options.numberConstraints }),
      ...(options.valueLabel === undefined ? {} : { valueLabel: options.valueLabel }),
      providers: providers.map((provider) => ({ id: provider.id, label: provider.label })),
      ...(options.themePlaceholder === undefined ? {} : { themePlaceholder: options.themePlaceholder })
    });
    selectedCategory = view.selectedCategory;
    for (const [id, section] of providerSections) {
      const item = view.providers.find((entry) => entry.id === id);
      if (item === undefined) section.removeAttribute("id");
      else section.id = item.anchorId;
      // A provider dropped by the id-collision rule keeps its element (and state) but is not shown.
      section.hidden = item === undefined;
    }
    renderNav();
    renderList();
    status.textContent = view.emptyText ?? "";
    if (activeKey !== undefined) focusTargets.get(activeKey)?.focus();
  }

  function selectCategory(category: string): void {
    const item = view.nav.find((entry) => entry.id === category);
    if (item === undefined || item.disabled) return;
    selectedCategory = category;
    render();
    (sectionElements.get(category) ?? providerSections.get(category))?.scrollIntoView?.({ block: "start" });
  }

  const unsubscribe = registry.onDidChange(render);
  render();

  return {
    element: root,
    selectCategory,
    setQuery(next: string): void {
      searchInput.value = next;
      query = next;
      render();
    },
    focusSearch(): void {
      searchInput.focus();
    },
    getSelectedCategory: () => selectedCategory,
    getProviderLabel: (id) => providers.find((provider) => provider.id === id)?.label ?? null,
    getView: () => view,
    render,
    dispose(): void {
      disposed = true;
      unsubscribe();
      for (const handle of providerHandles.splice(0)) handle.dispose();
    }
  };
}
