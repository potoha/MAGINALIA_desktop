/**
 * Network endpoints for backup / Sync (#65 SEC-14).
 *
 * Production talks only to `https://api.github.com` and `https://github.com`.
 * The only other allowed endpoints are a loopback test host (127.0.0.1),
 * which tests and the developer smoke use via `loopbackTestEndpoints`.
 * Every request in the Sync modules checks its URL with `assertAllowedUrl`
 * before a token is attached.
 */

import { SyncFailure } from "./sync-redaction.js";

/**
 * The OAuth App client id. It is a public value (SYNC-10); there is no client
 * secret anywhere. The Product Owner registered the OAuth App "MAGINALIA" on
 * 2026-12-28 with Device Flow enabled and token expiry off (tokens are not
 * refreshed here). While empty, setup reports that backup is not available in
 * this build.
 */
export const OAUTH_CLIENT_ID = "Ov23li53hxUfdz7eKVVB";

/** The only scope ever requested (SYNC-13, SEC-06). */
export const OAUTH_SCOPE = "repo" as const;

export interface HostingEndpoints {
  readonly kind: "github" | "loopback-test";
  readonly clientId: string;
  readonly apiBase: string;
  readonly deviceCodeUrl: string;
  readonly accessTokenUrl: string;
  /** Page the user opens to enter the code. Shown, never fetched with a token. */
  readonly verificationPage: string;
  /** Page where the user can revoke the app (SYNC-17). */
  readonly applicationsSettingsPage: string;
  gitUrl(owner: string, repo: string): string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

export function assertOwnerAndRepo(owner: string, repo: string): void {
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") {
    throw new SyncFailure("invalid-response");
  }
}

export function githubEndpoints(clientId: string = OAUTH_CLIENT_ID): HostingEndpoints {
  return Object.freeze({
    kind: "github",
    clientId,
    apiBase: "https://api.github.com",
    deviceCodeUrl: "https://github.com/login/device/code",
    accessTokenUrl: "https://github.com/login/oauth/access_token",
    verificationPage: "https://github.com/login/device",
    applicationsSettingsPage: "https://github.com/settings/applications",
    gitUrl(owner: string, repo: string) {
      assertOwnerAndRepo(owner, repo);
      return `https://github.com/${owner}/${repo}.git`;
    },
  });
}

/**
 * Endpoints of the test-only fake host (`test/fake-git-host.mjs`). Accepts
 * only `http://127.0.0.1:<port>`; anything else throws.
 */
export function loopbackTestEndpoints(baseUrl: string, clientId: string): HostingEndpoints {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.pathname !== "/" || !parsed.port) {
    throw new SyncFailure("invalid-response");
  }
  const base = `http://127.0.0.1:${parsed.port}`;
  return Object.freeze({
    kind: "loopback-test",
    clientId,
    apiBase: `${base}/api`,
    deviceCodeUrl: `${base}/login/device/code`,
    accessTokenUrl: `${base}/login/oauth/access_token`,
    verificationPage: `${base}/login/device`,
    applicationsSettingsPage: `${base}/settings/applications`,
    gitUrl(owner: string, repo: string) {
      assertOwnerAndRepo(owner, repo);
      return `${base}/git/${owner}/${repo}.git`;
    },
  });
}

/** Throws unless `url` is on one of the endpoint origins (SEC-14). */
export function assertAllowedUrl(url: string, endpoints: HostingEndpoints): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SyncFailure("invalid-response");
  }
  if (parsed.username || parsed.password) throw new SyncFailure("invalid-response");
  const allowed = endpoints.kind === "github"
    ? ["https://api.github.com", "https://github.com"]
    : [new URL(endpoints.apiBase).origin];
  if (!allowed.includes(parsed.origin)) throw new SyncFailure("invalid-response");
}
