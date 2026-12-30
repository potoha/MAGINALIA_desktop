import { promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import * as path from "node:path";
import type { FolderMarker, RepositoryIdentity } from "@maginalia/repository-core" with { "resolution-mode": "import" };
import { assertSafeRoot, readIdentity } from "./repository-filesystem.js";
import { writeFileAtomic } from "./atomic-file.js";
import { createFolderMarker, FolderMarkerError, inspectFolderMarkers, repositoryIdentityFromMarker, resolveFolderMarker } from "./folder-identity.js";

type RepositoryCore = typeof import("@maginalia/repository-core", { with: { "resolution-mode": "import" } });
let repositoryCorePromise: Promise<RepositoryCore> | undefined;

function loadRepositoryCore(): Promise<RepositoryCore> {
  repositoryCorePromise ??= import("@maginalia/repository-core");
  return repositoryCorePromise;
}

async function writeUtf8Exclusive(destination: string, contents: string): Promise<boolean> {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(temporary, "wx", 0o644);
    await handle.writeFile(contents, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await fs.link(temporary, destination);
      return true;
    } catch (error: unknown) {
      const code = error !== null && typeof error === "object" && "code" in error
        ? (error as { readonly code?: unknown }).code
        : undefined;
      if (code === "EEXIST") return false;
      throw error;
    }
  } finally {
    await handle?.close().catch(() => undefined);
    await fs.unlink(temporary).catch(() => undefined);
  }
}

/**
 * Workdesk identity is a typed `.magi` marker. Existing Workdesk registration
 * and History adapters retain their internal `kind: "workbench"` shape.
 */
export const WORKDESK_PROJECT_INDEX_PATH = ".maginalia/workdesk-projects.json" as const;
export interface WorkdeskChildZones {
  readonly excludedDirectories: ReadonlySet<string>;
  readonly includedDirectories: ReadonlySet<string>;
  /** Projects listed in the Workdesk, and how many of them have a backup of their own. */
  readonly projects: { readonly total: number; readonly independent: number };
}

/** Projects with a backup of their own; the Workdesk's backup leaves them out on every device. */
export const WORKDESK_INDEPENDENT_PROJECTS_PATH = ".maginalia/workdesk-independent-projects.json" as const;
export const WORKDESK_PROJECT_INDEX_SCHEMA_VERSION = 1 as const;
export const WORKDESK_PATH_STORE_SCHEMA_VERSION = 1 as const;

export interface WorkdeskProjectIndexEntry {
  readonly projectIdentityId: string;
  readonly title: string;
}

export interface WorkdeskProjectIndex {
  readonly schemaVersion: 1;
  readonly projects: readonly WorkdeskProjectIndexEntry[];
}

export interface WorkdeskLocalProjectMapping {
  readonly rootPath: string;
}

export type WorkdeskLastActiveContext =
  | { readonly kind: "home" }
  | { readonly kind: "project"; readonly projectIdentityId: string };

export interface WorkdeskLocalState {
  readonly schemaVersion: 1;
  readonly primaryWorkdesk?: string;
  readonly workdesks: Readonly<Record<string, {
    readonly projects: Readonly<Record<string, WorkdeskLocalProjectMapping>>;
    readonly lastActiveContext?: WorkdeskLastActiveContext;
  }>>;
}

export interface WorkdeskAdoptionCandidate { readonly kind: "workdesk-adoption-candidate"; }

export interface AdoptedWorkdesk {
  readonly workdesk: ValidatedWorkdesk;
}

export type WorkdeskBoundaryFailureCode =
  | "invalid-workdesk"
  | "marker-conflict"
  | "missing-marker"
  | "legacy-kind-conflict"
  | "marker-write-failed"
  | "local-state-corrupt"
  | "local-state-unreadable"
  | "remembered-workdesk-unavailable"
  | "invalid-project"
  | "wrong-kind"
  | "unsafe-path"
  | "not-child-project"
  | "mapping-conflict"
  | "registration-failed"
  | "registration-rollback-failed"
  | "adoption-not-allowed"
  | "adoption-changed"
  | "adoption-failed"
  | "create-failed";

export class WorkdeskBoundaryError extends Error {
  public constructor(
    public readonly code: WorkdeskBoundaryFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "WorkdeskBoundaryError";
  }
}

export interface ValidatedWorkdesk {
  readonly canonicalRoot: string;
  readonly identity: RepositoryIdentity;
  readonly folderMarker: FolderMarker;
}

export type WorkdeskIdentityRecoveryCode = "marker-conflict" | "missing-marker" | "legacy-kind-conflict";

/** Main-process-only recovery boundary for a Workdesk identity failure. */
export interface WorkdeskIdentityRecoveryRoot {
  readonly kind: "identity-recovery";
  readonly canonicalRoot: string;
  readonly title: string;
  readonly code: WorkdeskIdentityRecoveryCode;
  readonly message: string;
}

export type WorkdeskOpenBoundary = ValidatedWorkdesk | WorkdeskIdentityRecoveryRoot;

/** Main-process-only, validated boundary for a child Project scanner exclusion. */
export interface ValidatedChildProjectBoundary {
  readonly workdeskIdentityId: string;
  readonly projectIdentity: RepositoryIdentity;
  readonly canonicalRoot: string;
}

/** Renderer-safe availability summary.  The canonical root never crosses IPC. */
export interface WorkdeskRegisteredProject {
  readonly projectIdentityId: string;
  readonly title: string;
  readonly available: boolean;
}

function samePath(left: string, right: string): boolean {
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function sameIdentity(left: RepositoryIdentity, right: RepositoryIdentity): boolean {
  return left.schemaVersion === right.schemaVersion
    && left.id.toLowerCase() === right.id.toLowerCase()
    && left.kind === right.kind
    && left.templateVersion === right.templateVersion;
}

function asFolderMarkerBoundaryError(error: FolderMarkerError, defaultCode: "invalid-workdesk" | "invalid-project"): WorkdeskBoundaryError {
  const code: WorkdeskBoundaryFailureCode = error.code === "marker-conflict" ? "marker-conflict"
    : error.code === "wrong-type" ? "wrong-kind"
      : error.code === "legacy-kind-conflict" ? "legacy-kind-conflict"
        : error.code === "missing-marker" ? "missing-marker"
          : error.code === "marker-write-failed" ? "marker-write-failed"
            : defaultCode;
  return new WorkdeskBoundaryError(code, error.message);
}

function isWithin(root: string, candidate: string): boolean {
  const value = path.relative(root, candidate);
  return value === "" || (!value.startsWith(`..${path.sep}`) && value !== ".." && !path.parse(value).root);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}

function parseLastActiveContext(value: unknown): WorkdeskLastActiveContext | undefined {
  if (!isPlainObject(value)) return undefined;
  if (value.kind === "home" && Reflect.ownKeys(value).length === 1) {
    return Object.freeze({ kind: "home" });
  }
  if (value.kind === "project" && Reflect.ownKeys(value).length === 2 && isUuid(value.projectIdentityId)) {
    return Object.freeze({ kind: "project", projectIdentityId: value.projectIdentityId });
  }
  return undefined;
}

function isTitle(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= 200
    && !/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/u.test(value);
}

interface PreparedWorkdeskAdoption {
  readonly canonicalRoot: string;
  readonly contentFingerprint: string;
}

/** Read-only adoption preflight. Git administrative directories are excluded. */
async function fingerprintAdoptionContents(root: string): Promise<string> {
  const hash = createHash("sha256");
  const normalizedNames = new Map<string, string>();
  let fileCount = 0;
  let totalBytes = 0;

  const visit = async (directory: string, segments: readonly string[]): Promise<void> => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      throw new WorkdeskBoundaryError("adoption-not-allowed", "This folder cannot be inspected safely for Research Table adoption.");
    }
    entries.sort((left, right) => left.name.localeCompare(right.name, "en", { sensitivity: "variant" }));
    for (const entry of entries) {
      if (entry.name.toLocaleLowerCase("en-US") === ".git") continue;
      const relativePath = [...segments, entry.name].join("/");
      if (entry.name.length === 0 || entry.name === "." || entry.name === ".."
        || entry.name.includes("/") || entry.name.includes("\\") || entry.name.includes("\0")
        || Buffer.byteLength(relativePath, "utf8") > 240) {
        throw new WorkdeskBoundaryError("unsafe-path", "This folder contains a path that cannot be adopted safely.");
      }
      const normalized = relativePath.normalize("NFKC").toLocaleLowerCase("en-US");
      const previous = normalizedNames.get(normalized);
      if (previous && previous !== relativePath) {
        throw new WorkdeskBoundaryError("unsafe-path", "This folder contains paths that collide on supported filesystems.");
      }
      normalizedNames.set(normalized, relativePath);
      const absolutePath = path.join(directory, entry.name);
      let stat: Awaited<ReturnType<typeof fs.lstat>>;
      try {
        stat = await fs.lstat(absolutePath);
      } catch {
        throw new WorkdeskBoundaryError("adoption-changed", "Folder contents changed while adoption was being prepared.");
      }
      if (stat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("unsafe-path", "This folder contains a symbolic link and cannot be adopted safely.");
      }
      hash.update(`${stat.isDirectory() ? "directory" : "file"}\0${relativePath}\0`);
      if (stat.isDirectory()) {
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || stat.nlink > 1) {
        throw new WorkdeskBoundaryError("unsafe-path", "This folder contains a file that cannot be adopted safely.");
      }
      fileCount += 1;
      totalBytes += stat.size;
      if (fileCount > 10_000 || totalBytes > 128 * 1024 * 1024) {
        throw new WorkdeskBoundaryError("unsafe-path", "This folder exceeds the supported Research Table adoption limits.");
      }
      let bytes: Buffer;
      try {
        bytes = await fs.readFile(absolutePath);
      } catch {
        throw new WorkdeskBoundaryError("adoption-changed", "Folder contents changed while adoption was being prepared.");
      }
      let after: Awaited<ReturnType<typeof fs.lstat>>;
      try {
        after = await fs.lstat(absolutePath);
      } catch {
        throw new WorkdeskBoundaryError("adoption-changed", "Folder contents changed while adoption was being prepared.");
      }
      if (!after.isFile() || after.isSymbolicLink() || after.size !== stat.size
        || after.dev !== stat.dev || after.ino !== stat.ino || bytes.byteLength !== stat.size) {
        throw new WorkdeskBoundaryError("adoption-changed", "Folder contents changed while adoption was being prepared.");
      }
      hash.update(String(bytes.byteLength));
      hash.update("\0");
      hash.update(bytes);
    }
  };

  await visit(root, []);
  return hash.digest("hex");
}


function projectIndexEntry(value: unknown): WorkdeskProjectIndexEntry | undefined {
  if (!isPlainObject(value) || Reflect.ownKeys(value).length !== 2) return undefined;
  const projectIdentityId = value.projectIdentityId;
  const title = value.title;
  if (!isUuid(projectIdentityId) || !isTitle(title)) return undefined;
  return Object.freeze({ projectIdentityId, title });
}

function strictWorkdeskProjectIndex(value: unknown): WorkdeskProjectIndex | undefined {
  if (!isPlainObject(value) || Reflect.ownKeys(value).length !== 2
    || value.schemaVersion !== WORKDESK_PROJECT_INDEX_SCHEMA_VERSION || !Array.isArray(value.projects)) return undefined;
  const entries: WorkdeskProjectIndexEntry[] = [];
  const seen = new Set<string>();
  for (const candidate of value.projects) {
    const entry = projectIndexEntry(candidate);
    if (!entry || seen.has(entry.projectIdentityId.toLowerCase())) return undefined;
    seen.add(entry.projectIdentityId.toLowerCase());
    entries.push(entry);
  }
  return Object.freeze({ schemaVersion: 1, projects: Object.freeze(entries) });
}

interface PortableIndexSnapshot {
  readonly index: WorkdeskProjectIndex;
  readonly bytes?: Buffer;
  readonly directoryExisted: boolean;
}

/** Missing/corrupt optional index is a safe empty list, never an open failure. */
export function parseWorkdeskProjectIndex(value: unknown): WorkdeskProjectIndex {
  if (!isPlainObject(value) || value.schemaVersion !== WORKDESK_PROJECT_INDEX_SCHEMA_VERSION || !Array.isArray(value.projects)) {
    return Object.freeze({ schemaVersion: 1, projects: Object.freeze([]) });
  }
  const seen = new Set<string>();
  const entries: WorkdeskProjectIndexEntry[] = [];
  for (const valueEntry of value.projects) {
    const entry = projectIndexEntry(valueEntry);
    if (!entry || seen.has(entry.projectIdentityId.toLowerCase())) {
      return Object.freeze({ schemaVersion: 1, projects: Object.freeze([]) });
    }
    seen.add(entry.projectIdentityId.toLowerCase());
    entries.push(entry);
  }
  return Object.freeze({ schemaVersion: 1, projects: Object.freeze(entries) });
}

function parseValidLocalState(value: unknown): WorkdeskLocalState | undefined {
  if (!isPlainObject(value) || value.schemaVersion !== WORKDESK_PATH_STORE_SCHEMA_VERSION || !isPlainObject(value.workdesks)) {
    return undefined;
  }
  const primary = value.primaryWorkdesk;
  if (primary !== undefined && (typeof primary !== "string" || !path.isAbsolute(primary))) return undefined;
  const workdesks: Record<string, {
    readonly projects: Record<string, WorkdeskLocalProjectMapping>;
    readonly lastActiveContext?: WorkdeskLastActiveContext;
  }> = {};
  for (const [workdeskId, rawDesk] of Object.entries(value.workdesks)) {
    if (!isUuid(workdeskId) || !isPlainObject(rawDesk) || !isPlainObject(rawDesk.projects)) return undefined;
    const lastActiveContext = rawDesk.lastActiveContext === undefined
      ? undefined
      : parseLastActiveContext(rawDesk.lastActiveContext);
    if (rawDesk.lastActiveContext !== undefined && lastActiveContext === undefined) return undefined;
    const projects: Record<string, WorkdeskLocalProjectMapping> = {};
    for (const [projectId, rawProject] of Object.entries(rawDesk.projects)) {
      if (!isUuid(projectId) || !isPlainObject(rawProject) || typeof rawProject.rootPath !== "string" || !path.isAbsolute(rawProject.rootPath)) {
        return undefined;
      }
      projects[projectId] = Object.freeze({ rootPath: rawProject.rootPath });
    }
    workdesks[workdeskId] = Object.freeze({
      projects: Object.freeze(projects),
      ...(lastActiveContext ? { lastActiveContext } : {}),
    });
  }
  return Object.freeze({
    schemaVersion: 1,
    ...(primary ? { primaryWorkdesk: primary } : {}),
    workdesks: Object.freeze(workdesks),
  });
}

function parseLocalState(value: unknown): WorkdeskLocalState {
  return parseValidLocalState(value) ?? EMPTY_WORKDESK_LOCAL_STATE;
}

export const EMPTY_WORKDESK_LOCAL_STATE: WorkdeskLocalState = Object.freeze({
  schemaVersion: 1,
  workdesks: Object.freeze({}),
});

/** App-local path mapping; no instance is stored in a Workdesk repository. */
export class FileWorkdeskPathStore {
  private writeQueue: Promise<void> = Promise.resolve();

  public constructor(private readonly filePath: string) {}

  public async load(): Promise<WorkdeskLocalState> {
    try {
      return parseLocalState(JSON.parse(await fs.readFile(this.filePath, "utf8")));
    } catch {
      return EMPTY_WORKDESK_LOCAL_STATE;
    }
  }

  /** Strict startup read: only a genuinely absent state file means first run. */
  public async loadForRestore(): Promise<WorkdeskLocalState | undefined> {
    try {
      const entry = await fs.lstat(this.filePath);
      if (!entry.isFile() || entry.isSymbolicLink()) {
        throw new WorkdeskBoundaryError(
          "local-state-unreadable",
          "Saved Research Table information could not be read. Use Open Research Table to choose another folder."
        );
      }
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      const code = error instanceof Error && "code" in error ? (error as { code?: unknown }).code : undefined;
      if (code === "ENOENT") return undefined;
      throw new WorkdeskBoundaryError(
        "local-state-unreadable",
        "Saved Research Table information could not be read. Use Open Research Table to choose another folder."
      );
    }

    let contents: string;
    try {
      contents = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      throw new WorkdeskBoundaryError(
        "local-state-unreadable",
        "Saved Research Table information could not be read. Use Open Research Table to choose another folder."
      );
    }

    let value: unknown;
    try {
      value = JSON.parse(contents);
    } catch {
      throw new WorkdeskBoundaryError(
        "local-state-corrupt",
        "Saved Research Table information is damaged. Use Open Research Table to choose another folder."
      );
    }
    const state = parseValidLocalState(value);
    if (!state) {
      throw new WorkdeskBoundaryError(
        "local-state-corrupt",
        "Saved Research Table information is invalid. Use Open Research Table to choose another folder."
      );
    }
    return state;
  }

  public async save(state: WorkdeskLocalState): Promise<void> {
    const checked = parseValidLocalState(state);
    if (!checked) {
      throw new WorkdeskBoundaryError("invalid-workdesk", "Research Table local state is invalid.");
    }
    await this.enqueue(() => this.write(checked));
  }

  /** Serialize read-modify-write updates so simultaneous context changes do not lose fields. */
  public async update(
    transform: (state: WorkdeskLocalState) => WorkdeskLocalState,
    options: { readonly allowCorruptRecovery?: boolean } = {},
  ): Promise<WorkdeskLocalState> {
    return this.enqueue(async () => {
      let current: WorkdeskLocalState;
      try {
        current = await this.loadForRestore() ?? EMPTY_WORKDESK_LOCAL_STATE;
      } catch (error) {
        if (!options.allowCorruptRecovery) throw error;
        current = EMPTY_WORKDESK_LOCAL_STATE;
      }
      const next = parseValidLocalState(transform(current));
      if (!next) throw new WorkdeskBoundaryError("invalid-workdesk", "Research Table local state is invalid.");
      await this.write(next);
      return next;
    });
  }

  private async enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.writeQueue.then(operation, operation);
    this.writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  private async write(checked: WorkdeskLocalState): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const current = await fs.lstat(this.filePath);
      if (!current.isFile() || current.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("local-state-unreadable", "Saved Research Table information could not be read safely.");
      }
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      const code = error instanceof Error && "code" in error ? (error as { code?: unknown }).code : undefined;
      if (code !== "ENOENT") throw error;
    }
    const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(checked)}\n`, { encoding: "utf8", flag: "wx" });
    try {
      await fs.rename(temporary, this.filePath);
    } catch (error) {
      await fs.unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}

export class WorkdeskService {
  private readonly adoptionCandidates = new WeakMap<object, PreparedWorkdeskAdoption>();
  private readonly adoptionLocks = new Map<string, Promise<void>>();
  private readonly registrationQueues = new Map<string, Promise<void>>();

  public constructor(private readonly localStore: FileWorkdeskPathStore) {}

  public async open(root: string): Promise<ValidatedWorkdesk> {
    const canonicalRoot = await assertSafeRoot(root);
    let resolved: Awaited<ReturnType<typeof resolveFolderMarker>>;
    try {
      resolved = await resolveFolderMarker(canonicalRoot, "workdesk");
    } catch (error: unknown) {
      if (error instanceof FolderMarkerError) throw asFolderMarkerBoundaryError(error, "invalid-workdesk");
      throw error;
    }
    const identity = await repositoryIdentityFromMarker(canonicalRoot, resolved.marker, resolved.legacyIdentity);
    if (identity.kind !== "workbench") throw new WorkdeskBoundaryError("wrong-kind", "Choose a Research Table folder.");
    return Object.freeze({ canonicalRoot, identity, folderMarker: resolved.marker });
  }

  /**
   * Open a Workdesk identity when it is unambiguous, or return a read-only
   * recovery boundary for conflicting valid markers. No marker is selected
   * and no folder or Git state is changed by this inspection path.
   */
  public async openForActivation(
    root: string,
  ): Promise<WorkdeskOpenBoundary> {
    try {
      return await this.open(root);
    } catch (error) {
      if (!(error instanceof WorkdeskBoundaryError) || error.code !== "marker-conflict") throw error;
      const recovery = await this.inspectIdentityRecoveryForActivation(root, error);
      if (recovery) return recovery;
      throw error;
    }
  }

  /** Inspect known identity failures without inferring or creating an identity. */
  public async inspectIdentityRecoveryForActivation(
    root: string,
    cause: unknown,
  ): Promise<WorkdeskIdentityRecoveryRoot | undefined> {
    if (!(cause instanceof WorkdeskBoundaryError)
      || (cause.code !== "marker-conflict" && cause.code !== "missing-marker" && cause.code !== "legacy-kind-conflict")) return undefined;
    const canonicalRoot = await assertSafeRoot(root);
    const markers = await inspectFolderMarkers(canonicalRoot);
    if (cause.code === "marker-conflict" && markers.kind !== "conflict") return undefined;
    if (cause.code !== "marker-conflict" && markers.kind !== "missing") return undefined;
    const message = cause.code === "marker-conflict"
      ? "This folder contains conflicting valid .magi markers. The readable Research Table documents are open in recovery mode; resolve the marker conflict before using Projects."
      : cause.code === "legacy-kind-conflict"
        ? "The legacy identity describes a different folder role. Readable documents are open in recovery mode; resolve the legacy identity conflict before adopting this folder as a Research Table."
        : "This folder has no valid Research Table identity. Readable documents are open in recovery mode; reopen this folder and choose Adopt to add a Research Table marker.";
    return Object.freeze({
      kind: "identity-recovery",
      canonicalRoot,
      title: path.basename(canonicalRoot) || "Research Table",
      code: cause.code,
      message,
    });
  }

  /**
   * Prepare an explicit adoption candidate without changing the selected
   * folder. The returned handle is main-process-only and single-use.
   */
  public async prepareAdoption(root: string): Promise<WorkdeskAdoptionCandidate> {
    if (!path.isAbsolute(root)) {
      throw new WorkdeskBoundaryError("adoption-not-allowed", "Choose an absolute folder to adopt as a Research Table.");
    }
    const canonicalRoot = await assertSafeRoot(root);
    const markers = await inspectFolderMarkers(canonicalRoot);
    if (markers.kind === "conflict") {
      throw new WorkdeskBoundaryError("marker-conflict", "This folder contains conflicting valid .magi markers. Resolve the marker conflict before continuing.");
    }
    if (markers.kind === "valid") {
      throw new WorkdeskBoundaryError("wrong-kind", markers.marker.type === "workdesk"
        ? "This folder already has a Research Table identity. Open it again to continue."
        : `This folder is already marked as ${markers.marker.type}.`);
    }
    try {
      const legacyIdentity = await readIdentity(canonicalRoot, { allowIncompleteMarker: true });
      if (legacyIdentity.kind !== "workbench") {
        throw new WorkdeskBoundaryError("legacy-kind-conflict", "The existing legacy identity belongs to a different folder role.");
      }
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      // Missing or malformed legacy metadata is not a reason to block loose
      // Workdesk files; explicit adoption may assign a new identity later.
    }
    const contentFingerprint = await fingerprintAdoptionContents(canonicalRoot);
    const candidate: WorkdeskAdoptionCandidate = Object.freeze({ kind: "workdesk-adoption-candidate" });
    this.adoptionCandidates.set(candidate, Object.freeze({ canonicalRoot, contentFingerprint }));
    return candidate;
  }

  /**
   * Adopt only a folder which passed main-process preflight and an explicit
   * user confirmation. Existing files and Git state are left untouched; only
   * the canonical Workdesk folder marker is added.
   */
  public async adoptPreparedFolder(
    candidate: WorkdeskAdoptionCandidate,
    identityId?: string,
  ): Promise<AdoptedWorkdesk> {
    if (identityId !== undefined && !isUuid(identityId)) {
      throw new WorkdeskBoundaryError("adoption-not-allowed", "The reserved Research Table identity is invalid.");
    }
    const prepared = this.adoptionCandidates.get(candidate);
    if (!prepared) throw new WorkdeskBoundaryError("adoption-not-allowed", "The Research Table adoption choice is no longer valid.");
    const key = process.platform === "win32" ? prepared.canonicalRoot.toLocaleLowerCase("en-US") : prepared.canonicalRoot;
    const previous = this.adoptionLocks.get(key);
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    this.adoptionLocks.set(key, lock);
    if (previous) await previous;
    try {
      const current = this.adoptionCandidates.get(candidate);
      if (!current) throw new WorkdeskBoundaryError("adoption-not-allowed", "This Research Table folder is already being adopted.");
      this.adoptionCandidates.delete(candidate);
      return await this.publishAdoption(current, identityId);
    } finally {
      release();
      if (this.adoptionLocks.get(key) === lock) this.adoptionLocks.delete(key);
    }
  }

  private async publishAdoption(
    prepared: PreparedWorkdeskAdoption,
    identityId?: string,
  ): Promise<AdoptedWorkdesk> {
    try {
      const currentRoot = await assertSafeRoot(prepared.canonicalRoot);
      if (!samePath(currentRoot, prepared.canonicalRoot)) {
        throw new WorkdeskBoundaryError("adoption-changed", "The selected Research Table folder changed after confirmation.");
      }
      const currentMarkers = await inspectFolderMarkers(currentRoot);
      if (currentMarkers.kind !== "missing") {
        throw new WorkdeskBoundaryError(currentMarkers.kind === "conflict" ? "marker-conflict" : "adoption-changed",
          "Folder identity metadata changed after the Research Table folder was confirmed.");
      }
      if (await fingerprintAdoptionContents(currentRoot) !== prepared.contentFingerprint) {
        throw new WorkdeskBoundaryError("adoption-changed", "Folder contents changed after the Research Table adoption was confirmed.");
      }
      const created = await createFolderMarker(currentRoot, "workdesk", identityId === undefined
        ? {}
        : { uuidFactory: () => identityId });
      if (created.source === "marker") {
        throw new WorkdeskBoundaryError("adoption-changed", "A Research Table marker appeared after the folder was confirmed.");
      }
      const workdesk = await this.open(currentRoot);
      const expectedIdentity = await repositoryIdentityFromMarker(currentRoot, created.marker, created.legacyIdentity);
      if (!sameIdentity(workdesk.identity, expectedIdentity)) {
        throw new WorkdeskBoundaryError("adoption-failed", "The adopted Research Table identity changed before it could be opened.");
      }
      return Object.freeze({ workdesk });
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      if (error instanceof FolderMarkerError) {
        const code: WorkdeskBoundaryFailureCode = error.code === "marker-conflict" ? "marker-conflict"
          : error.code === "wrong-type" ? "wrong-kind"
            : error.code === "legacy-kind-conflict" ? "legacy-kind-conflict"
              : "adoption-failed";
        throw new WorkdeskBoundaryError(code, error.message);
      }
      throw new WorkdeskBoundaryError("adoption-failed", error instanceof Error ? error.message : "The Research Table folder could not be adopted safely.");
    }
  }

  /** Create the ordinary Workdesk files and typed marker without initializing Git. */
  public async create(parentRoot: string, title: string): Promise<ValidatedWorkdesk> {
    let canonicalParent: string;
    let repositoryCore: RepositoryCore;
    let identity: RepositoryIdentity;
    try {
      canonicalParent = await assertSafeRoot(parentRoot);
      repositoryCore = await loadRepositoryCore();
      identity = repositoryCore.createIdentity("workbench", title, randomUUID());
    } catch (error: unknown) {
      throw new WorkdeskBoundaryError("invalid-workdesk", error instanceof Error ? error.message : "The Research Table name or parent folder is invalid.");
    }

    const folderName = repositoryCore.storageName(identity);
    if (path.basename(folderName) !== folderName || folderName.includes("/") || folderName.includes("\\")) {
      throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table folder name is invalid.");
    }
    const destination = path.join(canonicalParent, folderName);
    try {
      await fs.mkdir(destination);
    } catch (error: unknown) {
      throw new WorkdeskBoundaryError("create-failed", error instanceof Error ? error.message : "The Research Table folder could not be created.");
    }

    try {
      const markerFilename = repositoryCore.canonicalFolderMarkerFilename("workdesk");
      const files = repositoryCore.templateFiles(identity);
      for (const [relativePath, contents] of Object.entries(files).sort(([left], [right]) => left.localeCompare(right))) {
        if (relativePath === markerFilename) continue;
        const segments = relativePath.split("/");
        if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\\"))) {
          throw new Error("The Research Table template contains an unsafe path.");
        }
        let current = destination;
        for (const segment of segments.slice(0, -1)) {
          current = path.join(current, segment);
          try {
            await fs.mkdir(current);
          } catch (error: unknown) {
            const code = error !== null && typeof error === "object" && "code" in error
              ? (error as { readonly code?: unknown }).code
              : undefined;
            if (code !== "EEXIST") throw error;
            const stats = await fs.lstat(current);
            if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("The Research Table template path is unsafe.");
          }
        }
        await fs.writeFile(path.join(current, segments.at(-1)!), contents, { encoding: "utf8", flag: "wx", mode: 0o644 });
      }
      const created = await createFolderMarker(destination, "workdesk", { uuidFactory: () => identity.id });
      if (created.marker.id.toLowerCase() !== identity.id.toLowerCase()) {
        throw new WorkdeskBoundaryError("create-failed", "The new Research Table marker did not retain its generated identity.");
      }
      const workdesk = await this.open(destination);
      await this.setPrimary(workdesk);
      return workdesk;
    } catch (error: unknown) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      throw new WorkdeskBoundaryError("create-failed", error instanceof Error ? error.message : "The Research Table files could not be created safely.");
    }
  }

  /**
   * Explicit, journal-friendly creation for first-run setup. The caller must
   * persist and reuse `identityId` before calling. The marker is written first
   * so a restart can resume only this known identity; existing authored files
   * are never replaced.
   */
  public async createAtRootForSetup(root: string, title: string, identityId: string): Promise<ValidatedWorkdesk> {
    if (!path.isAbsolute(root)) throw new WorkdeskBoundaryError("invalid-workdesk", "Choose a valid Research Table location.");
    let repositoryCore: RepositoryCore;
    let identity: RepositoryIdentity;
    try {
      repositoryCore = await loadRepositoryCore();
      identity = repositoryCore.createIdentity("workbench", title, identityId);
      await fs.mkdir(root, { recursive: true });
    } catch (error: unknown) {
      throw new WorkdeskBoundaryError("create-failed", error instanceof Error ? error.message : "The Research Table folder could not be prepared safely.");
    }

    const canonicalRoot = await assertSafeRoot(root);
    const markerState = await inspectFolderMarkers(canonicalRoot);
    if (markerState.kind === "conflict") {
      throw new WorkdeskBoundaryError("marker-conflict", "This folder contains conflicting valid .magi markers.");
    }
    if (markerState.kind === "valid") {
      if (markerState.marker.type !== "workdesk" || markerState.marker.id.toLowerCase() !== identityId.toLowerCase()) {
        throw new WorkdeskBoundaryError("wrong-kind", "This folder already has a different identity.");
      }
    } else {
      const entries = await fs.readdir(canonicalRoot);
      if (entries.length > 0) {
        throw new WorkdeskBoundaryError("create-failed", "The selected folder already contains files. Choose a new folder or use the existing-folder option.");
      }
      const marker = await createFolderMarker(canonicalRoot, "workdesk", { uuidFactory: () => identityId });
      if (marker.marker.id.toLowerCase() !== identityId.toLowerCase()) {
        throw new WorkdeskBoundaryError("create-failed", "The saved Research Table identity no longer matches this setup.");
      }
    }

    try {
      const markerFilename = repositoryCore.canonicalFolderMarkerFilename("workdesk");
      const files = repositoryCore.templateFiles(identity);
      for (const [relativePath, contents] of Object.entries(files).sort(([left], [right]) => left.localeCompare(right))) {
        if (relativePath === markerFilename) continue;
        const segments = relativePath.split("/");
        if (segments.some((segment) => segment.length === 0 || segment === "." || segment === ".." || segment.includes("\\"))) {
          throw new Error("The Research Table template contains an unsafe path.");
        }
        let current = canonicalRoot;
        for (const segment of segments.slice(0, -1)) {
          current = path.join(current, segment);
          try {
            await fs.mkdir(current);
          } catch (error: unknown) {
            const code = error !== null && typeof error === "object" && "code" in error
              ? (error as { readonly code?: unknown }).code
              : undefined;
            if (code !== "EEXIST") throw error;
            const stats = await fs.lstat(current);
            if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("The Research Table template path is unsafe.");
          }
        }
        const destination = path.join(current, segments.at(-1)!);
        const created = await writeUtf8Exclusive(destination, contents);
        if (!created) {
          const existing = await fs.lstat(destination);
          if (!existing.isFile() || existing.isSymbolicLink()) throw new Error("The Research Table template path is unsafe.");
          // A resumed setup preserves any file already present at this path.
        }
      }
      const workdesk = await this.open(canonicalRoot);
      if (workdesk.identity.id.toLowerCase() !== identityId.toLowerCase()) {
        throw new WorkdeskBoundaryError("create-failed", "The Research Table marker identity changed during setup.");
      }
      await this.setPrimary(workdesk);
      return workdesk;
    } catch (error: unknown) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      throw new WorkdeskBoundaryError("create-failed", error instanceof Error ? error.message : "The Research Table files could not be prepared safely.");
    }
  }

  public async loadPortableIndex(workdesk: ValidatedWorkdesk): Promise<WorkdeskProjectIndex> {
    const indexPath = path.join(workdesk.canonicalRoot, ...WORKDESK_PROJECT_INDEX_PATH.split("/"));
    try {
      const stat = await fs.lstat(indexPath);
      if (!stat.isFile() || stat.isSymbolicLink()) return parseWorkdeskProjectIndex(undefined);
      return parseWorkdeskProjectIndex(JSON.parse(await fs.readFile(indexPath, "utf8")));
    } catch {
      return parseWorkdeskProjectIndex(undefined);
    }
  }

  public async savePortableIndex(workdesk: ValidatedWorkdesk, index: WorkdeskProjectIndex): Promise<void> {
    const checked = parseWorkdeskProjectIndex(index);
    if (checked !== index && JSON.stringify(checked) !== JSON.stringify(index)) {
      throw new WorkdeskBoundaryError("invalid-workdesk", "Research Table Project index is invalid.");
    }
    const directory = path.join(workdesk.canonicalRoot, ".maginalia");
    const indexPath = path.join(directory, "workdesk-projects.json");
    // Unique temporary name per write (review M-5): a leftover `<pid>.tmp` can no longer block saving.
    await writeFileAtomic(indexPath, `${JSON.stringify(checked, null, 2)}\n`);
  }

  /**
   * A courtesy for users who use the root Git repository directly.  History
   * safety must still be enforced by the validated child boundary, not this
   * ignore entry. Existing contents remain byte-for-byte intact except for a
   * final newline and one idempotent `projects/` entry when absent.
   */
  public async ensureProjectsGitignore(workdesk: ValidatedWorkdesk): Promise<void> {
    const ignorePath = path.join(workdesk.canonicalRoot, ".gitignore");
    let contents: string;
    try {
      const stat = await fs.lstat(ignorePath);
      if (!stat.isFile() || stat.isSymbolicLink()) return;
      contents = await fs.readFile(ignorePath, "utf8");
    } catch {
      return;
    }
    if (contents.split(/\r?\n/u).some((line) => line.trim() === "projects/")) return;
    const separator = contents.endsWith("\n") ? "" : "\n";
    await writeFileAtomic(ignorePath, `${contents}${separator}projects/\n`);
  }

  public async restorePrimary(): Promise<WorkdeskOpenBoundary | undefined> {
    const stored = await this.localStore.loadForRestore();
    if (!stored || !stored.primaryWorkdesk) return undefined;
    try {
      return await this.openForActivation(stored.primaryWorkdesk);
    } catch (error) {
      const recovery = await this.inspectIdentityRecoveryForActivation(stored.primaryWorkdesk, error).catch(() => undefined);
      if (recovery) return recovery;
      throw new WorkdeskBoundaryError(
        "remembered-workdesk-unavailable",
        "The remembered Research Table is no longer available or valid. Use Open Research Table to choose another folder."
      );
    }
  }

  /** Restore the remembered root without creating a replacement identity. */
  public async restorePrimaryForActivation(): Promise<WorkdeskOpenBoundary | undefined> {
    return this.restorePrimary();
  }

  public async setPrimary(workdesk: ValidatedWorkdesk): Promise<void> {
    await this.localStore.update((current) => Object.freeze({
      ...current,
      primaryWorkdesk: workdesk.canonicalRoot,
    }), { allowCorruptRecovery: true });
  }

  public async lastActiveContext(workdesk: ValidatedWorkdesk): Promise<WorkdeskLastActiveContext> {
    const state = await this.localStore.load();
    return state.workdesks[workdesk.identity.id]?.lastActiveContext ?? Object.freeze({ kind: "home" });
  }

  public async setLastActiveContext(
    workdesk: ValidatedWorkdesk,
    context: WorkdeskLastActiveContext,
  ): Promise<void> {
    const checked = parseLastActiveContext(context);
    if (!checked) throw new WorkdeskBoundaryError("invalid-workdesk", "The saved Research Table context is invalid.");
    if (checked.kind === "project") {
      const registrations = await this.loadPortableIndex(workdesk);
      if (!registrations.projects.some((entry) => entry.projectIdentityId.toLowerCase() === checked.projectIdentityId.toLowerCase())) {
        throw new WorkdeskBoundaryError("invalid-project", "Only a registered Research Table Project can be saved as the active context.");
      }
    }
    await this.localStore.update((current) => {
      const desk = current.workdesks[workdesk.identity.id] ?? { projects: Object.freeze({}) };
      return Object.freeze({
        ...current,
        workdesks: Object.freeze({
          ...current.workdesks,
          [workdesk.identity.id]: Object.freeze({ ...desk, lastActiveContext: checked }),
        }),
      });
    });
  }

  /** Portable identities of the Projects that have a backup of their own. */
  public async independentProjects(workdesk: ValidatedWorkdesk): Promise<ReadonlySet<string>> {
    const file = path.join(workdesk.canonicalRoot, ...WORKDESK_INDEPENDENT_PROJECTS_PATH.split("/"));
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) return new Set();
      const value: unknown = JSON.parse(await fs.readFile(file, "utf8"));
      if (!isPlainObject(value) || value.schemaVersion !== 1 || !Array.isArray(value.projects)) return new Set();
      return new Set(value.projects.filter(isUuid).map((id) => id.toLowerCase()));
    } catch {
      return new Set();
    }
  }

  /** Note Projects of this Workdesk that have a backup of their own. Unknown ids are left out. */
  public async recordIndependentProjects(root: string, projectIdentityIds: ReadonlySet<string>): Promise<void> {
    const workdesk = await this.open(root);
    const recorded = await this.independentProjects(workdesk);
    const added = (await this.loadPortableIndex(workdesk)).projects
      .map((entry) => entry.projectIdentityId.toLowerCase())
      .filter((id) => projectIdentityIds.has(id) && !recorded.has(id));
    if (added.length === 0) return;
    const file = path.join(workdesk.canonicalRoot, ...WORKDESK_INDEPENDENT_PROJECTS_PATH.split("/"));
    await writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, projects: [...recorded, ...added].sort() }, null, 2)}\n`);
  }

  /**
   * Which child Projects a backed-up Workdesk records as part of itself.
   * Nested repositories are still validated first, exactly as without a backup.
   */
  public async historyChildZones(
    root: string,
    identity: RepositoryIdentity,
    policy: { readonly include: boolean; readonly independent: ReadonlySet<string> },
  ): Promise<WorkdeskChildZones> {
    const excludedDirectories = new Set(await this.historyExcludedChildDirectories(root, identity));
    const includedDirectories = new Set<string>();
    const workdesk = await this.open(root);
    const listed = new Set((await this.loadPortableIndex(workdesk)).projects.map((entry) => entry.projectIdentityId.toLowerCase()));
    const independent = new Set([...await this.independentProjects(workdesk), ...policy.independent].filter((id) => listed.has(id)));
    const unresolved = new Set(excludedDirectories);
    for (const child of await this.discoverDirectChildProjects(workdesk)) {
      const id = child.projectIdentity.id.toLowerCase();
      if (!listed.has(id)) continue;
      const directory = `projects/${path.basename(child.canonicalRoot)}`;
      unresolved.delete(directory);
      if (policy.include && !independent.has(id)) {
        excludedDirectories.delete(directory);
        includedDirectories.add(directory);
      } else {
        excludedDirectories.add(directory);
      }
    }
    // Never drop a Project from the Workdesk only because it could not be read just now.
    if (policy.include && unresolved.size > 0) {
      throw new WorkdeskBoundaryError("invalid-project", "A Project changed while preparing History.");
    }
    return { excludedDirectories, includedDirectories, projects: { total: listed.size, independent: independent.size } };
  }

  /**
   * Return only direct, registered child Project zones which parent History
   * may exclude.  This deliberately performs a bounded readdir of
   * `projects/`; it never discovers arbitrary external repositories.
   *
   * A nested Git repository which is corrupt, unregistered, symlinked, or
   * whose portable/app-local mapping disagrees makes History fail closed.
   * Capturing a child Project under the parent would be worse than declining
   * to create one parent snapshot.
   */
  public async historyExcludedChildDirectories(
    root: string,
    identity: RepositoryIdentity,
  ): Promise<ReadonlySet<string>> {
    if (identity.kind !== "workbench") return new Set<string>();
    const workdesk = await this.open(root);
    if (!samePath(workdesk.canonicalRoot, root)
      || workdesk.identity.id !== identity.id
      || workdesk.identity.kind !== identity.kind
      || workdesk.identity.schemaVersion !== identity.schemaVersion
      || workdesk.identity.templateVersion !== identity.templateVersion) {
      throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table identity changed while preparing History.");
    }

    const projectsRoot = path.join(workdesk.canonicalRoot, "projects");
    let entries: readonly import("node:fs").Dirent[];
    try {
      const projectsStat = await fs.lstat(projectsRoot);
      if (!projectsStat.isDirectory() || projectsStat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("unsafe-path", "The Research Table projects folder is unsafe.");
      }
      const canonicalProjectsRoot = await fs.realpath(projectsRoot);
      if (!samePath(canonicalProjectsRoot, projectsRoot) || !isWithin(workdesk.canonicalRoot, canonicalProjectsRoot)) {
        throw new WorkdeskBoundaryError("unsafe-path", "The Research Table projects folder is unsafe.");
      }
      entries = await fs.readdir(projectsRoot, { withFileTypes: true });
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      const code = error instanceof Error && "code" in error ? (error as { code?: unknown }).code : undefined;
      if (code === "ENOENT") return new Set<string>();
      throw new WorkdeskBoundaryError("unsafe-path", "The Research Table projects folder could not be inspected safely.");
    }

    const index = await this.loadPortableIndex(workdesk);
    const local = await this.localStore.load();
    const mappings = local.workdesks[workdesk.identity.id]?.projects ?? {};
    const excluded = new Set<string>();
    for (const entry of entries) {
      const childRoot = path.join(projectsRoot, entry.name);
      let childStat: Awaited<ReturnType<typeof fs.lstat>>;
      try {
        childStat = await fs.lstat(childRoot);
      } catch {
        throw new WorkdeskBoundaryError("unsafe-path", "A Research Table child changed while History was being prepared.");
      }
      if (childStat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("unsafe-path", "A symlink cannot be a Research Table child Project.");
      }
      if (!childStat.isDirectory()) continue;

      const gitRoot = path.join(childRoot, ".git");
      let gitStat: Awaited<ReturnType<typeof fs.lstat>> | undefined;
      try { gitStat = await fs.lstat(gitRoot); }
      catch (error) {
        const code = error instanceof Error && "code" in error ? (error as { code?: unknown }).code : undefined;
        if (code === "ENOENT") continue;
        throw new WorkdeskBoundaryError("unsafe-path", "A Research Table child could not be inspected safely.");
      }
      if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("unsafe-path", "A nested repository must be a validated Research Table Project.");
      }

      let boundary: ValidatedChildProjectBoundary;
      try {
        boundary = await this.validateDirectChildProject(workdesk, childRoot);
      } catch {
        throw new WorkdeskBoundaryError("invalid-project", "A nested repository is not a valid registered Research Table Project.");
      }
      const portable = index.projects.find((candidate) => candidate.projectIdentityId.toLowerCase() === boundary.projectIdentity.id.toLowerCase());
      const mapping = mappings[boundary.projectIdentity.id];
      // The title follows the manuscript's first heading, so it is not part of the identity.
      if (!portable || !mapping || !samePath(mapping.rootPath, boundary.canonicalRoot)) {
        throw new WorkdeskBoundaryError("mapping-conflict", "A nested Project is not registered consistently with this Research Table.");
      }
      excluded.add(`projects/${entry.name}`);
    }
    return excluded;
  }

  /** Validate a registered external Project without persisting a renderer-supplied path. */
  public async validateExternalProject(
    root: string,
    options: { readonly expectedWorkdeskIdentityId?: string; readonly requireExistingMarker?: boolean } = {},
  ): Promise<ValidatedChildProjectBoundary> {
    const canonicalRoot = await assertSafeRoot(root);
    if (options.requireExistingMarker) {
      const markers = await inspectFolderMarkers(canonicalRoot);
      if (markers.kind === "conflict") {
        throw new WorkdeskBoundaryError("marker-conflict", "This Project contains conflicting valid identity markers. Resolve the marker conflict before adding it to Research Table.");
      }
      if (markers.kind !== "valid") {
        throw new WorkdeskBoundaryError("missing-marker", "This folder has no valid Project identity marker. Open or repair the Project before adding it to Research Table.");
      }
      if (markers.marker.type !== "project") {
        throw new WorkdeskBoundaryError("wrong-kind", "The selected folder is not marked as a MAGINALIA Project.");
      }
      const parent = markers.marker.parent;
      if (options.expectedWorkdeskIdentityId
        && parent?.toLowerCase() !== options.expectedWorkdeskIdentityId.toLowerCase()) {
        const message = parent === null
          ? "This Project is not linked to the current Research Table. Its identity marker was left unchanged."
          : "This Project is linked to a different Research Table. Add it from that Research Table; its identity marker was left unchanged.";
        throw new WorkdeskBoundaryError("mapping-conflict", message);
      }
    }
    let resolved: Awaited<ReturnType<typeof resolveFolderMarker>>;
    try {
      resolved = await resolveFolderMarker(canonicalRoot, "project", options.expectedWorkdeskIdentityId
        ? { parentWorkdeskId: options.expectedWorkdeskIdentityId }
        : {});
    } catch (error: unknown) {
      if (error instanceof FolderMarkerError) throw asFolderMarkerBoundaryError(error, "invalid-project");
      throw error;
    }
    const identity = await repositoryIdentityFromMarker(canonicalRoot, resolved.marker, resolved.legacyIdentity);
    if (identity.kind !== "project") {
      throw new WorkdeskBoundaryError("wrong-kind", "Only a MAGINALIA Project can be registered.");
    }
    if (options.expectedWorkdeskIdentityId && resolved.marker.type === "project"
      && resolved.marker.parent?.toLowerCase() !== options.expectedWorkdeskIdentityId.toLowerCase()) {
      const message = resolved.marker.parent === null
        ? "This Project is not linked to the current Research Table. Its identity marker was left unchanged."
        : "This Project is linked to a different Research Table. Add it from that Research Table; its identity marker was left unchanged.";
      throw new WorkdeskBoundaryError("mapping-conflict", message);
    }
    return Object.freeze({
      workdeskIdentityId: options.expectedWorkdeskIdentityId ?? "",
      projectIdentity: identity,
      canonicalRoot,
    });
  }

  /** The canonical root of a Project that belongs to no Research Table (`parent = null`), else null. Writes nothing. */
  public async unlinkedProjectRoot(root: string): Promise<string | null> {
    const canonicalRoot = await assertSafeRoot(root);
    const markers = await inspectFolderMarkers(canonicalRoot);
    return markers.kind === "valid" && markers.marker.type === "project" && markers.marker.parent === null ? canonicalRoot : null;
  }

  /**
   * Validate an immediate `projects/<child>` repository before exposing it as
   * a history-exclusion boundary. This is main-process-only; callers must not
   * turn arbitrary renderer path text into an exclusion.
   */
  public async validateDirectChildProject(
    workdesk: ValidatedWorkdesk,
    childRoot: string,
    expectedProjectIdentityId?: string,
  ): Promise<ValidatedChildProjectBoundary> {
    const projectsRoot = path.join(workdesk.canonicalRoot, "projects");
    let projectsStat: Awaited<ReturnType<typeof fs.lstat>>;
    let childStat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      projectsStat = await fs.lstat(projectsRoot);
      childStat = await fs.lstat(childRoot);
    } catch {
      throw new WorkdeskBoundaryError("not-child-project", "The child Project is unavailable.");
    }
    if (!projectsStat.isDirectory() || projectsStat.isSymbolicLink() || !childStat.isDirectory() || childStat.isSymbolicLink()) {
      throw new WorkdeskBoundaryError("unsafe-path", "The child Project path is unsafe.");
    }
    const canonicalProjectsRoot = await fs.realpath(projectsRoot);
    const canonicalRoot = await fs.realpath(childRoot);
    if (!samePath(canonicalProjectsRoot, projectsRoot) || !isWithin(workdesk.canonicalRoot, canonicalProjectsRoot)
      || path.dirname(canonicalRoot) !== canonicalProjectsRoot || !isWithin(canonicalProjectsRoot, canonicalRoot)) {
      throw new WorkdeskBoundaryError("not-child-project", "A Research Table child Project must be directly inside projects.");
    }
    let resolved: Awaited<ReturnType<typeof resolveFolderMarker>>;
    try {
      resolved = await resolveFolderMarker(canonicalRoot, "project", {
        parentWorkdeskId: workdesk.identity.id,
      });
    } catch (error: unknown) {
      if (error instanceof FolderMarkerError) throw asFolderMarkerBoundaryError(error, "invalid-project");
      throw error;
    }
    const identity = await repositoryIdentityFromMarker(canonicalRoot, resolved.marker, resolved.legacyIdentity);
    if (identity.kind !== "project") {
      throw new WorkdeskBoundaryError("wrong-kind", "A Research Table child must be a MAGINALIA Project.");
    }
    if (resolved.marker.type !== "project"
      || resolved.marker.parent?.toLowerCase() !== workdesk.identity.id.toLowerCase()) {
      throw new WorkdeskBoundaryError("mapping-conflict", "A direct Research Table Project marker must reference this Research Table identity.");
    }
    if (expectedProjectIdentityId && identity.id.toLowerCase() !== expectedProjectIdentityId.toLowerCase()) {
      throw new WorkdeskBoundaryError("mapping-conflict", "The Project identity does not match its Research Table registration.");
    }
    return Object.freeze({ workdeskIdentityId: workdesk.identity.id, projectIdentity: identity, canonicalRoot });
  }

  public async registerProjectPath(
    workdesk: ValidatedWorkdesk,
    project: ValidatedChildProjectBoundary,
  ): Promise<void> {
    if (project.workdeskIdentityId && project.workdeskIdentityId.toLowerCase() !== workdesk.identity.id.toLowerCase()) {
      throw new WorkdeskBoundaryError("mapping-conflict", "The Project belongs to a different Research Table boundary.");
    }
    await this.localStore.update((stored) => {
      const desk = stored.workdesks[workdesk.identity.id] ?? { projects: Object.freeze({}) };
      const existing = desk.projects[project.projectIdentity.id];
      if (existing && !samePath(existing.rootPath, project.canonicalRoot)) {
        throw new WorkdeskBoundaryError("mapping-conflict", "This Project identity is already mapped to another folder.");
      }
      return Object.freeze({
        ...stored,
        workdesks: Object.freeze({
          ...stored.workdesks,
          [workdesk.identity.id]: Object.freeze({
            ...desk,
            projects: Object.freeze({ ...desk.projects, [project.projectIdentity.id]: Object.freeze({ rootPath: project.canonicalRoot }) }),
          }),
        }),
      });
    });
  }

  /** Merge one identity/title entry without altering other unavailable registrations. */
  public async registerPortableProject(
    workdesk: ValidatedWorkdesk,
    projectIdentity: RepositoryIdentity,
  ): Promise<WorkdeskProjectIndex> {
    if (projectIdentity.kind !== "project") throw new WorkdeskBoundaryError("wrong-kind", "Only Projects can be registered.");
    const existing = await this.loadPortableIndex(workdesk);
    const found = existing.projects.find((entry) => entry.projectIdentityId.toLowerCase() === projectIdentity.id.toLowerCase());
    if (found && found.title !== projectIdentity.title) {
      throw new WorkdeskBoundaryError("mapping-conflict", "The registered Project title no longer matches its identity.");
    }
    const next = found
      ? existing
      : Object.freeze({ schemaVersion: 1 as const, projects: Object.freeze([...existing.projects, Object.freeze({ projectIdentityId: projectIdentity.id, title: projectIdentity.title })]) });
    await this.savePortableIndex(workdesk, next);
    return next;
  }

  /**
   * Commit a Workdesk Project membership and this PC's location together.
   * The portable index is restored exactly if the local mapping write fails.
   */
  public async registerProjectLocation(
    workdesk: ValidatedWorkdesk,
    project: ValidatedChildProjectBoundary,
  ): Promise<void> {
    if (project.projectIdentity.kind !== "project"
      || !isUuid(project.projectIdentity.id)
      || !isTitle(project.projectIdentity.title)
      || project.workdeskIdentityId.toLowerCase() !== workdesk.identity.id.toLowerCase()
      || !path.isAbsolute(project.canonicalRoot)) {
      throw new WorkdeskBoundaryError("mapping-conflict", "This Project does not belong to the active Research Table.");
    }

    return this.serializeRegistration(workdesk.canonicalRoot, async () => {
      const verifiedProject = await this.validateExternalProject(project.canonicalRoot, {
        expectedWorkdeskIdentityId: workdesk.identity.id,
      });
      if (verifiedProject.projectIdentity.id.toLowerCase() !== project.projectIdentity.id.toLowerCase()
        || !samePath(verifiedProject.canonicalRoot, project.canonicalRoot)) {
        throw new WorkdeskBoundaryError("mapping-conflict", "The Project identity changed while registration was being prepared.");
      }
      project = verifiedProject;
      const portableSnapshot = await this.readPortableIndexSnapshot(workdesk);
      const localSnapshot = await this.localStore.loadForRestore() ?? EMPTY_WORKDESK_LOCAL_STATE;
      const portableEntry = portableSnapshot.index.projects.find((entry) =>
        entry.projectIdentityId.toLowerCase() === project.projectIdentity.id.toLowerCase());
      if (portableEntry && portableEntry.title !== project.projectIdentity.title) {
        throw new WorkdeskBoundaryError("mapping-conflict", "The registered Project title no longer matches its identity.");
      }

      const localDesk = Object.entries(localSnapshot.workdesks).find(([identityId]) =>
        identityId.toLowerCase() === workdesk.identity.id.toLowerCase())?.[1];
      const localMapping = Object.entries(localDesk?.projects ?? {}).find(([identityId]) =>
        identityId.toLowerCase() === project.projectIdentity.id.toLowerCase());
      if (localMapping && !samePath(localMapping[1].rootPath, project.canonicalRoot)) {
        throw new WorkdeskBoundaryError("mapping-conflict", "This Project identity is already mapped to another folder.");
      }
      if (portableEntry && localMapping) return;

      let committedBytes: Buffer | undefined;
      if (!portableEntry) {
        const next = Object.freeze({
          schemaVersion: 1 as const,
          projects: Object.freeze([
            ...portableSnapshot.index.projects,
            Object.freeze({ projectIdentityId: project.projectIdentity.id, title: project.projectIdentity.title }),
          ]),
        });
        committedBytes = Buffer.from(`${JSON.stringify(next, null, 2)}\n`, "utf8");
        await this.writePortableIndexBytes(workdesk, committedBytes, portableSnapshot);
      }

      try {
        if (!localMapping) {
          await this.localStore.update((stored) => {
            const deskEntry = Object.entries(stored.workdesks).find(([identityId]) =>
              identityId.toLowerCase() === workdesk.identity.id.toLowerCase());
            const deskKey = deskEntry?.[0] ?? workdesk.identity.id;
            const desk = deskEntry?.[1] ?? { projects: Object.freeze({}) };
            const existing = Object.entries(desk.projects).find(([identityId]) =>
              identityId.toLowerCase() === project.projectIdentity.id.toLowerCase());
            if (existing && !samePath(existing[1].rootPath, project.canonicalRoot)) {
              throw new WorkdeskBoundaryError("mapping-conflict", "This Project identity is already mapped to another folder.");
            }
            if (existing) return stored;
            return Object.freeze({
              ...stored,
              workdesks: Object.freeze({
                ...stored.workdesks,
                [deskKey]: Object.freeze({
                  ...desk,
                  projects: Object.freeze({
                    ...desk.projects,
                    [project.projectIdentity.id]: Object.freeze({ rootPath: project.canonicalRoot }),
                  }),
                }),
              }),
            });
          });
        }
      } catch (error) {
        if (committedBytes) {
          try {
            await this.restorePortableIndexSnapshot(workdesk, portableSnapshot, committedBytes);
          } catch (rollbackError) {
            throw new WorkdeskBoundaryError(
              "registration-rollback-failed",
              `The Project could not be registered, and Research Table safely retained the portable registration because rollback failed: ${rollbackError instanceof Error ? rollbackError.message : "unknown error"}`,
            );
          }
        }
        if (error instanceof WorkdeskBoundaryError) throw error;
        throw new WorkdeskBoundaryError(
          "registration-failed",
          error instanceof Error ? `The Project could not be registered on this PC: ${error.message}` : "The Project could not be registered on this PC.",
        );
      }
    });
  }

  /**
   * Remove only the Workdesk membership. The Project directory and its
   * repository remain untouched, whether it is an external registration or
   * a direct child below `projects/`.
   */
  public async unregisterProject(workdesk: ValidatedWorkdesk, projectIdentityId: string): Promise<void> {
    if (!isUuid(projectIdentityId)) {
      throw new WorkdeskBoundaryError("invalid-project", "The Project identity is invalid.");
    }
    // Review M-5: the same per-Workdesk queue as registration, so a register and an unregister
    // never read the index at the same time and drop each other's change.
    await this.serializeRegistration(workdesk.canonicalRoot, () => this.unregisterProjectNow(workdesk, projectIdentityId));
  }

  private async unregisterProjectNow(workdesk: ValidatedWorkdesk, projectIdentityId: string): Promise<void> {
    const current = await this.loadPortableIndex(workdesk);
    if (!current.projects.some((entry) => entry.projectIdentityId.toLowerCase() === projectIdentityId.toLowerCase())) {
      throw new WorkdeskBoundaryError("invalid-project", "This Project is not registered with the Research Table.");
    }
    const next = Object.freeze({
      schemaVersion: 1 as const,
      projects: Object.freeze(current.projects.filter((entry) => entry.projectIdentityId.toLowerCase() !== projectIdentityId.toLowerCase()))
    });
    await this.savePortableIndex(workdesk, next);

    await this.localStore.update((stored) => {
      const desk = stored.workdesks[workdesk.identity.id];
      if (!desk || !desk.projects[projectIdentityId]) return stored;
      const projects = { ...desk.projects };
      delete projects[projectIdentityId];
      return Object.freeze({
        ...stored,
        workdesks: Object.freeze({
          ...stored.workdesks,
          [workdesk.identity.id]: Object.freeze({
            ...desk,
            projects: Object.freeze(projects),
            ...(desk.lastActiveContext?.kind === "project"
              && desk.lastActiveContext.projectIdentityId.toLowerCase() === projectIdentityId.toLowerCase()
              ? { lastActiveContext: Object.freeze({ kind: "home" as const }) }
              : {}),
          }),
        }),
      });
    });
  }

  /**
   * List only verified immediate children.  Ordinary data in `projects/` is
   * deliberately ignored: it is not silently promoted, moved, or deleted.
   */
  public async discoverDirectChildProjects(workdesk: ValidatedWorkdesk): Promise<readonly ValidatedChildProjectBoundary[]> {
    const projectsRoot = path.join(workdesk.canonicalRoot, "projects");
    let entries: readonly import("node:fs").Dirent[];
    try {
      const stat = await fs.lstat(projectsRoot);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return Object.freeze([]);
      entries = await fs.readdir(projectsRoot, { withFileTypes: true });
    } catch {
      return Object.freeze([]);
    }
    const discovered: ValidatedChildProjectBoundary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        discovered.push(await this.validateDirectChildProject(workdesk, path.join(projectsRoot, entry.name)));
      } catch {
        // An arbitrary folder or invalid repository is user data, not an
        // error that should make the Workdesk itself unusable.
      }
    }
    return Object.freeze(discovered);
  }

  /**
   * Safe creation guard. Existing `projects/` contents must all already be
   * recognized direct Project repositories; otherwise creation is rejected
   * rather than claiming an ambiguous user directory as our own.
   */
  public async prepareChildProjectDirectory(workdesk: ValidatedWorkdesk): Promise<string> {
    const projectsRoot = path.join(workdesk.canonicalRoot, "projects");
    try {
      const stat = await fs.lstat(projectsRoot);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("unsafe-path", "The Research Table projects folder is unsafe.");
      }
      const entries = await fs.readdir(projectsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) {
          throw new WorkdeskBoundaryError("mapping-conflict", "The existing projects folder contains unregistered user data.");
        }
        try {
          await this.validateDirectChildProject(workdesk, path.join(projectsRoot, entry.name));
        } catch {
          throw new WorkdeskBoundaryError("mapping-conflict", "The existing projects folder contains unregistered user data.");
        }
      }
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      try {
        await fs.mkdir(projectsRoot, { recursive: false });
      } catch {
        throw new WorkdeskBoundaryError("unsafe-path", "The Research Table projects folder could not be prepared safely.");
      }
    }
    return projectsRoot;
  }

  /** Return validated availability without exposing the local mapping path. */
  public async listRegisteredProjects(workdesk: ValidatedWorkdesk): Promise<readonly WorkdeskRegisteredProject[]> {
    const index = await this.loadPortableIndex(workdesk);
    let local = await this.localStore.load();
    if (index.projects.some((entry) => !local.workdesks[workdesk.identity.id]?.projects[entry.projectIdentityId])) {
      // A Workdesk restored from its backup brings its Projects along; this PC only has to learn where they are.
      const listed = new Set(index.projects.map((entry) => entry.projectIdentityId.toLowerCase()));
      for (const child of await this.discoverDirectChildProjects(workdesk)) {
        const { id } = child.projectIdentity;
        if (listed.has(id.toLowerCase()) && !local.workdesks[workdesk.identity.id]?.projects[id]) {
          await this.registerProjectPath(workdesk, child).catch(() => undefined);
        }
      }
      local = await this.localStore.load();
    }
    const mappings = local.workdesks[workdesk.identity.id]?.projects ?? {};
    const result: WorkdeskRegisteredProject[] = [];
    for (const entry of index.projects) {
      const mapping = mappings[entry.projectIdentityId];
      let available = false;
      if (mapping) {
        try {
          const boundary = await this.validateExternalProject(mapping.rootPath, {
            expectedWorkdeskIdentityId: workdesk.identity.id,
          });
          available = boundary.projectIdentity.id.toLowerCase() === entry.projectIdentityId.toLowerCase();
        } catch {
          available = false;
        }
      }
      result.push(Object.freeze({ ...entry, available }));
    }
    return Object.freeze(result);
  }

  /** Resolve a portable registered identity through its validated local mapping. */
  public async resolveRegisteredProject(
    workdesk: ValidatedWorkdesk,
    projectIdentityId: string,
  ): Promise<ValidatedChildProjectBoundary> {
    if (!isUuid(projectIdentityId)) throw new WorkdeskBoundaryError("invalid-project", "The Project identity is invalid.");
    const index = await this.loadPortableIndex(workdesk);
    if (!index.projects.some((entry) => entry.projectIdentityId.toLowerCase() === projectIdentityId.toLowerCase())) {
      throw new WorkdeskBoundaryError("invalid-project", "This Project is not registered with the Research Table.");
    }
    const local = await this.localStore.load();
    const root = local.workdesks[workdesk.identity.id]?.projects[projectIdentityId]?.rootPath;
    if (!root) throw new WorkdeskBoundaryError("invalid-project", "This Project is unavailable on this PC.");
    const project = await this.validateExternalProject(root, {
      expectedWorkdeskIdentityId: workdesk.identity.id,
    });
    if (project.projectIdentity.id.toLowerCase() !== projectIdentityId.toLowerCase()) {
      throw new WorkdeskBoundaryError("mapping-conflict", "The local Project no longer matches its Research Table registration.");
    }
    return project;
  }

  private async readPortableIndexSnapshot(workdesk: ValidatedWorkdesk): Promise<PortableIndexSnapshot> {
    const directory = path.join(workdesk.canonicalRoot, ".maginalia");
    const indexPath = path.join(directory, "workdesk-projects.json");
    let directoryExisted = false;
    try {
      const directoryStat = await fs.lstat(directory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table Project index folder is not safe to update.");
      }
      directoryExisted = true;
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      if (!(error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    try {
      const stat = await fs.lstat(indexPath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table Project index cannot be updated safely.");
      }
      const bytes = await fs.readFile(indexPath);
      let parsed: unknown;
      try { parsed = JSON.parse(bytes.toString("utf8")); }
      catch { throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table Project list is damaged and was left unchanged."); }
      const index = strictWorkdeskProjectIndex(parsed);
      if (!index) throw new WorkdeskBoundaryError("invalid-workdesk", "The Research Table Project list is invalid and was left unchanged.");
      return Object.freeze({ index, bytes, directoryExisted });
    } catch (error) {
      if (error instanceof WorkdeskBoundaryError) throw error;
      if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return Object.freeze({ index: parseWorkdeskProjectIndex(undefined), directoryExisted });
      }
      throw error;
    }
  }

  private async writePortableIndexBytes(
    workdesk: ValidatedWorkdesk,
    bytes: Buffer,
    previous: PortableIndexSnapshot,
  ): Promise<void> {
    const current = await this.readPortableIndexSnapshot(workdesk);
    if ((current.bytes === undefined) !== (previous.bytes === undefined)
      || (current.bytes && previous.bytes && !current.bytes.equals(previous.bytes))) {
      throw new WorkdeskBoundaryError("mapping-conflict", "The Research Table Project list changed while registration was being prepared. Try again.");
    }
    const directory = path.join(workdesk.canonicalRoot, ".maginalia");
    const indexPath = path.join(directory, "workdesk-projects.json");
    await fs.mkdir(directory, { recursive: true });
    const temporary = `${indexPath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, bytes, { flag: "wx" });
    try {
      await fs.rename(temporary, indexPath);
    } catch (error) {
      await fs.unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  private async restorePortableIndexSnapshot(
    workdesk: ValidatedWorkdesk,
    previous: PortableIndexSnapshot,
    committedBytes: Buffer,
  ): Promise<void> {
    const directory = path.join(workdesk.canonicalRoot, ".maginalia");
    const indexPath = path.join(directory, "workdesk-projects.json");
    let current: Buffer;
    try { current = await fs.readFile(indexPath); }
    catch { throw new Error("the committed Research Table Project list could not be read for rollback"); }
    if (!current.equals(committedBytes)) {
      throw new Error("the Research Table Project list changed after registration; it was not overwritten");
    }
    if (previous.bytes) {
      const temporary = `${indexPath}.${process.pid}.${randomUUID()}.rollback.tmp`;
      await fs.writeFile(temporary, previous.bytes, { flag: "wx" });
      try { await fs.rename(temporary, indexPath); }
      catch (error) { await fs.unlink(temporary).catch(() => undefined); throw error; }
    } else {
      await fs.unlink(indexPath);
      if (!previous.directoryExisted) await fs.rmdir(directory).catch(() => undefined);
    }
  }

  private async serializeRegistration<T>(workdeskRoot: string, operation: () => Promise<T>): Promise<T> {
    const key = process.platform === "win32" ? workdeskRoot.toLowerCase() : workdeskRoot;
    const previous = this.registrationQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const queued = previous.then(() => gate);
    this.registrationQueues.set(key, queued);
    await previous;
    try { return await operation(); }
    finally {
      release();
      if (this.registrationQueues.get(key) === queued) this.registrationQueues.delete(key);
    }
  }
}
