/**
 * Composition root of the Notion link. The renderer entry calls it once. Palette, the File menu and any future
 * button dispatch the same command ids.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { showShelfCaptureNotice } from "../../shelf-capture/renderer/register";
import { NOTION_LINK_CATEGORY, NOTION_LINK_COMMANDS } from "../manifest";
import type { NotionPreloadApi } from "../shared/preload-api";
import { openNotionDialog } from "./notion-dialog";
import "./notion-link.css";

export interface RegisterNotionLinkDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: () => NotionPreloadApi | null;
  readonly refreshShelf?: () => void | Promise<void>;
  /** Asks before removing the key; defaults to window.confirm. */
  readonly confirm?: (message: string) => boolean;
}

export function registerNotionLink(deps: RegisterNotionLinkDeps): () => void {
  let open = false;
  const requireApi = (): NotionPreloadApi => {
    const api = deps.api();
    if (api === null) throw new Error("この環境では Notion と連携できません。");
    return api;
  };
  const withDialog = async (keyOnly: boolean): Promise<void> => {
    if (open) return;
    const api = requireApi();
    open = true;
    try {
      await openNotionDialog({
        document: deps.document,
        api,
        keyOnly,
        onImported: () => { void deps.refreshShelf?.(); }
      });
    } finally {
      open = false;
    }
  };
  const disconnect = async (): Promise<void> => {
    const api = requireApi();
    const ask = deps.confirm ?? ((text: string) => deps.document.defaultView?.confirm(text) ?? false);
    if (!ask("Notion の合鍵をこのパソコンから消しますか？取り込んだ引用は消えません。")) return;
    const result = await api.clearToken().catch(() => null);
    showShelfCaptureNotice(deps.document, result?.kind === "cleared" ? "Notion の合鍵を消しました。" : "合鍵を消せませんでした。", result?.kind === "cleared" ? "ok" : "error");
  };
  const handlers: Readonly<Record<string, () => Promise<void>>> = {
    "maginalia.notion.import": () => withDialog(false),
    "maginalia.notion.connect": () => withDialog(true),
    "maginalia.notion.disconnect": disconnect
  };
  const disposers = NOTION_LINK_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: NOTION_LINK_CATEGORY,
    keywords: command.keywords
  }, handlers[command.id]!));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
