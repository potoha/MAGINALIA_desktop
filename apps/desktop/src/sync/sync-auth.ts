/**
 * Sign-in, reconnect and disconnect (#65 S4: SYNC-12, SYNC-16, SYNC-17, F15).
 *
 * `beginSignIn` returns the code to show and a `complete()` promise that
 * resolves once the user approved in the browser. On success the token is
 * saved through CredentialStore together with the account id; the token is
 * never returned to callers outside the main process.
 */

import type { CredentialStore, SyncCredential } from "./credential-store.js";
import { pollForToken, realClock, requestDeviceCode, type DeviceFlowClock, type FetchLike } from "./device-flow.js";
import type { HostingEndpoints } from "./hosting-endpoints.js";
import type { HostingProvider } from "./hosting-provider.js";
import { SyncFailure } from "./sync-redaction.js";

export interface SignInPrompt {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresAt: number;
}

export interface SignInResult {
  readonly accountId: string;
  readonly login: string;
  /** Set when reconnecting: the account differs from the one previously stored. */
  readonly accountChanged: boolean;
}

export interface SignInSession {
  readonly prompt: SignInPrompt;
  complete(): Promise<SignInResult>;
  cancel(): void;
}

export interface SyncAuthDeps {
  readonly endpoints: HostingEndpoints;
  readonly fetch: FetchLike;
  readonly hosting: HostingProvider;
  readonly credentials: CredentialStore;
  readonly clock?: DeviceFlowClock;
  readonly now?: () => Date;
}

export async function beginSignIn(deps: SyncAuthDeps): Promise<SignInSession> {
  if (!deps.credentials.isAvailable()) throw new SyncFailure("encryption-unavailable");
  const clock = deps.clock ?? realClock;
  const controller = new AbortController();
  const code = await requestDeviceCode(deps.endpoints, deps.fetch, clock, controller.signal);
  let completion: Promise<SignInResult> | null = null;
  return {
    prompt: Object.freeze({ userCode: code.userCode, verificationUri: code.verificationUri, expiresAt: code.expiresAt }),
    cancel: () => controller.abort(),
    complete() {
      completion ??= (async () => {
        const previous = await deps.credentials.load();
        const granted = await pollForToken(deps.endpoints, code, deps.fetch, clock, controller.signal);
        const account = await deps.hosting.getAccount(granted.token);
        const credential: SyncCredential = {
          token: granted.token,
          accountId: account.accountId,
          login: account.login,
          scope: granted.scope,
          createdAt: (deps.now ?? (() => new Date()))().toISOString(),
        };
        await deps.credentials.save(credential);
        const accountChanged = previous.status === "ok" && previous.credential.accountId !== account.accountId;
        return Object.freeze({ accountId: account.accountId, login: account.login, accountChanged });
      })();
      return completion;
    },
  };
}

/** SYNC-17: forget the local token only. Remote repositories are untouched. */
export async function disconnect(credentials: CredentialStore): Promise<void> {
  await credentials.clear();
}
