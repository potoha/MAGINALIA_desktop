import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../../../renderer/command-registry";
import { SYNC_COMMAND_IDS } from "../../../sync/sync-commands";
import type { BackupStatusView } from "../shared/ipc-contract";
import type { BackupPreloadApi } from "../shared/preload-api";
import { registerBackupSync } from "./register";

class FakeElement {
  public readonly tagName: string;
  public className = "";
  public textContent = "";
  public hidden = false;
  public disabled = false;
  public open = false;
  public checked = false;
  public value = "";
  public dataset: Record<string, string> = {};
  public title = "";
  public attrs: Record<string, string> = {};
  public children: FakeElement[] = [];
  public parentElement: FakeElement | null = null;
  private readonly listeners = new Map<string, Array<() => void>>();

  public constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  public setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }

  public append(...nodes: Array<FakeElement | string>): void {
    for (const node of nodes) {
      if (typeof node === "string") {
        const text = new FakeElement("#text");
        text.textContent = node;
        this.children.push(text);
      } else {
        node.parentElement = this;
        this.children.push(node);
      }
    }
  }

  public replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.children = [];
    this.append(...nodes);
  }

  public addEventListener(type: string, handler: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  public querySelector(): FakeElement | null {
    return null;
  }

  public change(): void {
    for (const handler of this.listeners.get("change") ?? []) handler();
  }

  public click(): void {
    for (const handler of this.listeners.get("click") ?? []) handler();
  }

  public showModal(): void {
    this.open = true;
  }

  public close(): void {
    this.open = false;
    for (const handler of this.listeners.get("close") ?? []) handler();
  }

  public remove(): void {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    }
  }

  public findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      if (predicate(node)) out.push(node);
      for (const child of node.children) visit(child);
    };
    visit(this);
    return out;
  }
}

function makeFakeDocument() {
  const body = new FakeElement("body");
  const confirm = vi.fn(() => true);
  const doc = {
    body,
    defaultView: { confirm },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_namespace: string, tag: string) => new FakeElement(tag),
  };
  return { doc: doc as unknown as Document, body, confirm };
}

const CONNECTED_STATUS: BackupStatusView = {
  available: true,
  unavailableReason: null,
  connected: true,
  accountLogin: "alice",
  hasFolder: true,
  state: "SYNCED",
  unsent: false,
  reviewCause: null,
  label: "バックアップ済み",
  note: null,
  detail: null,
  findings: [],
  projects: null,
  heldByWorkdesk: false,
  send: "manual",
  lastSyncAt: null,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The feature mounted on a fake page, answering `status` until a method of `overrides` says otherwise. */
function mount(status: BackupStatusView, overrides: Record<string, unknown> = {}, extra: Partial<Parameters<typeof registerBackupSync>[0]> = {}) {
  const { doc, body } = makeFakeDocument();
  const host = new FakeElement("div");
  const commands = new CommandRegistry();
  const done = async () => ({ kind: "done" as const, message: "設定しました。", status });
  const api = {
    status: vi.fn(async () => status),
    setSend: vi.fn(done),
    createDestination: vi.fn(done),
    syncNow: vi.fn(done),
    listRestoreCandidates: vi.fn(async () => ({ kind: "listed" as const, candidates: [] })),
    noteSaved: vi.fn(async () => undefined),
    folderOpened: vi.fn(async () => undefined),
    onReceived: () => () => undefined,
    onChanged: () => () => undefined,
    ...overrides,
  };
  const registration = registerBackupSync({
    document: doc, commandRegistry: commands, executeCommand: (id) => commands.execute(id, {}), getProjectId: () => "proj-1",
    reportStatus: () => undefined, footerHost: host as unknown as HTMLElement, flushAll: async () => true, api: api as unknown as BackupPreloadApi, refreshMs: 60_000,
    ...extra,
  });
  const dialog = body.findAll((node) => node.tagName === "DIALOG")[0]!;
  const button = (text: string) => dialog.findAll((node) => node.tagName === "BUTTON" && node.textContent === text)[0]!;
  const said = (text: string) => dialog.findAll((node) => node.textContent.includes(text)).length > 0;
  const footerButton = () => host.findAll((node) => node.attrs.id === "backup-status")[0]!;
  return { api, body, host, commands, registration, dialog, button, said, footerButton };
}

describe("backup-sync disconnect confirmation", () => {
  it("uses an in-dialog two-step confirmation instead of window.confirm", async () => {
    const { doc, body, confirm } = makeFakeDocument();
    const commands = new CommandRegistry();
    const disconnect = vi.fn(async () => ({ kind: "done" as const, message: "接続を解除しました。", status: { ...CONNECTED_STATUS, connected: false } }));
    const api: BackupPreloadApi = {
      status: vi.fn(async () => CONNECTED_STATUS),
      beginSignIn: vi.fn(),
      waitForSignIn: vi.fn(),
      cancelSignIn: vi.fn(),
      createDestination: vi.fn(),
      setSend: vi.fn(),
      setIncludeProjects: vi.fn(),
      peekDocument: vi.fn(async () => null),
      acceptDocument: vi.fn(async () => true),
      syncNow: vi.fn(),
      disconnect,
      noteSaved: vi.fn(async () => undefined),
      folderOpened: vi.fn(async () => undefined),
      listRestoreCandidates: vi.fn(async () => ({ kind: "listed" as const, candidates: [] })),
      restore: vi.fn(),
      openAccountSettings: vi.fn(async () => undefined),
      onReceived: () => () => undefined,
      onChanged: () => () => undefined,
    };
    const registration = registerBackupSync({
      document: doc,
      commandRegistry: commands,
      executeCommand: (id) => commands.execute(id, {}),
      getProjectId: () => "proj-1",
      reportStatus: () => undefined,
      footerHost: null,
      flushAll: async () => true,
      api,
      refreshMs: 60_000,
    });

    try {
      await flush();
      const dialog = body.findAll((node) => node.tagName === "DIALOG")[0]!;
      const findButton = (label: string) => dialog.findAll((node) => node.tagName === "BUTTON" && node.textContent === label)[0];

      await commands.execute(SYNC_COMMAND_IDS.disconnect, {});
      await flush();
      expect(confirm).not.toHaveBeenCalled();
      expect(disconnect).not.toHaveBeenCalled();
      expect(dialog.open).toBe(true);
      expect(findButton("解除する")).toBeDefined();
      expect(findButton("キャンセル")).toBeDefined();

      findButton("キャンセル")!.click();
      await flush();
      expect(disconnect).not.toHaveBeenCalled();
      expect(findButton("解除する")).toBeUndefined();
      expect(findButton("接続を解除")).toBeDefined();

      findButton("接続を解除")!.click();
      await flush();
      expect(findButton("解除する")).toBeDefined();
      findButton("解除する")!.click();
      await flush();
      expect(confirm).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(dialog.findAll((node) => node.textContent.includes("接続を解除しました。")).length).toBeGreaterThan(0);
    } finally {
      registration.dispose();
    }
  });
});

describe("backing up the Workdesk's child Projects (SYNC-34)", () => {
  function setup(workdesk: BackupStatusView, project: BackupStatusView = CONNECTED_STATUS) {
    const { doc, body } = makeFakeDocument();
    const commands = new CommandRegistry();
    const api = {
      status: vi.fn(async (_id: string | null, target?: string) => (target === "workdesk" ? workdesk : project)),
      createDestination: vi.fn(async () => ({ kind: "done" as const, message: "作成しました。", status: workdesk })),
      setIncludeProjects: vi.fn(async () => ({ kind: "done" as const, message: "設定しました。", status: workdesk })),
      syncNow: vi.fn(async () => ({ kind: "done" as const, message: "済み", status: workdesk })),
      onReceived: () => () => undefined,
      onChanged: () => () => undefined,
    };
    const registration = registerBackupSync({
      document: doc, commandRegistry: commands, executeCommand: (id) => commands.execute(id, {}), getProjectId: () => "proj-1",
      reportStatus: () => undefined, footerHost: null, flushAll: async () => false, api: api as unknown as BackupPreloadApi, refreshMs: 60_000,
    });
    const dialog = body.findAll((node) => node.tagName === "DIALOG")[0]!;
    const checkbox = () => dialog.findAll((node) => "data-backup-include" in node.attrs)[0]!;
    const button = (text: string) => dialog.findAll((node) => node.tagName === "BUTTON" && node.textContent === text)[0]!;
    return { api, commands, registration, dialog, checkbox, button };
  }
  const projects = { include: false, included: 2, independent: 1, outside: 1 };

  it("is off unless ticked, and says which Projects are left out", async () => {
    const t = setup({ ...CONNECTED_STATUS, state: "NOT_CONFIGURED", send: null, projects });
    await t.commands.execute(SYNC_COMMAND_IDS.workdeskAll, {});
    await flush();
    expect(t.checkbox().checked).toBe(false);
    const said = (text: string) => t.dialog.findAll((node) => node.textContent.includes(text)).length > 0;
    expect(said("1 件は自分の保存先があるため、含めません。")).toBe(true);
    expect(said("1 件は Workdesk のフォルダの中に見つからないため、含められません。")).toBe(true);
    t.checkbox().checked = true;
    t.checkbox().change();
    t.button("Workdesk のバックアップ先を作成").click();
    await flush();
    expect(t.api.createDestination).toHaveBeenCalledWith("proj-1", "manual", "workdesk", true);
    t.registration.dispose();
  });

  it("can be turned on later, and tells the main process about unsaved edits", async () => {
    const t = setup({ ...CONNECTED_STATUS, projects });
    await t.commands.execute(SYNC_COMMAND_IDS.workdeskAll, {});
    await flush();
    t.checkbox().checked = true;
    t.checkbox().change();
    await flush();
    expect(t.api.setIncludeProjects).toHaveBeenCalledWith(true);
    t.button("今すぐ同期").click();
    await flush();
    expect(t.api.syncNow).toHaveBeenCalledWith("proj-1", true, "workdesk");
    t.registration.dispose();
  });

  it("a Project held by the Workdesk says so, and can be given its own destination", async () => {
    const t = setup(CONNECTED_STATUS, { ...CONNECTED_STATUS, heldByWorkdesk: true });
    await t.commands.execute(SYNC_COMMAND_IDS.showStatus, {});
    await flush();
    expect(t.dialog.findAll((node) => node.textContent === "このプロジェクトは Workdesk のバックアップに含まれています。").length).toBeGreaterThan(0);
    t.button("このプロジェクトのバックアップ先を作成").click();
    await flush();
    expect(t.api.createDestination).toHaveBeenCalledWith("proj-1", "manual", "project", false);
    t.registration.dispose();
  });

  it("does not offer the choice for a single Project", async () => {
    const t = setup({ ...CONNECTED_STATUS, projects });
    await t.commands.execute(SYNC_COMMAND_IDS.showStatus, {});
    await flush();
    expect(t.checkbox()).toBeUndefined();
    t.registration.dispose();
  });
});

describe("words outside the first setup (SYNC-11)", () => {
  const forbidden = /github|\bgit\b|commit|push|pull|branch|token|リポジトリ|コミット|プッシュ|ブランチ|トークン/iu;
  const shown = (root: FakeElement) => root.findAll(() => true).flatMap((node) => [node.textContent, node.title, ...Object.values(node.attrs)]).join("\n");

  it("the footer, its panel, the status screen, the restore screen and the disconnect question name no developer words", async () => {
    const states: BackupStatusView[] = [
      { ...CONNECTED_STATUS, lastSyncAt: "2026-12-28T00:00:00.000Z", findings: ["assets/a.png"] },
      { ...CONNECTED_STATUS, state: "RECONNECT" },
      { ...CONNECTED_STATUS, state: "NOT_CONFIGURED", send: null },
      { ...CONNECTED_STATUS, heldByWorkdesk: true },
      { ...CONNECTED_STATUS, projects: { include: true, included: 1, independent: 1, outside: 1 } },
    ];
    for (const status of states) {
      const t = mount(status);
      await t.commands.execute(SYNC_COMMAND_IDS.showStatus, {});
      await flush();
      t.footerButton().click();
      await t.commands.execute(SYNC_COMMAND_IDS.workdeskAll, {});
      await flush();
      expect(shown(t.body) + shown(t.host)).not.toMatch(forbidden);
      await t.commands.execute(SYNC_COMMAND_IDS.disconnect, {});
      expect(shown(t.body)).not.toMatch(forbidden);
      await t.commands.execute(SYNC_COMMAND_IDS.restore, {});
      await flush();
      expect(shown(t.body)).not.toMatch(forbidden);
      t.registration.dispose();
    }
  });
});

describe("the first sign-in in the dialog (SYNC-12)", () => {
  const unset: BackupStatusView = { ...CONNECTED_STATUS, connected: false, accountLogin: null, state: "NOT_CONFIGURED", send: null };

  it("shows the code, then the account, then offers to create this project's destination", async () => {
    let connected = false;
    let approve!: () => void;
    const t = mount(unset, {
      status: vi.fn(async () => (connected ? { ...unset, connected: true, accountLogin: "alice" } : unset)),
      beginSignIn: vi.fn(async () => ({ kind: "started" as const, userCode: "ABCD-1234", expiresAt: 0 })),
      waitForSignIn: vi.fn(() => new Promise((resolve) => {
        approve = () => { connected = true; resolve({ kind: "connected", accountLogin: "alice", accountChanged: false }); };
      })),
    });
    await t.commands.execute(SYNC_COMMAND_IDS.setup, {});
    await flush();
    t.button("GitHub と接続する").click();
    await flush();
    expect(t.said("ABCD-1234")).toBe(true);
    approve();
    await flush();
    expect(t.said("alice として接続しました。")).toBe(true);
    expect(t.button("このプロジェクトのバックアップ先を作成")).toBeDefined();
    t.registration.dispose();
  });

  it("shows the reason it did not finish and offers to start again", async () => {
    const t = mount(unset, {
      beginSignIn: vi.fn(async () => ({ kind: "started" as const, userCode: "ABCD-1234", expiresAt: 0 })),
      waitForSignIn: vi.fn(async () => ({ kind: "error" as const, message: "確認コードの有効期限が切れました。" })),
    });
    await t.commands.execute(SYNC_COMMAND_IDS.setup, {});
    await flush();
    t.button("GitHub と接続する").click();
    await flush();
    expect(t.said("確認コードの有効期限が切れました。")).toBe(true);
    expect(t.said("ABCD-1234")).toBe(false);
    expect(t.button("GitHub と接続する")).toBeDefined();
    t.registration.dispose();
  });
});

describe("the connect screen (SYNC-13)", () => {
  it("says how wide the permission is, and names the connected account", async () => {
    const t = mount({ ...CONNECTED_STATUS, connected: false, accountLogin: null, state: "NOT_CONFIGURED", send: null });
    await t.commands.execute(SYNC_COMMAND_IDS.setup, {});
    await flush();
    expect(t.said("非公開リポジトリを作成・更新できるようになります（GitHub の「repo」権限）。この権限は広め")).toBe(true);
    t.registration.dispose();

    const connected = mount({ ...CONNECTED_STATUS, state: "NOT_CONFIGURED", send: null });
    await connected.commands.execute(SYNC_COMMAND_IDS.setup, {});
    await flush();
    expect(connected.said("接続中のアカウント：alice")).toBe(true);
    connected.registration.dispose();
  });
});

describe("choosing when to send (SYNC-21)", () => {
  const picker = (t: ReturnType<typeof mount>) => t.dialog.findAll((node) => "data-backup-send" in node.attrs)[0]!;

  it("asks when the destination is created, starting at manual", async () => {
    const t = mount({ ...CONNECTED_STATUS, state: "NOT_CONFIGURED", send: null });
    await t.commands.execute(SYNC_COMMAND_IDS.showStatus, {});
    await flush();
    expect(picker(t).value).toBe("manual");
    expect(picker(t).children.map((option) => option.attrs.value)).toEqual(["manual", "every-10", "every-30", "every-60", "on-close"]);
    picker(t).value = "every-30";
    picker(t).change();
    t.button("このプロジェクトのバックアップ先を作成").click();
    await flush();
    expect(t.api.createDestination).toHaveBeenCalledWith("proj-1", "every-30", "project", false);
    t.registration.dispose();
  });

  it("can be changed later in the same dialog, also opened from the command", async () => {
    const t = mount(CONNECTED_STATUS);
    await flush();
    await t.commands.execute(SYNC_COMMAND_IDS.sendMode, {});
    await flush();
    expect(t.dialog.open).toBe(true);
    picker(t).value = "on-close";
    picker(t).change();
    await flush();
    expect(t.api.setSend).toHaveBeenCalledWith("proj-1", "on-close", "project");
    t.registration.dispose();
  });
});

describe("the footer (SYNC-33)", () => {
  const select = (t: ReturnType<typeof mount>) => t.host.findAll((node) => node.tagName === "SELECT")[0]!;
  const panel = (t: ReturnType<typeof mount>) => t.host.findAll((node) => node.attrs.id === "backup-panel")[0]!;
  const texts = (node: FakeElement) => node.findAll(() => true).map((child) => child.textContent);

  it("says the state in words in the host it was given, without hovering, and offers the five settings", async () => {
    const t = mount({ ...CONNECTED_STATUS, unsent: true });
    await flush();
    expect(texts(t.footerButton())).toContain("未同期のコンテンツがあります");
    expect(select(t).hidden).toBe(false);
    expect(select(t).children.map((option) => option.textContent)).toEqual(["手動同期", "自動同期（10分）", "自動同期（30分）", "自動同期（60分）", "終了するときに同期"]);
    select(t).value = "every-60";
    select(t).change();
    await flush();
    expect(t.api.setSend).toHaveBeenCalledWith("proj-1", "every-60", "project");
    t.registration.dispose();
  });

  it("hides the setting while there is no destination", async () => {
    const t = mount({ ...CONNECTED_STATUS, state: "NOT_CONFIGURED", send: null });
    await flush();
    expect(select(t).hidden).toBe(true);
    expect(texts(t.footerButton())).toContain("バックアップは未設定です");
    t.registration.dispose();
  });

  it("opens a small panel with the last sync time, the state and a sync button", async () => {
    const t = mount({ ...CONNECTED_STATUS, lastSyncAt: "2026-12-28T00:00:00.000Z", heldByWorkdesk: true });
    await flush();
    expect(panel(t).hidden).toBe(true);
    t.footerButton().click();
    expect(panel(t).hidden).toBe(false);
    const shown = texts(panel(t));
    expect(shown.some((text) => /^最後に同期した時刻：12\/2[78] /u.test(text))).toBe(true);
    expect(shown.some((text) => text.endsWith("同期しました"))).toBe(true);
    expect(shown).toContain("今すぐ同期");
    // SYNC-34: a Project the Workdesk holds says so.
    expect(shown).toContain("Workdesk のバックアップに含まれています。");
    t.registration.dispose();
  });
});

describe("what a receive does to open documents (SYNC-28)", () => {
  it("reloads a document without unsaved edits and leaves one with edits as it is", async () => {
    let received!: (ids: readonly string[]) => void;
    const accepted = vi.fn(async () => true);
    const reports: string[] = [];
    const shown: Array<[string, string]> = [];
    const t = mount(CONNECTED_STATUS, {
      onReceived: (callback: (ids: readonly string[]) => void) => { received = callback; return () => undefined; },
      peekDocument: vi.fn(async (id: string) => `new ${id}`),
      acceptDocument: accepted,
    }, {
      replaceDocument: (id, text) => { shown.push([id, text]); return id === "clean"; },
      reportStatus: (message) => { reports.push(message); },
    });
    received(["clean", "edited"]);
    await flush();
    expect(shown).toEqual([["clean", "new clean"], ["edited", "new edited"]]);
    expect(accepted.mock.calls).toEqual([["clean", "new clean"]]);
    expect(reports).toEqual(["別の端末の変更を受け取りましたが、編集中の文書は上書きせず残しました。"]);
    t.registration.dispose();
  });
});

describe("moving on to another Project (SYNC-34)", () => {
  it("finishes saving what was written before telling the main process", async () => {
    const order: string[] = [];
    let saved!: () => void;
    const t = mount(CONNECTED_STATUS, { folderOpened: vi.fn(async () => { order.push("opened"); }) }, {
      flushAll: () => new Promise((resolve) => { saved = () => { order.push("saved"); resolve(true); }; }),
    });
    t.registration.projectChanged();
    await flush();
    expect(order).toEqual([]);
    saved();
    await flush();
    expect(order).toEqual(["saved", "opened"]);
    t.registration.dispose();
  });
});

describe("files that stop a send (SYNC-30)", () => {
  it("are named on the status screen", async () => {
    const t = mount({ ...CONNECTED_STATUS, state: "NEEDS_REVIEW", findings: ["assets/図.png"] });
    await t.commands.execute(SYNC_COMMAND_IDS.showStatus, {});
    await flush();
    expect(t.said("assets/図.png")).toBe(true);
    t.registration.dispose();
  });
});
