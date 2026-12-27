/**
 * Git transport contract and the default isomorphic-git implementation
 * (#65 S6: SYNC-03, SYNC-26, EXT-01, EXT-02, SEC-03, SEC-08).
 *
 * The contract only moves objects and the remote's `main`:
 *   - `fetchMain`  : fetch `refs/heads/main` into `refs/remotes/origin/main`.
 *   - `remoteMain` : read the remote's `main` without fetching (ls-remote).
 *   - `pushMain`   : push local `refs/heads/main` to `refs/heads/main`.
 *   - `cloneMain`  : clone `main` into an empty folder (restore).
 * There is no force option and no other refspec. A system-git Mod may
 * implement the same interface (C6); the Sync orchestrator verifies refs
 * before and after every write, so an implementation cannot widen these
 * guarantees by itself.
 *
 * The URL is passed per call and is never written to `.git/config`. The
 * token is passed through `onAuth` only, never inside the URL.
 */

import { promises as nodeFs } from "node:fs";
import { join, resolve } from "node:path";

import type { HttpClient, GitHttpRequest, GitHttpResponse } from "isomorphic-git";
import { git } from "../lazy-modules.js";

import { MAIN_REF, SYNC_TRACKING_REF } from "../repository-local-history.js";
import { assertAllowedUrl, type HostingEndpoints } from "./hosting-endpoints.js";
import { SyncFailure, type SyncFailureCode } from "./sync-redaction.js";

export const PUSH_REFSPEC = `${MAIN_REF}:${MAIN_REF}` as const;

export interface RemoteTarget {
  readonly url: string;
  readonly token: string;
}

export interface FetchResult {
  /** The remote's main after the fetch, or null for an empty repository. */
  readonly remoteHead: string | null;
}

export interface GitTransport {
  fetchMain(rootReal: string, target: RemoteTarget, signal?: AbortSignal): Promise<FetchResult>;
  remoteMain(target: RemoteTarget, signal?: AbortSignal): Promise<string | null>;
  isRemoteEmpty?(target: RemoteTarget, signal?: AbortSignal): Promise<boolean>;
  pushMain(rootReal: string, target: RemoteTarget, signal?: AbortSignal): Promise<void>;
  cloneMain(emptyDir: string, target: RemoteTarget, signal?: AbortSignal): Promise<string>;
}

const SHA1 = /^[0-9a-f]{40}$/;

/** Map anything isomorphic-git or the network throws to a code, dropping all text (SEC-05). */
export function classifyTransportError(error: unknown, signal?: AbortSignal): SyncFailure {
  if (error instanceof SyncFailure) return error;
  if (signal?.aborted) return new SyncFailure("aborted");
  const record = (typeof error === "object" && error !== null ? error : {}) as {
    code?: unknown;
    name?: unknown;
    data?: { statusCode?: unknown; reason?: unknown };
    cause?: { code?: unknown };
  };
  const code = typeof record.code === "string" ? record.code : "";
  const causeCode = typeof record.cause?.code === "string" ? record.cause.code : "";
  if (code === "UserCanceledError") return new SyncFailure("auth-required", 401);
  if (code === "HttpError") {
    const status = typeof record.data?.statusCode === "number" ? record.data.statusCode : 0;
    return statusToFailure(status);
  }
  if (code === "PushRejectedError" || code === "GitPushError") return new SyncFailure("rejected");
  if (code === "NotFoundError") return new SyncFailure("not-found");
  if (code === "SmartHttpError" || code === "ParseError" || code === "UnknownTransportError") {
    return new SyncFailure("invalid-response");
  }
  const network = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);
  if (network.has(code) || network.has(causeCode) || (record.name === "TypeError" && /fetch failed/.test(String((error as Error).message)))) {
    return new SyncFailure("offline");
  }
  return new SyncFailure("unknown");
}

function statusToFailure(status: number): SyncFailure {
  const map: Record<number, SyncFailureCode> = { 401: "auth-required", 404: "not-found", 403: "rejected", 429: "rate-limited", 413: "too-large" };
  if (map[status]) return new SyncFailure(map[status], status);
  if (status >= 500) return new SyncFailure("server-error", status);
  return new SyncFailure("invalid-response", status);
}

async function collectBody(body: GitHttpRequest["body"]): Promise<Buffer | undefined> {
  if (!body) return undefined;
  const chunks: Uint8Array[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * HTTP client for isomorphic-git built on `fetch`: supports cancellation,
 * refuses redirects (so credentials never follow to another host) and checks
 * every URL against the endpoint allowlist (SEC-14).
 */
export function createSyncHttpClient(endpoints: HostingEndpoints, signal?: AbortSignal): HttpClient {
  return {
    async request(request: GitHttpRequest): Promise<GitHttpResponse> {
      assertAllowedUrl(request.url, endpoints);
      const payload = await collectBody(request.body);
      const response = await fetch(request.url, {
        method: request.method ?? "GET",
        headers: request.headers,
        body: payload ? new Uint8Array(payload) : undefined,
        redirect: "error",
        signal,
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const stream = response.body;
      async function* iterate(): AsyncGenerator<Uint8Array> {
        if (!stream) return;
        for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) yield chunk;
      }
      return {
        url: response.url || request.url,
        method: request.method,
        statusCode: response.status,
        statusMessage: response.statusText,
        headers,
        body: iterate(),
      };
    },
  };
}

/**
 * isomorphic-git's fetch needs a fetch refspec in `.git/config`. We supply a
 * fixed one virtually, so the config file is never written (SYNC-03): reads
 * of `<gitdir>/config` get the refspec appended in memory, and writes to it
 * are refused.
 */
function virtualRefspecFs(rootReal: string): { promises: typeof nodeFs } {
  const normalize = (value: string): string => {
    const resolved = resolve(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const configPath = normalize(join(rootReal, ".git", "config"));
  const isConfig = (path: unknown): boolean => typeof path === "string" && normalize(path) === configPath;
  const addition = `\n[remote "origin"]\n\tfetch = +${MAIN_REF}:${SYNC_TRACKING_REF}\n`;
  const promises = new Proxy(nodeFs, {
    get(target, key, receiver) {
      if (key === "readFile") {
        return async (path: unknown, options?: unknown) => {
          const value = await target.readFile(path as string, options as never);
          if (!isConfig(path)) return value;
          return typeof value === "string" ? value + addition : Buffer.concat([value as Buffer, Buffer.from(addition)]);
        };
      }
      if (key === "writeFile") {
        return async (path: unknown, ...rest: unknown[]) => {
          if (isConfig(path)) throw new SyncFailure("unknown");
          return (target.writeFile as (...args: unknown[]) => Promise<void>)(path, ...rest);
        };
      }
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { promises };
}

export class IsomorphicGitTransport implements GitTransport {
  constructor(private readonly endpoints: HostingEndpoints) {}

  private auth(target: RemoteTarget) {
    // A9 (to confirm in the real smoke): the token is the password; the
    // username is a fixed non-secret placeholder.
    return {
      onAuth: () => ({ username: "x-access-token", password: target.token }),
      onAuthFailure: () => ({ cancel: true as const }),
    };
  }

  async fetchMain(rootReal: string, target: RemoteTarget, signal?: AbortSignal): Promise<FetchResult> {
    assertAllowedUrl(target.url, this.endpoints);
    const remoteHead = await this.remoteMain(target, signal);
    if (remoteHead === null) return { remoteHead: null };
    try {
      await git().fetch({
        fs: virtualRefspecFs(rootReal),
        http: createSyncHttpClient(this.endpoints, signal),
        dir: rootReal,
        url: target.url,
        remote: "origin",
        ref: "main",
        remoteRef: MAIN_REF,
        singleBranch: true,
        tags: false,
        prune: false,
        ...this.auth(target),
      });
    } catch (error) {
      throw classifyTransportError(error, signal);
    }
    const tracked = await git().resolveRef({ fs: nodeFsClient, dir: rootReal, ref: SYNC_TRACKING_REF }).catch(() => null);
    if (!tracked || !SHA1.test(tracked)) throw new SyncFailure("invalid-response");
    return { remoteHead: tracked };
  }

  async remoteMain(target: RemoteTarget, signal?: AbortSignal): Promise<string | null> {
    assertAllowedUrl(target.url, this.endpoints);
    try {
      const info = await git().getRemoteInfo2({
        http: createSyncHttpClient(this.endpoints, signal),
        url: target.url,
        protocolVersion: 1,
        ...this.auth(target),
      });
      const refs = info.refs ?? [];
      const main = refs.find((ref) => ref.ref === MAIN_REF);
      if (!main) return null;
      if (!SHA1.test(main.oid)) throw new SyncFailure("invalid-response");
      return main.oid;
    } catch (error) {
      throw classifyTransportError(error, signal);
    }
  }

  async isRemoteEmpty(target: RemoteTarget, signal?: AbortSignal): Promise<boolean> {
    assertAllowedUrl(target.url, this.endpoints);
    try {
      const info = await git().getRemoteInfo2({
        http: createSyncHttpClient(this.endpoints, signal),
        url: target.url,
        protocolVersion: 1,
        ...this.auth(target),
      });
      const refs = (info.refs ?? []).filter((ref) => ref.ref !== "HEAD");
      return refs.length === 0;
    } catch (error) {
      throw classifyTransportError(error, signal);
    }
  }

  async pushMain(rootReal: string, target: RemoteTarget, signal?: AbortSignal): Promise<void> {
    assertAllowedUrl(target.url, this.endpoints);
    let result;
    try {
      result = await git().push({
        fs: nodeFsClient,
        http: createSyncHttpClient(this.endpoints, signal),
        dir: rootReal,
        url: target.url,
        remote: "origin",
        ref: MAIN_REF,
        remoteRef: MAIN_REF,
        force: false,
        ...this.auth(target),
      });
    } catch (error) {
      // isomorphic-git checks fast-forward locally; a remote head we have not
      // fetched shows up as a missing object. Either way the remote moved
      // first: report a rejection so the caller fetches and decides again.
      const failure = classifyTransportError(error, signal);
      if (failure.code === "not-found" && (error as { code?: unknown }).code === "NotFoundError") {
        throw new SyncFailure("rejected");
      }
      throw failure;
    }
    const entry = result.refs?.[MAIN_REF];
    if (!result.ok || !entry || !entry.ok) throw new SyncFailure("rejected");
  }

  async cloneMain(emptyDir: string, target: RemoteTarget, signal?: AbortSignal): Promise<string> {
    assertAllowedUrl(target.url, this.endpoints);
    try {
      await git().clone({
        fs: nodeFsClient,
        http: createSyncHttpClient(this.endpoints, signal),
        dir: emptyDir,
        url: target.url,
        ref: "main",
        singleBranch: true,
        noTags: true,
        ...this.auth(target),
      });
    } catch (error) {
      throw classifyTransportError(error, signal);
    }
    // clone writes the URL into .git/config; remove the remote section so the
    // restored folder carries no connection (SYNC-03).
    await git().deleteRemote({ fs: nodeFsClient, dir: emptyDir, remote: "origin" });
    return git().resolveRef({ fs: nodeFsClient, dir: emptyDir, ref: MAIN_REF });
  }
}

const nodeFsClient = { promises: nodeFs };
