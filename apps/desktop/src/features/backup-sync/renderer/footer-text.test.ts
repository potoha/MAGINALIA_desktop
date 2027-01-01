import { describe, expect, it } from "vitest";
import type { BackupStatusView } from "../shared/ipc-contract";
import { footerIcon, footerText } from "./register";

const base: BackupStatusView = {
  available: true, unavailableReason: null, connected: true, accountLogin: "a", hasFolder: true,
  state: "SYNCED", unsent: false, send: "manual", reviewCause: null, label: "同期済み", note: null,
  lastSyncAt: new Date(2026, 11, 28, 9, 5).toISOString(), detail: null, findings: [], projects: null, heldByWorkdesk: false
};
const now = new Date(2026, 11, 28, 10, 0);

describe("footerText (SYNC-33)", () => {
  it("says when it was last synced, with the date on another day", () => {
    expect(footerText(base, now)).toBe("09:05 同期しました");
    expect(footerText(base, new Date(2026, 11, 29, 10, 0))).toBe("12/28 09:05 同期しました");
  });

  it("announces unsent content, also while the last state reads as synced", () => {
    expect(footerText({ ...base, unsent: true }, now)).toBe("未同期のコンテンツがあります");
  });

  it("names automatic sync while sending", () => {
    expect(footerText({ ...base, state: "SYNCING", send: "every-10", unsent: true }, now)).toBe("同期しています（自動同期オン）");
    expect(footerText({ ...base, state: "SYNCING" }, now)).toBe("同期しています");
  });

  it("does not hide a problem behind the unsent message", () => {
    expect(footerText({ ...base, state: "NEEDS_REVIEW", label: "同期に確認が必要", unsent: true }, now)).toBe("同期に確認が必要");
    expect(footerText({ ...base, state: "RECONNECT", label: "再接続が必要", unsent: true }, now)).toBe("再接続が必要");
    expect(footerText(null, now)).toBe("バックアップは未設定です");
  });
});

describe("footerIcon (SYNC-33)", () => {
  it("follows the sentence beside it", () => {
    expect(footerIcon(null)).toBe("cloud");
    expect(footerIcon(base)).toBe("done");
    expect(footerIcon({ ...base, unsent: true })).toBe("upload");
    expect(footerIcon({ ...base, state: "SYNCING" })).toBe("sync");
    expect(footerIcon({ ...base, state: "RECONNECT", unsent: true })).toBe("alert");
  });
});
