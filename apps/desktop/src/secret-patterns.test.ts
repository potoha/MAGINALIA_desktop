import fs from "node:fs/promises";
import path from "node:path";
import git from "isomorphic-git";
import { afterEach, describe, expect, it } from "vitest";
import { CREDENTIAL_NAME_PATTERN, isSecretFileName } from "./secret-patterns.js";
import { createHistorySnapshot, gitFs, initializeExistingRepository, MAIN_REF } from "./repository-local-history.js";
import { scanOutgoing } from "./sync/sync-data-boundary.js";
import { makeHistoryRoot, TempDirs } from "./sync/sync-fixtures.test-helper.js";

const temp = new TempDirs();

afterEach(async () => {
  await temp.cleanup();
});

describe("credential filename pattern", () => {
  it("allows ordinary Markdown manuscripts named after auth/secret concepts", () => {
    for (const fileName of [
      "secrets.md",
      "auth.md",
      "token-notes.md",
      "credentials.markdown",
      "SECRETS.MD",
      "service-account.md",
      "secret-history.markdown",
    ]) {
      expect(CREDENTIAL_NAME_PATTERN.test(fileName), fileName).toBe(false);
      expect(isSecretFileName(fileName), fileName).toBe(false);
    }
  });

  it("keeps blocking credential data files, extensionless names, and key files", () => {
    for (const fileName of [
      "secrets.json",
      "secrets.yaml",
      "secrets.yml",
      "secrets.txt",
      "auth.toml",
      "credentials",
      "secrets",
      "token",
      "auth",
      "service-account",
      "secrets.md.json",
      ".env.md",
      "secrets.pem",
      "secrets.key",
    ]) {
      expect(isSecretFileName(fileName), fileName).toBe(true);
    }
  });

  it("lets ordinary secrets.md through init, snapshot, and scanOutgoing, while content scanning still blocks tokens (SYNC-30)", async () => {
    const cleanRoot = await makeHistoryRoot(temp, "project", "秘密の歴史", undefined, { withoutHistory: true });
    await fs.writeFile(path.join(cleanRoot, "secrets.md"), "# 秘密の歴史\n\nこれは普通の日本語原稿です。\n", "utf8");
    await initializeExistingRepository(cleanRoot);
    await createHistorySnapshot(cleanRoot);
    const cleanHead = await git.resolveRef({ fs: gitFs(), dir: cleanRoot, ref: MAIN_REF });
    const cleanReport = await scanOutgoing(cleanRoot, "project", cleanHead, null);
    expect(cleanReport.blocked).toBe(false);
    expect(cleanReport.findings).toEqual([]);

    const dirtyRoot = await makeHistoryRoot(temp, "project", "秘密入り", undefined, { withoutHistory: true });
    const fakeToken = ["ghp", "1234567890abcdef1234567890abcdef1234"].join("_");
    await fs.writeFile(path.join(dirtyRoot, "secrets.md"), `# メモ\n${fakeToken}\n`, "utf8");
    await expect(initializeExistingRepository(dirtyRoot)).rejects.toMatchObject({ code: "unsafe-secret" });
  });
});
