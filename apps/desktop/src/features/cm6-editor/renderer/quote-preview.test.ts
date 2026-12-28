import { describe, expect, it, vi } from "vitest";
import { QuotePreviewResolver } from "./quote-preview";
import type { QuotePreviewMap } from "./live-preview";

const A = '<!-- maginalia:quote-ref v1 {"quoteId":"a"} -->';
const B = '<!-- maginalia:quote-ref v1 {"quoteId":"b"} -->';

describe("QuotePreviewResolver", () => {
  it("resolves once per marker set, fills missing markers and drops outdated answers", async () => {
    vi.useFakeTimers();
    let text = `本文\n${A}\n${B}`;
    const applied: QuotePreviewMap[] = [];
    const resolve = vi.fn(async () => new Map([[A, { state: "resolved" as const, text: "引用文" }]]));
    const resolver = new QuotePreviewResolver({ getText: () => text, resolve, apply: (map) => applied.push(map), delayMs: 10 });
    resolver.schedule();
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(20);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(applied.at(-1)!.get(A)).toMatchObject({ state: "resolved", text: "引用文" });
    expect(applied.at(-1)!.get(B)).toMatchObject({ state: "unresolved" });
    text = "本文だけ";
    resolver.schedule();
    expect(applied.at(-1)!.size).toBe(0);
    vi.useRealTimers();
  });

  it("marks every quote unavailable without a Reviewer API", async () => {
    vi.useFakeTimers();
    const applied: QuotePreviewMap[] = [];
    new QuotePreviewResolver({ getText: () => A, resolve: null, apply: (map) => applied.push(map), delayMs: 1 }).schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(applied.at(-1)!.get(A)).toMatchObject({ state: "unresolved" });
    vi.useRealTimers();
  });

  it("resolves again with force even when the markers did not change", async () => {
    vi.useFakeTimers();
    const applied: QuotePreviewMap[] = [];
    let answer: QuotePreviewMap = new Map([[A, { state: "unresolved" as const, reason: "Quotation unresolved." }]]);
    const resolve = vi.fn(async () => answer);
    const resolver = new QuotePreviewResolver({ getText: () => A, resolve, apply: (map) => applied.push(map), delayMs: 1 });
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(resolve).toHaveBeenCalledTimes(1);
    answer = new Map([[A, { state: "resolved" as const, text: "引用文" }]]);
    resolver.schedule(true);
    await vi.advanceTimersByTimeAsync(5);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(applied.at(-1)!.get(A)).toMatchObject({ state: "resolved", text: "引用文" });
    vi.useRealTimers();
  });

  it("tries again after a failed resolution, then stops retrying", async () => {
    vi.useFakeTimers();
    const applied: QuotePreviewMap[] = [];
    let failing = true;
    const resolve = vi.fn(async () => {
      if (failing) throw new Error("Reviewer unavailable.");
      return new Map([[A, { state: "resolved" as const, text: "引用文" }]]);
    });
    const resolver = new QuotePreviewResolver({ getText: () => A, resolve, apply: (map) => applied.push(map), delayMs: 1, retryDelaysMs: [] });
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(applied.at(-1)!.get(A)?.reason).toContain("Reviewer に接続できない");
    // The next schedule() with the same markers resolves again, because the last answer was a failure.
    failing = false;
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(applied.at(-1)!.get(A)).toMatchObject({ state: "resolved" });
    expect(resolve).toHaveBeenCalledTimes(2);
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(resolve).toHaveBeenCalledTimes(2);
    resolver.dispose();
    vi.useRealTimers();
  });

  it("retries by itself a bounded number of times", async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async (): Promise<QuotePreviewMap> => { throw new Error("down"); });
    const resolver = new QuotePreviewResolver({ getText: () => A, resolve, apply: () => undefined, delayMs: 1, retryDelaysMs: [10, 10] });
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(resolve).toHaveBeenCalledTimes(3);
    resolver.dispose();
    vi.useRealTimers();
  });

  it("shows a marker the answer leaves out as unresolved, not as an offline Reviewer", async () => {
    vi.useFakeTimers();
    const applied: QuotePreviewMap[] = [];
    new QuotePreviewResolver({ getText: () => A, resolve: async () => new Map(), apply: (map) => applied.push(map), delayMs: 1 }).schedule();
    await vi.advanceTimersByTimeAsync(5);
    expect(applied.at(-1)!.get(A)?.reason).toBe("Quotation unresolved.");
    vi.useRealTimers();
  });

  it("preserves the retry backoff timer when non-forced schedule runs with unchanged failed markers", async () => {
    vi.useFakeTimers();
    const text = `前\n${A}`;
    const resolve = vi.fn(async (): Promise<QuotePreviewMap> => { throw new Error("down"); });
    const resolver = new QuotePreviewResolver({ getText: () => text, resolve, apply: () => undefined, delayMs: 10, retryDelaysMs: [1000] });
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(15);
    expect(resolve).toHaveBeenCalledTimes(1);
    resolver.schedule();
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(resolve).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(520);
    expect(resolve).toHaveBeenCalledTimes(2);
    resolver.dispose();
    vi.useRealTimers();
  });
});
