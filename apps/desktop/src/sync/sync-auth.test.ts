import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startFakeGitHost, type FakeGitHost } from "../../test/fake-git-host.mjs";
import { MemoryCredentialStore } from "./credential-store.js";
import { pollForToken, requestDeviceCode, type DeviceFlowClock, type FetchLike } from "./device-flow.js";
import { OAUTH_SCOPE, assertAllowedUrl, githubEndpoints, loopbackTestEndpoints } from "./hosting-endpoints.js";
import { GitHubHostingProvider } from "./hosting-provider.js";
import { beginSignIn, disconnect } from "./sync-auth.js";

let host: FakeGitHost;
let root: string;

/** Virtual clock: sleeps advance time instantly and record the waits. */
function virtualClock(): DeviceFlowClock & { waits: number[]; t: number } {
  const clock = {
    t: 1_000_000,
    waits: [] as number[],
    now: () => clock.t,
    async sleep(ms: number) {
      clock.waits.push(ms);
      clock.t += ms;
    },
  };
  return clock;
}

const fetchImpl = fetch as unknown as FetchLike;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "maginalia-auth-"));
  host = await startFakeGitHost({ root });
});

afterAll(async () => {
  await host.stop();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  host.controls.device("pending");
  host.controls.apiFault(null);
});

function endpoints() {
  return loopbackTestEndpoints(host.url, host.clientId);
}

describe("device flow against the fake authorization server (F13)", () => {
  it("requests only the repo scope and returns the code to show (SYNC-13)", async () => {
    const clock = virtualClock();
    const scopes: Array<string | null> = [];
    const code = await requestDeviceCode(endpoints(), async (url, init) => {
      scopes.push(new URLSearchParams(init?.body ?? "").get("scope"));
      return fetchImpl(url, init);
    }, clock);
    expect(scopes).toEqual(["repo"]);
    expect(code.userCode).toBe(host.controls.pendingUserCode());
    expect(code.verificationUri).toBe(endpoints().verificationPage);
    expect(code.expiresAt - clock.now()).toBe(15 * 60 * 1000);
    expect(OAUTH_SCOPE).toBe("repo");
  });

  it("sends only the public client id and device code, never a client secret (SYNC-10)", async () => {
    const sent: string[][] = [];
    const recording: FetchLike = async (url, init) => {
      sent.push([...new URLSearchParams(init?.body ?? "").keys()]);
      return fetchImpl(url, init);
    };
    const clock = virtualClock();
    const code = await requestDeviceCode(endpoints(), recording, clock);
    host.controls.device("approved");
    await pollForToken(endpoints(), code, recording, clock);
    expect(sent).toEqual([["client_id", "scope"], ["client_id", "device_code", "grant_type"]]);
  });

  it("approval: polls at the interval and returns a token", async () => {
    const clock = virtualClock();
    const code = await requestDeviceCode(endpoints(), fetchImpl, clock);
    let polls = 0;
    const counting: FetchLike = async (url, init) => {
      if (url.endsWith("/access_token")) {
        polls += 1;
        if (polls === 3) host.controls.device("approved");
      }
      return fetchImpl(url, init);
    };
    const token = await pollForToken(endpoints(), code, counting, clock);
    expect(token.token).toMatch(/^gho_/);
    expect(token.scope).toBe("repo");
    expect(clock.waits).toEqual([5000, 5000, 5000]);
  });

  it("slow_down: adds at least 5 seconds to the interval", async () => {
    const clock = virtualClock();
    const code = await requestDeviceCode(endpoints(), fetchImpl, clock);
    host.controls.device("slow_down");
    let polls = 0;
    const counting: FetchLike = async (url, init) => {
      if (url.endsWith("/access_token")) {
        polls += 1;
        if (polls === 2) host.controls.device("approved");
      }
      return fetchImpl(url, init);
    };
    await pollForToken(endpoints(), code, counting, clock);
    expect(clock.waits[0]).toBe(5000);
    expect(clock.waits[1]).toBeGreaterThanOrEqual(10000);
  });

  it("denied, expired and disabled map to fixed failure codes (SYNC-12)", async () => {
    for (const [mode, expected] of [
      ["denied", "device-flow-denied"],
      ["expired", "device-flow-expired"],
      ["disabled", "device-flow-disabled"],
    ] as const) {
      const clock = virtualClock();
      host.controls.device("pending");
      const code = await requestDeviceCode(endpoints(), fetchImpl, clock);
      host.controls.device(mode);
      await expect(pollForToken(endpoints(), code, fetchImpl, clock)).rejects.toMatchObject({ code: expected });
    }
  });

  it("stops at the 15-minute deadline without approval (SYNC-12)", async () => {
    const clock = virtualClock();
    const code = await requestDeviceCode(endpoints(), fetchImpl, clock);
    await expect(pollForToken(endpoints(), code, fetchImpl, clock)).rejects.toMatchObject({ code: "device-flow-expired" });
    expect(clock.t - 1_000_000).toBeLessThanOrEqual(15 * 60 * 1000);
    expect(clock.waits.length).toBeGreaterThan(100);
  });

  it("device_flow_disabled at the code request is a configuration failure", async () => {
    host.controls.device("disabled");
    await expect(requestDeviceCode(endpoints(), fetchImpl, virtualClock())).rejects.toMatchObject({ code: "device-flow-disabled" });
  });

  it("refuses to start without a client id (SYNC-10; OAuth App not registered yet)", async () => {
    await expect(requestDeviceCode(githubEndpoints(""), fetchImpl, virtualClock())).rejects.toMatchObject({ code: "device-flow-disabled" });
  });

  it("cancel stops polling", async () => {
    const controller = new AbortController();
    const code = await requestDeviceCode(endpoints(), fetchImpl, virtualClock());
    controller.abort();
    await expect(pollForToken(endpoints(), code, fetchImpl, virtualClock(), controller.signal)).rejects.toMatchObject({ code: "device-flow-cancelled" });
  });
});

describe("sign-in end to end", () => {
  it("stores the token with the account id, and detects an account change on reconnect (SYNC-16, SYNC-17)", async () => {
    const credentials = new MemoryCredentialStore();
    const deps = {
      endpoints: endpoints(),
      fetch: fetchImpl,
      hosting: new GitHubHostingProvider(endpoints(), fetchImpl),
      credentials,
      clock: virtualClock(),
    };
    const session = await beginSignIn(deps);
    host.controls.device("approved");
    const result = await session.complete();
    expect(result).toEqual({ accountId: String(host.userId), login: host.login, accountChanged: false });
    const stored = await credentials.load();
    expect(stored.status).toBe("ok");

    // Pretend the stored credential belonged to another account.
    if (stored.status === "ok") await credentials.save({ ...stored.credential, accountId: "1" });
    const again = await beginSignIn(deps);
    host.controls.device("approved");
    expect((await again.complete()).accountChanged).toBe(true);

    await disconnect(credentials);
    expect(await credentials.load()).toEqual({ status: "none" });
  });

  it("refuses to begin when the OS cannot encrypt (F12)", async () => {
    await expect(beginSignIn({
      endpoints: endpoints(),
      fetch: fetchImpl,
      hosting: new GitHubHostingProvider(endpoints(), fetchImpl),
      credentials: new MemoryCredentialStore(false),
    })).rejects.toMatchObject({ code: "encryption-unavailable" });
  });
});

describe("endpoint allowlist (SYNC-10, SEC-14)", () => {
  it("allows only the hosting origins and loopback test host", () => {
    const gh = githubEndpoints("Iv1.x");
    expect(() => assertAllowedUrl("https://api.github.com/user", gh)).not.toThrow();
    expect(() => assertAllowedUrl("https://github.com/a/b.git", gh)).not.toThrow();
    expect(() => assertAllowedUrl("https://evil.example/user", gh)).toThrow();
    expect(() => assertAllowedUrl("http://api.github.com/user", gh)).toThrow();
    expect(() => assertAllowedUrl("https://x:y@github.com/a/b.git", gh)).toThrow();
    expect(() => loopbackTestEndpoints("http://example.com:8080", "x")).toThrow();
    expect(() => loopbackTestEndpoints("http://localhost:8080", "x")).toThrow();
  });
});
