import { describe, expect, it } from "vitest";
import type { ProjectSyncState } from "./project-settings-adapter";
import { describeProjectSyncNotices, describeUserSyncNotices } from "./settings-notices";
import type { UserSyncState } from "./user-settings-sync";

const USER_OK: UserSyncState = {
  hydrated: true, load: "ok", migration: "not-needed", writes: { kind: "enabled" }, droppedEntries: 0,
  rejectedIds: [], unsyncedKeybindingIds: [], notices: []
};
const PROJECT_OK: ProjectSyncState = {
  projectId: "11111111-2222-4333-8444-555555555555", load: "ok", registeredSettingCount: 1, canCreateTemplate: true, canResetProject: true,
  disabledReason: null, writes: { kind: "enabled" }, droppedEntries: 0, rejectedIds: []
};

describe("user sync notices (SET-08)", () => {
  it("is empty while everything is fine", () => {
    expect(describeUserSyncNotices(USER_OK)).toEqual([]);
  });

  it("explains each problem in Japanese with a stable id, a level and no path", () => {
    const state: UserSyncState = {
      ...USER_OK,
      load: "recovered",
      migration: "failed",
      writes: { kind: "failed", code: "settings-unavailable", message: "settings.json: EACCES permission denied" },
      quarantinedAs: "user-settings.json.corrupt-1",
      rejectedIds: ["a", "b"],
      notices: ["settings-recovered", "migration-failed", "write-failed", "values-rejected"]
    };
    const notices = describeUserSyncNotices(state);
    expect(notices.map((notice) => notice.id)).toEqual(["user:settings-recovered", "user:migration-failed", "user:write-failed", "user:values-rejected"]);
    expect(notices[0]?.message).toContain("user-settings.json.corrupt-1");
    expect(notices[3]?.message).toContain("2 件");
    for (const notice of notices) {
      expect(notice.message).not.toMatch(/EACCES|permission denied|settings\.json: /u);
      expect(["info", "warning", "error"]).toContain(notice.level);
    }
  });

  it("covers a newer-version file and an unreadable file", () => {
    const newer = describeUserSyncNotices({ ...USER_OK, load: "unsupported-version", notices: ["settings-unsupported-version"] });
    expect(newer[0]?.message).toContain("新しい版");
    const unavailable = describeUserSyncNotices({ ...USER_OK, load: "unavailable", notices: ["settings-unavailable"] });
    expect(unavailable[0]).toMatchObject({ level: "error" });
  });
});

describe("project sync notices (SET-06, SET-07)", () => {
  it("is empty for a healthy project and when no project is open", () => {
    expect(describeProjectSyncNotices(PROJECT_OK)).toEqual([]);
    expect(describeProjectSyncNotices({ ...PROJECT_OK, projectId: null, load: "unavailable" })).toEqual([]);
  });

  it("reports a corrupt, newer or unreadable project file, a failed write and rejected values", () => {
    expect(describeProjectSyncNotices({ ...PROJECT_OK, load: "recovered", quarantinedAs: "settings.json.corrupt-2" })[0]?.message).toContain("settings.json.corrupt-2");
    expect(describeProjectSyncNotices({ ...PROJECT_OK, load: "unsupported-version" })[0]?.message).toContain("新しい版");
    expect(describeProjectSyncNotices({ ...PROJECT_OK, load: "unavailable" })[0]?.level).toBe("error");
    expect(describeProjectSyncNotices({ ...PROJECT_OK, writes: { kind: "failed", code: "x", message: "m" } })[0]?.id).toBe("project:write-failed");
    expect(describeProjectSyncNotices({ ...PROJECT_OK, rejectedIds: ["x"] })[0]?.id).toBe("project:values-rejected");
  });
});
