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
});
