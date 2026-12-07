export interface FakeGitHostAccount {
  readonly login: string;
  readonly id: number;
}

export interface FakeRepoRecord {
  readonly id: number;
  readonly owner: string;
  readonly repo: string;
  private: boolean;
  description: string;
  deleteBranchOnMerge: boolean;
}

export interface FakeGitHostControls {
  gitFault(value: "offline" | "503" | "401" | "reject-push" | null): void;
  apiFault(value: "offline" | "503" | "rate-limit" | null): void;
  device(value: "pending" | "approved" | "denied" | "expired" | "slow_down" | "disabled"): void;
  pendingUserCode(): string | null;
  issueToken(forAccount?: FakeGitHostAccount): string;
  revokeAllTokens(): void;
  setPrivate(owner: string, repo: string, isPrivate: boolean): void;
  createRepo(owner: string, repo: string, opts?: { isPrivate?: boolean; description?: string }): FakeRepoRecord | null;
  forgetRepo(owner: string, repo: string): void;
  repoPath(owner: string, repo: string): string;
  repoRecord(owner: string, repo: string): FakeRepoRecord | null;
  requests(): Array<{ method: string; path: string; authorization: boolean }>;
  clearRequests(): void;
}

export interface FakeGitHost {
  readonly url: string;
  readonly apiUrl: string;
  gitUrl(owner: string, repo: string): string;
  readonly deviceCodeUrl: string;
  readonly accessTokenUrl: string;
  readonly clientId: string;
  readonly login: string;
  readonly userId: number;
  readonly controls: FakeGitHostControls;
  stop(): Promise<void>;
}

export function startFakeGitHost(options: {
  root: string;
  login?: string;
  userId?: number;
  clientId?: string;
  token?: string;
  port?: number;
  log?: (line: string) => void;
}): Promise<FakeGitHost>;

export const FAKE_GIT_HOST_INSTANCE: string;
