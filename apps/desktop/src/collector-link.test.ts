import { describe, expect, it } from "vitest";
import {
  COLLECTOR_REGISTRY_KEYS,
  classifyRegistration,
  collectorExtensionFolder,
  collectorManifestPath,
  createCollectorLink,
  parseCollectorContact,
  parseRegExportDefault,
  sameWindowsPath,
  type CollectorLinkDependencies,
} from "./collector-link";
import { isCollectorHostRegistered, isCollectorLinkRequest, isRecentCollectorContact } from "./collector-link-ipc";

const RESOURCES = "C:\\Users\\山田 花子\\AppData\\Local\\Programs\\MAGINALIA Alpha2 Wild Berry\\resources";
const LOCAL = "C:\\Users\\山田 花子\\AppData\\Local";
const MANIFEST = `${RESOURCES}\\collector-host\\org.maginalia.collector.json`;

function deps(overrides: Partial<CollectorLinkDependencies> = {}): CollectorLinkDependencies & { calls: string[] } {
  const calls: string[] = [];
  const files = new Map<string, Uint8Array>([
    [`${RESOURCES}\\collector-extension\\manifest.json`, Buffer.from(JSON.stringify({ manifest_version: 3, version: "0.3.0" }))],
  ]);
  return {
    calls,
    installed: true,
    platform: "win32",
    resourcesPath: RESOURCES,
    localAppDataPath: () => LOCAL,
    readRegistryDefault: async (key) => (key === COLLECTOR_REGISTRY_KEYS.chrome ? MANIFEST : null),
    browserRegistered: async () => true,
    launchBrowser: async (executable, url) => { calls.push(`launch ${executable} ${url}`); return true; },
    readSmallFile: async (target) => files.get(target) ?? null,
    directoryExists: async () => false,
    copyText: (text) => { calls.push(`copy ${text}`); },
    openFolder: async (target) => { calls.push(`open ${target}`); return true; },
    ...overrides,
  };
}

// COL-01, COL-07
describe("Collector link paths and parsing", () => {
  it("derives the manifest and extension folder from this installation's resources only", () => {
    expect(collectorManifestPath(RESOURCES)).toBe(MANIFEST);
    expect(collectorExtensionFolder(RESOURCES)).toBe(`${RESOURCES}\\collector-extension`);
  });

  it("classifies a registration case-insensitively and never treats a foreign path as ours", () => {
    expect(classifyRegistration(MANIFEST.toUpperCase(), MANIFEST)).toBe("ours");
    expect(classifyRegistration(`${MANIFEST}\\`, MANIFEST)).toBe("ours");
    expect(classifyRegistration(`${LOCAL}\\Programs\\MAGINALIA Collector\\org.maginalia.collector.json`, MANIFEST)).toBe("other");
    expect(classifyRegistration(null, MANIFEST)).toBe("absent");
    expect(classifyRegistration("", MANIFEST)).toBe("absent");
    expect(classifyRegistration(undefined, MANIFEST)).toBe("unknown");
    expect(sameWindowsPath("C:/a/b", "c:\\A\\B\\")).toBe(true);
  });

  it("reads the default REG_SZ value of the exact key from a reg export file, Japanese user names included", () => {
    const key = COLLECTOR_REGISTRY_KEYS.chrome;
    const text = [
      "\uFEFFWindows Registry Editor Version 5.00",
      "",
      `[${key}\\child]`,
      "@=\"C:\\\\wrong\"",
      "",
      `[${key}]`,
      `@="${MANIFEST.replace(/\\/gu, "\\\\")}"`,
      "\"other\"=\"x\"",
      "",
    ].join("\r\n");
    expect(parseRegExportDefault(text, key)).toBe(MANIFEST);
    expect(parseRegExportDefault(`[${key}]\r\n"other"="x"\r\n`, key)).toBeNull();
    expect(parseRegExportDefault(`[${key}]\r\n@=hex(2):43,00\r\n`, key)).toBe("hex(2):43,00");
    expect(parseRegExportDefault(`[${key}]\r\n@="a\\"b"\r\n`, key)).toBe("a\"b");
  });

  it("accepts only a well-formed contact record", () => {
    const ok = { version: 1, protocol: "p", hostVersion: "0.2.1", extensionVersion: "0.3.0", contactedAt: "2026-12-09T03:00:00.000Z" };
    expect(parseCollectorContact(Buffer.from(JSON.stringify(ok)))).toEqual({ contactedAt: ok.contactedAt, extensionVersion: "0.3.0", hostVersion: "0.2.1" });
    expect(parseCollectorContact(Buffer.from(JSON.stringify({ ...ok, version: 2 })))).toBeNull();
    expect(parseCollectorContact(Buffer.from(JSON.stringify({ ...ok, contactedAt: "yesterday" })))).toBeNull();
    expect(parseCollectorContact(Buffer.from("{"))).toBeNull();
    expect(parseCollectorContact(null)).toBeNull();
  });

  // WIZ-12
  it("counts a contact as recent for ten minutes", () => {
    const now = Date.parse("2026-12-09T03:10:00.000Z");
    const contact = (at: string) => ({ contactedAt: at, extensionVersion: "0.3.0", hostVersion: "0.2.1" });
    expect(isRecentCollectorContact(contact("2026-12-09T03:00:00.000Z"), now)).toBe(true);
    expect(isRecentCollectorContact(contact("2026-12-09T02:59:59.000Z"), now)).toBe(false);
    expect(isRecentCollectorContact(contact("2026-12-09T03:30:00.000Z"), now)).toBe(false);
    expect(isRecentCollectorContact(null, now)).toBe(false);
  });
});

describe("Collector link status", () => {
  it("is unavailable outside an installed Windows build and reads nothing", async () => {
    let reads = 0;
    const counting = { readRegistryDefault: async () => { reads += 1; return null; } };
    expect(await createCollectorLink(deps({ ...counting, platform: "linux" })).status()).toEqual({ available: false, reason: "not-windows" });
    expect(await createCollectorLink(deps({ ...counting, installed: false })).status()).toEqual({ available: false, reason: "not-installed" });
    expect(reads).toBe(0);
  });

  it("reports registration per browser, the shipped extension version, the last contact and the old folder", async () => {
    const contact = { version: 1, protocol: "p", hostVersion: "0.2.1", extensionVersion: "0.3.0", contactedAt: "2026-12-09T03:00:00.000Z" };
    const link = createCollectorLink(deps({
      readRegistryDefault: async (key) => (key === COLLECTOR_REGISTRY_KEYS.chrome ? MANIFEST : `${LOCAL}\\Programs\\MAGINALIA Collector\\org.maginalia.collector.json`),
      readSmallFile: async (target) => {
        if (target === `${RESOURCES}\\collector-extension\\manifest.json`) return Buffer.from(JSON.stringify({ version: "0.3.0" }));
        if (target === `${LOCAL}\\MAGINALIA\\integration\\collector-contact.json`) return Buffer.from(JSON.stringify(contact));
        return null;
      },
      directoryExists: async (target) => target === `${LOCAL}\\Programs\\MAGINALIA Collector`,
    }));
    const status = await link.status();
    expect(status).toEqual({
      available: true,
      registration: { chrome: "ours", edge: "other" },
      extensionVersion: "0.3.0",
      lastContact: { contactedAt: contact.contactedAt, extensionVersion: "0.3.0", hostVersion: "0.2.1" },
      legacyFolderPresent: true,
    });
    expect(isCollectorHostRegistered(status)).toBe(true);
  });

  it("fails soft: an unreadable key is unknown, a missing LocalAppData means no contact and no old folder", async () => {
    const status = await createCollectorLink(deps({
      readRegistryDefault: async () => { throw new Error("boom"); },
      localAppDataPath: () => { throw new Error("no addon"); },
      readSmallFile: async () => null,
    })).status();
    expect(status).toEqual({ available: true, registration: { chrome: "unknown", edge: "unknown" }, extensionVersion: null, lastContact: null, legacyFolderPresent: false });
    expect(isCollectorHostRegistered(status)).toBe(false);
  });

  // COL-13
  it("never carries a path to the renderer", async () => {
    const response = await createCollectorLink(deps({ directoryExists: async () => true })).handle({ intent: "status" });
    expect(JSON.stringify(response)).not.toContain("C:\\");
    expect(JSON.stringify(response)).not.toContain("山田");
  });
});

// COL-13, COL-17
describe("Collector link helpers", () => {
  it("rejects anything but the enumerated intents", async () => {
    const link = createCollectorLink(deps());
    for (const bad of [null, { intent: "setup" }, { intent: "status", path: "C:\\x" }, { intent: "openBrowserExtensions", browser: "brave" }, { intent: "copyExtensionPath", browser: "chrome" }]) {
      expect(isCollectorLinkRequest(bad)).toBe(false);
      expect(await link.handle(bad)).toEqual({ kind: "invalid-request" });
    }
  });

  it("opens a browser's extensions page through its fixed launcher, or says the browser is missing", async () => {
    const d = deps({ browserRegistered: async (executable) => executable !== "vivaldi.exe" });
    const link = createCollectorLink(d);
    expect(await link.handle({ intent: "openBrowserExtensions", browser: "edge" })).toEqual({ kind: "browser-extensions", browser: "edge", result: "opened" });
    expect(await link.handle({ intent: "openBrowserExtensions" })).toEqual({ kind: "browser-extensions", browser: "chrome", result: "opened" });
    expect(await link.handle({ intent: "openBrowserExtensions", browser: "vivaldi" })).toEqual({ kind: "browser-extensions", browser: "vivaldi", result: "browser-not-found" });
    expect(d.calls).toEqual(["launch msedge.exe edge://extensions/", "launch chrome.exe chrome://extensions/"]);
    const failing = createCollectorLink(deps({ launchBrowser: async () => false }));
    expect(await failing.handle({ intent: "openBrowserExtensions", browser: "chrome" })).toEqual({ kind: "browser-extensions", browser: "chrome", result: "failed" });
  });

  // WIZ-11
  it("copies or reveals only the fixed folders, and the old folder only when it exists", async () => {
    const d = deps();
    const link = createCollectorLink(d);
    expect(await link.handle({ intent: "copyExtensionPath" })).toEqual({ kind: "folder", intent: "copyExtensionPath", result: "done" });
    expect(await link.handle({ intent: "revealExtensionFolder" })).toEqual({ kind: "folder", intent: "revealExtensionFolder", result: "done" });
    expect(await link.handle({ intent: "revealLegacyFolder" })).toEqual({ kind: "folder", intent: "revealLegacyFolder", result: "unavailable" });
    expect(d.calls).toEqual([`copy ${RESOURCES}\\collector-extension`, `open ${RESOURCES}\\collector-extension`]);

    const legacy = deps({ directoryExists: async () => true });
    expect(await createCollectorLink(legacy).handle({ intent: "revealLegacyFolder" })).toEqual({ kind: "folder", intent: "revealLegacyFolder", result: "done" });
    expect(legacy.calls).toEqual([`open ${LOCAL}\\Programs\\MAGINALIA Collector`]);

    const devStart = createCollectorLink(deps({ installed: false }));
    expect(await devStart.handle({ intent: "copyExtensionPath" })).toEqual({ kind: "folder", intent: "copyExtensionPath", result: "unavailable" });
  });

  it("never deletes or writes: the dependency surface has no such operation", () => {
    const surface = Object.keys(deps()).filter((key) => key !== "calls");
    expect(surface.filter((key) => /write|delete|remove|unlink|register(?!ed)|rename|mkdir/iu.test(key))).toEqual([]);
  });
});
