/**
 * "書き出しプリセット" category of the settings panel (0.2.4, EXP-06). A panel category provider: the list of
 * the open Project's presets and the actions on them. The export settings themselves stay in the "書き出し"
 * category (registered rows); a preset is a named copy of those values.
 *
 * - Selecting a preset in the list only selects it; 「適用」 applies it.
 * - Deleting asks for a second, inline confirmation (no window.confirm).
 */
import type { PanelCategoryHandle, PanelCategoryMountContext, PanelCategoryProvider } from "../../settings-panel/renderer/panel/category-provider";
import { EXPORT_FONT_FAMILY_LABELS, type ExportPresentationSettings } from "../../../export-presentation-settings";
import { MAX_EXPORT_PRESET_NAME_LENGTH } from "../shared/preset-schema";
import { suggestPresetName, type ExportPresetsResult, type ExportPresetsService } from "./export-presets-service";

export const EXPORT_PRESETS_CATEGORY_ID = "export-presets";
export const EXPORT_PRESETS_CATEGORY_LABEL = "書き出しプリセット";

/** One-line summary shown under each preset name. Exported for tests. */
export function summarizeExportSettings(settings: ExportPresentationSettings): string {
  const { margins } = settings;
  const orientation = settings.orientation === "portrait" ? "縦" : "横";
  const marginText = margins.top === margins.bottom && margins.left === margins.right && margins.top === margins.left
    ? `余白 ${margins.top}mm`
    : `余白 上${margins.top}・下${margins.bottom}・左${margins.left}・右${margins.right}mm`;
  const layout = `${settings.writingMode === "vertical" ? "縦書き" : "横書き"}${settings.columns > 1 ? `・${settings.columns}段` : ""}`;
  return `${settings.paperSize} ${orientation}、${layout}、${EXPORT_FONT_FAMILY_LABELS[settings.bodyFont]} ${settings.fontSize}pt、行間 ${settings.lineHeight}、${marginText}`;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export interface ExportPresetsCategoryDeps {
  readonly service: ExportPresetsService;
  /** Opens the "書き出し" category, where the values themselves are edited. */
  readonly openExportSettings: () => void;
}

export function createExportPresetsCategory(deps: ExportPresetsCategoryDeps): PanelCategoryProvider {
  const { service } = deps;
  return {
    id: EXPORT_PRESETS_CATEGORY_ID,
    label: EXPORT_PRESETS_CATEGORY_LABEL,
    mount(context: PanelCategoryMountContext): PanelCategoryHandle {
      const doc = context.document;
      const root = el(doc, "div", "export-presets-category");
      context.container.append(root);
      let selectedId: string | null = null;
      let confirmingDelete = false;
      let busy = false;

      const intro = el(doc, "p", "export-presets-intro", "書き出し設定（用紙・余白・書体・文字サイズ・行間・ヘッダー）に名前を付けて、このプロジェクトに保存します。保存先はプロジェクトの .maginalia/export-presets.json で、プロジェクトと一緒に持ち運べます。");
      const openSettings = el(doc, "button", "export-presets-button export-presets-open-settings", "書き出し設定を開く");
      openSettings.type = "button";
      openSettings.addEventListener("click", () => deps.openExportSettings());
      const availability = el(doc, "p", "export-presets-availability");
      availability.setAttribute("role", "note");
      const status = el(doc, "p", "export-presets-status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");

      const listHeading = el(doc, "h4", "export-presets-subheading", "このプロジェクトのプリセット");
      listHeading.id = "export-presets-list-heading";
      const list = el(doc, "div", "export-presets-list");
      list.setAttribute("role", "radiogroup");
      list.setAttribute("aria-labelledby", listHeading.id);
      const empty = el(doc, "p", "export-presets-empty", "まだプリセットはありません。下の「新しいプリセットとして保存」で作れます。");

      const actions = el(doc, "div", "export-presets-actions");
      const action = (className: string, text: string, run: () => Promise<ExportPresetsResult> | ExportPresetsResult): HTMLButtonElement => {
        const button = el(doc, "button", `export-presets-button ${className}`, text);
        button.type = "button";
        button.addEventListener("click", () => {
          if (busy) return;
          busy = true;
          render();
          void Promise.resolve(run()).then((result) => {
            status.textContent = result.message;
            status.dataset.state = result.ok ? "ok" : "error";
          }).finally(() => {
            busy = false;
            render();
          });
        });
        return button;
      };
      const applyButton = action("export-presets-apply", "適用", () => service.apply(selectedId ?? ""));
      const overwriteButton = action("export-presets-overwrite", "現在の設定で上書き", () => service.overwrite(selectedId ?? ""));
      const renameButton = action("export-presets-rename", "名前を変更", () => service.rename(selectedId ?? "", nameInput.value));
      const defaultButton = action("export-presets-default", "プロジェクトの既定にする", () =>
        service.setDefault(service.defaultPresetId() === selectedId ? null : selectedId));
      const deleteButton = action("export-presets-delete", "削除", async () => {
        if (!confirmingDelete) {
          confirmingDelete = true;
          return { ok: true, message: "もう一度「削除する」を押すと、プリセットを削除します。" };
        }
        confirmingDelete = false;
        const result = await service.remove(selectedId ?? "");
        if (result.ok) selectedId = null;
        return result;
      });
      actions.append(applyButton, overwriteButton, renameButton, defaultButton, deleteButton);

      const saveHeading = el(doc, "h4", "export-presets-subheading", "新しいプリセット");
      const nameLabel = el(doc, "label", "export-presets-field");
      nameLabel.append(el(doc, "span", "export-presets-field-label", "プリセット名"));
      const nameInput = el(doc, "input", "export-presets-input");
      nameInput.type = "text";
      nameInput.id = "export-presets-name";
      nameInput.maxLength = MAX_EXPORT_PRESET_NAME_LENGTH;
      nameInput.autocomplete = "off";
      nameLabel.htmlFor = nameInput.id;
      nameLabel.append(nameInput);
      const saveButton = action("export-presets-save-new", "現在の書き出し設定を新しいプリセットとして保存", async () => {
        const result = await service.saveCurrentAs(nameInput.value);
        if (result.ok) {
          selectedId = service.list().at(-1)?.id ?? selectedId;
          nameInput.value = "";
        }
        return result;
      });

      root.append(intro, openSettings, availability, status, listHeading, list, empty, actions, saveHeading, nameLabel, saveButton);

      function render(): void {
        const state = service.availability();
        const presets = service.list();
        if (selectedId !== null && !presets.some((preset) => preset.id === selectedId)) selectedId = null;
        if (selectedId === null) confirmingDelete = false;
        availability.hidden = state === "ready";
        availability.textContent = state === "no-project" ? "プロジェクトが開かれていません。プロジェクトを開くと、そのプロジェクトのプリセットを使えます。"
          : state === "loading" ? "読み込み中です。"
            : state === "read-only" ? "新しい版の MAGINALIA が作ったプリセットのため、表示も変更もしません。"
              : state === "error" ? "プリセットを読み込めませんでした。" : "";
        const editable = state === "ready" && !busy;
        list.replaceChildren();
        for (const preset of presets) {
          const item = el(doc, "label", "export-presets-item");
          const radio = el(doc, "input", "export-presets-radio");
          radio.type = "radio";
          radio.name = "export-presets-selection";
          radio.value = preset.id;
          radio.checked = preset.id === selectedId;
          radio.disabled = !editable;
          radio.addEventListener("change", () => {
            selectedId = preset.id;
            confirmingDelete = false;
            nameInput.placeholder = preset.name;
            render();
          });
          const text = el(doc, "span", "export-presets-item-text");
          const name = el(doc, "span", "export-presets-item-name", preset.name);
          if (preset.id === service.defaultPresetId()) name.append(el(doc, "span", "export-presets-badge", "既定"));
          text.append(name, el(doc, "span", "export-presets-item-summary", summarizeExportSettings(preset.settings)));
          item.append(radio, text);
          list.append(item);
        }
        empty.hidden = presets.length > 0 || state !== "ready";
        const hasSelection = editable && selectedId !== null;
        for (const button of [applyButton, overwriteButton, renameButton, defaultButton, deleteButton]) button.disabled = !hasSelection;
        defaultButton.textContent = selectedId !== null && service.defaultPresetId() === selectedId ? "既定を解除" : "プロジェクトの既定にする";
        deleteButton.textContent = confirmingDelete ? "削除する" : "削除";
        saveButton.disabled = !editable;
        nameInput.disabled = state !== "ready";
        if (nameInput.value === "" && selectedId === null) nameInput.placeholder = suggestPresetName(presets);
      }

      const unsubscribe = service.subscribe(render);
      render();
      return {
        dispose(): void {
          unsubscribe();
          root.remove();
        }
      };
    }
  };
}
