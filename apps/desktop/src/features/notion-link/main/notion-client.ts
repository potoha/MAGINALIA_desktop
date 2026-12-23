/**
 * Minimal Notion REST client for the main process (Notion-Version 2025-09-03, data sources). Read-only today:
 * search the data sources shared with the integration, read one data source's columns, query its pages, and read a
 * page's body blocks. The secret is only ever placed in the Authorization header; it is never logged, thrown or
 * returned. `fetch` is injected (Electron `net.fetch` in the app, a fake in tests).
 */
export const NOTION_API_BASE = "https://api.notion.com/v1";
export const NOTION_API_VERSION = "2025-09-03";

export interface NotionFetchResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type NotionFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<NotionFetchResponse>;

export type NotionClientErrorCode = "token-invalid" | "notion-not-shared" | "notion-rate-limited" | "notion-unreachable" | "notion-error";

export class NotionClientError extends Error {
  public constructor(public readonly code: NotionClientErrorCode, message: string) {
    super(message);
  }
}

export interface NotionList {
  readonly results: readonly unknown[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly incomplete: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/iu;

export function isNotionId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export interface NotionClientOptions {
  readonly fetch: NotionFetch;
  readonly token: string;
  /** Waits before the single retry after HTTP 429. Injected so tests do not sleep. */
  readonly wait?: (ms: number) => Promise<void>;
}

export class NotionClient {
  public constructor(private readonly options: NotionClientOptions) {}

  private async call(method: "GET" | "POST", path: string, body?: object, retried = false): Promise<Record<string, unknown>> {
    let response: NotionFetchResponse;
    try {
      response = await this.options.fetch(`${NOTION_API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.options.token}`,
          "Notion-Version": NOTION_API_VERSION,
          ...(body === undefined ? {} : { "Content-Type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    } catch {
      throw new NotionClientError("notion-unreachable", "Notion に接続できませんでした。");
    }
    if (response.status === 429 && !retried) {
      const seconds = Number(response.headers?.get("retry-after") ?? "1");
      await (this.options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(Math.min(10, Math.max(1, Number.isFinite(seconds) ? seconds : 1)) * 1000);
      return this.call(method, path, body, true);
    }
    if (response.status === 401) throw new NotionClientError("token-invalid", "Notion の合鍵が正しくありません。");
    if (response.status === 403 || response.status === 404) throw new NotionClientError("notion-not-shared", "このデータベースは合鍵に共有されていません。");
    if (response.status === 429) throw new NotionClientError("notion-rate-limited", "Notion が混み合っています。");
    if (!response.ok) throw new NotionClientError("notion-error", `Notion がエラーを返しました（${response.status}）。`);
    let json: unknown;
    try { json = await response.json(); } catch { throw new NotionClientError("notion-error", "Notion の応答を読めませんでした。"); }
    if (!isRecord(json)) throw new NotionClientError("notion-error", "Notion の応答を読めませんでした。");
    return json;
  }

  private static list(json: Record<string, unknown>): NotionList {
    const status = isRecord(json.request_status) ? json.request_status : undefined;
    return {
      results: Array.isArray(json.results) ? json.results : [],
      hasMore: json.has_more === true,
      nextCursor: typeof json.next_cursor === "string" ? json.next_cursor : null,
      incomplete: status?.type === "incomplete"
    };
  }

  /** The integration's own bot user; used to check a freshly entered secret. */
  public async me(): Promise<{ readonly workspaceName?: string }> {
    const json = await this.call("GET", "/users/me");
    const bot = isRecord(json.bot) ? json.bot : {};
    return typeof bot.workspace_name === "string" ? { workspaceName: bot.workspace_name } : {};
  }

  public async searchDataSources(cursor?: string): Promise<NotionList> {
    return NotionClient.list(await this.call("POST", "/search", {
      filter: { property: "object", value: "data_source" },
      page_size: 100,
      ...(cursor === undefined ? {} : { start_cursor: cursor })
    }));
  }

  public async retrieveDataSource(id: string): Promise<Record<string, unknown>> {
    if (!isNotionId(id)) throw new NotionClientError("notion-not-shared", "データベースの指定が正しくありません。");
    return this.call("GET", `/data_sources/${id}`);
  }

  /** Oldest first, so an interrupted import resumes in reading order. */
  public async queryDataSource(id: string, cursor?: string): Promise<NotionList> {
    if (!isNotionId(id)) throw new NotionClientError("notion-not-shared", "データベースの指定が正しくありません。");
    return NotionClient.list(await this.call("POST", `/data_sources/${id}/query`, {
      page_size: 100,
      sorts: [{ timestamp: "created_time", direction: "ascending" }],
      ...(cursor === undefined ? {} : { start_cursor: cursor })
    }));
  }

  public async blockChildren(id: string, cursor?: string): Promise<NotionList> {
    if (!isNotionId(id)) throw new NotionClientError("notion-not-shared", "ページの指定が正しくありません。");
    const query = `?page_size=100${cursor === undefined ? "" : `&start_cursor=${encodeURIComponent(cursor)}`}`;
    return NotionClient.list(await this.call("GET", `/blocks/${id}/children${query}`));
  }
}

export function plainTitle(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map((part) => (isRecord(part) && typeof part.plain_text === "string" ? part.plain_text : "")).join("").trim();
}
