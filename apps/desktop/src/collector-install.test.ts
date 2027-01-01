/**
 * Source checks for the installer-side Collector registration (Collector shrink K1). The real
 * install / update / uninstall behaviour is checked on Windows (handoff notebook); NSIS cannot run here.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { COLLECTOR_MANIFEST_FILE_NAME, COLLECTOR_REGISTRY_KEYS } from "./collector-link";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => readFileSync(path.join(desktopRoot, relative), "utf8");
const nsh = read("packaging/collector-install.nsh");
const shortcut = read("packaging/installer-shortcut.nsh");
const builder = JSON.parse(read("packaging/electron-builder.json")) as {
  readonly extraResources: readonly { readonly from: string; readonly to: string; readonly filter?: readonly string[] }[];
  readonly nsis: Record<string, unknown>;
};
const macro = (name: string) => {
  const start = nsh.indexOf(`!macro ${name}`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return nsh.slice(start, nsh.indexOf("!macroend", start));
};

describe("Collector Host registration in the installer", () => {
  // INS-01
  it("installs per user only, keeps the assisted installer (custom pages) and never elevates", () => {
    expect(builder.nsis.oneClick).toBe(false);
    expect(builder.nsis.perMachine).toBe(false);
    expect(builder.nsis.allowElevation).toBe(false);
    expect(macro("customInstallMode")).toContain('StrCpy $isForceCurrentInstall "1"');
    // The skipped mode page used to be the first page: a welcome page keeps the installer from opening in the middle.
    expect(macro("customWelcomePage")).toContain("!insertmacro MUI_PAGE_WELCOME");
    expect(shortcut).toContain("collector-install.nsh");
    expect(shortcut).toContain("customPageAfterChangeDir");
  });

  // COL-01, COL-02
  it("registers Chrome and Edge (HKCU) to the manifest inside this installation, from customInstall", () => {
    const register = macro("MAGINALIA_RegisterCollectorHost");
    expect(register).toContain('${If} $installMode == "CurrentUser"');
    const expectedValue = '"$INSTDIR\\${MAGINALIA_COLLECTOR_HOST_DIR}\\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"';
    expect(register).toContain(`WriteRegStr HKCU "\${MAGINALIA_COLLECTOR_HOST_KEY_CHROME}" "" ${expectedValue}`);
    expect(register).toContain(`WriteRegStr HKCU "\${MAGINALIA_COLLECTOR_HOST_KEY_EDGE}" "" ${expectedValue}`);
    expect(nsh).toContain(`!define MAGINALIA_COLLECTOR_HOST_KEY_CHROME "${COLLECTOR_REGISTRY_KEYS.chrome.replace("HKEY_CURRENT_USER\\", "")}"`);
    expect(nsh).toContain(`!define MAGINALIA_COLLECTOR_HOST_KEY_EDGE "${COLLECTOR_REGISTRY_KEYS.edge.replace("HKEY_CURRENT_USER\\", "")}"`);
    expect(nsh).toContain('!define MAGINALIA_COLLECTOR_HOST_DIR "resources\\collector-host"');
    expect(nsh).toContain(`!define MAGINALIA_COLLECTOR_MANIFEST_NAME "${COLLECTOR_MANIFEST_FILE_NAME}"`);
    const install = shortcut.slice(shortcut.indexOf("!macro customInstall"));
    expect(install.slice(0, install.indexOf("!macroend"))).toContain("!insertmacro MAGINALIA_RegisterCollectorHost");
    // Only the two writable keys; never HKLM, never another host name.
    expect(nsh.match(/WriteRegStr/gu)).toHaveLength(2);
    expect(nsh).not.toMatch(/HKLM|WriteRegExpandStr|DeleteRegKey HKCU "Software\\(Google|Microsoft)/u);
  });

  // INS-04, INS-05
  it("unregisters on a real uninstall only, and only values that are ours", () => {
    const uninstall = macro("customUnInstall");
    expect(uninstall).toMatch(/\$\{ifNot\} \$\{isUpdated\}/u);
    expect(uninstall).toContain('$installMode == "CurrentUser"');
    expect(uninstall.match(/MAGINALIA_UnregisterIfOurs/gu)).toHaveLength(4);
    expect(uninstall).toContain('"$LOCALAPPDATA\\${MAGINALIA_COLLECTOR_LEGACY_PROGRAM_SUBPATH}\\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"');
    const unregister = macro("MAGINALIA_UnregisterIfOurs");
    expect(unregister).toContain('${AndIf} $R0 == "${expected}"');
    expect(unregister).toContain('DeleteRegKey /ifempty HKCU "${hostKey}"');
    // No file deletion at all: the old program folder is the user's to delete.
    expect(nsh).not.toMatch(/^\s*(Delete|RMDir)\b/mu);
  });

  // INS-07
  it("ends Host processes running from this installation silently before electron-builder's running-app check", () => {
    const check = macro("customCheckAppRunning");
    expect(check.indexOf("MAGINALIA_StopCollectorHost")).toBeLessThan(check.indexOf("_CHECK_APP_RUNNING"));
    expect(check).toContain("IS_POWERSHELL_AVAILABLE");
    const stop = macro("MAGINALIA_StopCollectorHost");
    expect(stop).toContain("Get-Process -Name 'MAGINALIA-Collector-Host'");
    expect(stop).toContain("StartsWith($$d, [System.StringComparison]::OrdinalIgnoreCase)");
    expect(stop).toContain('$INSTDIR\\${MAGINALIA_COLLECTOR_HOST_DIR}\\');
    // electron-builder skips these when customCheckAppRunning exists; _CHECK_APP_RUNNING needs them.
    expect(nsh).toContain('!include "getProcessInfo.nsh"');
    expect(nsh).toMatch(/^Var pid$/mu);
  });

  // INS-06
  // COL-01
  it("ships the static manifest next to the Host, with a relative path and the single allowed origin", () => {
    const manifest = JSON.parse(read(`packaging/collector-host/${COLLECTOR_MANIFEST_FILE_NAME}`)) as Record<string, unknown>;
    const hostSource = read("src/collector-native-host-product.ts");
    const id = /COLLECTOR_EXTENSION_ID = "([a-p]{32})"/u.exec(hostSource)?.[1];
    expect(manifest).toEqual({
      name: "org.maginalia.collector",
      description: "MAGINALIA Collector Native Messaging Host",
      path: "MAGINALIA-Collector-Host.exe",
      type: "stdio",
      allowed_origins: [`chrome-extension://${id}/`],
    });
    const host = builder.extraResources.find((entry) => entry.to === "collector-host");
    expect(host?.filter).toContain(COLLECTOR_MANIFEST_FILE_NAME);
    expect(host?.filter).toContain("MAGINALIA-Collector-Host.exe");
    expect(builder.extraResources.some((entry) => entry.to === "collector-extension")).toBe(true);
    expect(builder.extraResources.some((entry) => /windows-integration|collector-payload/u.test(entry.to))).toBe(false);
  });
});
