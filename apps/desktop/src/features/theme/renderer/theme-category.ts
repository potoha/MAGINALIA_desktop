/**
 * "テーマ" category of the settings panel (THM-05, THM-07, THM-09): the preset list and the bundled theme
 * editor. A panel category provider (settings-panel/renderer/panel/category-provider.ts): it replaces the
 * disabled 0.2.2 placeholder (SET-13).
 *
 * - Presets are a radio group (arrow keys move and apply, like any radio group). Choosing one applies it at once.
 * - The editor always edits a copy of the active theme. Every edit is previewed live on the whole window; the
 *   active theme comes back with 「編集を破棄」 or when another preset is chosen. Nothing is saved until
 *   「新しいテーマとして保存」 or 「上書き保存」 (user themes only).
 * - The contrast report checks the pairs in shared/contrast.ts and says which ones are below the minimum.
 * - Deleting a user theme asks for a second, inline confirmation (no window.confirm).
 */
import type { PanelCategoryHandle, PanelCategoryMountContext, PanelCategoryProvider } from "../../settings-panel/renderer/panel/category-provider";
import { checkContrast } from "../shared/contrast";
import { MAX_THEME_CSS_LENGTH, isUserThemeId, normalizeHexColor, type ThemeDefinition, type ThemeScheme } from "../shared/theme-schema";
import { CORE_COLOR_TOKENS } from "../shared/tokens.generated";
import type { ThemeDraft, ThemeService } from "./theme-service";

export const THEME_CATEGORY_ID = "theme";
export const THEME_CATEGORY_LABEL = "テーマ";

/** Swatches shown on each preset card. */
const SWATCH_COLORS = ["canvas", "surface", "ink-primary", "accent", "focus"] as const;

export interface ThemeEditorState {
  readonly baseId: string;
  readonly draft: ThemeDraft;
  readonly dirty: boolean;
}

/** Pure helpers, exported for tests. */
export function draftFromTheme(theme: ThemeDefinition): ThemeDraft {
  return { name: theme.name, scheme: theme.scheme, colors: { ...theme.colors }, css: theme.css };
}

export function draftsEqual(a: ThemeDraft, b: ThemeDraft): boolean {
  return a.name === b.name && a.scheme === b.scheme && a.css === b.css
    && Object.keys(a.colors).every((key) => a.colors[key] === b.colors[key]);
}

/** Name suggested for 「新しいテーマとして保存」 when the draft still carries a bundled preset's name. */
export function suggestedNewName(base: ThemeDefinition, draft: ThemeDraft): string {
  if (isUserThemeId(base.id) || draft.name !== base.name) return draft.name;
  return `${base.name.replace(/（.*?）$/u, "")}（自作）`;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(doc: Document, className: string, text: string, onClick: () => void): HTMLButtonElement {
  const element = el(doc, "button", `theme-button ${className}`, text);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

export interface ThemeCategoryDeps {
  readonly service: ThemeService;
}

export function createThemeCategory(deps: ThemeCategoryDeps): PanelCategoryProvider {
  const { service } = deps;
  return {
    id: THEME_CATEGORY_ID,
    label: THEME_CATEGORY_LABEL,
    mount(context: PanelCategoryMountContext): PanelCategoryHandle {
      const doc = context.document;
      const root = el(doc, "div", "theme-category");
      context.container.append(root);
      let editor: ThemeEditorState = { baseId: service.activeId(), draft: draftFromTheme(service.active()), dirty: false };
      let confirmingDelete = false;
      let previewTimer: ReturnType<typeof setTimeout> | undefined;

      const intro = el(doc, "p", "theme-intro", "テーマを選ぶと、すぐに画面全体へ反映されます。色を変えたいときは、下のテーマエディタで編集して保存します。");
      const readOnlyNotice = el(doc, "p", "theme-readonly");
      readOnlyNotice.setAttribute("role", "note");
      const status = el(doc, "p", "theme-status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");

      // Presets.
      const presetsHeading = el(doc, "h4", "theme-subheading", "プリセット");
      presetsHeading.id = "theme-presets-heading";
      const presetList = el(doc, "div", "theme-presets");
      presetList.setAttribute("role", "radiogroup");
      presetList.setAttribute("aria-labelledby", presetsHeading.id);

      // Editor.
      const editorHeading = el(doc, "h4", "theme-subheading", "テーマエディタ");
      const editorBase = el(doc, "p", "theme-editor-base");
      const nameLabel = el(doc, "label", "theme-field");
      nameLabel.append(el(doc, "span", "theme-field-label", "テーマ名"));
      const nameInput = el(doc, "input", "theme-input");
      nameInput.type = "text";
      nameInput.maxLength = 40;
      nameInput.id = "theme-editor-name";
      nameLabel.htmlFor = nameInput.id;
      nameLabel.append(nameInput);
      const schemeLabel = el(doc, "label", "theme-field");
      schemeLabel.append(el(doc, "span", "theme-field-label", "明るさ（スクロールバーなどの部品とエディタの配色）"));
      const schemeSelect = el(doc, "select", "theme-input");
      schemeSelect.id = "theme-editor-scheme";
      schemeLabel.htmlFor = schemeSelect.id;
      for (const [value, label] of [["light", "明るい"], ["dark", "暗い"]] as const) {
        const option = el(doc, "option", undefined, label);
        option.value = value;
        schemeSelect.append(option);
      }
      schemeLabel.append(schemeSelect);

      const colorGrid = el(doc, "div", "theme-colors");
      colorGrid.setAttribute("role", "group");
      colorGrid.setAttribute("aria-label", "色");
      const colorInputs = new Map<string, { picker: HTMLInputElement; text: HTMLInputElement; error: HTMLElement }>();
      for (const token of CORE_COLOR_TOKENS) {
        const row = el(doc, "div", "theme-color-row");
        const pickerId = `theme-color-${token.name}`;
        const label = el(doc, "label", "theme-color-label", token.description);
        label.htmlFor = `${pickerId}-hex`;
        const picker = el(doc, "input", "theme-color-picker");
        picker.type = "color";
        picker.id = pickerId;
        picker.setAttribute("aria-label", `${token.description}（色を選ぶ）`);
        const text = el(doc, "input", "theme-input theme-color-hex");
        text.type = "text";
        text.id = `${pickerId}-hex`;
        text.spellcheck = false;
        text.setAttribute("autocomplete", "off");
        const error = el(doc, "span", "theme-color-error");
        error.id = `${pickerId}-error`;
        text.setAttribute("aria-describedby", error.id);
        const code = el(doc, "code", "theme-color-token", `--color-${token.name}`);
        picker.addEventListener("input", () => setColor(token.name, picker.value));
        text.addEventListener("change", () => {
          const value = normalizeHexColor(text.value);
          if (value === null) {
            error.textContent = "#rrggbb の形で入力してください。";
            text.setAttribute("aria-invalid", "true");
            return;
          }
          setColor(token.name, value);
        });
        row.append(label, picker, text, code, error);
        colorGrid.append(row);
        colorInputs.set(token.name, { picker, text, error });
      }

      const contrastHeading = el(doc, "h5", "theme-subheading-minor", "読みやすさ（コントラスト比）");
      const contrastList = el(doc, "ul", "theme-contrast");

      const cssLabel = el(doc, "label", "theme-field theme-field-css");
      cssLabel.append(el(doc, "span", "theme-field-label", "追加の CSS（上級者向け）"));
      const cssHelp = el(doc, "span", "theme-field-help", "トークン（例: --color-link）や任意のセレクタを上書きできます。外部の読み込み（@import、data: 以外の url()）は無効になります。");
      const cssInput = el(doc, "textarea", "theme-input theme-css");
      cssInput.id = "theme-editor-css";
      cssInput.rows = 6;
      cssInput.maxLength = MAX_THEME_CSS_LENGTH;
      cssInput.spellcheck = false;
      cssLabel.htmlFor = cssInput.id;
      cssHelp.id = "theme-editor-css-help";
      cssInput.setAttribute("aria-describedby", cssHelp.id);
      cssLabel.append(cssHelp, cssInput);

      const actions = el(doc, "div", "theme-actions");
      const saveNew = button(doc, "theme-save-new", "新しいテーマとして保存", () => void run(async () => {
        const base = service.get(editor.baseId) ?? service.active();
        const draft = { ...editor.draft, name: suggestedNewName(base, editor.draft) };
        return service.saveAsNew(draft);
      }, "保存しました。"));
      const saveOver = button(doc, "theme-save", "上書き保存", () => void run(() => service.update(editor.baseId, editor.draft), "上書き保存しました。"));
      const discard = button(doc, "theme-discard", "編集を破棄", () => {
        resetEditor();
        service.preview(null);
        say("編集を破棄しました。");
      });
      const remove = button(doc, "theme-delete", "削除", () => {
        confirmingDelete = true;
        render();
        confirmAccept.focus();
      });
      const exportButton = button(doc, "theme-export", "書き出し…", () => void run(() => service.exportTheme(editor.baseId), null));
      const importButton = button(doc, "theme-import", "読み込み…", () => void run(() => service.importTheme(), null));
      actions.append(saveNew, saveOver, discard, remove, exportButton, importButton);

      const confirmBox = el(doc, "div", "theme-delete-confirm");
      confirmBox.setAttribute("role", "group");
      const confirmText = el(doc, "span", "theme-delete-confirm-text");
      const confirmAccept = button(doc, "theme-delete-accept", "削除する", () => void (async () => {
        confirmingDelete = false;
        const name = service.get(editor.baseId)?.name ?? "";
        await run(() => service.remove(editor.baseId), `テーマ「${name}」を削除しました。`);
      })());
      const confirmCancel = button(doc, "theme-delete-cancel", "やめる", () => {
        confirmingDelete = false;
        render();
        remove.focus();
      });
      confirmBox.append(confirmText, confirmAccept, confirmCancel);
      confirmBox.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          confirmCancel.click();
        }
      });

      const editorSection = el(doc, "div", "theme-editor");
      editorSection.append(editorBase, nameLabel, schemeLabel, colorGrid, contrastHeading, contrastList, cssLabel, actions, confirmBox);
      root.append(intro, readOnlyNotice, presetsHeading, presetList, editorHeading, editorSection, status);

      nameInput.addEventListener("input", () => updateDraft({ name: nameInput.value }, false));
      schemeSelect.addEventListener("change", () => updateDraft({ scheme: schemeSelect.value as ThemeScheme }, true));
      cssInput.addEventListener("input", () => updateDraft({ css: cssInput.value }, true));

      function say(message: string): void {
        status.textContent = message;
      }

      async function run(operation: () => Promise<{ ok: boolean; message?: string; themeId?: string }>, success: string | null): Promise<void> {
        const result = await operation();
        if (!result.ok) {
          say(result.message ?? "操作に失敗しました。");
          return;
        }
        resetEditor();
        if (success !== null) say(success);
      }

      function resetEditor(): void {
        editor = { baseId: service.activeId(), draft: draftFromTheme(service.active()), dirty: false };
        confirmingDelete = false;
        render();
      }

      function schedulePreview(): void {
        if (previewTimer !== undefined) clearTimeout(previewTimer);
        previewTimer = setTimeout(() => {
          previewTimer = undefined;
          service.preview(editor.dirty ? editor.draft : null);
        }, 60);
      }

      function updateDraft(change: Partial<ThemeDraft>, preview: boolean): void {
        const draft = { ...editor.draft, ...change };
        const base = service.get(editor.baseId);
        editor = { ...editor, draft, dirty: base === undefined || !draftsEqual(draft, draftFromTheme(base)) };
        if (preview) schedulePreview();
        renderEditorState();
      }

      function setColor(name: string, value: string): void {
        const inputs = colorInputs.get(name);
        if (inputs) {
          inputs.error.textContent = "";
          inputs.text.removeAttribute("aria-invalid");
        }
        updateDraft({ colors: { ...editor.draft.colors, [name]: value } }, true);
        if (inputs) {
          inputs.picker.value = value;
          inputs.text.value = value;
        }
      }

      function renderPresets(): void {
        const themes = service.list();
        const activeId = service.activeId();
        presetList.replaceChildren(...themes.map((theme) => {
          const item = el(doc, "button", "theme-preset");
          item.type = "button";
          item.setAttribute("role", "radio");
          item.setAttribute("aria-checked", String(theme.id === activeId));
          item.tabIndex = theme.id === activeId ? 0 : -1;
          item.dataset.themeId = theme.id;
          const swatches = el(doc, "span", "theme-preset-swatches");
          swatches.setAttribute("aria-hidden", "true");
          for (const color of SWATCH_COLORS) {
            const swatch = el(doc, "span", "theme-preset-swatch");
            swatch.style.backgroundColor = theme.colors[color] ?? "transparent";
            swatches.append(swatch);
          }
          const name = el(doc, "span", "theme-preset-name", theme.name);
          const kind = el(doc, "span", "theme-preset-kind", isUserThemeId(theme.id) ? "自作" : "同梱");
          item.append(swatches, name, kind);
          item.addEventListener("click", () => void choose(theme.id));
          item.addEventListener("keydown", (event) => {
            const key = (event as KeyboardEvent).key;
            const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
            if (step === 0) return;
            event.preventDefault();
            const index = themes.findIndex((entry) => entry.id === theme.id);
            const next = themes[(index + step + themes.length) % themes.length]!;
            void choose(next.id, true);
          });
          return item;
        }));
      }

      async function choose(id: string, focus = false): Promise<void> {
        const discarded = editor.dirty;
        if (previewTimer !== undefined) clearTimeout(previewTimer);
        await service.select(id);
        resetEditor();
        const name = service.get(id)?.name ?? "";
        say(discarded ? `テーマ「${name}」を適用しました（編集中の変更は破棄しました）。` : `テーマ「${name}」を適用しました。`);
        if (focus) (presetList.querySelector(`[data-theme-id="${id}"]`) as HTMLElement | null)?.focus();
      }

      function renderEditorState(): void {
        const base = service.get(editor.baseId) ?? service.active();
        const user = isUserThemeId(base.id);
        const readOnly = service.readOnly();
        editorBase.textContent = `編集中: ${base.name}${user ? "" : "（同梱のテーマは、新しいテーマとして保存します）"}${editor.dirty ? " ・ 未保存の変更があります（プレビュー中）" : ""}`;
        saveNew.disabled = readOnly;
        saveOver.disabled = readOnly || !user || !editor.dirty;
        discard.disabled = !editor.dirty;
        remove.disabled = readOnly || !user;
        remove.hidden = confirmingDelete;
        confirmBox.hidden = !confirmingDelete;
        confirmText.textContent = `テーマ「${base.name}」を削除します。元に戻せません。`;
        const results = checkContrast(editor.draft.colors);
        contrastList.replaceChildren(...results.map((result) => {
          const item = el(doc, "li", "theme-contrast-item");
          item.dataset.pass = String(result.pass);
          item.textContent = `${result.pass ? "✓" : "要確認"} ${result.label}: ${result.ratio.toFixed(2)}:1（目安 ${result.minimum}:1 以上）`;
          return item;
        }));
      }

      function render(): void {
        readOnlyNotice.hidden = !service.readOnly();
        readOnlyNotice.textContent = service.readOnly() ? "テーマの設定は保存できない状態です（新しい版の設定ファイルがあるか、設定サービスが利用できません）。プレビューはできます。" : "";
        importButton.disabled = service.readOnly();
        renderPresets();
        const draft = editor.draft;
        if (doc.activeElement !== nameInput) nameInput.value = draft.name;
        schemeSelect.value = draft.scheme;
        if (doc.activeElement !== cssInput) cssInput.value = draft.css;
        for (const [name, inputs] of colorInputs) {
          const value = draft.colors[name] ?? "#000000";
          inputs.picker.value = value;
          if (doc.activeElement !== inputs.text) inputs.text.value = value;
          inputs.error.textContent = "";
          inputs.text.removeAttribute("aria-invalid");
        }
        renderEditorState();
      }

      const unsubscribe = service.onDidChange(() => {
        // Another surface (a command, the palette) changed the theme: follow it unless the user is mid-edit.
        if (!editor.dirty || editor.baseId !== service.activeId()) {
          if (editor.dirty) say("ほかの操作でテーマが変わったため、編集中の変更は破棄しました。");
          editor = { baseId: service.activeId(), draft: draftFromTheme(service.active()), dirty: false };
        }
        render();
      });
      render();

      return {
        dispose(): void {
          unsubscribe();
          if (previewTimer !== undefined) clearTimeout(previewTimer);
          if (editor.dirty) service.preview(null);
          root.remove();
        }
      };
    }
  };
}
