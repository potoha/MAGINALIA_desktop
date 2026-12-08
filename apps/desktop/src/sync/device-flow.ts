/**
 * OAuth device flow (#65 S4: SYNC-10, SYNC-12, SYNC-13, F13).
 *
 * 1. `requestDeviceCode` asks for a user code (scope `repo` only).
 * 2. The UI shows the code and opens the verification page in the browser.
 * 3. `pollForToken` polls at the server's `interval`, adds 5 s on
 *    `slow_down`, stops at `expires_in` (15 minutes), and maps every error to
 *    a SyncFailure code. The caller can cancel with an AbortSignal.
 *
 * No client secret is used. The token is returned to the caller (main
 * process), which stores it through CredentialStore and nowhere else.
 */

import { OAUTH_SCOPE, assertAllowedUrl, type HostingEndpoints } from "./hosting-endpoints.js";
import { SyncFailure } from "./sync-redaction.js";

export type FetchLike = (input: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  redirect?: "error" | "follow" | "manual";
  body?: string;
  signal?: AbortSignal;
}) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export interface DeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly intervalSeconds: number;
  /** Absolute deadline in ms since epoch. */
  readonly expiresAt: number;
}

export interface DeviceFlowClock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: DeviceFlowClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SyncFailure("device-flow-cancelled"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new SyncFailure("device-flow-cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  }),
};

const MAX_EXPIRES_SECONDS = 15 * 60;
const MIN_INTERVAL_SECONDS = 5;
const MAX_INTERVAL_SECONDS = 120;

async function postForm(
  fetchImpl: FetchLike,
  url: string,
  endpoints: HostingEndpoints,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  assertAllowedUrl(url, endpoints);
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
      redirect: "error",
      signal,
    });
  } catch {
    if (signal?.aborted) throw new SyncFailure("device-flow-cancelled");
    throw new SyncFailure("offline");
  }
  if (response.status >= 500) throw new SyncFailure("server-error", response.status);
  if (response.status === 429 || response.status === 403) throw new SyncFailure("rate-limited", response.status);
  if (response.status !== 200) throw new SyncFailure("invalid-response", response.status);
  try {
    const parsed: unknown = JSON.parse(await response.text());
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("shape");
    return parsed as Record<string, unknown>;
  } catch {
    throw new SyncFailure("invalid-response");
  }
}

function mapDeviceError(error: unknown): SyncFailure | null {
  switch (error) {
    case "expired_token":
    case "token_expired":
      return new SyncFailure("device-flow-expired");
    case "access_denied":
      return new SyncFailure("device-flow-denied");
    case "device_flow_disabled":
    case "incorrect_client_credentials":
    case "unsupported_grant_type":
    case "incorrect_device_code":
      return new SyncFailure("device-flow-disabled");
    default:
      return null;
  }
}

export async function requestDeviceCode(
  endpoints: HostingEndpoints,
  fetchImpl: FetchLike,
  clock: DeviceFlowClock = realClock,
  signal?: AbortSignal,
): Promise<DeviceCode> {
  if (!endpoints.clientId) throw new SyncFailure("device-flow-disabled");
  const body = await postForm(fetchImpl, endpoints.deviceCodeUrl, endpoints, {
    client_id: endpoints.clientId,
    scope: OAUTH_SCOPE,
  }, signal);
  const mapped = mapDeviceError(body.error);
  if (mapped) throw mapped;
  const { device_code, user_code, verification_uri, interval, expires_in } = body;
  if (
    typeof device_code !== "string" || device_code.length === 0 || device_code.length > 200
    || typeof user_code !== "string" || !/^[A-Z0-9-]{4,20}$/.test(user_code)
    || typeof verification_uri !== "string"
  ) {
    throw new SyncFailure("invalid-response");
  }
  // The verification page must be the expected one; never open an arbitrary URL.
  if (verification_uri !== endpoints.verificationPage) throw new SyncFailure("invalid-response");
  const intervalSeconds = clampInterval(typeof interval === "number" ? interval : MIN_INTERVAL_SECONDS);
  const expiresSeconds = typeof expires_in === "number" && expires_in > 0
    ? Math.min(expires_in, MAX_EXPIRES_SECONDS)
    : MAX_EXPIRES_SECONDS;
  return Object.freeze({
    deviceCode: device_code,
    userCode: user_code,
    verificationUri: verification_uri,
    intervalSeconds,
    expiresAt: clock.now() + expiresSeconds * 1000,
  });
}

function clampInterval(seconds: number): number {
  if (!Number.isFinite(seconds)) return MIN_INTERVAL_SECONDS;
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(MIN_INTERVAL_SECONDS, Math.ceil(seconds)));
}

export interface DeviceFlowToken {
  readonly token: string;
  readonly scope: string;
}

export async function pollForToken(
  endpoints: HostingEndpoints,
  code: DeviceCode,
  fetchImpl: FetchLike,
  clock: DeviceFlowClock = realClock,
  signal?: AbortSignal,
): Promise<DeviceFlowToken> {
  let interval = code.intervalSeconds;
  for (;;) {
    if (signal?.aborted) throw new SyncFailure("device-flow-cancelled");
    if (clock.now() + interval * 1000 > code.expiresAt) throw new SyncFailure("device-flow-expired");
    await clock.sleep(interval * 1000, signal);
    const body = await postForm(fetchImpl, endpoints.accessTokenUrl, endpoints, {
      client_id: endpoints.clientId,
      device_code: code.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }, signal);
    if (typeof body.access_token === "string") {
      if (!/^[A-Za-z0-9_.-]{8,512}$/.test(body.access_token)) throw new SyncFailure("invalid-response");
      const scope = typeof body.scope === "string" ? body.scope : "";
      // The granted scope must be exactly what we asked for (SEC-06).
      const scopes = scope.split(/[,\s]+/).filter(Boolean);
      if (scopes.length !== 1 || scopes[0] !== OAUTH_SCOPE) throw new SyncFailure("invalid-response");
      return Object.freeze({ token: body.access_token, scope: OAUTH_SCOPE });
    }
    if (body.error === "authorization_pending") continue;
    if (body.error === "slow_down") {
      const suggested = typeof body.interval === "number" ? body.interval : interval + 5;
      interval = clampInterval(Math.max(interval + 5, suggested));
      continue;
    }
    throw mapDeviceError(body.error) ?? new SyncFailure("invalid-response");
  }
}
