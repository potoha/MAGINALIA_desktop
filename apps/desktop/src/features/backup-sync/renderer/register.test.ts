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

describe("backing up the Workdesk's child Projects", () => {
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
