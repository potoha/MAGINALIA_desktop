/**
 * Source checks for the downloading installer (specs/installer.md INS-08, INS-09). The download
 * itself is exercised on Windows by test/web-install-smoke.mjs.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => readFileSync(path.join(desktopRoot, relative), "utf8").replaceAll("\r\n", "\n");
const web = read("packaging/web-install.nsh");
const collector = read("packaging/collector-install.nsh");
const shortcut = read("packaging/installer-shortcut.nsh");
const finish = read("scripts/finish-installer.mjs");
const builder = JSON.parse(read("packaging/electron-builder.json")) as {
  readonly win: { readonly target: readonly { readonly target: string }[] };
  readonly extraResources: readonly { readonly from: string }[];
};
const macro = (source: string, name: string) => {
  const start = source.indexOf(`!macro ${name}`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("\n!macroend", start));
};

// INS-05: only the installer's own folders are deleted.
describe("the downloading installer", () => {
  it("carries neither the app package nor NDLOCR-Lite", () => {
    expect(builder.win.target.map((entry) => entry.target)).toEqual(["nsis-web"]);
    expect(builder.extraResources.some((entry) => /runtime\/ndlocr$/u.test(entry.from))).toBe(false);
    expect(shortcut).not.toContain("packaging\\runtime\\ndlocr\\*.*");
  });

  it("downloads and checks everything before the installed version is touched", () => {
    const check = macro(collector, "customCheckAppRunning");
    expect(check.indexOf("MAGINALIA_FetchPackages")).toBeLessThan(check.indexOf("MAGINALIA_StopCollectorHost"));
    const fetch = macro(web, "MAGINALIA_Fetch ");
    // Every path to Ready passes a hash comparison; nothing else jumps there.
    const ready = fetch.match(/^.*MAGINALIA_\$\{ID\}_Ready$/gmu) ?? [];
    expect(ready.map((line) => line.trim())).toEqual([
      'StrCmp $0 "${SHA512}" MAGINALIA_${ID}_Ready',
      'StrCmp $0 "${SHA512}" MAGINALIA_${ID}_Ready',
    ]);
    expect(fetch.slice(fetch.indexOf("MAGINALIA_${ID}_Stop:"), fetch.indexOf("MAGINALIA_${ID}_Ready:"))).toContain("Abort ");
    // electron-builder's own installApplicationFiles downloads without a hash check: it must stay replaced.
    expect(read("packaging/web-install-files.nsh")).toMatch(/!macroundef installApplicationFiles\n!macro installApplicationFiles\n/u);
    expect(macro(web, "MAGINALIA_FetchPackages")).toContain("web-install-files.nsh");
  });

  it("downloads from this version's Release, under the names the build gives the files", () => {
    expect(web).toContain("https://github.com/potoha/MAGINALIA_desktop/releases/download/v${VERSION}");
    expect(web).toContain('!define MAGINALIA_APP_PACKAGE "MAGINALIA-desktop-${VERSION}-app.7z"');
    expect(finish).toContain("MAGINALIA-desktop-${version}-app.7z");
  });

  it("keeps NDLOCR-Lite across updates and removes it with the app", () => {
    expect(web).toContain('!define MAGINALIA_COMPONENTS_DIR "$LOCALAPPDATA\\MAGINALIA-components"');
    const uninstall = macro(collector, "customUnInstall");
    expect(uninstall.indexOf("${ifNot} ${isUpdated}")).toBeLessThan(uninstall.indexOf("MAGINALIA_RemoveComponents"));
    // Only folders of its own are deleted.
    for (const line of web.match(/^\s*RMDir .*$/gmu) ?? []) expect(line).toMatch(/RMDir \/r "\$\{MAGINALIA_COMPONENTS_DIR\}(?:\\ndlocr)?"$/u);
  });

  it("pins one NDLOCR-Lite pack by URL and hash", () => {
    const pin = JSON.parse(read("packaging/ndlocr-pack.json")) as { file: string; url: string; sha512: string; contract: { version: string; manifestSha256: string } };
    expect(pin.file).toBe(`MAGINALIA-NDLOCR-Lite-${pin.contract.version}.7z`);
    expect(pin.url).toMatch(/^https:\/\/github\.com\/potoha\/MAGINALIA_desktop\/releases\/download\/v[\d.]+\/[^/]+$/u);
    expect(pin.url.endsWith(`/${pin.file}`)).toBe(true);
    expect(pin.sha512).toMatch(/^[0-9a-f]{128}$/u);
    expect(pin.contract.manifestSha256).toMatch(/^[0-9a-f]{64}$/u);
  });
});
