export type StartupReadinessState = "pending" | "ready" | "failed" | "aborted";

interface ReadinessWaiter<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** Bounded, one-shot readiness for the optional branded startup window. */
export class StartupProgressReadiness<T> {
  private currentState: StartupReadinessState = "pending";
  private readyValue: T | undefined;
  private failure: Error | null = null;
  private readonly waiters = new Set<ReadinessWaiter<T>>();

  constructor(private readonly timeoutMs = 10_000) {}

  get state(): StartupReadinessState {
    return this.currentState;
  }

  wait(): Promise<T> {
    if (this.currentState === "ready") return Promise.resolve(this.readyValue as T);
    if (this.currentState === "failed" || this.currentState === "aborted") {
      return Promise.reject(this.failure ?? new Error("Startup progress was not ready."));
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error(`Timed out waiting ${this.timeoutMs}ms for the startup progress window.`));
      }, this.timeoutMs);
      this.waiters.add({ resolve, reject, timer });
    });
  }

  markReady(value: T): boolean {
    if (this.currentState !== "pending") return false;
    this.currentState = "ready";
    this.readyValue = value;
    this.settleWaiters();
    return true;
  }

  fail(reason: unknown): boolean {
    return this.settleFailure("failed", reason);
  }

  abort(reason: unknown = new Error("Startup was aborted before the progress window became ready.")): boolean {
    return this.settleFailure("aborted", reason);
  }

  invalidate(reason: unknown): boolean {
    if (this.currentState === "failed" || this.currentState === "aborted") return false;
    return this.settleFailure("failed", reason);
  }

  private settleFailure(state: "failed" | "aborted", reason: unknown): boolean {
    if (this.currentState === "failed" || this.currentState === "aborted") return false;
    this.currentState = state;
    this.readyValue = undefined;
    this.failure = reason instanceof Error ? reason : new Error(String(reason));
    this.settleWaiters();
    return true;
  }

  private settleWaiters(): void {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      if (this.currentState === "ready") waiter.resolve(this.readyValue as T);
      else waiter.reject(this.failure ?? new Error("Startup progress was not ready."));
    }
    this.waiters.clear();
  }
}

export type RendererStartupState = "pending" | "succeeded" | "failed";

/** How long a loaded page may take to put its screen up before the window is shown anyway. */
const SCREEN_READY_TIMEOUT_MS = 10_000;

/**
 * Completes main-window startup after loadFile, ready-to-show and the renderer's word that the chosen screen (exo) is
 * up. That word is only waited for a bounded time: a screen that never reports must not keep the window hidden.
 */
export class RendererStartupGate {
  private screenReady = false;
  private screenTimer: ReturnType<typeof setTimeout> | undefined;
  private rendererLoaded = false;
  private windowReady = false;
  private currentState: RendererStartupState = "pending";

  constructor(
    private readonly onSuccess: () => void,
    private readonly onFailure: (error: unknown) => void,
    private readonly screenTimeoutMs = SCREEN_READY_TIMEOUT_MS,
  ) {}

  get state(): RendererStartupState {
    return this.currentState;
  }

  markRendererLoaded(): void {
    if (this.currentState !== "pending") return;
    this.rendererLoaded = true;
    this.completeIfReady();
  }

  markWindowReady(): void {
    if (this.currentState !== "pending") return;
    this.windowReady = true;
    this.completeIfReady();
  }

  markScreenReady(): void {
    if (this.currentState !== "pending") return;
    this.screenReady = true;
    this.completeIfReady();
  }

  failRendererLoad(error: unknown): void {
    if (this.currentState !== "pending") return;
    this.currentState = "failed";
    clearTimeout(this.screenTimer);
    this.onFailure(error);
  }

  private completeIfReady(): void {
    if (!this.rendererLoaded || !this.windowReady || this.currentState !== "pending") return;
    if (!this.screenReady) {
      this.screenTimer ??= setTimeout(() => {
        console.warn(`MAGINALIA_SCREEN_READY_TIMEOUT ${this.screenTimeoutMs}ms`);
        this.markScreenReady();
      }, this.screenTimeoutMs);
      return;
    }
    clearTimeout(this.screenTimer);
    this.currentState = "succeeded";
    this.onSuccess();
  }
}
