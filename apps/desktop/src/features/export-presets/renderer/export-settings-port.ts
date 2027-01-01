/**
 * Reads and writes the current export settings through the Settings Registry, so presets use the same single
 * writer as the settings panel and the Menu view's export panel (renderer/export-settings-registration.ts).
 */
import {
  createExportPresentationSettings,
  type ExportPresentationSettings
} from "../../../export-presentation-settings";
import { EXPORT_SETTING_IDS } from "../../../renderer/export-settings-registration";
import type { SettingValue, SettingsRegistry } from "../../../renderer/settings-registry";

export interface ExportSettingsPort {
  read(): ExportPresentationSettings;
  /** Applies every value; returns the messages of the values that were rejected (empty: all applied). */
  apply(settings: ExportPresentationSettings): readonly string[];
}

function entries(settings: ExportPresentationSettings): ReadonlyArray<readonly [string, SettingValue]> {
  return [
    [EXPORT_SETTING_IDS.paperSize, settings.paperSize],
    [EXPORT_SETTING_IDS.orientation, settings.orientation],
    [EXPORT_SETTING_IDS.paragraphIndent, settings.paragraphIndent],
    [EXPORT_SETTING_IDS.headerLeft, settings.header.left],
    [EXPORT_SETTING_IDS.headerCenter, settings.header.center],
    [EXPORT_SETTING_IDS.headerRight, settings.header.right],
    [EXPORT_SETTING_IDS.pageNumber, settings.pageNumber],
    [EXPORT_SETTING_IDS.marginTop, settings.margins.top],
    [EXPORT_SETTING_IDS.marginRight, settings.margins.right],
    [EXPORT_SETTING_IDS.marginBottom, settings.margins.bottom],
    [EXPORT_SETTING_IDS.marginLeft, settings.margins.left],
    [EXPORT_SETTING_IDS.bodyFont, settings.bodyFont],
    [EXPORT_SETTING_IDS.headingFont, settings.headingFont],
    [EXPORT_SETTING_IDS.fontSize, settings.fontSize],
    [EXPORT_SETTING_IDS.lineHeight, settings.lineHeight],
    [EXPORT_SETTING_IDS.writingMode, settings.writingMode],
    [EXPORT_SETTING_IDS.columns, settings.columns],
    [EXPORT_SETTING_IDS.citationNotation, settings.citationNotation],
    [EXPORT_SETTING_IDS.notePlacement, settings.notePlacement],
    [EXPORT_SETTING_IDS.noteSectionLevel, String(settings.noteSectionLevel)],
    [EXPORT_SETTING_IDS.noteFormat, settings.noteFormat],
    [EXPORT_SETTING_IDS.headNoteShare, settings.headNoteShare],
    [EXPORT_SETTING_IDS.footNoteShare, settings.footNoteShare],
    [EXPORT_SETTING_IDS.headNoteFontSize, settings.headNoteFontSize],
    [EXPORT_SETTING_IDS.footNoteFontSize, settings.footNoteFontSize],
    [EXPORT_SETTING_IDS.noteRule, settings.noteRule],
    [EXPORT_SETTING_IDS.headingNumbers, settings.headingNumbers],
    [EXPORT_SETTING_IDS.headingNumberSeparator, settings.headingNumberSeparator]
  ];
}

export function createRegistryExportSettingsPort(registry: Pick<SettingsRegistry, "getValue" | "setValue">): ExportSettingsPort {
  const value = (id: string): unknown => {
    const result = registry.getValue(id);
    return result.kind === "value" ? result.value : undefined;
  };
  return {
    read() {
      const noteSectionLevel = value(EXPORT_SETTING_IDS.noteSectionLevel);
      return createExportPresentationSettings({
        paperSize: value(EXPORT_SETTING_IDS.paperSize),
        orientation: value(EXPORT_SETTING_IDS.orientation),
        paragraphIndent: value(EXPORT_SETTING_IDS.paragraphIndent),
        header: {
          left: value(EXPORT_SETTING_IDS.headerLeft),
          center: value(EXPORT_SETTING_IDS.headerCenter),
          right: value(EXPORT_SETTING_IDS.headerRight)
        },
        pageNumber: value(EXPORT_SETTING_IDS.pageNumber),
        margins: {
          top: value(EXPORT_SETTING_IDS.marginTop),
          right: value(EXPORT_SETTING_IDS.marginRight),
          bottom: value(EXPORT_SETTING_IDS.marginBottom),
          left: value(EXPORT_SETTING_IDS.marginLeft)
        },
        bodyFont: value(EXPORT_SETTING_IDS.bodyFont),
        headingFont: value(EXPORT_SETTING_IDS.headingFont),
        fontSize: value(EXPORT_SETTING_IDS.fontSize),
        lineHeight: value(EXPORT_SETTING_IDS.lineHeight),
        writingMode: value(EXPORT_SETTING_IDS.writingMode),
        columns: value(EXPORT_SETTING_IDS.columns),
        citationNotation: value(EXPORT_SETTING_IDS.citationNotation),
        notePlacement: value(EXPORT_SETTING_IDS.notePlacement),
        noteSectionLevel: noteSectionLevel === undefined ? undefined : Number(noteSectionLevel),
        noteFormat: value(EXPORT_SETTING_IDS.noteFormat),
        headNoteShare: value(EXPORT_SETTING_IDS.headNoteShare),
        footNoteShare: value(EXPORT_SETTING_IDS.footNoteShare),
        headNoteFontSize: value(EXPORT_SETTING_IDS.headNoteFontSize),
        footNoteFontSize: value(EXPORT_SETTING_IDS.footNoteFontSize),
        noteRule: value(EXPORT_SETTING_IDS.noteRule),
        headingNumbers: value(EXPORT_SETTING_IDS.headingNumbers),
        headingNumberSeparator: value(EXPORT_SETTING_IDS.headingNumberSeparator)
      });
    },
    apply(settings) {
      const failures: string[] = [];
      for (const [id, next] of entries(settings)) {
        const result = registry.setValue(id, next);
        if (result.kind === "updated") continue;
        failures.push(result.kind === "failed" ? result.message
          : result.kind === "invalid" ? result.failure.message
            : `${id} を変更できませんでした。`);
      }
      return failures;
    }
  };
}
