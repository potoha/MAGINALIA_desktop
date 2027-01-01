import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");
const installerScriptPath = path.join(repositoryRoot, "apps/desktop/packaging/installer-shortcut.nsh");

// INS-03
describe("optional Desktop shortcut installer policy", () => {
  it("checks for same-name links and omits uninstall deletion from the NSIS hook", async () => {
    const source = await readFile(installerScriptPath, "utf8");
    const existenceCheck = source.indexOf('IfFileExists "$DESKTOP\\MAGINALIA.lnk" MAGINALIA_DesktopShortcutConflict');
    const createShortcut = source.indexOf('CreateShortCut "$DESKTOP\\MAGINALIA.lnk"');

    expect(source).toContain("${NSD_Uncheck} $MAGINALIA_DESKTOP_SHORTCUT_CHECKBOX");
    expect(existenceCheck).toBeGreaterThanOrEqual(0);
    expect(createShortcut).toBeGreaterThan(existenceCheck);
    expect(source).toContain('MessageBox MB_ICONEXCLAMATION|MB_OK "同じ名前のショートカットがあるため、デスクトップには追加しませんでした。"');
    expect(source).not.toContain("maginalia-desktop-shortcut-created");
    expect(source).not.toContain('Delete "$DESKTOP\\MAGINALIA.lnk"');
    expect(source).not.toContain("!macro customUnInstall");
  });

  it.each([
    ["ALPHA1", "MAGINALIA desktop α1"],
    ["PRERELEASE", "MAGINALIA α2 wild berry"],
    ["ALPHA2", "MAGINALIA Alpha2 Wild Berry"],
  ])("retires the %s Desktop shortcut on upgrade", async (release, name) => {
    const source = await readFile(installerScriptPath, "utf8");

    expect(source).toContain(`!define MAGINALIA_${release}_NAME "${name}"`);
    expect(source).toContain(`!insertmacro MAGINALIA_RetireOldDesktopShortcut ${release}\n`);
  });

  it("deletes an old shortcut only when it targets the old-named executable in the install directory", async () => {
    const source = await readFile(installerScriptPath, "utf8");

    expect(source).toContain('IfFileExists "$DESKTOP\\${MAGINALIA_${RELEASE}_NAME}.lnk" 0 MAGINALIA_${RELEASE}_ShortcutDone');
    expect(source).toContain('t "$INSTDIR\\${MAGINALIA_${RELEASE}_NAME}.exe"');
    // The link is deleted by the target comparison itself, never unconditionally.
    expect(source).toContain("if($$l.TargetPath -ieq $$env:MAGINALIA_OLD_EXE){Remove-Item -LiteralPath $$env:MAGINALIA_OLD_LNK;exit 0}else{exit 3}");
    expect(source).not.toMatch(/^\s*Delete\s/mu);
    expect(source).toContain('${OrIf} $MAGINALIA_OLD_LINK_REMOVED == "1"');
  });
});
