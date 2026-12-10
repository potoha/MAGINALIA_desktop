/**
 * Collector commands (Collector shrink K1/K2). Menus, the Palette and the first-run card dispatch these
 * IDs; none carries a second implementation. Since K1 there is no repair, remove or notice command:
 * the installer registers and the uninstaller removes the Host.
 */
import { collectorBrowserCopy, type CollectorLinkRequest, type CollectorLinkResponse } from "../collector-link-ipc";
import type { CollectorSaveDestinationIpcResult } from "../collector-save-destination-ipc";
import type { CommandRegistry } from "./command-registry";
import { openCollectorWizard, type CollectorWizardDeps } from "./collector-wizard";

export const COLLECTOR_SETUP_COMMAND = "maginalia.collector.setup";
export const COLLECTOR_OPEN_BROWSER_EXTENSIONS_COMMAND = "maginalia.collector.openBrowserExtensions";

const UNAVAILABLE_MESSAGE = "Collector 連携はこの環境では使えません。";

/** The wizard opener for this runtime's preload API, or `null` when the wizard cannot work. `open` is injectable for tests. */
export function createCollectorWizardOpener(
  api: {
    readonly runCollectorLink?: CollectorWizardDeps["runCollectorLink"];
    readonly configureCollectorSaveDestination?: () => Promise<CollectorSaveDestinationIpcResult>;
  },
  open: (deps: CollectorWizardDeps) => unknown = openCollectorWizard,
): (() => void) | null {
  const run = api.runCollectorLink;
  const configure = api.configureCollectorSaveDestination;
  if (typeof run !== "function" || typeof configure !== "function") return null;
  return () => {
    open({
      runCollectorLink: (request) => run.call(api, request),
      configureCollectorSaveDestination: () => configure.call(api),
    });
  };
}

export interface CollectorCommandDependencies {
  readonly run: ((request: CollectorLinkRequest) => Promise<CollectorLinkResponse>) | null;
  readonly openWizard: (() => void) | null;
}

export function registerCollectorCommands(registry: CommandRegistry, dependencies: CollectorCommandDependencies): void {
  registry.register({
    id: COLLECTOR_SETUP_COMMAND,
    title: "Collector 連携を設定",
    description: "Open the three-step guide that connects the MAGINALIA Collector browser extension.",
    category: "Collector",
    keywords: ["collector", "chrome", "edge", "browser", "extension", "setup", "check", "ブラウザー", "連携", "設定", "確認"]
  }, () => {
    if (dependencies.openWizard === null) throw new Error(UNAVAILABLE_MESSAGE);
    dependencies.openWizard();
  });

  registry.register({
    id: COLLECTOR_OPEN_BROWSER_EXTENSIONS_COMMAND,
    title: "ブラウザーで拡張機能の画面を開く",
    description: "Open Google Chrome's extensions page so the MAGINALIA Collector can be loaded.",
    category: "Collector",
    keywords: ["collector", "chrome", "browser", "extensions", "ブラウザー", "拡張機能"]
  }, async () => {
    if (dependencies.run === null) throw new Error(UNAVAILABLE_MESSAGE);
    const response = await dependencies.run({ intent: "openBrowserExtensions", browser: "chrome" });
    if (response.kind === "browser-extensions" && response.result === "opened") return;
    const chrome = collectorBrowserCopy("chrome");
    throw new Error(`${chrome.displayName} の拡張機能の画面を開けませんでした。アドレス欄に ${chrome.extensionsAddress} と入力してください。`);
  });
}
