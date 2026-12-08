/**
 * Redaction for backup / Sync diagnostics (#65 SEC-04, SEC-05).
 *
 * Every string that leaves the Sync modules for a log goes through
 * `redactSecrets`; every error that could reach a user goes through
 * `toSyncFailure`, which keeps only a fixed internal code. Raw transport
 * messages (isomorphic-git, HTTP bodies, Node errors) are never forwarded,
 * because they can contain URLs, headers, paths and tokens.
 */

/** Token shapes issued by the hosting service, plus generic bearer forms. */
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghs|ghr|ghu)_[A-Za-z0-9_]{8,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{8,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];

const HEADER_PATTERN = /\b(authorization|proxy-authorization)\s*[:=]\s*[^\r\n,;]*/gi;
const BEARER_PATTERN = /\b(bearer|token|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const WINDOWS_PATH_PATTERN = /\b[A-Za-z]:[\\/][^\s"'<>|?*]*/g;
const UNC_PATH_PATTERN = /\\\\[^\s"'<>|?*]+/g;
const POSIX_PATH_PATTERN = /(^|[\s"'(=])\/(?:[^\s"'<>/]+\/)+[^\s"'<>]*/g;

export const REDACTED = "[redacted]";

/**
 * Remove tokens, authorization headers, URLs and absolute paths from text.
 * Extra literal secrets (the current token, repo names, folder names) can be
 * passed so they are removed even when they do not match a known shape.
 */
export function redactSecrets(text: string, extraSecrets: readonly string[] = []): string {
  let result = text;
  for (const secret of extraSecrets) {
    if (secret.length < 4) continue;
    result = result.split(secret).join(REDACTED);
  }
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, REDACTED);
  result = result.replace(HEADER_PATTERN, `$1: ${REDACTED}`);
  result = result.replace(BEARER_PATTERN, `$1 ${REDACTED}`);
  result = result.replace(URL_PATTERN, REDACTED);
  result = result.replace(WINDOWS_PATH_PATTERN, REDACTED);
  result = result.replace(UNC_PATH_PATTERN, REDACTED);
  result = result.replace(POSIX_PATH_PATTERN, `$1${REDACTED}`);
  return result;
}

/** Internal failure codes. Never shown as-is; the UI maps them to fixed wording. */
export type SyncFailureCode =
  | "offline"
  | "auth-required"
  | "not-found"
  | "rejected"
  | "rate-limited"
  | "server-error"
  | "too-large"
  | "lock-held"
  | "encryption-unavailable"
  | "credentials-unreadable"
  | "device-flow-expired"
  | "device-flow-denied"
  | "device-flow-disabled"
  | "device-flow-cancelled"
  | "invalid-response"
  | "repository-not-private"
  | "name-conflict"
  | "local-history"
  | "aborted"
  | "unknown";

/**
 * An error that carries only an internal code. Its `message` is the code
 * itself, so even code that logs `error.message` cannot leak details.
 */
export class SyncFailure extends Error {
  readonly code: SyncFailureCode;
  /** Optional numeric detail (HTTP status, retry seconds). Never text. */
  readonly detail: number | null;

  constructor(code: SyncFailureCode, detail: number | null = null) {
    super(code);
    this.name = "SyncFailure";
    this.code = code;
    this.detail = detail;
  }
}

export function isSyncFailure(error: unknown): error is SyncFailure {
  return error instanceof SyncFailure;
}

/** Collapse any thrown value to a SyncFailure without keeping its text. */
export function toSyncFailure(error: unknown, fallback: SyncFailureCode = "unknown"): SyncFailure {
  if (error instanceof SyncFailure) return error;
  return new SyncFailure(fallback);
}

export interface SyncLogRecord {
  readonly event: string;
  readonly code?: SyncFailureCode;
  readonly fields?: Readonly<Record<string, number | boolean>>;
  readonly note?: string;
}

export type SyncLogSink = (line: string) => void;

export interface SyncLogger {
  log(record: SyncLogRecord): void;
}

const EVENT_PATTERN = /^[a-z][a-z0-9.-]{0,63}$/;

/**
 * The single entry point for Sync diagnostics. Records carry an event name,
 * a failure code and numeric fields; the optional free-text note is redacted.
 * `secrets()` is consulted on every write so a token obtained later is still
 * removed.
 */
export function createSyncLogger(sink: SyncLogSink, secrets: () => readonly string[] = () => []): SyncLogger {
  return {
    log(record) {
      const event = EVENT_PATTERN.test(record.event) ? record.event : "invalid-event";
      const parts = [`[sync] ${event}`];
      if (record.code) parts.push(`code=${record.code}`);
      for (const [key, value] of Object.entries(record.fields ?? {})) {
        if (!/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key)) continue;
        if (typeof value === "number" && Number.isFinite(value)) parts.push(`${key}=${value}`);
        else if (typeof value === "boolean") parts.push(`${key}=${value}`);
      }
      if (record.note) parts.push(redactSecrets(record.note, secrets()));
      try {
        sink(parts.join(" "));
      } catch {
        // Logging must never break Sync or saving.
      }
    },
  };
}
