import { lstat, readFile, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic, writeFileExclusive } from "./atomic-file";
import {
  createEmptyProjectSettings,
  createEmptyUserSettings,
  parseProjectSettings,
  parseUserSettings,
  serializeProjectSettings,
  serializeUserSettings,
  type ProjectSettingsFile,
  type SerializeCheckScope,
  type SettingsParseResult,
  type SettingsSerializeResult,
  type UserSettingsFile
} from "../shared/settings-schema";

export interface SettingsFileCodec<File> {
  readonly parse: (text: string) => SettingsParseResult<File>;
  readonly serialize: (file: File, scope?: SerializeCheckScope) => SettingsSerializeResult;
  readonly empty: () => File;
}

export const userSettingsCodec: SettingsFileCodec<UserSettingsFile> = Object.freeze({
  parse: parseUserSettings,
  serialize: serializeUserSettings,
  empty: createEmptyUserSettings
});

export const projectSettingsCodec: SettingsFileCodec<ProjectSettingsFile> = Object.freeze({
  parse: parseProjectSettings,
  serialize: serializeProjectSettings,
  empty: createEmptyProjectSettings
});

export type SettingsLoadResult<File> =
  | { readonly kind: "loaded"; readonly origin: "file" | "missing"; readonly file: File; readonly droppedEntries: number }
  /** Corrupt file set aside as `quarantinedAs` (relative name, same folder); defaults in effect. */
  | { readonly kind: "recovered"; readonly file: File; readonly quarantinedAs: string }
  /** Newer build's file: untouched, defaults in effect, never written. */
  | { readonly kind: "unsupported-version"; readonly file: File; readonly version: number };

export type SettingsUpdateResult<File> =
  | { readonly kind: "saved"; readonly file: File; readonly quarantinedAs?: string }
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "rejected"; readonly ids: readonly string[] };

export type SettingsCreateResult<File> =
  | { readonly kind: "created"; readonly file: File }
  /** Nothing was written: the file already exists, or an earlier corrupt file was set aside. */
  | { readonly kind: "skipped"; readonly reason: "exists" | "quarantined" }
  | { readonly kind: "rejected"; readonly ids: readonly string[] };

export interface SettingsFileStoreOptions {
  /** Runs before every access; throw to refuse (e.g. an unsafe parent folder). */
  readonly guard?: () => Promise<void>;
  readonly now?: () => Date;
}

// Writers to the same file are serialised across store instances.
const queues = new Map<string, Promise<unknown>>();

function isMissing(error: unknown): boolean {
  return error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(".", "");
}

export class SettingsFileStore<File> {
  public constructor(
    private readonly filePath: string,
    private readonly codec: SettingsFileCodec<File>,
    private readonly options: SettingsFileStoreOptions = {}
  ) {}

  public load(): Promise<SettingsLoadResult<File>> {
    return this.serialize(() => this.loadUnlocked());
  }

  /**
   * Read-modify-write on the latest file content. Every entry the mutator does
   * not touch (unknown ids, values rejected by validation) is written back as is.
   */
  public update(mutate: (file: File) => File, scope?: SerializeCheckScope): Promise<SettingsUpdateResult<File>> {
    return this.serialize(async (): Promise<SettingsUpdateResult<File>> => {
      const loaded = await this.loadUnlocked();
      if (loaded.kind === "unsupported-version") return { kind: "unsupported-version", version: loaded.version };
      const next = mutate(loaded.file);
      const serialized = this.codec.serialize(next, scope);
      if (serialized.kind !== "ok") return { kind: "rejected", ids: serialized.ids };
      await writeFileAtomic(this.filePath, serialized.text);
      return loaded.kind === "recovered"
        ? { kind: "saved", file: next, quarantinedAs: loaded.quarantinedAs }
        : { kind: "saved", file: next };
    });
  }

  /**
   * One-time creation (first-run migration). Writes only when the file does not
   * exist and no `<name>.corrupt-*` file sits beside it, so a corrupt file that
   * was set aside is never followed by a stale snapshot. The whole snapshot is
   * checked, and the file is published exclusively (never replaces).
   */
  public createIfMissing(snapshot: File): Promise<SettingsCreateResult<File>> {
    return this.serialize(async (): Promise<SettingsCreateResult<File>> => {
      await this.options.guard?.();
      try {
        await lstat(this.filePath);
        return { kind: "skipped", reason: "exists" };
      } catch (error: unknown) {
        if (!isMissing(error)) throw error;
      }
      const prefix = `${path.basename(this.filePath)}.corrupt-`;
      let names: string[] = [];
      try {
        names = await readdir(path.dirname(this.filePath));
      } catch (error: unknown) {
        if (!isMissing(error)) throw error;
      }
      if (names.some((name) => name.startsWith(prefix))) return { kind: "skipped", reason: "quarantined" };
      const serialized = this.codec.serialize(snapshot);
      if (serialized.kind !== "ok") return { kind: "rejected", ids: serialized.ids };
      const outcome = await writeFileExclusive(this.filePath, serialized.text);
      return outcome === "created" ? { kind: "created", file: snapshot } : { kind: "skipped", reason: "exists" };
    });
  }

  private async loadUnlocked(): Promise<SettingsLoadResult<File>> {
    await this.options.guard?.();
    let text: string;
    try {
      text = await readFile(this.filePath, "utf8");
    } catch (error: unknown) {
      if (isMissing(error)) return { kind: "loaded", origin: "missing", file: this.codec.empty(), droppedEntries: 0 };
      throw error;
    }
    const parsed = this.codec.parse(text);
    if (parsed.kind === "ok") return { kind: "loaded", origin: "file", file: parsed.file, droppedEntries: parsed.droppedEntries };
    if (parsed.kind === "unsupported-version") {
      return { kind: "unsupported-version", file: this.codec.empty(), version: parsed.version };
    }
    return { kind: "recovered", file: this.codec.empty(), quarantinedAs: await this.quarantine() };
  }

  private async quarantine(): Promise<string> {
    const directory = path.dirname(this.filePath);
    const base = `${path.basename(this.filePath)}.corrupt-${stamp((this.options.now ?? (() => new Date()))())}`;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const name = attempt === 0 ? base : `${base}-${attempt}`;
      const target = path.join(directory, name);
      try {
        await lstat(target);
        continue;
      } catch (error: unknown) {
        if (!isMissing(error)) throw error;
      }
      await rename(this.filePath, target);
      return name;
    }
    throw new Error("No free quarantine name for the corrupt settings file.");
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const previous = queues.get(this.filePath) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const tail = result.then(() => undefined, () => undefined);
    queues.set(this.filePath, tail);
    void tail.then(() => {
      if (queues.get(this.filePath) === tail) queues.delete(this.filePath);
    });
    return result;
  }
}
