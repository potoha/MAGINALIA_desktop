import { contextBridge, ipcRenderer } from "electron";

// Electron sandboxed preload bundles cannot require local shared chunks. Keep
// these literals aligned with the main-process controller channel contract
// (reviewer-view-controller.ts); a unit test compares them.
const REVIEWER_APPROVAL_NOTIFICATION_CHANNEL = "maginalia:reviewer-capture-approved";
const REVIEWER_SHELF_STATUS_CHANNEL = "maginalia:reviewer-get-shelf-status";
const REVIEWER_SHELF_CHANGE_CHANNEL = "maginalia:reviewer-request-shelf-change";

const REVIEWER_ANNOTATION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SHELF_STATES = ["configured", "unconfigured", "unavailable", "identity-problem"];
const CHANGE_OUTCOMES = ["changed", "unchanged", "cancelled", "declined", "invalid-folder", "failed", "changed-during-confirm", "busy", "unavailable"];
const ERROR_CODES = ["invalid-request", "forbidden", "rate-limited", "unavailable"];
// Mirrors sanitizeDisplayName / sanitizeDisplayPath in private-shelf-status.ts (a unit test compares them).
const NAME_MAX_CHARS = 80;
const PATH_MAX_CHARS = 260;
const SANITIZE_INPUT_WINDOW = 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clean(value: string): string {
  return value
    .replace(/[\s\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

// Names keep their head, paths keep their tail; over-long text is truncated, never dropped.
function text(value: unknown, isPath: boolean): string | undefined {
  if (typeof value !== "string") return undefined;
  const chars = Array.from(clean(isPath ? value.slice(-SANITIZE_INPUT_WINDOW) : value.slice(0, SANITIZE_INPUT_WINDOW)));
  const max = isPath ? PATH_MAX_CHARS : NAME_MAX_CHARS;
  if (chars.length === 0) return undefined;
  if (chars.length <= max) return chars.join("");
  return isPath ? "…" + chars.slice(chars.length - (max - 1)).join("") : chars.slice(0, max - 1).join("") + "…";
}

// Allow-list copy: only these fields ever reach the Reviewer page.
function normalizeStatus(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value) || !SHELF_STATES.includes(value.state as string)) return null;
  const status: Record<string, unknown> = { state: value.state };
  const displayName = text(value.displayName, false);
  const registryValue = text(value.registryValue, true);
  const activeRoot = text(value.activeRoot, true);
  if (displayName !== undefined) status.displayName = displayName;
  if (registryValue !== undefined) status.registryValue = registryValue;
  if (activeRoot !== undefined) status.activeRoot = activeRoot;
  if (typeof value.matches === "boolean") status.matches = value.matches;
  return Object.freeze(status);
}

function errorResult(value: unknown): Readonly<Record<string, unknown>> {
  const code = isRecord(value) && value.kind === "error" && ERROR_CODES.includes(value.code as string)
    ? value.code
    : "unavailable";
  return Object.freeze({ kind: "error", code });
}

function normalizeStatusResult(value: unknown): Readonly<Record<string, unknown>> {
  if (isRecord(value) && value.kind === "status") {
    const status = normalizeStatus(value.status);
    if (status !== null) return Object.freeze({ kind: "status", status });
  }
  return errorResult(value);
}

function normalizeChangeResult(value: unknown): Readonly<Record<string, unknown>> {
  if (isRecord(value) && value.kind === "result") {
    const status = normalizeStatus(value.status);
    if (status !== null && CHANGE_OUTCOMES.includes(value.outcome as string) && typeof value.changed === "boolean") {
      return Object.freeze({ kind: "result", changed: value.changed, outcome: value.outcome, status });
    }
  }
  return errorResult(value);
}

contextBridge.exposeInMainWorld("maginaliaReviewer", Object.freeze({
  captureApproved(annotationId: unknown): void {
    if (typeof annotationId !== "string" || !REVIEWER_ANNOTATION_UUID.test(annotationId)) return;
    ipcRenderer.send(REVIEWER_APPROVAL_NOTIFICATION_CHANNEL, annotationId);
  },
  /** Read-only Private Shelf registry status. Takes no arguments; the page cannot choose a path. */
  async getShelfStatus(): Promise<Readonly<Record<string, unknown>>> {
    try {
      return normalizeStatusResult(await ipcRenderer.invoke(REVIEWER_SHELF_STATUS_CHANNEL));
    } catch {
      return errorResult(undefined);
    }
  },
  /** Asks the main process to run the native "change Private Shelf" flow. Takes no arguments. */
  async requestShelfChange(): Promise<Readonly<Record<string, unknown>>> {
    // Only a real user gesture (a click on the button) may open the native flow. Without the
    // User Activation API this check is skipped; the native confirmation still guards the write.
    const activation = (typeof navigator === "undefined"
      ? undefined
      : (navigator as { readonly userActivation?: { readonly isActive?: boolean } }).userActivation);
    if (activation !== undefined && activation !== null && activation.isActive === false) {
      return Object.freeze({ kind: "error", code: "forbidden" });
    }
    try {
      return normalizeChangeResult(await ipcRenderer.invoke(REVIEWER_SHELF_CHANGE_CHANNEL));
    } catch {
      return errorResult(undefined);
    }
  }
}));
