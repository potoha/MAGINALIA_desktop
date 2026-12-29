import type { OpenBundledManualResult } from "./manual-ipc";

/**
 * The user guide's GitBook site (Git Sync of manual/, see gitbook-docs.yaml). null opens the bundled HTML only.
 * The address is contacted only when the person opens the guide.
 */
export const USER_GUIDE_URL: string | null = "https://maginalia.gitbook.io/maginalia/";

const REACH_TIMEOUT_MS = 4_000;

export interface UserGuideDependencies {
  readonly url: string | null;
  readonly isOnline: () => boolean;
  readonly fetch: (url: string, init: { readonly signal: AbortSignal; readonly credentials: "omit" }) => Promise<{ readonly ok: boolean }>;
  readonly openExternal: (url: string) => Promise<void>;
  /** Resolves to an error message, or to an empty string, like shell.openPath. */
  readonly openPath: (file: string) => Promise<string>;
  readonly exists: (file: string) => boolean;
  /** Bundled copies, best first. */
  readonly files: readonly string[];
  readonly timeoutMs?: number;
}

/** The address is https, so a sign-in page of a public Wi-Fi network fails on its certificate and counts as unreachable. */
async function reachable(url: string, dependencies: UserGuideDependencies): Promise<boolean> {
  if (!dependencies.isOnline()) return false;
  try {
    return (await dependencies.fetch(url, { signal: AbortSignal.timeout(dependencies.timeoutMs ?? REACH_TIMEOUT_MS), credentials: "omit" })).ok;
  } catch {
    return false;
  }
}

/** Opens the GitBook site in the browser, or the copy installed with the app when the site cannot be reached. */
export async function openUserGuide(dependencies: UserGuideDependencies): Promise<OpenBundledManualResult> {
  const { url } = dependencies;
  if (url !== null && await reachable(url, dependencies)) {
    try {
      await dependencies.openExternal(url);
      return { kind: "opened" };
    } catch {
      // No browser took the address: the bundled copy may still open.
    }
  }
  const files = dependencies.files.filter(dependencies.exists);
  for (const file of files) {
    try {
      if ((await dependencies.openPath(file)).length === 0) return { kind: "opened" };
    } catch {
      // Try the next copy.
    }
  }
  return { kind: files.length === 0 ? "missing" : "error" };
}
