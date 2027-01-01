/** 0.2.17 additions to the Mod host: optional manifest fields, disabled MODs, permissions, hooks, storage. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { MOD_HOST_PROTOCOL, ModHost, parseModManifest, type ModUtilityProcess } from "./mod-host";

type Listener = (...args: any[]) => void;

/** A scripted worker: commits the given contributions, answers transforms with `transform`. */
class ScriptedWorker implements ModUtilityProcess {
  public readonly pid = 4321;
  public readonly messages: Record<string, unknown>[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  public constructor(
    private readonly contributions: readonly unknown[],
    private readonly transform: (id: string, input: unknown) => unknown = (_id, input) => input,
  ) {}

  public on(event: string, listener: Listener): this {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }

  public once(event: string, listener: Listener): this {
    const once = (...args: unknown[]): void => { this.removeListener(event, once); listener(...args); };
    return this.on(event, once);
  }

  public removeListener(event: string, listener: Listener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  public emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args);
  }

  public postMessage(message: unknown): void {
    const value = message as Record<string, unknown>;
    this.messages.push(value);
    if (value.kind === "start") {
      queueMicrotask(() => this.emit("message", { kind: "commit", protocol: MOD_HOST_PROTOCOL, modId: value.modId, contributions: this.contributions }));
    } else if (value.kind === "invoke-transform") {
      const result = this.transform(String(value.transformId), value.input);
      if (result === "hang") return;
      queueMicrotask(() => this.emit("message", { kind: "transform-result", protocol: MOD_HOST_PROTOCOL, requestId: value.requestId, result }));
    } else if (value.kind === "shutdown") {
      queueMicrotask(() => { this.emit("message", { kind: "shutdown-ack", protocol: MOD_HOST_PROTOCOL }); this.emit("exit", 0); });
    }
  }

  public kill(): boolean {
    queueMicrotask(() => this.emit("exit", 1));
    return true;
  }
}

async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-mod-mgmt-"));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function createMod(userData: string, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  const directory = path.join(userData, "mods", id);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "maginalia.mod.json"), JSON.stringify({ id, name: id, version: "1.0.0", apiVersion: 1, main: "index.js", ...extra }), "utf8");
  await writeFile(path.join(directory, "index.js"), "export function activate() {}\n", "utf8");
}

const BASE = { id: "dev.example.poetry", name: "詩歌", version: "0.1.0", apiVersion: 1, main: "index.js" } as const;

// MOD-01, MOD-06, MOD-07, MOD-08: disabled MODs, permissions, formatting hooks and capabilities.
describe("0.2.17 manifest fields", () => {
  it("accepts an optional description and known permissions, and refuses unknown or repeated ones", () => {
    const parsed = parseModManifest({ ...BASE, description: "詩の改行を「/」に切り替える", permissions: ["editor.read", "export.transform"] });
    expect(parsed).toEqual({ kind: "valid", manifest: { ...BASE, description: "詩の改行を「/」に切り替える", permissions: ["editor.read", "export.transform"] } });
    expect(parseModManifest({ ...BASE, permissions: ["filesystem"] }).kind).toBe("invalid");
    expect(parseModManifest({ ...BASE, permissions: ["editor.read", "editor.read"] }).kind).toBe("invalid");
    expect(parseModManifest({ ...BASE, description: "" }).kind).toBe("invalid");
    expect(parseModManifest({ ...BASE, extra: true }).kind).toBe("invalid");
  });
});

describe("0.2.17 disabled MODs", () => {
  it("lists a disabled MOD without starting its worker", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.on");
      await createMod(userData, "dev.example.off", { description: "off" });
      const started: string[] = [];
      const host = new ModHost({
        userDataPath: userData,
        readDisabled: async () => new Set(["dev.example.off"]),
        fork: () => {
          const worker = new ScriptedWorker([]);
          const post = worker.postMessage.bind(worker);
          worker.postMessage = (message: unknown) => {
            const value = message as Record<string, unknown>;
            if (value.kind === "start") started.push(String(value.modId));
            post(message);
          };
          queueMicrotask(() => worker.emit("message", { kind: "ready", protocol: MOD_HOST_PROTOCOL }));
          return worker;
        }
      });
      const snapshot = await host.start();
      expect(started).toEqual(["dev.example.on"]);
      expect(snapshot.mods.map((mod) => [mod.id, mod.state])).toEqual([["dev.example.off", "disabled"], ["dev.example.on", "active"]]);
      expect(snapshot.mods[0]?.description).toBe("off");
      await host.dispose();
    });
  });

  it("starts nothing when the on/off settings cannot be read", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.on");
      const host = new ModHost({
        userDataPath: userData,
        readDisabled: async () => { throw new Error("broken"); },
        fork: () => { throw new Error("must not start"); }
      });
      const snapshot = await host.start();
      expect(snapshot.mods[0]?.state).toBe("disabled");
      expect(snapshot.error).toMatch(/could not be read/u);
      await host.dispose();
    });
  });
});

function forkWith(contributions: readonly unknown[], transform?: (id: string, input: unknown) => unknown) {
  const workers: ScriptedWorker[] = [];
  return {
    workers,
    fork: () => {
      const worker = new ScriptedWorker(contributions, transform);
      workers.push(worker);
      queueMicrotask(() => worker.emit("message", { kind: "ready", protocol: MOD_HOST_PROTOCOL }));
      return worker;
    }
  };
}

describe("0.2.17 formatting hooks", () => {
  it("refuses a transform from a MOD that did not declare export.transform", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.poetry");
      const { fork } = forkWith([{ kind: "transform", id: "dev.example.poetry.slash", stage: "export.quote" }]);
      const host = new ModHost({ userDataPath: userData, fork });
      const snapshot = await host.start();
      expect(snapshot.mods[0]?.state).toBe("error");
      expect(snapshot.contributions).toHaveLength(0);
      await host.dispose();
    });
  });

  it("chains export.document hooks in order and skips a failing or invalid one", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.a", { permissions: ["export.transform"] });
      await createMod(userData, "dev.example.b", { permissions: ["export.transform"] });
      const contributionsFor = new Map<string, unknown[]>([
        ["dev.example.a", [{ kind: "transform", id: "dev.example.a.upper", stage: "export.document", order: 2 }]],
        ["dev.example.b", [
          { kind: "transform", id: "dev.example.b.mark", stage: "export.document", order: 1 },
          { kind: "transform", id: "dev.example.b.bad", stage: "export.document", order: 3 },
          { kind: "transform", id: "dev.example.b.throws", stage: "export.document", order: 4 }
        ]]
      ]);
      let index = 0;
      const order = ["dev.example.a", "dev.example.b"];
      const host = new ModHost({
        userDataPath: userData,
        fork: () => {
          const modId = order[index++]!;
          const worker = new ScriptedWorker(contributionsFor.get(modId)!, (id, input) => {
            const text = (input as { text: string }).text;
            if (id.endsWith(".upper")) return { text: text.toUpperCase() };
            if (id.endsWith(".mark")) return { text: `${text}!` };
            if (id.endsWith(".bad")) return { text: 42 };
            return { kind: "error", message: "boom" };
          });
          queueMicrotask(() => worker.emit("message", { kind: "ready", protocol: MOD_HOST_PROTOCOL }));
          return worker;
        }
      });
      await host.start();
      const run = await host.runTransforms("export.document", { format: "markdown", text: "abc" });
      expect(run.output).toEqual({ format: "markdown", text: "ABC!" });
      expect(run.applied).toEqual(["dev.example.b.mark", "dev.example.a.upper"]);
      expect(run.failures.map((failure) => failure.transformId)).toEqual(["dev.example.b.bad", "dev.example.b.throws"]);
      expect(run.failures[1]?.message).toBe("boom");
      await host.dispose();
    });
  });

  it("merges export.quote changes by index and times out a hanging hook", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.poetry", { permissions: ["export.transform"] });
      const { fork } = forkWith([
        { kind: "transform", id: "dev.example.poetry.slash", stage: "export.quote" },
        { kind: "transform", id: "dev.example.poetry.hang", stage: "export.quote", order: 9 }
      ], (id, input) => {
        if (id.endsWith(".hang")) return "hang";
        const quotes = (input as { quotes: Array<{ index: number; text: string }> }).quotes;
        return { quotes: [{ index: 1, text: quotes[1]!.text.replace(/\n/gu, " / ") }] };
      });
      const host = new ModHost({ userDataPath: userData, fork, transformTimeoutMs: 50 });
      await host.start();
      const citation = { authors: [], title: "", publisher: "", publishedDate: "", pageLabel: "" };
      const input = {
        format: "pdf",
        quotes: [
          { index: 0, display: "block", text: "散文", provenance: "（A）", citation },
          { index: 1, display: "inline", text: "春すぎて\n夏来にけらし", provenance: "（B）", citation }
        ]
      };
      const run = await host.runTransforms("export.quote", input);
      const output = run.output as typeof input;
      expect(output.quotes[0]?.text).toBe("散文");
      expect(output.quotes[1]?.text).toBe("春すぎて / 夏来にけらし");
      expect(output.quotes[1]?.provenance).toBe("（B）");
      expect(run.failures).toEqual([{ modId: "dev.example.poetry", transformId: "dev.example.poetry.hang", message: "Mod transform timed out." }]);
      await host.dispose();
    });
  });
});

describe("0.2.17 capabilities", () => {
  it("refuses editor access without the permission and keeps per-MOD storage outside the MOD folder", async () => {
    await withRoot(async (userData) => {
      await createMod(userData, "dev.example.poetry");
      const { fork, workers } = forkWith([]);
      const forwarded: string[] = [];
      const host = new ModHost({
        userDataPath: userData,
        fork,
        onCapabilityRequest: (_modId, request) => { forwarded.push(request.kind); return { kind: "ok", value: "forwarded" }; }
      });
      await host.start();
      const worker = workers[0]!;
      const ask = async (capability: string, value: unknown): Promise<Record<string, unknown>> => {
        const requestId = `r-${Math.random()}`;
        worker.emit("message", { kind: "capability-request", protocol: MOD_HOST_PROTOCOL, modId: "dev.example.poetry", requestId, capability, value });
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const reply = worker.messages.find((message) => message.kind === "capability-response" && message.requestId === requestId);
          if (reply !== undefined) return reply.response as Record<string, unknown>;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error("no reply");
      };
      expect(await ask("replace-selection", { text: "x" })).toMatchObject({ kind: "error", message: expect.stringContaining("editor.write") });
      expect(await ask("get-selection", null)).toMatchObject({ kind: "error" });
      expect(await ask("ui-notify", { message: "hi" })).toEqual({ kind: "ok", value: "forwarded" });
      expect(forwarded).toEqual(["ui-notify"]);
      expect(await ask("storage-set", { key: "sources", value: { a: 1 } })).toEqual({ kind: "ok", value: null });
      expect(await ask("storage-get", "sources")).toEqual({ kind: "ok", value: { a: 1 } });
      expect(await ask("storage-get", "../escape")).toMatchObject({ kind: "error" });
      const stored = JSON.parse(await readFile(path.join(userData, "mod-data", "dev.example.poetry.json"), "utf8"));
      expect(stored).toEqual({ sources: { a: 1 } });
      expect(await ask("storage-set", { key: "sources", value: null })).toEqual({ kind: "ok", value: null });
      expect(await ask("storage-get", "sources")).toEqual({ kind: "ok", value: null });
      // Review #5: parallel sets for one MOD are serialized, so no key is lost.
      const keys = Array.from({ length: 12 }, (_, index) => `k${index}`);
      const replies = await Promise.all(keys.map((key, index) => ask("storage-set", { key, value: index })));
      expect(replies.every((reply) => reply.kind === "ok")).toBe(true);
      const all = JSON.parse(await readFile(path.join(userData, "mod-data", "dev.example.poetry.json"), "utf8"));
      expect(Object.keys(all).sort()).toEqual([...keys].sort());
      // A read failure other than "missing" is reported, never treated as an empty store.
      await rm(path.join(userData, "mod-data", "dev.example.poetry.json"));
      await mkdir(path.join(userData, "mod-data", "dev.example.poetry.json"));
      expect(await ask("storage-set", { key: "x", value: 1 })).toMatchObject({ kind: "error" });
      await host.dispose();
    });
  });
});
