import { afterAll, describe, expect, it, vi } from "vitest";

import { LocalRepositoryError, createHistorySnapshot } from "../repository-local-history.js";
import { MemoryCredentialStore } from "./credential-store.js";
import { SyncRemoteRegistry } from "./sync-remotes.js";
import { setupBackupDestination } from "./sync-setup.js";
import { TempDirs, makeHistoryRoot } from "./sync-fixtures.test-helper.js";

// A lock taken between History's checks, or a file changed while read, cannot be timed from outside.
vi.mock("../repository-local-history.js", async (original) => ({
  ...await original<typeof import("../repository-local-history.js")>(),
  createHistorySnapshot: vi.fn(),
}));

const temp = new TempDirs();
afterAll(async () => { await temp.cleanup(); });

describe("setup while History is busy (SYNC-30)", () => {
  it.each(["lock-held", "changed"] as const)("%s says to try again, as Sync now does", async (code) => {
    const root = await makeHistoryRoot(temp, "project", "使用中", "abcdef01-2222-4333-8444-555555555555");
    vi.mocked(createHistorySnapshot).mockRejectedValueOnce(new LocalRepositoryError(code, "busy"));
    const credentials = new MemoryCredentialStore();
    await credentials.save({ token: "x".repeat(40), accountId: "1", login: "u", scope: "repo", createdAt: new Date().toISOString() });
    const deps = { credentials, registry: new SyncRemoteRegistry(await temp.make("maginalia-userdata-")) };
    // Nothing after the History step is reached, so no hosting is given.
    const outcome = await setupBackupDestination(root, deps as unknown as Parameters<typeof setupBackupDestination>[1]);
    expect(outcome).toEqual({ kind: "failed", code: "lock-held" });
  });
});
