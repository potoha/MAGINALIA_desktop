/**
 * Collector link, main process (Collector shrink K1, 2026-12-09).
 *
 * The installer registers the Host (packaging/collector-install.nsh). This module only READS:
 *   - the default value of the two HKCU Native Messaging keys, through `reg.exe export` (the exported
 *     file is UTF-16, so a Japanese user name survives, unlike `reg query` console output);
 *   - the version in `<resources>/collector-extension/manifest.json`;
 *   - the Host's contact record `%LOCALAPPDATA%\MAGINALIA\integration\collector-contact.json`;
 *   - whether the pre-K1 program folder still exists.
 * and offers four helpers (open a browser's extensions page, copy / reveal the extension folder,
 * reveal the old folder). It never writes the registry and never deletes anything: the old folder
 * is the user's to delete (development philosophy §4).
 *
 * Every side effect is injected, so the logic is tested on Linux.
 */
import * as path from "node:path";
import {
  type CollectorBrowserId,
  type CollectorLastContact,
  type CollectorLinkRequest,
  type CollectorLinkResponse,
  type CollectorLinkStatus,
  type CollectorRegistration,
  isCollectorLinkRequest,
} from "./collector-link-ipc.js";

export const COLLECTOR_HOST_NAME = "org.maginalia.collector";
export const COLLECTOR_MANIFEST_FILE_NAME = "org.maginalia.collector.json";
export const COLLECTOR_REGISTRY_KEYS = Object.freeze({
  chrome: `HKEY_CURRENT_USER\\Software\\Google\\Chrome\\NativeMessagingHosts\\${COLLECTOR_HOST_NAME}`,
  edge: `HKEY_CURRENT_USER\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${COLLECTOR_HOST_NAME}`,
});
/** The A/B program folder the app itself managed before K1, relative to %LOCALAPPDATA%. */
export const COLLECTOR_LEGACY_PROGRAM_SUBPATH = ["Programs", "MAGINALIA Collector"] as const;
export const COLLECTOR_CONTACT_RELATIVE_PATH = ["MAGINALIA", "integration", "collector-contact.json"] as const;

/** Fixed launchers: the executable name is resolved by Windows through "App Paths" (ShellExecute). */
export const COLLECTOR_BROWSER_LAUNCHERS: Readonly<Record<CollectorBrowserId, { readonly executable: string; readonly url: string }>> = Object.freeze({
  chrome: { executable: "chrome.exe", url: "chrome://extensions/" },
  edge: { executable: "msedge.exe", url: "edge://extensions/" },
  vivaldi: { executable: "vivaldi.exe", url: "vivaldi://extensions/" },
});

const MAX_SMALL_FILE_BYTES = 64 * 1024;

export interface CollectorLinkDependencies {
  /** `process.platform === "win32" && app.isPackaged`. */
  readonly installed: boolean;
  readonly platform: NodeJS.Platform;
  /** `process.resourcesPath` of this installation. */
  readonly resourcesPath: string;
  /** %LOCALAPPDATA% (native known folder), or `undefined` when it cannot be resolved. */
  readonly localAppDataPath: () => string | undefined;
  /** Default value of an HKCU key: a string, `null` when the key or value does not exist, `undefined` when it cannot be read. */
  readonly readRegistryDefault: (key: string) => Promise<string | null | undefined>;
  /** Whether an executable is registered under "App Paths" (HKCU or HKLM). */
  readonly browserRegistered: (executable: string) => Promise<boolean>;
  /** Starts `executable url` through ShellExecute. Resolves `false` when it could not be started. */
  readonly launchBrowser: (executable: string, url: string) => Promise<boolean>;
  /** A regular file's bytes up to `maxBytes`, `null` when missing, not a regular file, or larger. */
  readonly readSmallFile: (target: string, maxBytes: number) => Promise<Uint8Array | null>;
  readonly directoryExists: (target: string) => Promise<boolean>;
  readonly copyText: (text: string) => void;
  /** Opens a folder in Explorer; resolves `false` on failure. */
  readonly openFolder: (target: string) => Promise<boolean>;
}

export interface CollectorLink {
  handle(value: unknown): Promise<CollectorLinkResponse>;
  status(): Promise<CollectorLinkStatus>;
  /** The folder the user loads into the browser (main process only; never sent to the renderer). */
  extensionFolder(): string;
}

export function collectorManifestPath(resourcesPath: string): string {
  return path.win32.join(resourcesPath, "collector-host", COLLECTOR_MANIFEST_FILE_NAME);
}

export function collectorExtensionFolder(resourcesPath: string): string {
  return path.win32.join(resourcesPath, "collector-extension");
}

/** Windows paths compare case-insensitively; trailing separators and `/` vs `\` do not matter. */
export function sameWindowsPath(left: string, right: string): boolean {
  const normalize = (value: string) => path.win32.normalize(value.trim()).replace(/[\\/]+$/u, "").toLowerCase();
  return normalize(left) === normalize(right);
}

export function classifyRegistration(value: string | null | undefined, expectedManifest: string): CollectorRegistration {
  if (value === undefined) return "unknown";
  if (value === null || value.length === 0) return "absent";
  return sameWindowsPath(value, expectedManifest) ? "ours" : "other";
}

/**
 * The default value (`@=`) of `key` in a `reg export` file (text already decoded). `null` when the key is
 * there without a string default value. Only REG_SZ (`@="..."`) counts; anything else is returned as
 * the raw text so that it never classifies as ours.
 */
export function parseRegExportDefault(text: string, key: string): string | null {
  const lines = text.replace(/^﻿/u, "").split(/\r?\n/u);
  let inKey = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith("[")) {
      inKey = line.slice(1, -1).toLowerCase() === key.toLowerCase();
      continue;
    }
    if (!inKey || !line.startsWith("@=")) continue;
    const value = line.slice(2);
    if (!value.startsWith("\"") || !value.endsWith("\"") || value.length < 2) return value;
    return value.slice(1, -1).replace(/\\(.)/gu, "$1");
  }
  return null;
}

export function parseCollectorContact(bytes: Uint8Array | null): CollectorLastContact | null {
  if (bytes === null) return null;
  try {
    const record = JSON.parse(Buffer.from(bytes).toString("utf8")) as Record<string, unknown> | null;
    if (record === null || typeof record !== "object" || record.version !== 1) return null;
    const { contactedAt, extensionVersion, hostVersion } = record;
    if (typeof contactedAt !== "string" || !Number.isFinite(Date.parse(contactedAt))) return null;
    if (typeof extensionVersion !== "string" || extensionVersion.length > 64) return null;
    if (typeof hostVersion !== "string" || hostVersion.length > 64) return null;
    return { contactedAt, extensionVersion, hostVersion };
  } catch {
    return null;
  }
}

function parseExtensionVersion(bytes: Uint8Array | null): string | null {
  if (bytes === null) return null;
  try {
    const manifest = JSON.parse(Buffer.from(bytes).toString("utf8")) as { version?: unknown } | null;
    return typeof manifest?.version === "string" && /^[0-9][0-9.]{0,31}$/u.test(manifest.version) ? manifest.version : null;
  } catch {
    return null;
  }
}

export function createCollectorLink(deps: CollectorLinkDependencies): CollectorLink {
  const manifestPath = collectorManifestPath(deps.resourcesPath);
  const extensionFolder = collectorExtensionFolder(deps.resourcesPath);
  const legacyFolder = (): string | undefined => {
    const base = safeLocalAppData();
    return base === undefined ? undefined : path.win32.join(base, ...COLLECTOR_LEGACY_PROGRAM_SUBPATH);
  };
  function safeLocalAppData(): string | undefined {
    try {
      const value = deps.localAppDataPath();
      return typeof value === "string" && /^[A-Za-z]:\\/u.test(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  async function status(): Promise<CollectorLinkStatus> {
    if (deps.platform !== "win32") return { available: false, reason: "not-windows" };
    if (!deps.installed) return { available: false, reason: "not-installed" };
    const read = async (key: string): Promise<CollectorRegistration> => {
      try {
        return classifyRegistration(await deps.readRegistryDefault(key), manifestPath);
      } catch {
        return "unknown";
      }
    };
    const [chrome, edge] = await Promise.all([read(COLLECTOR_REGISTRY_KEYS.chrome), read(COLLECTOR_REGISTRY_KEYS.edge)]);
    const extensionVersion = parseExtensionVersion(await deps.readSmallFile(path.win32.join(extensionFolder, "manifest.json"), MAX_SMALL_FILE_BYTES).catch(() => null));
    const base = safeLocalAppData();
    const lastContact = base === undefined
      ? null
      : parseCollectorContact(await deps.readSmallFile(path.win32.join(base, ...COLLECTOR_CONTACT_RELATIVE_PATH), 4096).catch(() => null));
    const legacy = legacyFolder();
    const legacyFolderPresent = legacy === undefined ? false : await deps.directoryExists(legacy).catch(() => false);
    return { available: true, registration: { chrome, edge }, extensionVersion, lastContact, legacyFolderPresent };
  }

  async function handle(value: unknown): Promise<CollectorLinkResponse> {
    if (!isCollectorLinkRequest(value)) return { kind: "invalid-request" };
    const request: CollectorLinkRequest = value;
    switch (request.intent) {
      case "status":
        return { kind: "status", status: await status() };
      case "openBrowserExtensions": {
        const browser = request.browser ?? "chrome";
        if (deps.platform !== "win32") return { kind: "browser-extensions", browser, result: "failed" };
        const launcher = COLLECTOR_BROWSER_LAUNCHERS[browser];
        try {
          if (!await deps.browserRegistered(launcher.executable)) return { kind: "browser-extensions", browser, result: "browser-not-found" };
          return { kind: "browser-extensions", browser, result: await deps.launchBrowser(launcher.executable, launcher.url) ? "opened" : "failed" };
        } catch {
          return { kind: "browser-extensions", browser, result: "failed" };
        }
      }
      case "copyExtensionPath":
      case "revealExtensionFolder":
      case "revealLegacyFolder": {
        const intent = request.intent;
        const current = await status();
        if (!current.available) return { kind: "folder", intent, result: "unavailable" };
        const target = intent === "revealLegacyFolder" ? (current.legacyFolderPresent ? legacyFolder() : undefined) : extensionFolder;
        if (target === undefined) return { kind: "folder", intent, result: "unavailable" };
        try {
          if (intent === "copyExtensionPath") {
            deps.copyText(target);
            return { kind: "folder", intent, result: "done" };
          }
          return { kind: "folder", intent, result: await deps.openFolder(target) ? "done" : "failed" };
        } catch {
          return { kind: "folder", intent, result: "failed" };
        }
      }
    }
  }

  return { handle, status, extensionFolder: () => extensionFolder };
}
