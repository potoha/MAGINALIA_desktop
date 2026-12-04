/**
 * IPC handlers for the Private Shelf registry settings.
 *
 * Both surfaces call the same main-process functions (`getStatus` / `change`).
 * Handlers accept NO parameters (a non-empty argument list is rejected), check
 * the sender before doing anything, and copy results through the allow-list
 * normalizers so nothing extra can leak to the page.
 */
import {
  normalizePrivateShelfChangeIpcResult,
  normalizePrivateShelfStatus,
  type PrivateShelfChangeIpcResult,
  type PrivateShelfChangeResult,
  type PrivateShelfStatus,
  type PrivateShelfStatusIpcResult,
} from "./private-shelf-status";

export interface PrivateShelfIpcEvent {
  readonly sender: object;
  /** Electron's `IpcMainInvokeEvent.senderFrame`; opaque here and only passed to the optional frame check. */
  readonly senderFrame?: unknown;
}

export interface RateLimiter {
  /** Returns true and records the call when it is within the limit. */
  allow(): boolean;
}

/** Fixed-window limiter: at most `limit` calls per `windowMs`. */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter {
  let windowStart = Number.NEGATIVE_INFINITY;
  let count = 0;
  return {
    allow(): boolean {
      const current = now();
      if (current - windowStart >= windowMs) {
        windowStart = current;
        count = 0;
      }
      if (count >= limit) return false;
      count += 1;
      return true;
    },
  };
}

const ERROR_INVALID_REQUEST = Object.freeze({ kind: "error", code: "invalid-request" } as const);
const ERROR_FORBIDDEN = Object.freeze({ kind: "error", code: "forbidden" } as const);
const ERROR_RATE_LIMITED = Object.freeze({ kind: "error", code: "rate-limited" } as const);
const ERROR_UNAVAILABLE = Object.freeze({ kind: "error", code: "unavailable" } as const);

export interface RendererPrivateShelfHandlerDependencies {
  /** True only for the live Desktop main-window web contents. */
  readonly isMainWindowSender: (sender: object) => boolean;
  readonly change: () => Promise<PrivateShelfChangeResult>;
}

export function createRendererPrivateShelfHandlers(dependencies: RendererPrivateShelfHandlerDependencies): {
  readonly changePrivateShelf: (event: PrivateShelfIpcEvent, ...args: readonly unknown[]) => Promise<PrivateShelfChangeIpcResult>;
} {
  return {
    changePrivateShelf: async (event, ...args) => {
      if (args.length !== 0) return ERROR_INVALID_REQUEST;
      if (!dependencies.isMainWindowSender(event.sender)) return ERROR_FORBIDDEN;
      try {
        return normalizePrivateShelfChangeIpcResult({ kind: "result", ...(await dependencies.change()) });
      } catch {
        return ERROR_UNAVAILABLE;
      }
    },
  };
}

export interface ReviewerShelfSettingsHandlerDependencies {
  /** `getReviewerViewController().ownsWebContents`: only the owned Reviewer view. */
  readonly ownsReviewerWebContents: (sender: object) => boolean;
  /** Optional defense in depth, checked right after `ownsReviewerWebContents`: the sender frame must be the view's own top frame. */
  readonly isOwnedReviewerFrame?: (event: PrivateShelfIpcEvent) => boolean;
  readonly getStatus: () => Promise<PrivateShelfStatus>;
  readonly change: () => Promise<PrivateShelfChangeResult>;
  readonly statusLimiter?: RateLimiter;
  readonly changeLimiter?: RateLimiter;
}

export function createReviewerShelfSettingsHandlers(dependencies: ReviewerShelfSettingsHandlerDependencies): {
  readonly getShelfStatus: (event: PrivateShelfIpcEvent, ...args: readonly unknown[]) => Promise<PrivateShelfStatusIpcResult>;
  readonly requestShelfChange: (event: PrivateShelfIpcEvent, ...args: readonly unknown[]) => Promise<PrivateShelfChangeIpcResult>;
} {
  const statusLimiter = dependencies.statusLimiter ?? createRateLimiter(10, 1_000);
  const changeLimiter = dependencies.changeLimiter ?? createRateLimiter(5, 10_000);
  const isOwned = (event: PrivateShelfIpcEvent): boolean => {
    try {
      return dependencies.ownsReviewerWebContents(event.sender)
        && (dependencies.isOwnedReviewerFrame === undefined || dependencies.isOwnedReviewerFrame(event));
    } catch {
      return false;
    }
  };
  return {
    getShelfStatus: async (event, ...args) => {
      // Sender first: a foreign sender learns nothing, not even the argument rules.
      if (!isOwned(event)) return ERROR_FORBIDDEN;
      if (args.length !== 0) return ERROR_INVALID_REQUEST;
      if (!statusLimiter.allow()) return ERROR_RATE_LIMITED;
      try {
        const status = normalizePrivateShelfStatus(await dependencies.getStatus());
        return status === null ? ERROR_UNAVAILABLE : Object.freeze({ kind: "status", status });
      } catch {
        return ERROR_UNAVAILABLE;
      }
    },
    requestShelfChange: async (event, ...args) => {
      if (!isOwned(event)) return ERROR_FORBIDDEN;
      if (args.length !== 0) return ERROR_INVALID_REQUEST;
      if (!changeLimiter.allow()) return ERROR_RATE_LIMITED;
      try {
        return normalizePrivateShelfChangeIpcResult({ kind: "result", ...(await dependencies.change()) });
      } catch {
        return ERROR_UNAVAILABLE;
      }
    },
  };
}
