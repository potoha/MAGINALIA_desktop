import { createRequire } from "node:module";
import { lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import * as path from "node:path";
import { KeyedSerialQueue, writeFileAtomic } from "./atomic-file";
import {
  MOD_ID_PATTERN,
  MAX_MOD_ID_LENGTH,
  isValidModId,
  MOD_PERMISSIONS,
  MOD_TRANSFORM_STAGES,
  CAPABILITY_PERMISSION,
  MOD_CAPABILITY_KINDS,
  isModCapabilityKind,
  isModPermission,
  isModTransformStage,
  validateTransformOutput,
  type ModCapabilityKind,
  type ModPermission,
  type ModTransformStage
} from "./features/mod-manager/shared/mod-contract";

export { MOD_ID_PATTERN, MAX_MOD_ID_LENGTH, isValidModId };

/**
 * The host side of the pre-alpha Mod boundary.
 *
 * A Mod is never imported by this process.  The only file loaded by the host
 * is the fixed bootstrap entrypoint, which is run in an Electron utility
 * process and imports the user supplied entrypoint there.  Messages crossing
 * the boundary contain only validated, declarative data.
 */

export const MOD_HOST_PROTOCOL = 1 as const;
export const MOD_API_VERSION = 1 as const;
export const MOD_DIRECTORY_NAME = "mods" as const;
export const MOD_MANIFEST_NAME = "maginalia.mod.json" as const;

export const MAX_MOD_VERSION_LENGTH = 64;
export const MAX_MOD_MANIFEST_BYTES = 256 * 1024;
const MOD_VERSION_PATTERN = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const CONTRIBUTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const MAX_MODS = 200;
const MAX_CONTRIBUTIONS = 200;
const MAX_TITLE_LENGTH = 160;
const DEFAULT_START_TIMEOUT_MS = 5_000;
const DEFAULT_STOP_TIMEOUT_MS = 1_000;
const DEFAULT_TRANSFORM_TIMEOUT_MS = 3_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 600_000;
const MAX_STORAGE_BYTES = 1024 * 1024;
const STORAGE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

const nodeRequire = createRequire(__filename);

export interface ModManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly apiVersion: typeof MOD_API_VERSION;
  readonly main: string;
  /** 0.2.17: optional one-paragraph description shown in the MOD list. */
  readonly description?: string;
  /** 0.2.17: what the MOD may ask the host for (editor text, export hooks). Omitted means none. */
  readonly permissions?: readonly ModPermission[];
}

export { MOD_PERMISSIONS, MOD_TRANSFORM_STAGES };
export type { ModPermission, ModTransformStage };

export type ModManifestParseResult =
  | { readonly kind: "valid"; readonly manifest: ModManifest }
  | { readonly kind: "invalid"; readonly message: string };

export interface ModCommandContribution {
  readonly kind: "command";
  readonly id: string;
  readonly title: string;
  readonly category?: string;
  readonly keywords?: readonly string[];
  readonly when?: string;
}

/** Declarative only: the renderer decides how and where to draw this item. */
export interface ModContextMenuContribution {
  readonly kind: "context-menu";
  readonly id: string;
  readonly location: string;
  readonly command: string;
  readonly group?: string;
  readonly order?: number;
  readonly when?: string;
}

/** Declarative only: no DOM, Monaco, or Electron object crosses this boundary. */
export interface ModUtilityBarContribution {
  readonly kind: "utility-bar";
  readonly id: string;
  readonly command: string;
  readonly group: string;
  readonly label: string;
  readonly title?: string;
  readonly when?: string;
  readonly order?: number;
}

export type ModViewRegion = "main" | "secondary";

export interface ModViewContribution {
  readonly kind: "view";
  readonly id: string;
  readonly title: string;
  readonly region: ModViewRegion;
  readonly groupId?: string;
}

/**
 * 0.2.17: a formatting hook. The host calls the MOD's handler with declarative data at the named stage
 * (see features/mod-manager/shared/mod-contract.ts) and validates what comes back. Requires the
 * "export.transform" permission.
 */
export interface ModTransformContribution {
  readonly kind: "transform";
  readonly id: string;
  readonly stage: ModTransformStage;
  readonly title?: string;
  readonly order?: number;
}

export type ModContribution = ModCommandContribution | ModContextMenuContribution | ModUtilityBarContribution | ModViewContribution | ModTransformContribution;

/** A contribution after its owning Mod has been attached. */
export interface ModContributionRegistration {
  readonly modId: string;
  readonly contribution: ModContribution;
}

export interface ModCandidate {
  readonly directoryName: string;
  readonly directoryPath: string;
  readonly manifestPath: string;
  readonly manifest: ModManifest;
  readonly entryPath: string;
}

export type ModStatus = {
  readonly directoryName: string;
  readonly id: string | null;
  readonly name: string | null;
  readonly version: string | null;
  /** "disabled": valid but turned off by the user (0.2.17); its code is not started. */
  readonly state: "active" | "error" | "disabled";
  readonly error?: string;
  readonly description?: string;
  readonly permissions?: readonly ModPermission[];
};

export interface ModHostSnapshot {
  readonly mods: readonly ModStatus[];
  readonly contributions: readonly ModContributionRegistration[];
  readonly error?: string;
}

export { MOD_CAPABILITY_KINDS, isModCapabilityKind };
export type { ModCapabilityKind };

export interface ModCapabilityRequest {
  readonly kind: ModCapabilityKind;
  readonly requestId: string;
  readonly value: unknown;
}

export interface ModCapabilityResponse {
  readonly kind: "ok" | "error";
  readonly value?: unknown;
  readonly message?: string;
}

export interface ModHostOptions {
  /** The only directory from which candidates may be discovered. */
  readonly userDataPath: string;
  /** Fixed, application-owned bootstrap path. User entrypoints are not passed here. */
  readonly bootstrapPath?: string;
  readonly fork?: ModUtilityProcessFork;
  readonly startTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
  readonly openFolder?: (directoryPath: string) => Promise<void>;
  readonly onCapabilityRequest?: (
    modId: string,
    request: ModCapabilityRequest,
  ) => Promise<ModCapabilityResponse> | ModCapabilityResponse;
  readonly onError?: (message: string, error?: unknown) => void;
  /** 0.2.17: ids the user turned off; read on every reload. Omitted: nothing is disabled. */
  readonly readDisabled?: () => Promise<ReadonlySet<string>>;
  /** 0.2.17: where per-MOD storage lives. Defaults to <userData>/mod-data. */
  readonly modDataDirectory?: string;
  readonly transformTimeoutMs?: number;
  readonly commandTimeoutMs?: number;
}

export interface ModTransformFailure {
  readonly modId: string;
  readonly transformId: string;
  readonly message: string;
}

export interface ModTransformRun {
  readonly output: unknown;
  readonly applied: readonly string[];
  readonly failures: readonly ModTransformFailure[];
}

export interface ModUtilityProcess {
  readonly pid?: number;
  on(event: "message", listener: (...args: unknown[]) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  on(event: "error", listener: (...args: unknown[]) => void): this;
  once(event: "message", listener: (...args: unknown[]) => void): this;
  once(event: "exit", listener: (code: number) => void): this;
  once(event: "error", listener: (...args: unknown[]) => void): this;
  removeListener(event: "message", listener: (...args: unknown[]) => void): this;
  removeListener(event: "exit", listener: (code: number) => void): this;
  removeListener(event: "error", listener: (...args: unknown[]) => void): this;
  postMessage(message: unknown): void;
  kill(): boolean;
  readonly stderr?: NodeJS.ReadableStream | null;
}

export type ModUtilityProcessFork = (bootstrapPath: string) => ModUtilityProcess;

interface ValidModRuntime {
  readonly candidate: ModCandidate;
  readonly worker: ModUtilityProcess;
  readonly contributions: readonly ModContribution[];
  disposed: boolean;
}

export interface ModCandidateResult {
  readonly directoryName: string;
  readonly directoryPath: string;
  readonly manifestPath: string;
  readonly candidate?: ModCandidate;
  readonly error?: string;
}

interface WorkerReadyMessage {
  readonly kind: "ready";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
}

interface WorkerCommitMessage {
  readonly kind: "commit";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
  readonly modId: string;
  readonly contributions: readonly unknown[];
}

interface WorkerFailureMessage {
  readonly kind: "error";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
  readonly code: string;
  readonly message: string;
}

interface WorkerCapabilityMessage {
  readonly kind: "capability-request";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
  readonly modId: string;
  readonly requestId: string;
  readonly capability: ModCapabilityRequest["kind"];
  readonly value: unknown;
}

interface WorkerShutdownAckMessage {
  readonly kind: "shutdown-ack";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
}

interface WorkerTransformResultMessage {
  readonly kind: "transform-result";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
  readonly requestId: string;
  readonly result: unknown;
}

interface WorkerCommandResultMessage {
  readonly kind: "command-result";
  readonly protocol: typeof MOD_HOST_PROTOCOL;
  readonly requestId: string;
  readonly result: unknown;
}

type WorkerMessage =
  | WorkerReadyMessage
  | WorkerCommitMessage
  | WorkerFailureMessage
  | WorkerCapabilityMessage
  | WorkerShutdownAckMessage
  | WorkerCommandResultMessage
  | WorkerTransformResultMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function isExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function hasOnlyKeys(value: Record<string, unknown>, required: readonly string[], allowed: readonly string[]): boolean {
  return required.every((key) => Object.hasOwn(value, key))
    && Object.keys(value).every((key) => allowed.includes(key));
}

function boundedText(value: unknown, maxLength: number): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value.trim() === value
    && !/[\u0000\r\n]/u.test(value);
}

function boundedOptionalText(value: unknown, maxLength: number): value is string | undefined {
  return value === undefined || boundedText(value, maxLength);
}

function validKeywords(value: unknown): value is readonly string[] | undefined {
  return value === undefined
    || (Array.isArray(value) && value.length <= 24 && value.every((item) => boundedText(item, 64)));
}

function validWhen(value: unknown): value is string | undefined {
  return value === undefined || boundedText(value, 240);
}

function validOrder(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === "number" && Number.isSafeInteger(value) && value >= -10_000 && value <= 10_000);
}

function validLocation(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9.-]{0,127}$/iu.test(value);
}

/** Validate the small, versioned manifest without applying defaults. */
export function parseModManifest(value: unknown): ModManifestParseResult {
  if (!isPlainRecord(value)
    || !hasOnlyKeys(value, ["id", "name", "version", "apiVersion", "main"], ["id", "name", "version", "apiVersion", "main", "description", "permissions"])) {
    return { kind: "invalid", message: "Manifest must contain id, name, version, apiVersion, and main (description and permissions are optional)." };
  }
  if (value.description !== undefined
    && (typeof value.description !== "string" || value.description.length === 0 || value.description.length > 500 || value.description.includes("\u0000"))) {
    return { kind: "invalid", message: "Manifest description must be text of at most 500 characters." };
  }
  if (value.permissions !== undefined
    && (!Array.isArray(value.permissions)
      || value.permissions.length > MOD_PERMISSIONS.length
      || !value.permissions.every(isModPermission)
      || new Set(value.permissions).size !== value.permissions.length)) {
    return { kind: "invalid", message: `Manifest permissions must be a list of: ${MOD_PERMISSIONS.join(", ")}.` };
  }
  if (!isValidModId(value.id)) {
    return { kind: "invalid", message: "Manifest id must be a lowercase namespaced identifier." };
  }
  if (!boundedText(value.name, MAX_TITLE_LENGTH)) {
    return { kind: "invalid", message: "Manifest name must be non-empty bounded text." };
  }
  if (typeof value.version !== "string" || value.version.length > MAX_MOD_VERSION_LENGTH || !MOD_VERSION_PATTERN.test(value.version)) {
    return { kind: "invalid", message: "Manifest version must be a semantic version." };
  }
  if (value.apiVersion !== MOD_API_VERSION) {
    return { kind: "invalid", message: `Unsupported Mod API version: ${String(value.apiVersion)}.` };
  }
  if (typeof value.main !== "string"
    || value.main.length === 0
    || value.main.length > 240
    || value.main.trim() !== value.main
    || value.main.includes("\\")
    || value.main.includes("\u0000")
    || value.main.includes(":")
    || path.posix.isAbsolute(value.main)
    || path.win32.isAbsolute(value.main)) {
    return { kind: "invalid", message: "Manifest main must be a relative POSIX path." };
  }
  const parts = value.main.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    return { kind: "invalid", message: "Manifest main must stay inside the Mod directory." };
  }
  return {
    kind: "valid",
    manifest: Object.freeze({
      id: value.id,
      name: value.name,
      version: value.version,
      apiVersion: MOD_API_VERSION,
      main: value.main,
      ...(value.description === undefined ? {} : { description: value.description as string }),
      ...(value.permissions === undefined ? {} : { permissions: Object.freeze([...(value.permissions as ModPermission[])]) })
    })
  };
}

export function modHasPermission(manifest: ModManifest, permission: ModPermission): boolean {
  return manifest.permissions?.includes(permission) === true;
}

export function isModManifest(value: unknown): value is ModManifest {
  return parseModManifest(value).kind === "valid";
}

function isContainedPath(rootPath: string, candidatePath: string): boolean {
  const relative = path.relative(rootPath, candidatePath);
  return relative.length > 0
    && relative !== ".."
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

/** Resolve a manifest entry without permitting traversal or an absolute path. */
export function resolveModEntryPath(directoryPath: string, manifest: ModManifest): string | undefined {
  const entryPath = path.resolve(directoryPath, ...manifest.main.split("/"));
  return isContainedPath(path.resolve(directoryPath), entryPath) ? entryPath : undefined;
}

async function inspectCandidate(
  directoryName: string,
  directoryPath: string,
): Promise<ModCandidateResult> {
  const manifestPath = path.join(directoryPath, MOD_MANIFEST_NAME);
  try {
    const manifestStats = await lstat(manifestPath);
    if (!manifestStats.isFile()) {
      return { directoryName, directoryPath, manifestPath, error: "Manifest is not a regular file." };
    }
    if (manifestStats.size > MAX_MOD_MANIFEST_BYTES) {
      return { directoryName, directoryPath, manifestPath, error: "Manifest exceeds the maximum allowed size." };
    }
    const raw = await readFile(manifestPath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return { directoryName, directoryPath, manifestPath, error: "Manifest is not valid JSON." };
    }
    const manifestResult = parseModManifest(parsed);
    if (manifestResult.kind === "invalid") {
      return { directoryName, directoryPath, manifestPath, error: manifestResult.message };
    }
    const entryPath = resolveModEntryPath(directoryPath, manifestResult.manifest);
    if (entryPath === undefined) {
      return { directoryName, directoryPath, manifestPath, error: "Manifest main escapes the Mod directory." };
    }
    const canonicalDirectory = await realpath(directoryPath);
    const canonicalEntry = await realpath(entryPath);
    if (!isContainedPath(canonicalDirectory, canonicalEntry)) {
      return { directoryName, directoryPath, manifestPath, error: "Manifest main resolves outside the Mod directory." };
    }
    const entryStats = await stat(canonicalEntry);
    if (!entryStats.isFile()) {
      return { directoryName, directoryPath, manifestPath, error: "Manifest main is not a file." };
    }
    return {
      directoryName,
      directoryPath,
      manifestPath,
      candidate: {
        directoryName,
        // Send the same canonical root used for entryPath. Windows may
        // return an 8.3 short path for one side of a realpath call; keeping
        // both paths canonical prevents the worker-side containment check
        // from rejecting an otherwise valid Mod.
        directoryPath: canonicalDirectory,
        manifestPath,
        manifest: manifestResult.manifest,
        entryPath: canonicalEntry
      }
    };
  } catch {
    return { directoryName, directoryPath, manifestPath, error: "Manifest or entrypoint could not be read." };
  }
}

/**
 * Enumerate only direct, real directories below the explicit global Mods
 * directory.  Project folders and nested directories are never considered.
 */
export async function discoverModCandidates(modsDirectory: string): Promise<readonly ModCandidateResult[]> {
  await mkdir(modsDirectory, { recursive: true });
  const rootStats = await lstat(modsDirectory);
  if (!rootStats.isDirectory()) throw new Error("The Mods path is not a regular directory.");
  const entries = (await readdir(modsDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    .slice(0, MAX_MODS);
  const results: ModCandidateResult[] = [];
  for (const entry of entries) {
    results.push(await inspectCandidate(entry.name, path.join(modsDirectory, entry.name)));
  }
  return results;
}

function unwrapWorkerMessage(args: readonly unknown[]): unknown {
  // Electron UtilityProcess supplies (event, value), while protocol fakes and
  // Node-style EventEmitters commonly supply just (value).
  const candidate = args.length >= 2 ? args[1] : args[0];
  if (isRecord(candidate) && "data" in candidate && Object.keys(candidate).length === 1) return candidate.data;
  return candidate;
}

function isWorkerReady(value: unknown): value is WorkerReadyMessage {
  return isRecord(value) && value.kind === "ready" && value.protocol === MOD_HOST_PROTOCOL;
}

function isWorkerCommit(value: unknown): value is WorkerCommitMessage {
  return isRecord(value)
    && value.kind === "commit"
    && value.protocol === MOD_HOST_PROTOCOL
    && typeof value.modId === "string"
    && Array.isArray(value.contributions);
}

function isWorkerFailure(value: unknown): value is WorkerFailureMessage {
  return isRecord(value)
    && value.kind === "error"
    && value.protocol === MOD_HOST_PROTOCOL
    && typeof value.code === "string"
    && typeof value.message === "string";
}

function isWorkerCapability(value: unknown): value is WorkerCapabilityMessage {
  return isRecord(value)
    && value.kind === "capability-request"
    && value.protocol === MOD_HOST_PROTOCOL
    && typeof value.modId === "string"
    && typeof value.requestId === "string"
    && isModCapabilityKind(value.capability);
}

function isWorkerShutdownAck(value: unknown): value is WorkerShutdownAckMessage {
  return isRecord(value) && value.kind === "shutdown-ack" && value.protocol === MOD_HOST_PROTOCOL;
}

function isWorkerTransformResult(value: unknown): value is WorkerTransformResultMessage {
  return isRecord(value)
    && value.kind === "transform-result"
    && value.protocol === MOD_HOST_PROTOCOL
    && typeof value.requestId === "string"
    && "result" in value;
}

function isWorkerCommandResult(value: unknown): value is WorkerCommandResultMessage {
  return isRecord(value)
    && value.kind === "command-result"
    && value.protocol === MOD_HOST_PROTOCOL
    && typeof value.requestId === "string"
    && "result" in value;
}

function validateContribution(value: unknown, modId: string): ModContribution | undefined {
  if (!isPlainRecord(value) || typeof value.kind !== "string") return undefined;
  if (value.kind === "command") {
    if (!hasOnlyKeys(value, ["kind", "id", "title"], ["kind", "id", "title", "category", "keywords", "when"])
      || typeof value.id !== "string"
      || !value.id.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.id)
      || !boundedText(value.title, MAX_TITLE_LENGTH)
      || !boundedOptionalText(value.category, MAX_TITLE_LENGTH)
      || !validKeywords(value.keywords)
      || !validWhen(value.when)) return undefined;
    return Object.freeze({
      kind: "command", id: value.id, title: value.title,
      ...(value.category === undefined ? {} : { category: value.category }),
      ...(value.keywords === undefined ? {} : { keywords: Object.freeze([...value.keywords]) }),
      ...(value.when === undefined ? {} : { when: value.when })
    });
  }
  if (value.kind === "context-menu") {
    if (!hasOnlyKeys(value, ["kind", "id", "location", "command"], ["kind", "id", "location", "command", "group", "order", "when"])
      || typeof value.id !== "string"
      || !value.id.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.id)
      || typeof value.command !== "string"
      || !value.command.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.command)
      || !validLocation(value.location)
      || (value.group !== undefined && (typeof value.group !== "string" || !GROUP_ID_PATTERN.test(value.group)))
      || !validOrder(value.order)
      || !validWhen(value.when)) return undefined;
    return Object.freeze({
      kind: "context-menu", id: value.id, location: value.location, command: value.command,
      ...(value.group === undefined ? {} : { group: value.group }),
      ...(value.order === undefined ? {} : { order: value.order }),
      ...(value.when === undefined ? {} : { when: value.when })
    });
  }
  if (value.kind === "utility-bar") {
    if (!hasOnlyKeys(value, ["kind", "id", "command", "group", "label"], ["kind", "id", "command", "group", "label", "title", "when", "order"])
      || typeof value.id !== "string"
      || !value.id.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.id)
      || typeof value.command !== "string"
      || !value.command.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.command)
      || typeof value.group !== "string"
      || !GROUP_ID_PATTERN.test(value.group)
      || !boundedText(value.label, 80)
      || !boundedOptionalText(value.title, MAX_TITLE_LENGTH)
      || !validWhen(value.when)
      || !validOrder(value.order)) return undefined;
    return Object.freeze({
      kind: "utility-bar", id: value.id, command: value.command, group: value.group, label: value.label,
      ...(value.title === undefined ? {} : { title: value.title }),
      ...(value.when === undefined ? {} : { when: value.when }),
      ...(value.order === undefined ? {} : { order: value.order })
    });
  }
  if (value.kind === "transform") {
    if (!hasOnlyKeys(value, ["kind", "id", "stage"], ["kind", "id", "stage", "title", "order"])
      || typeof value.id !== "string"
      || !value.id.startsWith(`${modId}.`)
      || !CONTRIBUTION_ID_PATTERN.test(value.id)
      || !isModTransformStage(value.stage)
      || !boundedOptionalText(value.title, MAX_TITLE_LENGTH)
      || !validOrder(value.order)) return undefined;
    return Object.freeze({
      kind: "transform", id: value.id, stage: value.stage,
      ...(value.title === undefined ? {} : { title: value.title }),
      ...(value.order === undefined ? {} : { order: value.order })
    });
  }
  if (value.kind === "view") {
    if ((!isExactKeys(value, ["kind", "id", "title", "region"])
      && !isExactKeys(value, ["kind", "id", "title", "region", "groupId"]))
      || !(value.region === "main" || value.region === "secondary")
      || typeof value.id !== "string"
      || !CONTRIBUTION_ID_PATTERN.test(value.id)
      || !boundedText(value.title, MAX_TITLE_LENGTH)) return undefined;
    const groupId = value.groupId;
    if (groupId !== undefined && (typeof groupId !== "string" || !GROUP_ID_PATTERN.test(groupId))) return undefined;
    return Object.freeze({
      kind: "view",
      id: value.id,
      title: value.title,
      region: value.region,
      ...(groupId === undefined ? {} : { groupId })
    });
  }
  return undefined;
}

function validateCommit(value: WorkerCommitMessage, expectedModId: string, manifest?: ModManifest): readonly ModContribution[] | undefined {
  if (value.modId !== expectedModId || value.contributions.length > MAX_CONTRIBUTIONS) return undefined;
  const mayTransform = manifest === undefined || modHasPermission(manifest, "export.transform");
  const contributions: ModContribution[] = [];
  const ids = new Set<string>();
  for (const raw of value.contributions) {
    const contribution = validateContribution(raw, expectedModId);
    if (contribution === undefined || ids.has(`${contribution.kind}:${contribution.id}`)) return undefined;
    // A formatting hook without the declared permission fails the whole activation (no silent drop).
    if (contribution.kind === "transform" && !mayTransform) return undefined;
    ids.add(`${contribution.kind}:${contribution.id}`);
    contributions.push(contribution);
  }
  return Object.freeze(contributions);
}

function defaultFork(bootstrapPath: string): ModUtilityProcess {
  const electron = nodeRequire("electron") as {
    readonly utilityProcess?: {
      fork(path: string, args: readonly string[], options: {
      readonly env?: Record<string, string>;
        readonly stdio: "pipe" | "ignore";
        readonly serviceName: string;
      }): ModUtilityProcess;
    };
  };
  if (electron.utilityProcess === undefined) throw new Error("Electron utilityProcess is unavailable.");
  return electron.utilityProcess.fork(bootstrapPath, [], {
    stdio: "pipe",
    serviceName: "MAGINALIA Mod host"
  });
}

function defaultBootstrapPath(): string {
  return path.join(__dirname, "mod-bootstrap.js");
}

function timeoutValue(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && value !== undefined && value > 0 ? value : fallback;
}

function manifestDetails(manifest: ModManifest): Pick<ModStatus, "description" | "permissions"> {
  return {
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    ...(manifest.permissions === undefined ? {} : { permissions: manifest.permissions })
  };
}

function statusForCandidate(candidate: ModCandidateResult): ModStatus {
  return {
    directoryName: candidate.directoryName,
    id: candidate.candidate?.manifest.id ?? null,
    name: candidate.candidate?.manifest.name ?? null,
    version: candidate.candidate?.manifest.version ?? null,
    state: "error",
    ...(candidate.error === undefined ? {} : { error: candidate.error })
  };
}

export class ModHost {
  public readonly modsDirectory: string;

  private readonly options: ModHostOptions;
  private readonly runtimes = new Map<string, ValidModRuntime>();
  private readonly storageQueue = new KeyedSerialQueue();
  private readonly listeners = new Set<(snapshot: ModHostSnapshot) => void>();
  private statuses: readonly ModStatus[] = [];
  private hostError: string | undefined;
  private reloadChain: Promise<ModHostSnapshot> | undefined;

  public constructor(options: ModHostOptions) {
    if (typeof options.userDataPath !== "string" || options.userDataPath.trim().length === 0) {
      throw new Error("A userDataPath is required for the Mod host.");
    }
    this.options = options;
    this.modsDirectory = path.join(path.resolve(options.userDataPath), MOD_DIRECTORY_NAME);
  }

  public onDidChange(listener: (snapshot: ModHostSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  public snapshot(): ModHostSnapshot {
    const contributions: ModContributionRegistration[] = [];
    for (const [modId, runtime] of [...this.runtimes.entries()].sort(([left], [right]) => left.localeCompare(right, "en"))) {
      for (const contribution of runtime.contributions) contributions.push({ modId, contribution });
    }
    return Object.freeze({
      mods: Object.freeze(this.statuses.map((status) => Object.freeze({ ...status }))),
      contributions: Object.freeze(contributions.map((entry) => Object.freeze({
        modId: entry.modId,
        contribution: Object.freeze({ ...entry.contribution })
      }))),
      ...(this.hostError === undefined ? {} : { error: this.hostError })
    }) as ModHostSnapshot;
  }

  public getSnapshot(): ModHostSnapshot {
    return this.snapshot();
  }

  public async start(): Promise<ModHostSnapshot> {
    return this.reload();
  }

  /**
   * Discover and activate a complete new candidate set before swapping it in.
   * A malformed or crashing Mod is represented as one status and cannot abort
   * the core or prevent unrelated valid Mods from activating.
   */
  public reload(): Promise<ModHostSnapshot> {
    const next = (this.reloadChain ?? Promise.resolve(this.snapshot())).then(() => this.reloadOnce());
    this.reloadChain = next.catch(() => this.snapshot());
    return next;
  }

  public reloadMods(): Promise<ModHostSnapshot> {
    return this.reload();
  }

  public async openModsFolder(): Promise<void> {
    await mkdir(this.modsDirectory, { recursive: true });
    const stats = await lstat(this.modsDirectory);
    if (!stats.isDirectory()) throw new Error("The Mods path is not a regular directory.");
    if (this.options.openFolder !== undefined) {
      await this.options.openFolder(this.modsDirectory);
      return;
    }
    const electron = nodeRequire("electron") as { readonly shell?: { openPath(path: string): Promise<string> } };
    if (electron.shell === undefined) throw new Error("Electron shell is unavailable.");
    const openPath = await electron.shell.openPath(this.modsDirectory);
    if (openPath.length > 0) throw new Error(openPath);
  }

  public async invokeCommand(
    modId: string,
    commandId: string,
    args: readonly unknown[] = [],
  ): Promise<unknown> {
    // 0.2.17: a command may wait for the person (api.ui.pick / input), so it gets ten minutes, not five seconds.
    return this.request(modId, "command", { kind: "invoke-command", commandId, args }, timeoutValue(this.options.commandTimeoutMs, DEFAULT_COMMAND_TIMEOUT_MS));
  }

  /** 0.2.17: ask one MOD's formatting hook to transform `input`. Rejects on timeout or a crashed worker. */
  public async invokeTransform(modId: string, transformId: string, input: unknown): Promise<unknown> {
    return this.request(modId, "transform", { kind: "invoke-transform", transformId, input },
      timeoutValue(this.options.transformTimeoutMs, DEFAULT_TRANSFORM_TIMEOUT_MS));
  }

  /**
   * 0.2.17: run every active MOD's hook for `stage`, in (order, MOD id, hook id) order, each one on the
   * previous output. A hook that fails, times out or returns something invalid is skipped and reported;
   * the text it was given passes on unchanged, so a broken MOD can never block an export.
   */
  public async runTransforms(stage: ModTransformStage, input: unknown): Promise<ModTransformRun> {
    const hooks: Array<{ readonly modId: string; readonly contribution: ModTransformContribution }> = [];
    for (const [modId, runtime] of this.runtimes) {
      if (runtime.disposed) continue;
      for (const contribution of runtime.contributions) {
        if (contribution.kind === "transform" && contribution.stage === stage) hooks.push({ modId, contribution });
      }
    }
    hooks.sort((left, right) => (left.contribution.order ?? 0) - (right.contribution.order ?? 0)
      || left.modId.localeCompare(right.modId, "en")
      || left.contribution.id.localeCompare(right.contribution.id, "en"));
    let current = input;
    const applied: string[] = [];
    const failures: ModTransformFailure[] = [];
    for (const hook of hooks) {
      try {
        const raw = await this.invokeTransform(hook.modId, hook.contribution.id, current);
        if (isRecord(raw) && raw.kind === "error") {
          failures.push({ modId: hook.modId, transformId: hook.contribution.id, message: typeof raw.message === "string" ? raw.message.slice(0, 300) : "The MOD reported an error." });
          continue;
        }
        const validated = validateTransformOutput(stage, current, raw);
        if (validated.kind === "invalid") {
          failures.push({ modId: hook.modId, transformId: hook.contribution.id, message: validated.message });
          continue;
        }
        current = validated.value;
        applied.push(hook.contribution.id);
      } catch (error) {
        failures.push({ modId: hook.modId, transformId: hook.contribution.id, message: error instanceof Error ? error.message : "The MOD hook failed." });
      }
    }
    return Object.freeze({ output: current, applied: Object.freeze(applied), failures: Object.freeze(failures) });
  }

  private request(
    modId: string,
    label: "command" | "transform",
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<unknown> {
    const runtime = this.runtimes.get(modId);
    if (runtime === undefined || runtime.disposed) return Promise.reject(new Error(`Mod ${label} is unavailable.`));
    const requestId = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const isResult = label === "command" ? isWorkerCommandResult : isWorkerTransformResult;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        runtime.worker.removeListener("message", onMessage);
        runtime.worker.removeListener("exit", onExit);
        callback();
      };
      const onMessage = (...messageArgs: unknown[]): void => {
        if (settled) return;
        const message = unwrapWorkerMessage(messageArgs);
        if (!isResult(message) || message.requestId !== requestId) return;
        finish(() => resolve(message.result));
      };
      const onExit = (): void => finish(() => reject(new Error(`Mod worker exited while running a ${label}.`)));
      const timer = setTimeout(() => finish(() => reject(new Error(`Mod ${label} timed out.`))), timeoutMs);
      runtime.worker.on("message", onMessage);
      runtime.worker.once("exit", onExit);
      try {
        runtime.worker.postMessage({ ...payload, protocol: MOD_HOST_PROTOCOL, requestId });
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error(`Mod ${label} could not be sent.`)));
      }
    });
  }

  /** Stop one running MOD worker so its directory can be replaced or trashed cleanly on Windows. */
  public async stopMod(modId: string): Promise<void> {
    const runtime = this.runtimes.get(modId);
    if (runtime === undefined) return;
    this.runtimes.delete(modId);
    await this.stopRuntime(runtime);
  }

  public async dispose(): Promise<void> {
    const current = [...this.runtimes.values()];
    this.runtimes.clear();
    this.statuses = [];
    for (const runtime of current) await this.stopRuntime(runtime);
    this.notify();
  }

  private async reloadOnce(): Promise<ModHostSnapshot> {
    let candidates: readonly ModCandidateResult[];
    try {
      candidates = await discoverModCandidates(this.modsDirectory);
      this.hostError = undefined;
    } catch (error) {
      this.hostError = "The Mods directory could not be read.";
      this.options.onError?.(this.hostError, error);
      this.notify();
      return this.snapshot();
    }

    let disabled: ReadonlySet<string> = new Set();
    try {
      disabled = (await this.options.readDisabled?.()) ?? new Set();
    } catch (error) {
      // An unreadable state file must not turn every MOD on silently: start none and say why.
      this.hostError = "The MOD on/off settings could not be read; no MOD was started.";
      this.options.onError?.(this.hostError, error);
      disabled = new Set(candidates.flatMap((candidate) => candidate.candidate === undefined ? [] : [candidate.candidate.manifest.id]));
    }
    const statuses: ModStatus[] = [];
    const next = new Map<string, ValidModRuntime>();
    const seenIds = new Set<string>();
    for (const candidate of candidates) {
      if (candidate.candidate === undefined) {
        statuses.push(statusForCandidate(candidate));
        continue;
      }
      const modId = candidate.candidate.manifest.id;
      if (seenIds.has(modId)) {
        statuses.push({
          directoryName: candidate.directoryName,
          id: modId,
          name: candidate.candidate.manifest.name,
          version: candidate.candidate.manifest.version,
          state: "error",
          error: "Duplicate Mod id; only the first directory is activated."
        });
        continue;
      }
      seenIds.add(modId);
      const details = manifestDetails(candidate.candidate.manifest);
      if (disabled.has(modId)) {
        statuses.push({
          directoryName: candidate.directoryName,
          id: modId,
          name: candidate.candidate.manifest.name,
          version: candidate.candidate.manifest.version,
          state: "disabled",
          ...details
        });
        continue;
      }
      try {
        const runtime = await this.startRuntime(candidate.candidate);
        next.set(modId, runtime);
        statuses.push({
          directoryName: candidate.directoryName,
          id: modId,
          name: candidate.candidate.manifest.name,
          version: candidate.candidate.manifest.version,
          state: "active",
          ...details
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Mod activation failed.";
        statuses.push({
          directoryName: candidate.directoryName,
          id: modId,
          name: candidate.candidate.manifest.name,
          version: candidate.candidate.manifest.version,
          state: "error",
          error: message,
          ...details
        });
        this.options.onError?.(`Mod ${modId} failed to activate.`, error);
      }
    }

    const previous = [...this.runtimes.values()];
    this.runtimes.clear();
    for (const [modId, runtime] of next) this.runtimes.set(modId, runtime);
    this.statuses = Object.freeze(statuses.map((status) => Object.freeze(status)));
    this.notify();
    for (const runtime of previous) await this.stopRuntime(runtime);
    return this.snapshot();
  }

  private async startRuntime(candidate: ModCandidate): Promise<ValidModRuntime> {
    const fork = this.options.fork ?? defaultFork;
    const worker = fork(this.options.bootstrapPath ?? defaultBootstrapPath());
    worker.stderr?.on("data", (chunk: unknown) => {
      const text = String(chunk).trim();
      if (text.length > 0) this.options.onError?.(`Mod ${candidate.manifest.id} stderr.`, text);
    });
    if (worker.pid !== undefined && (!Number.isSafeInteger(worker.pid) || worker.pid <= 0)) {
      try { worker.kill(); } catch { /* finite activation failure */ }
      throw new Error("Mod worker did not provide a valid process id.");
    }
    return new Promise((resolve, reject) => {
      let ready = false;
      let settled = false;
      const timer = setTimeout(() => finishReject(new Error("Mod activation timed out.")), timeoutValue(this.options.startTimeoutMs, DEFAULT_START_TIMEOUT_MS));
      const cleanup = (): void => {
        clearTimeout(timer);
        worker.removeListener("message", onMessage);
        worker.removeListener("exit", onExit);
        worker.removeListener("error", onError);
      };
      const finishReject = (error: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try { worker.kill(); } catch { /* finite activation failure */ }
        reject(error);
      };
      const onError = (...args: unknown[]): void => {
        const error = args.find((value): value is Error => value instanceof Error);
        finishReject(error ?? new Error("Mod worker failed to start."));
      };
      const onExit = (code: number): void => {
        if (!settled) finishReject(new Error(`Mod worker exited during activation (${code}).`));
      };
      const onMessage = (...messageArgs: unknown[]): void => {
        const message = unwrapWorkerMessage(messageArgs);
        if (isWorkerCapability(message)) {
          if (message.modId !== candidate.manifest.id) {
            finishReject(new Error("Mod capability request has the wrong owner."));
            return;
          }
          void this.handleCapability(worker, message, candidate.manifest);
          return;
        }
        if (isWorkerFailure(message)) {
          finishReject(new Error(message.message));
          return;
        }
        if (isWorkerReady(message)) {
          if (ready) {
            finishReject(new Error("Mod worker sent duplicate ready messages."));
            return;
          }
          ready = true;
          try {
            worker.postMessage({
              kind: "start",
              protocol: MOD_HOST_PROTOCOL,
              modId: candidate.manifest.id,
              manifest: candidate.manifest,
              directoryPath: candidate.directoryPath,
              entryPath: candidate.entryPath
            });
          } catch {
            finishReject(new Error("Mod activation message could not be sent."));
          }
          return;
        }
        if (isWorkerCommit(message)) {
          if (!ready) {
            finishReject(new Error("Mod worker committed before ready."));
            return;
          }
          const contributions = validateCommit(message, candidate.manifest.id, candidate.manifest);
          if (contributions === undefined) {
            finishReject(new Error("Mod contribution commit was invalid."));
            return;
          }
          settled = true;
          cleanup();
          const runtime: ValidModRuntime = { candidate, worker, contributions, disposed: false };
          worker.on("message", (...runtimeArgs: unknown[]) => {
            const runtimeMessage = unwrapWorkerMessage(runtimeArgs);
            if (isWorkerCapability(runtimeMessage) && runtimeMessage.modId === candidate.manifest.id) {
              void this.handleCapability(worker, runtimeMessage, candidate.manifest);
            }
          });
          worker.on("exit", (code) => {
            if (runtime.disposed) return;
            runtime.disposed = true;
            this.removeRuntimeAfterCrash(candidate.manifest.id, code);
          });
          resolve(runtime);
        }
      };
      worker.on("message", onMessage);
      worker.once("exit", onExit);
      worker.once("error", onError);
    });
  }

  private async handleCapability(
    worker: ModUtilityProcess,
    message: WorkerCapabilityMessage,
    manifest: ModManifest,
  ): Promise<void> {
    if (message.modId !== manifest.id) return;
    let response: ModCapabilityResponse;
    const permission = CAPABILITY_PERMISSION[message.capability];
    try {
      response = permission !== undefined && !modHasPermission(manifest, permission)
        ? { kind: "error", message: `This MOD did not declare the "${permission}" permission.` }
        : message.capability === "storage-get" || message.capability === "storage-set"
        ? await this.handleStorage(manifest.id, message.capability, message.value)
        : this.options.onCapabilityRequest === undefined
        ? { kind: "error", message: "The Mod capability is unavailable." }
        : await this.options.onCapabilityRequest(message.modId, {
          kind: message.capability,
          requestId: message.requestId,
          value: message.value
        });
    } catch {
      response = { kind: "error", message: "The Mod capability failed." };
    }
    try {
      worker.postMessage({
        kind: "capability-response",
        protocol: MOD_HOST_PROTOCOL,
        requestId: message.requestId,
        response
      });
    } catch {
      // The worker may have exited while the callback was running.
    }
  }

  /** Directory of per-MOD storage files: <userData>/mod-data/<mod id>.json. Never inside the MOD folder. */
  public get modDataDirectory(): string {
    return this.options.modDataDirectory ?? path.join(path.resolve(this.options.userDataPath), "mod-data");
  }

  /**
   * 0.2.17: a small JSON key/value store per MOD, owned by the host so a MOD needs no file access for it.
   * Requests for one MOD run one at a time, so two parallel `storage.set()` calls never lose an update,
   * and a file that cannot be read (other than "does not exist yet") is reported instead of being
   * treated as empty: treating it as empty would overwrite every stored key on the next set.
   */
  private handleStorage(modId: string, kind: "storage-get" | "storage-set", value: unknown): Promise<ModCapabilityResponse> {
    return this.storageQueue.run(modId, () => this.handleStorageNow(modId, kind, value));
  }

  private async handleStorageNow(modId: string, kind: "storage-get" | "storage-set", value: unknown): Promise<ModCapabilityResponse> {
    const file = path.join(this.modDataDirectory, `${modId}.json`);
    const unreadable: ModCapabilityResponse = { kind: "error", message: "The MOD storage could not be read. Try again later." };
    const readAll = async (): Promise<Record<string, unknown> | null> => {
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (error: unknown) {
        const code = error !== null && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined;
        return code === "ENOENT" ? {} : null;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        return isPlainRecord(parsed) ? parsed : {};
      } catch {
        // A damaged file (not a transient read failure) starts over, as before.
        return {};
      }
    };
    if (kind === "storage-get") {
      if (!(typeof value === "string" && STORAGE_KEY_PATTERN.test(value))) return { kind: "error", message: "The storage key is invalid." };
      const all = await readAll();
      if (all === null) return unreadable;
      return { kind: "ok", value: Object.hasOwn(all, value) ? all[value] : null };
    }
    if (!isPlainRecord(value) || !isExactKeys(value, ["key", "value"]) || typeof value.key !== "string" || !STORAGE_KEY_PATTERN.test(value.key)) {
      return { kind: "error", message: "The storage request is invalid." };
    }
    const all = await readAll();
    if (all === null) return unreadable;
    if (value.value === null) delete all[value.key];
    else all[value.key] = value.value;
    let serialized: string;
    try {
      serialized = JSON.stringify(all, null, 2);
    } catch {
      return { kind: "error", message: "The storage value must be JSON." };
    }
    if (Buffer.byteLength(serialized, "utf8") > MAX_STORAGE_BYTES) return { kind: "error", message: "The MOD storage is full (1 MB)." };
    try {
      await writeFileAtomic(file, serialized);
    } catch {
      return { kind: "error", message: "The MOD storage could not be saved. Try again later." };
    }
    return { kind: "ok", value: null };
  }

  private removeRuntimeAfterCrash(modId: string, code: number): void {
    const runtime = this.runtimes.get(modId);
    if (runtime === undefined || !runtime.disposed) return;
    this.runtimes.delete(modId);
    this.statuses = Object.freeze(this.statuses.map((status) => status.id === modId
      ? Object.freeze({ ...status, state: "error" as const, error: `Mod worker exited (${code}).` })
      : status));
    this.options.onError?.(`Mod ${modId} worker exited.`, code);
    this.notify();
  }

  private async stopRuntime(runtime: ValidModRuntime): Promise<void> {
    runtime.disposed = true;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        runtime.worker.removeListener("message", onMessage);
        runtime.worker.removeListener("exit", onExit);
        resolve();
      };
      const onMessage = (...args: unknown[]): void => {
        if (isWorkerShutdownAck(unwrapWorkerMessage(args))) finish();
      };
      const onExit = (): void => finish();
      const timer = setTimeout(() => {
        try { runtime.worker.kill(); } catch { /* finite shutdown */ }
        finish();
      }, timeoutValue(this.options.stopTimeoutMs, DEFAULT_STOP_TIMEOUT_MS));
      runtime.worker.on("message", onMessage);
      runtime.worker.once("exit", onExit);
      try {
        runtime.worker.postMessage({ kind: "shutdown", protocol: MOD_HOST_PROTOCOL });
      } catch {
        // A crashed worker is already stopped.
        finish();
      }
    });
  }

  private notify(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      try { listener(snapshot); } catch { /* a listener cannot abort host state */ }
    }
  }
}
