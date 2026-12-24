import { describe, expect, it, vi } from "vitest";
import { AutosaveShutdownCoordinator, WindowCloseFlushGuard, shouldClearRendererReadyOnNavigation, type BeforeQuitEvent } from "./autosave-shutdown";

function event(): BeforeQuitEvent & { prevented: boolean } {
  return {
    prevented: false,
    preventDefault() { this.prevented = true; }
  };
}

describe("AutosaveShutdownCoordinator", () => {
  it("waits for a successful renderer flush before quitting", async () => {
    const quit = vi.fn();
    const request = vi.fn(async () => true);
    const coordinator = new AutosaveShutdownCoordinator({ requestFlush: request, quit });
    const first = event();

    coordinator.beforeQuit(first);
    expect(first.prevented).toBe(true);
    expect(quit).not.toHaveBeenCalled();
    await Promise.resolve();

    expect(request).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
    const second = event();
    coordinator.beforeQuit(second);
    expect(second.prevented).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent quit requests into one flush", async () => {
    let resolve!: (ok: boolean) => void;
    const request = vi.fn(() => new Promise<boolean>((nextResolve) => { resolve = nextResolve; }));
    const coordinator = new AutosaveShutdownCoordinator({ requestFlush: request, quit: vi.fn() });
    const first = event();
    const second = event();

    coordinator.beforeQuit(first);
    coordinator.beforeQuit(second);
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    resolve(true);
    await Promise.resolve();
    await Promise.resolve();
  });

  it("keeps the application open after failure and allows retry", async () => {
    const quit = vi.fn();
    const failure = vi.fn();
    const request = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const coordinator = new AutosaveShutdownCoordinator({ requestFlush: request, quit, onFailure: failure });

    const failed = event();
    coordinator.beforeQuit(failed);
    await vi.waitFor(() => expect(failure).toHaveBeenCalledTimes(1));
    expect(failed.prevented).toBe(true);
    expect(failure).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();

    const retried = event();
    coordinator.beforeQuit(retried);
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledTimes(2);
    expect(quit).toHaveBeenCalledTimes(1);
  });
});

describe("WindowCloseFlushGuard", () => {
  it("holds the close until the flush succeeds, then closes once", async () => {
    let resolve!: (ok: boolean) => void;
    const close = vi.fn();
    const onFailure = vi.fn(() => false);
    const guard = new WindowCloseFlushGuard({
      requestFlush: () => new Promise<boolean>((next) => { resolve = next; }),
      close,
      onFailure
    });
    const first = event();
    guard.onClose(first);
    expect(first.prevented).toBe(true);
    const second = event();
    guard.onClose(second);
    expect(second.prevented).toBe(true);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
    resolve(true);
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    const final = event();
    guard.onClose(final);
    expect(final.prevented).toBe(false);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("keeps the window open when the flush fails and the person keeps it", async () => {
    const close = vi.fn();
    const onFailure = vi.fn(() => false);
    const request = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const guard = new WindowCloseFlushGuard({ requestFlush: request, close, onFailure });
    guard.onClose(event());
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1));
    expect(close).not.toHaveBeenCalled();
    const retry = event();
    guard.onClose(retry);
    expect(retry.prevented).toBe(true);
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("closes without saving only when the person chooses it, also after a thrown flush", async () => {
    const close = vi.fn();
    const guard = new WindowCloseFlushGuard({
      requestFlush: () => Promise.reject(new Error("renderer gone")),
      close,
      onFailure: () => Promise.resolve(true)
    });
    guard.onClose(event());
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("lets the close through after allowClose (quit already flushed)", () => {
    const request = vi.fn(() => true);
    const guard = new WindowCloseFlushGuard({ requestFlush: request, close: vi.fn(), onFailure: () => false });
    guard.allowClose();
    const closing = event();
    guard.onClose(closing);
    expect(closing.prevented).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("shouldClearRendererReadyOnNavigation", () => {
  it("clears readiness only on main-frame cross-document navigation", () => {
    expect(shouldClearRendererReadyOnNavigation({ isMainFrame: true, isSameDocument: false })).toBe(true);
    expect(shouldClearRendererReadyOnNavigation({ isMainFrame: false, isSameDocument: false })).toBe(false);
    expect(shouldClearRendererReadyOnNavigation({ isMainFrame: true, isSameDocument: true })).toBe(false);
    expect(shouldClearRendererReadyOnNavigation({ isMainFrame: false, isSameDocument: true })).toBe(false);
  });
});

