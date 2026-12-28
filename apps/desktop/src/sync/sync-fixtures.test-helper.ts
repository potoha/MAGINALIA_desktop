// Shared fixtures for Sync tests: History repositories and a "second device"
// that changes the remote through the system git client.

import { spawn, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createIdentity, templateFiles, type RepositoryKind } from "@maginalia/repository-core";

import { INCOMPLETE_MARKER, initializeRepository } from "../repository-local-history.js";

export const FIXTURE_IDS: Record<RepositoryKind, string> = {
  project: "550e8400-e29b-41d4-a716-446655440000",
  workbench: "6ba7b810-9dad-41d1-80b4-00c04fd430c8",
  shelf: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
};

export class TempDirs {
  private readonly dirs: string[] = [];

  async make(prefix: string): Promise<string> {
    const dir = await fs.mkdtemp(join(tmpdir(), prefix));
    this.dirs.push(dir);
    return dir;
  }

  async cleanup(): Promise<void> {
    while (this.dirs.length > 0) {
      const dir = this.dirs.pop();
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

/** A folder with a valid `.magi` and an initialized local History. */
export async function makeHistoryRoot(
  temp: TempDirs,
  kind: RepositoryKind = "project",
  name = "卒業論文",
  id = FIXTURE_IDS[kind],
  options: { withoutHistory?: boolean } = {},
): Promise<string> {
  const root = await temp.make("maginalia-sync-");
  const identity = createIdentity(kind, name, id);
  for (const [pathValue, contents] of Object.entries(templateFiles(identity))) {
    const target = join(root, ...pathValue.split("/"));
    await fs.mkdir(join(target, ".."), { recursive: true });
    await fs.writeFile(target, contents, "utf8");
  }
  if (options.withoutHistory) return root;
  await fs.writeFile(join(root, INCOMPLETE_MARKER), "incomplete fixture\n", "utf8");
  await initializeRepository(root);
  await fs.unlink(join(root, INCOMPLETE_MARKER));
  return root;
}

export async function writeFile(root: string, relative: string, contents: string | Buffer): Promise<void> {
  const target = join(root, ...relative.split("/"));
  await fs.mkdir(join(target, ".."), { recursive: true });
  await fs.writeFile(target, contents);
}

// Async on purpose: the fake host runs in this same process, so a blocking
// spawnSync would deadlock against it.
export function gitCli(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "other-device",
        GIT_AUTHOR_EMAIL: "other@example.invalid",
        GIT_COMMITTER_NAME: "other-device",
        GIT_COMMITTER_EMAIL: "other@example.invalid",
        GIT_TERMINAL_PROMPT: "0",
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`git ${args[0]} failed: ${stderr}`));
    });
  });
}

/** Simulate another device: clone with system git, commit a file, push. Returns the new remote head. */
export async function commitFromOtherDevice(
  temp: TempDirs,
  url: string,
  token: string,
  relative: string,
  contents: string,
): Promise<string> {
  const dir = await temp.make("maginalia-other-");
  const header = `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  await gitCli(["-c", header, "clone", "--quiet", "--branch", "main", url, dir]);
  await writeFile(dir, relative, contents);
  await gitCli(["add", "--", relative], dir);
  await gitCli(["commit", "--quiet", "-m", "other device"], dir);
  await gitCli(["-c", header, "push", "--quiet", "origin", "main"], dir);
  return gitCli(["rev-parse", "HEAD"], dir);
}

/** Read the remote's main straight from the bare repository on disk. */
export function bareHead(bareDir: string): string | null {
  const result = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/heads/main"], { cwd: bareDir, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}
