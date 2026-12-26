/**
 * Hosting operations, separated from Git transport (#65 EXT-01).
 *
 * `GitHubHostingProvider` uses the REST API with the stored token. Every
 * response is validated; anything unexpected becomes a SyncFailure with no
 * text from the response. Repositories are only ever created private
 * (SYNC-04, SEC-07), and creation is called only from setup (SEC-10).
 */

import { assertAllowedUrl, assertOwnerAndRepo, type HostingEndpoints } from "./hosting-endpoints.js";
import type { FetchLike } from "./device-flow.js";
import { SyncFailure } from "./sync-redaction.js";

const REQUEST_TIMEOUT_MS = 30_000;

export interface HostingAccount {
  readonly accountId: string;
  readonly login: string;
}

export interface HostingRepository {
  readonly owner: string;
  readonly repo: string;
  readonly ownerId: string;
  readonly isPrivate: boolean;
  readonly description: string;
}

export interface HostingProvider {
  getAccount(token: string): Promise<HostingAccount>;
  getRepository(token: string, owner: string, repo: string, signal?: AbortSignal): Promise<HostingRepository | null>;
  listRepositories(token: string): Promise<readonly HostingRepository[]>;
  /** Returns null when the name is taken (422), so the caller can add a suffix. */
  createPrivateRepository(token: string, name: string, description: string): Promise<HostingRepository | null>;
  /** Best-effort (SYNC-06); failures are reported, never thrown. */
  enableDeleteBranchOnMerge(token: string, owner: string, repo: string): Promise<boolean>;
}

function statusFailure(status: number): SyncFailure {
  if (status === 401) return new SyncFailure("auth-required", status);
  if (status === 404) return new SyncFailure("not-found", status);
  if (status === 403 || status === 429) return new SyncFailure("rate-limited", status);
  if (status >= 500) return new SyncFailure("server-error", status);
  return new SyncFailure("invalid-response", status);
}

function parseRepository(value: unknown): HostingRepository {
  if (typeof value !== "object" || value === null) throw new SyncFailure("invalid-response");
  const record = value as Record<string, unknown>;
  const owner = record.owner as Record<string, unknown> | undefined;
  if (
    typeof record.name !== "string"
    || typeof record.private !== "boolean"
    || typeof owner !== "object" || owner === null
    || typeof owner.login !== "string"
    || (typeof owner.id !== "number" && typeof owner.id !== "string")
  ) {
    throw new SyncFailure("invalid-response");
  }
  assertOwnerAndRepo(owner.login, record.name);
  return Object.freeze({
    owner: owner.login,
    repo: record.name,
    ownerId: String(owner.id),
    isPrivate: record.private,
    description: typeof record.description === "string" ? record.description : "",
  });
}

export class GitHubHostingProvider implements HostingProvider {
  constructor(
    private readonly endpoints: HostingEndpoints,
    private readonly fetchImpl: FetchLike,
  ) {}

  private async request(
    token: string,
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<{ status: number; json: unknown }> {
    const url = `${this.endpoints.apiBase}${path}`;
    assertAllowedUrl(url, this.endpoints);
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: combinedSignal,
      });
    } catch {
      if (signal?.aborted) throw new SyncFailure("aborted");
      throw new SyncFailure("offline");
    }
    let json: unknown = null;
    try {
      const text = await response.text();
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json };
  }

  async getAccount(token: string): Promise<HostingAccount> {
    const { status, json } = await this.request(token, "GET", "/user");
    if (status !== 200) throw statusFailure(status);
    const record = json as Record<string, unknown> | null;
    if (!record || typeof record.login !== "string" || typeof record.id !== "number") {
      throw new SyncFailure("invalid-response");
    }
    return Object.freeze({ accountId: String(record.id), login: record.login });
  }

  async getRepository(token: string, owner: string, repo: string, signal?: AbortSignal): Promise<HostingRepository | null> {
    assertOwnerAndRepo(owner, repo);
    const { status, json } = await this.request(token, "GET", `/repos/${owner}/${repo}`, undefined, signal);
    if (status === 404) return null;
    if (status !== 200) throw statusFailure(status);
    return parseRepository(json);
  }

  async listRepositories(token: string): Promise<readonly HostingRepository[]> {
    const results: HostingRepository[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const { status, json } = await this.request(token, "GET", `/user/repos?per_page=100&page=${page}&affiliation=owner`);
      if (status !== 200) throw statusFailure(status);
      if (!Array.isArray(json)) throw new SyncFailure("invalid-response");
      for (const item of json) {
        try {
          results.push(parseRepository(item));
        } catch {
          // Skip entries we cannot validate rather than fail the whole list.
        }
      }
      if (json.length < 100) break;
    }
    return results;
  }

  async createPrivateRepository(token: string, name: string, description: string): Promise<HostingRepository | null> {
    const { status, json } = await this.request(token, "POST", "/user/repos", {
      name,
      description,
      private: true,
      auto_init: false,
      has_issues: false,
      has_wiki: false,
      has_projects: false,
    });
    if (status === 422) return null;
    if (status !== 201) throw statusFailure(status);
    const created = parseRepository(json);
    if (created.repo !== name) throw new SyncFailure("invalid-response");
    // SEC-07: verify the response really is private.
    if (!created.isPrivate) throw new SyncFailure("repository-not-private");
    return created;
  }

  async enableDeleteBranchOnMerge(token: string, owner: string, repo: string): Promise<boolean> {
    try {
      assertOwnerAndRepo(owner, repo);
      const { status } = await this.request(token, "PATCH", `/repos/${owner}/${repo}`, { delete_branch_on_merge: true });
      return status === 200;
    } catch {
      return false;
    }
  }
}
