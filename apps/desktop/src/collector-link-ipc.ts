/**
 * Renderer-to-main contract of the Collector link (Collector shrink K1/K2, 2026-12-09).
 *
 * Since K1 the Desktop installer registers the Collector Host (packaging/collector-install.nsh) and the
 * app never writes the registry or places files. What is left for the app is to SHOW the state and to
 * help the user load the extension:
 *   - `status`: is the Host registered for Chrome / Edge with this installation's manifest, which
 *     extension version ships with this installation, when did the extension last reach the Host,
 *     and is the pre-K1 program folder still on disk;
 *   - `openBrowserExtensions` / `copyExtensionPath` / `revealExtensionFolder` / `revealLegacyFolder`:
 *     one-click helpers. The main process owns every path; none crosses this boundary.
 *
 * Shared by the main process, the preload and the renderer: no Electron, no Node imports.
 */

export const COLLECTOR_LINK_CHANNEL = "maginalia:collector-link";

export const COLLECTOR_BROWSER_IDS = ["chrome", "edge", "vivaldi"] as const;
export type CollectorBrowserId = (typeof COLLECTOR_BROWSER_IDS)[number];

/** Presentation only: what the wizard tells the user to click. The main process maps an id to its launcher. */
export interface CollectorBrowserCopy {
  readonly id: CollectorBrowserId;
  readonly displayName: string;
  readonly extensionsAddress: string;
  readonly developerModeLabel: string;
  readonly developerModeLocation: string;
  readonly loadUnpackedLabel: string;
}

export const COLLECTOR_BROWSERS: readonly CollectorBrowserCopy[] = Object.freeze([
  {
    id: "chrome",
    displayName: "Google Chrome",
    extensionsAddress: "chrome://extensions",
    developerModeLabel: "デベロッパー モード",
    developerModeLocation: "画面の右上",
    loadUnpackedLabel: "パッケージ化されていない拡張機能を読み込む",
  },
  {
    id: "edge",
    displayName: "Microsoft Edge",
    extensionsAddress: "edge://extensions",
    developerModeLabel: "開発者モード",
    developerModeLocation: "画面左のメニューの下部",
    loadUnpackedLabel: "展開して読み込み",
  },
  {
    id: "vivaldi",
    displayName: "Vivaldi",
    extensionsAddress: "vivaldi://extensions",
    developerModeLabel: "デベロッパー モード",
    developerModeLocation: "画面の右上",
    loadUnpackedLabel: "パッケージ化されていない拡張機能を読み込む",
  },
]);

export function collectorBrowserCopy(id: CollectorBrowserId): CollectorBrowserCopy {
  return COLLECTOR_BROWSERS.find((entry) => entry.id === id) ?? COLLECTOR_BROWSERS[0]!;
}

export const COLLECTOR_LINK_INTENTS = [
  "status",
  "openBrowserExtensions",
  "copyExtensionPath",
  "revealExtensionFolder",
  "revealLegacyFolder",
] as const;
export type CollectorLinkIntent = (typeof COLLECTOR_LINK_INTENTS)[number];

export interface CollectorLinkRequest {
  readonly intent: CollectorLinkIntent;
  /** `openBrowserExtensions` only: a table id, never a path or URL. */
  readonly browser?: CollectorBrowserId;
}

export function isCollectorLinkRequest(value: unknown): value is CollectorLinkRequest {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (!Object.keys(record).every((key) => key === "intent" || key === "browser")) return false;
  if (typeof record.intent !== "string" || !(COLLECTOR_LINK_INTENTS as readonly string[]).includes(record.intent)) return false;
  if (record.browser !== undefined) {
    if (record.intent !== "openBrowserExtensions") return false;
    if (typeof record.browser !== "string" || !(COLLECTOR_BROWSER_IDS as readonly string[]).includes(record.browser)) return false;
  }
  return true;
}

/**
 * Who owns one HKCU Native Messaging registration:
 * `ours` = this installation's manifest, `absent` = no value, `other` = any other value
 * (an older MAGINALIA, another copy, or something else), `unknown` = could not be read.
 */
export type CollectorRegistration = "ours" | "absent" | "other" | "unknown";

export interface CollectorLastContact {
  readonly contactedAt: string;
  readonly extensionVersion: string;
  readonly hostVersion: string;
}

export type CollectorLinkUnavailableReason = "not-windows" | "not-installed";

export type CollectorLinkStatus =
  /** Not a Windows installation made by the Desktop installer (development start, other OS). */
  | { readonly available: false; readonly reason: CollectorLinkUnavailableReason }
  | {
    readonly available: true;
    /** Chrome's key (Vivaldi and other Chromium browsers read it too) and Edge's key. */
    readonly registration: { readonly chrome: CollectorRegistration; readonly edge: CollectorRegistration };
    /** Version of the extension folder shipped with this installation, or `null` when it cannot be read. */
    readonly extensionVersion: string | null;
    /** The last `host_info` the Host recorded, or `null` when there is none (or it cannot be read). */
    readonly lastContact: CollectorLastContact | null;
    /** The pre-K1 program folder (%LOCALAPPDATA%\Programs\MAGINALIA Collector) still exists. */
    readonly legacyFolderPresent: boolean;
  };

export type CollectorLinkResponse =
  | { readonly kind: "invalid-request" }
  | { readonly kind: "status"; readonly status: CollectorLinkStatus }
  | { readonly kind: "browser-extensions"; readonly browser: CollectorBrowserId; readonly result: "opened" | "browser-not-found" | "failed" }
  | { readonly kind: "folder"; readonly intent: "copyExtensionPath" | "revealExtensionFolder" | "revealLegacyFolder"; readonly result: "done" | "unavailable" | "failed" };

/** A Host registration is usable when at least one browser key holds this installation's manifest. */
export function isCollectorHostRegistered(status: CollectorLinkStatus): boolean {
  return status.available && (status.registration.chrome === "ours" || status.registration.edge === "ours");
}

/** How recent a contact must be for the check button to say "connected". The Host rewrites an unchanged record at most once a minute. */
export const COLLECTOR_RECENT_CONTACT_MS = 10 * 60_000;

/** The extension reached the Host within the last ten minutes (a little clock slack into the future). */
export function isRecentCollectorContact(contact: CollectorLastContact | null, now: number): boolean {
  if (contact === null) return false;
  const at = Date.parse(contact.contactedAt);
  return Number.isFinite(at) && at >= now - COLLECTOR_RECENT_CONTACT_MS && at <= now + 60_000;
}
