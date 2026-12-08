// Test-only local Git host for the backup/sync feature (#65, S4–S10).
//
// It serves two things from one loopback HTTP server:
//   1. Git smart HTTP for bare repositories, by wrapping the system
//      `git http-backend` CGI (isomorphic-git has no file:// transport).
//   2. A small emulation of the GitHub endpoints the app uses: the OAuth
//      device flow, `GET /user`, `POST /user/repos`, `GET/PATCH /repos/:o/:r`
//      and `GET /user/repos`.
//
// It is never bundled into the app. It needs `git` on PATH (development and
// CI machines only; Git for Windows ships git-http-backend too). It binds to
// 127.0.0.1 only. Faults (offline, 401, 5xx, rate limit, public repo, revoked
// token, device-flow errors) are switched with `host.controls`.

import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const OWNER_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

function gitExecPath() {
  const result = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("git is required for the fake Git host");
  return result.stdout.trim();
}

function findHttpBackend() {
  const execPath = gitExecPath();
  for (const name of ["git-http-backend", "git-http-backend.exe"]) {
    const candidate = path.join(execPath, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("git-http-backend was not found next to git");
}

function runGit(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function sendJson(response, status, body, headers = {}) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    ...headers,
  });
  response.end(text);
}

function parseForm(buffer, contentType) {
  const text = buffer.toString("utf8");
  if ((contentType ?? "").includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

function bearerToken(request) {
  const header = request.headers.authorization ?? "";
  const bearer = /^(?:Bearer|token)\s+(.+)$/i.exec(header);
  if (bearer) return bearer[1].trim();
  const basic = /^Basic\s+(.+)$/i.exec(header);
  if (basic) {
    const decoded = Buffer.from(basic[1], "base64").toString("utf8");
    const index = decoded.indexOf(":");
    return index >= 0 ? decoded.slice(index + 1) : decoded;
  }
  return null;
}

/**
 * @param {{
 *   root: string,
 *   login?: string,
 *   userId?: number,
 *   clientId?: string,
 *   token?: string,
 *   port?: number,
 *   log?: (line: string) => void,
 * }} options
 */
export async function startFakeGitHost(options) {
  const root = path.resolve(options.root);
  const reposRoot = path.join(root, "repos");
  fs.mkdirSync(reposRoot, { recursive: true });
  const backend = findHttpBackend();
  const login = options.login ?? "maginalia-test";
  const userId = options.userId ?? 424242;
  const clientId = options.clientId ?? "Iv1.fake-client-id";
  const log = options.log ?? (() => undefined);

  const state = {
    /** tokens accepted for API and Git; value is the account they belong to */
    tokens: new Map(),
    /** `${owner}/${repo}` -> { private, deleteBranchOnMerge, id, description } */
    repos: new Map(),
    gitFault: null,
    apiFault: null,
    rateLimitedUntil: 0,
    device: null,
    deviceMode: "pending",
    requests: [],
    nextRepoId: 1000,
  };

  const account = { login, id: userId };
  if (options.token) state.tokens.set(options.token, account);

  function repoDir(owner, repo) {
    return path.join(reposRoot, owner, `${repo}.git`);
  }

  function createBareRepo(owner, repo, { isPrivate = true, description = "" } = {}) {
    const key = `${owner}/${repo}`;
    if (state.repos.has(key)) return null;
    const dir = repoDir(owner, repo);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    runGit(["init", "--bare", "--initial-branch=main", dir]);
    runGit(["config", "http.receivepack", "true"], dir);
    const record = {
      id: state.nextRepoId++,
      owner,
      repo,
      private: isPrivate,
      description,
      deleteBranchOnMerge: false,
    };
    state.repos.set(key, record);
    return record;
  }

  function repoJson(record, baseUrl) {
    return {
      id: record.id,
      name: record.repo,
      full_name: `${record.owner}/${record.repo}`,
      private: record.private,
      visibility: record.private ? "private" : "public",
      description: record.description,
      delete_branch_on_merge: record.deleteBranchOnMerge,
      default_branch: "main",
      owner: { login: record.owner, id: record.owner === login ? userId : 1 },
      clone_url: `${baseUrl}/git/${record.owner}/${record.repo}.git`,
      html_url: `${baseUrl}/${record.owner}/${record.repo}`,
    };
  }

  function apiAccount(request) {
    const token = bearerToken(request);
    if (!token) return null;
    return state.tokens.get(token) ?? null;
  }

  function apiFault(response) {
    const fault = state.apiFault;
    if (!fault) return false;
    if (fault === "offline") {
      response.destroy();
      return true;
    }
    if (fault === "503") {
      sendJson(response, 503, { message: "Service Unavailable" });
      return true;
    }
    if (fault === "rate-limit") {
      sendJson(response, 403, { message: "API rate limit exceeded" }, {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 60),
        "retry-after": "60",
      });
      return true;
    }
    return false;
  }

  async function handleDeviceCode(request, response) {
    const body = parseForm(await readBody(request), request.headers["content-type"]);
    if (body.client_id !== clientId) {
      sendJson(response, 200, { error: "incorrect_client_credentials" });
      return;
    }
    if (state.deviceMode === "disabled") {
      sendJson(response, 200, { error: "device_flow_disabled" });
      return;
    }
    state.device = {
      deviceCode: randomBytes(20).toString("hex"),
      userCode: `${randomBytes(2).toString("hex").toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`,
      scope: body.scope ?? "",
      polls: 0,
      issuedAt: Date.now(),
    };
    sendJson(response, 200, {
      device_code: state.device.deviceCode,
      user_code: state.device.userCode,
      verification_uri: `${baseUrlOf()}/login/device`,
      expires_in: 900,
      interval: 5,
    });
  }

  async function handleAccessToken(request, response) {
    const body = parseForm(await readBody(request), request.headers["content-type"]);
    if (body.client_id !== clientId) {
      sendJson(response, 200, { error: "incorrect_client_credentials" });
      return;
    }
    if (body.grant_type !== "urn:ietf:params:oauth:grant-type:device_code") {
      sendJson(response, 200, { error: "unsupported_grant_type" });
      return;
    }
    const device = state.device;
    if (!device || body.device_code !== device.deviceCode) {
      sendJson(response, 200, { error: "incorrect_device_code" });
      return;
    }
    device.polls += 1;
    const mode = state.deviceMode;
    if (mode === "disabled") return sendJson(response, 200, { error: "device_flow_disabled" });
    if (mode === "denied") return sendJson(response, 200, { error: "access_denied" });
    if (mode === "expired") return sendJson(response, 200, { error: "expired_token" });
    if (mode === "slow_down") {
      state.deviceMode = "pending";
      return sendJson(response, 200, { error: "slow_down", interval: 10 });
    }
    if (mode === "approved") {
      const token = `gho_${randomBytes(18).toString("hex")}`;
      state.tokens.set(token, account);
      state.device = null;
      state.deviceMode = "pending";
      return sendJson(response, 200, { access_token: token, token_type: "bearer", scope: device.scope });
    }
    sendJson(response, 200, { error: "authorization_pending" });
  }

  async function handleApi(request, response, url) {
    if (apiFault(response)) return;
    const pathname = url.pathname.replace(/^\/api/, "");
    const caller = apiAccount(request);
    if (!caller) {
      sendJson(response, 401, { message: "Bad credentials" });
      return;
    }
    if (request.method === "GET" && pathname === "/user") {
      sendJson(response, 200, { login: caller.login, id: caller.id }, { "x-oauth-scopes": "repo" });
      return;
    }
    if (request.method === "GET" && pathname === "/user/repos") {
      const list = [...state.repos.values()]
        .filter((record) => record.owner === caller.login)
        .map((record) => repoJson(record, baseUrlOf()));
      sendJson(response, 200, list);
      return;
    }
    if (request.method === "POST" && pathname === "/user/repos") {
      const body = parseForm(await readBody(request), "application/json");
      if (typeof body.name !== "string" || !REPO_PATTERN.test(body.name)) {
        sendJson(response, 422, { message: "Validation Failed" });
        return;
      }
      const record = createBareRepo(caller.login, body.name, {
        isPrivate: body.private === true,
        description: typeof body.description === "string" ? body.description : "",
      });
      if (!record) {
        sendJson(response, 422, {
          message: "Repository creation failed.",
          errors: [{ resource: "Repository", code: "custom", field: "name", message: "name already exists on this account" }],
        });
        return;
      }
      sendJson(response, 201, repoJson(record, baseUrlOf()));
      return;
    }
    const repoMatch = /^\/repos\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (repoMatch) {
      const record = state.repos.get(`${repoMatch[1]}/${repoMatch[2]}`);
      if (!record || (record.private && record.owner !== caller.login)) {
        sendJson(response, 404, { message: "Not Found" });
        return;
      }
      if (request.method === "GET") {
        sendJson(response, 200, repoJson(record, baseUrlOf()));
        return;
      }
      if (request.method === "PATCH") {
        const body = parseForm(await readBody(request), "application/json");
        if (typeof body.delete_branch_on_merge === "boolean") {
          record.deleteBranchOnMerge = body.delete_branch_on_merge;
        }
        sendJson(response, 200, repoJson(record, baseUrlOf()));
        return;
      }
    }
    sendJson(response, 404, { message: "Not Found" });
  }

  async function handleGit(request, response, url) {
    const match = /^\/git\/([^/]+)\/([^/]+?)\.git(\/.*)$/.exec(url.pathname);
    if (!match || !OWNER_PATTERN.test(match[1]) || !REPO_PATTERN.test(match[2])) {
      response.writeHead(404).end();
      return;
    }
    const fault = state.gitFault;
    if (fault === "offline") {
      response.destroy();
      return;
    }
    if (fault === "503") {
      response.writeHead(503, { "content-type": "text/plain" }).end("unavailable");
      return;
    }
    const [, owner, repo, rest] = match;
    const record = state.repos.get(`${owner}/${repo}`);
    const token = bearerToken(request);
    const caller = token ? state.tokens.get(token) : null;
    if (!caller || fault === "401") {
      response.writeHead(401, {
        "www-authenticate": 'Basic realm="fake-git-host"',
        "content-type": "text/plain",
      }).end("authentication required");
      return;
    }
    if (!record || (record.private && record.owner !== caller.login)) {
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const isPush = rest.endsWith("git-receive-pack") || url.searchParams.get("service") === "git-receive-pack";
    if (isPush && fault === "reject-push") {
      // Simulate someone else pushing first: refuse at the HTTP layer.
      response.writeHead(403, { "content-type": "text/plain" }).end("push refused");
      return;
    }
    const body = await readBody(request);
    const env = {
      ...process.env,
      GIT_PROJECT_ROOT: reposRoot,
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: `/${owner}/${repo}.git${rest}`,
      REQUEST_METHOD: request.method ?? "GET",
      QUERY_STRING: url.search.replace(/^\?/, ""),
      CONTENT_TYPE: request.headers["content-type"] ?? "",
      CONTENT_LENGTH: String(body.length),
      REMOTE_USER: caller.login,
      REMOTE_ADDR: "127.0.0.1",
      GIT_HTTP_MAX_REQUEST_BUFFER: "200M",
    };
    if (request.headers["content-encoding"]) env.HTTP_CONTENT_ENCODING = request.headers["content-encoding"];
    if (request.headers["git-protocol"]) env.GIT_PROTOCOL = request.headers["git-protocol"];
    const child = spawn(backend, [], { env });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => log(`[git-http-backend] ${chunk.toString("utf8").trim()}`));
    child.stdin.on("error", () => {});
    child.stdin.end(body);
    await new Promise((resolve) => child.on("close", resolve));
    const output = Buffer.concat(chunks);
    let split = output.indexOf("\r\n\r\n");
    let separator = 4;
    if (split < 0) {
      split = output.indexOf("\n\n");
      separator = 2;
    }
    if (split < 0) {
      response.writeHead(500).end();
      return;
    }
    const headerText = output.subarray(0, split).toString("utf8");
    const payload = output.subarray(split + separator);
    let status = 200;
    const headers = {};
    for (const line of headerText.split(/\r?\n/)) {
      const index = line.indexOf(":");
      if (index < 0) continue;
      const name = line.slice(0, index).trim();
      const value = line.slice(index + 1).trim();
      if (name.toLowerCase() === "status") status = Number.parseInt(value, 10) || 200;
      else headers[name] = value;
    }
    headers["content-length"] = String(payload.length);
    response.writeHead(status, headers);
    response.end(payload);
  }

  let baseUrl = "";
  function baseUrlOf() {
    return baseUrl;
  }

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    state.requests.push({ method: request.method, path: url.pathname, authorization: Boolean(request.headers.authorization) });
    log(`${request.method} ${url.pathname}`);
    const route = async () => {
      if (request.method === "POST" && url.pathname === "/login/device/code") return handleDeviceCode(request, response);
      if (request.method === "POST" && url.pathname === "/login/oauth/access_token") return handleAccessToken(request, response);
      if (url.pathname.startsWith("/api/")) return handleApi(request, response, url);
      if (url.pathname.startsWith("/git/")) return handleGit(request, response, url);
      if (url.pathname === "/login/device") {
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        response.end("fake device verification page (approve with host.controls.device('approved'))");
        return;
      }
      response.writeHead(404).end();
    };
    route().catch((error) => {
      log(`error ${error instanceof Error ? error.message : String(error)}`);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });

  await new Promise((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  const controls = {
    /** "offline" | "503" | "401" | "reject-push" | null */
    gitFault(value) { state.gitFault = value; },
    /** "offline" | "503" | "rate-limit" | null */
    apiFault(value) { state.apiFault = value; },
    /** "pending" | "approved" | "denied" | "expired" | "slow_down" | "disabled" */
    device(value) { state.deviceMode = value; },
    pendingUserCode() { return state.device?.userCode ?? null; },
    issueToken(forAccount = account) {
      const token = `gho_${randomBytes(18).toString("hex")}`;
      state.tokens.set(token, forAccount);
      return token;
    },
    revokeAllTokens() { state.tokens.clear(); },
    setPrivate(owner, repo, isPrivate) {
      const record = state.repos.get(`${owner}/${repo}`);
      if (!record) throw new Error("unknown repo");
      record.private = isPrivate;
    },
    createRepo(owner, repo, opts) { return createBareRepo(owner, repo, opts); },
    forgetRepo(owner, repo) { state.repos.delete(`${owner}/${repo}`); },
    repoPath(owner, repo) { return repoDir(owner, repo); },
    repoRecord(owner, repo) { return state.repos.get(`${owner}/${repo}`) ?? null; },
    requests() { return state.requests.slice(); },
    clearRequests() { state.requests.length = 0; },
  };

  return {
    url: baseUrl,
    apiUrl: `${baseUrl}/api`,
    gitUrl: (owner, repo) => `${baseUrl}/git/${owner}/${repo}.git`,
    deviceCodeUrl: `${baseUrl}/login/device/code`,
    accessTokenUrl: `${baseUrl}/login/oauth/access_token`,
    clientId,
    login,
    userId,
    controls,
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export const FAKE_GIT_HOST_INSTANCE = randomUUID();
