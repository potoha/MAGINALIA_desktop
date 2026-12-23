/**
 * Main-process side of the Project bibliography (0.2.13, #57). Same store pattern as the export presets (0.2.4).
 *
 * - The file is `<project>/.maginalia/bibliography.json`. The Project root is resolved here from the projectId
 *   (`documentWorkspaceService.resolveDocumentRoot`); the renderer never sends or receives a path.
 * - Missing file: no corrections or entries. Corrupt file: renamed to `bibliography.json.corrupt-<stamp>` and treated as
 *   missing (`notice: "quarantined"`). Nothing is deleted. A file from a newer build is never overwritten.
 * - Writes are atomic (temporary file + rename, the settings panel's `writeFileAtomic`).
 * - Every channel checks the sender; without `isTrustedSender` every request is refused (fail-closed).
 */
import { readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { KeyedSerialQueue, writeFileAtomic } from "../../../atomic-file";
import {
  BIBLIOGRAPHY_LOAD_CHANNEL,
  BIBLIOGRAPHY_SAVE_CHANNEL,
  type BibliographyLoadResult,
  type BibliographySaveResult
} from "../shared/ipc-contract";
import {
  BIBLIOGRAPHY_RELATIVE_PATH,
  EMPTY_BIBLIOGRAPHY_FILE,
  MAX_BIBLIOGRAPHY_FILE_BYTES,
  parseBibliographyFile,
  serializeBibliographyFile,
  validateBibliographyFile
} from "../shared/schema";

export interface BibliographyInvokeEvent {
  readonly sender: object;
}

export interface BibliographyIpcMainLike {
  handle(channel: string, listener: (event: BibliographyInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export type ResolveBibliographyProjectRoot = (
  owner: object,
  projectId: string
) => Promise<{ readonly kind: "resolved"; readonly canonicalRoot: string } | { readonly kind: string }>;

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

/** Error code only: an OS message may contain the path. */
function codeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/u.test(code) ? `（${code}）` : "";
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "ENOENT";
}

export interface BibliographyStore {
  load(): Promise<BibliographyLoadResult>;
  save(value: unknown): Promise<BibliographySaveResult>;
}

const BIBLIOGRAPHY_FILE_ACCESS = new KeyedSerialQueue();

export function createBibliographyStore(projectRoot: string, now: () => Date = () => new Date()): BibliographyStore {
  const filePath = path.join(projectRoot, ...BIBLIOGRAPHY_RELATIVE_PATH.split("/"));

  async function quarantine(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const target = `${filePath}.corrupt-${stamp(now())}${attempt === 0 ? "" : `-${attempt}`}`;
      if (await stat(target).then(() => true, () => false)) continue;
      await rename(filePath, target);
      return;
    }
    throw new Error("No free quarantine name for the corrupt bibliography file.");
  }

  const store: BibliographyStore = {
    async load() {
      let text: string;
      try {
        const info = await stat(filePath);
        if (!info.isFile() || info.size > MAX_BIBLIOGRAPHY_FILE_BYTES) {
          await quarantine();
          return { kind: "ok", file: EMPTY_BIBLIOGRAPHY_FILE, notice: "quarantined" };
        }
        text = await readFile(filePath, "utf8");
      } catch (error) {
        if (isEnoent(error)) return { kind: "ok", file: EMPTY_BIBLIOGRAPHY_FILE };
        return { kind: "error", message: `参考文献を読み込めませんでした${codeOf(error)}。` };
      }
      const parsed = parseBibliographyFile(text);
      if (parsed.kind === "unsupported-version") return { kind: "unsupported-version", version: parsed.version };
      if (parsed.kind === "corrupt") {
        try {
          await quarantine();
        } catch (error) {
          return { kind: "error", message: `壊れた参考文献のファイルを退避できませんでした${codeOf(error)}。` };
        }
        return { kind: "ok", file: EMPTY_BIBLIOGRAPHY_FILE, notice: "quarantined" };
      }
      return parsed.dropped > 0 ? { kind: "ok", file: parsed.value, notice: "dropped" } : { kind: "ok", file: parsed.value };
    },
    async save(value) {
      const file = validateBibliographyFile(value);
      if (file === null) return { kind: "error", message: "参考文献の内容が正しくないため保存しませんでした。" };
      try {
        const current = parseBibliographyFile(await readFile(filePath, "utf8"));
        if (current.kind === "unsupported-version") {
          return { kind: "error", message: "新しい版の MAGINALIA が作った参考文献のファイルがあるため、上書きしませんでした。" };
        }
      } catch (error) {
        if (!isEnoent(error)) return { kind: "error", message: `参考文献を確認できませんでした${codeOf(error)}。` };
      }
      try {
        await writeFileAtomic(filePath, serializeBibliographyFile(file));
        return { kind: "saved" };
      } catch (error) {
        return { kind: "error", message: `参考文献を保存できませんでした${codeOf(error)}。` };
      }
    }
  };
  // Review M-7: loads (which may set a corrupt file aside) and saves of one file run one at a time.
  return {
    load: () => BIBLIOGRAPHY_FILE_ACCESS.run(filePath, () => store.load()),
    save: (value) => BIBLIOGRAPHY_FILE_ACCESS.run(filePath, () => store.save(value))
  };
}

export interface RegisterBibliographyMainOptions {
  readonly ipcMain: BibliographyIpcMainLike;
  readonly resolveProjectRoot: ResolveBibliographyProjectRoot;
  /** The application's `isLiveMainWindowSender`. Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
  /** Test seam. */
  readonly createStore?: (projectRoot: string) => BibliographyStore;
}

const REFUSED = { kind: "error", message: "参考文献の要求が正しくありません。" } as const;

function projectIdOf(request: unknown): string | null {
  if (typeof request !== "object" || request === null) return null;
  const projectId = (request as { projectId?: unknown }).projectId;
  return typeof projectId === "string" && projectId.length > 0 && projectId.length <= 512 ? projectId : null;
}

export function createBibliographyHandlers(options: Omit<RegisterBibliographyMainOptions, "ipcMain">): {
  readonly load: (event: BibliographyInvokeEvent, request: unknown) => Promise<BibliographyLoadResult>;
  readonly save: (event: BibliographyInvokeEvent, request: unknown) => Promise<BibliographySaveResult>;
} {
  const createStore = options.createStore ?? ((root: string) => createBibliographyStore(root));
  const trusted = (event: BibliographyInvokeEvent): boolean => {
    try {
      return options.isTrustedSender?.(event.sender) === true;
    } catch {
      return false;
    }
  };
  async function rootFor(event: BibliographyInvokeEvent, projectId: string): Promise<string | null> {
    try {
      const resolved = await options.resolveProjectRoot(event.sender, projectId);
      if (resolved.kind === "resolved" && typeof (resolved as { canonicalRoot?: unknown }).canonicalRoot === "string") {
        return (resolved as { canonicalRoot: string }).canonicalRoot;
      }
    } catch {
      // an unresolvable project is simply unavailable
    }
    return null;
  }
  return {
    async load(event, request) {
      if (!trusted(event)) return REFUSED;
      const projectId = projectIdOf(request);
      if (projectId === null) return REFUSED;
      const root = await rootFor(event, projectId);
      return root === null ? { kind: "no-project" } : createStore(root).load();
    },
    async save(event, request) {
      if (!trusted(event)) return REFUSED;
      const projectId = projectIdOf(request);
      if (projectId === null) return REFUSED;
      const root = await rootFor(event, projectId);
      return root === null ? { kind: "no-project" } : createStore(root).save((request as { file?: unknown }).file);
    }
  };
}

/** The single call `main.ts` makes. */
export function registerBibliographyMain(options: RegisterBibliographyMainOptions): void {
  const handlers = createBibliographyHandlers(options);
  options.ipcMain.removeHandler(BIBLIOGRAPHY_LOAD_CHANNEL);
  options.ipcMain.removeHandler(BIBLIOGRAPHY_SAVE_CHANNEL);
  options.ipcMain.handle(BIBLIOGRAPHY_LOAD_CHANNEL, (event, request) => handlers.load(event, request));
  options.ipcMain.handle(BIBLIOGRAPHY_SAVE_CHANNEL, (event, request) => handlers.save(event, request));
}
