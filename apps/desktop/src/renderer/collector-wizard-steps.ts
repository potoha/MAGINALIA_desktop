/**
 * Collector wizard, view model (Collector shrink K2 / C5, 2026-12-09).
 *
 * Three steps, no automatic polling, no repair or remove mode:
 *   1. 保存先の確認 — run the existing save-destination command (the main process shows the dialog);
 *   2. 拡張機能を読み込む — open the browser's extensions page, copy / reveal the extension folder;
 *   3. つながったか確かめる — one button reads the Host's last contact.
 * The installer registers the Host, so a missing registration is only explained (reinstall), never fixed here.
 *
 * Pure: `wizardView(state)` turns the state into words and buttons; the DOM layer renders it.
 */
import {
  COLLECTOR_BROWSERS,
  collectorBrowserCopy,
  isCollectorHostRegistered,
  isRecentCollectorContact,
  type CollectorBrowserId,
  type CollectorLastContact,
  type CollectorLinkStatus,
} from "../collector-link-ipc";
import type { CollectorSaveDestinationIpcResult } from "../collector-save-destination-ipc";

export const WIZARD_STEP_COUNT = 3;
export type WizardStep = 1 | 2 | 3;

export type WizardAction =
  | "configure-destination"
  | "choose-browser"
  | "open-extensions"
  | "copy-folder"
  | "reveal-folder"
  | "reveal-legacy"
  | "check-connection"
  | "retry-status"
  | "back"
  | "next"
  | "close";

export interface WizardState {
  /** `null` until the first status arrived. */
  readonly status: CollectorLinkStatus | null;
  readonly statusFailed?: boolean;
  readonly step: WizardStep;
  readonly browser: CollectorBrowserId;
  /** One line about the last action (polite live region). */
  readonly message: string | null;
  /** One line about a problem (alert live region). */
  readonly problem: string | null;
  /** Step 3: the result of the last check, or `null` before the first press. */
  readonly connection: "connected" | "waiting" | null;
  readonly busy: boolean;
}

export interface WizardButton {
  readonly action: WizardAction;
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  /** `choose-browser` only. */
  readonly browser?: CollectorBrowserId;
  readonly pressed?: boolean;
}

export type WizardBlock =
  | { readonly kind: "paragraph"; readonly text: string; readonly tone?: "muted" | "warning" }
  | { readonly kind: "steps"; readonly items: readonly string[] }
  | { readonly kind: "buttons"; readonly label: string; readonly buttons: readonly WizardButton[] };

export interface WizardView {
  readonly progress: string | null;
  /** Polite live region text ("" when none). */
  readonly message: string;
  /** Alert live region text ("" when none). */
  readonly problem: string;
  readonly title: string;
  readonly blocks: readonly WizardBlock[];
  readonly actions: readonly WizardButton[];
}

export function initialWizardState(): WizardState {
  return { status: null, statusFailed: false, step: 1, browser: "chrome", message: null, problem: null, connection: null, busy: false };
}

export const WIZARD_TITLE = "Collector 連携の設定";
const REINSTALL_TEXT = "ブラウザーとつなぐための連携プログラムが登録されていません。MAGINALIA のインストーラーをもう一度実行すると登録されます（本棚・原稿・設定は消えません）。";
const LEGACY_TEXT = "以前の版で使っていた Collector のフォルダーが残っています。新しいフォルダーを読み込んだ後なら、開いてフォルダーごと削除して構いません。";

export function formatContactTime(contactedAt: string): string {
  const date = new Date(contactedAt);
  if (!Number.isFinite(date.getTime())) return contactedAt;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function navigation(state: WizardState): readonly WizardButton[] {
  const buttons: WizardButton[] = [];
  if (state.step > 1) buttons.push({ action: "back", label: "戻る", disabled: state.busy });
  buttons.push(state.step < WIZARD_STEP_COUNT
    ? { action: "next", label: "次へ", primary: true, disabled: state.busy }
    : { action: "close", label: "閉じる", primary: true });
  return buttons;
}

export function wizardView(state: WizardState): WizardView {
  const view = buildView(state);
  return { ...view, message: state.message ?? "", problem: state.problem ?? "" };
}

function buildView(state: WizardState): Omit<WizardView, "message" | "problem"> {
  const status = state.status;
  if (status === null) {
    if (state.statusFailed === true) {
      return {
        progress: null,
        title: WIZARD_TITLE,
        blocks: [{ kind: "paragraph", text: "Collector 連携の状態を確認できませんでした。再試行してください。", tone: "warning" }],
        actions: [
          { action: "retry-status", label: "再試行", primary: true, disabled: state.busy },
          { action: "close", label: "閉じる" }
        ]
      };
    }
    return { progress: null, title: WIZARD_TITLE, blocks: [{ kind: "paragraph", text: "状態を確認しています…", tone: "muted" }], actions: [{ action: "close", label: "閉じる" }] };
  }
  if (!status.available) {
    const text = status.reason === "not-windows"
      ? "Collector 連携は Windows 版の MAGINALIA で使えます。"
      : "Collector 連携は、インストーラーで入れた MAGINALIA で使えます。この起動方法では設定できません。";
    return { progress: null, title: WIZARD_TITLE, blocks: [{ kind: "paragraph", text }], actions: [{ action: "close", label: "閉じる", primary: true }] };
  }
  const blocks: WizardBlock[] = [];
  if (!isCollectorHostRegistered(status)) blocks.push({ kind: "paragraph", text: REINSTALL_TEXT, tone: "warning" });
  const progress = `手順 ${state.step} / ${WIZARD_STEP_COUNT}`;

  if (state.step === 1) {
    blocks.push(
      { kind: "paragraph", text: "MAGINALIA Collector は、ブラウザーで読んでいるページの文章を、MAGINALIA の本棚（Private Shelf）に保存する拡張機能です。手順は 3 つです。" },
      { kind: "paragraph", text: "まず、集めた引用をどの本棚に保存するかを確かめます。下のボタンを押すと、いま設定している本棚の名前が表示されます。本棚のファイルは変更しません。" },
      { kind: "buttons", label: "保存先", buttons: [{ action: "configure-destination", label: "保存先を確認する", disabled: state.busy }] },
    );
    return { progress, title: "保存先を確かめる", blocks, actions: navigation(state) };
  }

  if (state.step === 2) {
    const browser = collectorBrowserCopy(state.browser);
    blocks.push(
      { kind: "paragraph", text: "次に、ブラウザーに拡張機能を読み込みます。お使いのブラウザーを選んでください。" },
      {
        kind: "buttons",
        label: "ブラウザー",
        buttons: COLLECTOR_BROWSERS.map((entry) => ({ action: "choose-browser" as const, label: entry.displayName, browser: entry.id, pressed: entry.id === state.browser })),
      },
      {
        kind: "steps",
        items: [
          `下の「${browser.displayName} で拡張機能の画面を開く」を押します（開かないときは、${browser.displayName} のアドレス欄に ${browser.extensionsAddress} と入力します）。`,
          `${browser.developerModeLocation}にある「${browser.developerModeLabel}」をオンにします。`,
          `「${browser.loadUnpackedLabel}」を押します。`,
          "フォルダーを選ぶ画面が出たら、下の「フォルダーの場所をコピー」を押し、画面上のアドレス欄に貼り付けて Enter を押し、「フォルダーの選択」を押します。",
          "一覧に「MAGINALIA Collector」が出れば完了です。",
        ],
      },
      {
        kind: "buttons",
        label: "操作",
        buttons: [
          { action: "open-extensions", label: `${browser.displayName} で拡張機能の画面を開く`, disabled: state.busy },
          { action: "copy-folder", label: "フォルダーの場所をコピー", disabled: state.busy },
          { action: "reveal-folder", label: "フォルダーを開く", disabled: state.busy },
        ],
      },
      { kind: "paragraph", text: "前の版で読み込んだことがある場合も、同じ手順で新しいフォルダーを読み込んでください。拡張機能を先に削除する必要はありません（削除すると、送信待ちの引用も消えてしまいます）。", tone: "muted" },
    );
    if (status.legacyFolderPresent) {
      blocks.push(
        { kind: "paragraph", text: LEGACY_TEXT, tone: "muted" },
        { kind: "buttons", label: "以前のフォルダー", buttons: [{ action: "reveal-legacy", label: "以前のフォルダーを開く", disabled: state.busy }] },
      );
    }
    return { progress, title: "拡張機能を読み込む", blocks, actions: navigation(state) };
  }

  blocks.push(
    { kind: "paragraph", text: "最後に、拡張機能と MAGINALIA がつながったかを確かめます。拡張機能を読み込むと「はじめに」の画面が開きます。開かないときは、ブラウザーのツールバーで MAGINALIA Collector のアイコンを押してください。そのあとで、下のボタンを押します。" },
    { kind: "buttons", label: "確認", buttons: [{ action: "check-connection", label: "つながったか確かめる", primary: state.connection === null, disabled: state.busy }] },
  );
  if (state.connection !== null) blocks.push(...connectionBlocks(state.connection, status.lastContact, isCollectorHostRegistered(status)));
  return { progress, title: "つながったか確かめる", blocks, actions: navigation(state) };
}

function connectionBlocks(connection: "connected" | "waiting", contact: CollectorLastContact | null, registered: boolean): WizardBlock[] {
  if (connection === "connected" && contact !== null) {
    return [{ kind: "paragraph", text: `つながりました（拡張機能 ${contact.extensionVersion}、${formatContactTime(contact.contactedAt)}）。これで、ブラウザーから本棚へ引用を保存できます。` }];
  }
  const blocks: WizardBlock[] = [{ kind: "paragraph", text: "まだ拡張機能からの連絡がありません。", tone: "warning" }];
  const hints = [
    "ブラウザーの拡張機能の一覧に「MAGINALIA Collector」が出ているか確かめてください。",
    "MAGINALIA Collector のアイコンを押して小さな画面を開き、もう一度ボタンを押してください。",
  ];
  if (!registered) hints.push("連携プログラムが登録されていません。MAGINALIA のインストーラーをもう一度実行してください。");
  blocks.push({ kind: "steps", items: hints });
  if (contact !== null) blocks.push({ kind: "paragraph", text: `最後に連絡があったのは ${formatContactTime(contact.contactedAt)} です。`, tone: "muted" });
  return blocks;
}

/** The step-3 result for a freshly read status. */
export function connectionResult(status: CollectorLinkStatus, now: number): "connected" | "waiting" {
  return status.available && isRecentCollectorContact(status.lastContact, now) ? "connected" : "waiting";
}

export function saveDestinationMessage(result: CollectorSaveDestinationIpcResult): { readonly message: string | null; readonly problem: string | null } {
  switch (result.kind) {
    case "configured":
    case "already-configured":
      return result.writesEnabled
        ? { message: "保存先を確認しました。次へ進んでください。", problem: null }
        : { message: null, problem: "保存先は設定しましたが、いまは保存できない状態です。表示された説明を確かめてください。" };
    case "cancelled":
      return { message: "保存先は変更していません。", problem: null };
    case "busy":
      return { message: null, problem: "別の操作の途中です。少し待ってからもう一度押してください。" };
    case "not-configured":
    case "cleared":
      return { message: null, problem: "本棚がまだ設定されていません。先に本棚を設定してください。" };
    case "error":
      return { message: null, problem: "保存先を確かめられませんでした。表示された説明を確かめてください。" };
  }
}
