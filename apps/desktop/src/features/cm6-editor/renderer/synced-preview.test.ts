import { describe, expect, it, vi } from "vitest";
import { SyncedPreviewResolver } from "./synced-preview";
import type { SyncedBlockPreview, SyncedPreviewMap } from "./live-preview";
import { createSyncedPreviewMap, syncedBlockSignature } from "./synced-card";
import type { PreviewSyncedBlock } from "../../../renderer/markdown-renderer";

const M1 = '<!-- maginalia:synced-block v1 {"target":"1.md"} -->';
const M2 = '<!-- maginalia:synced-block v1 {"target":"2.md"} -->';
const Q = '<!-- maginalia:quote-ref v1 {"quoteId":"a"} -->';

function card(label: string): SyncedBlockPreview {
  return { state: "resolved", label, signature: label };
}

describe("SyncedPreviewResolver", () => {
  it("ignores quote markers, resolves once per marker set and fills a missing block", async () => {
    vi.useFakeTimers();
    let text = `${Q}\n${M1}\n${M2}`;
    const applied: SyncedPreviewMap[] = [];
    const resolve = vi.fn(async () => new Map([[M1, card("1")]]));
    const resolver = new SyncedPreviewResolver({ getText: () => text, resolve, apply: (map) => applied.push(map), delayMs: 5 });
    resolver.schedule();
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(10);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(applied.at(-1)!.get(M1)).toMatchObject({ state: "resolved", label: "1" });
    expect(applied.at(-1)!.get(M2)).toMatchObject({ state: "unresolved" });
    expect(applied.at(-1)!.has(Q)).toBe(false);
    text = "本文だけ";
    resolver.schedule();
    expect(applied.at(-1)!.size).toBe(0);
    vi.useRealTimers();
  });

  it("resolves again on force (a child document changed) and drops an outdated answer", async () => {
    vi.useFakeTimers();
    const applied: SyncedPreviewMap[] = [];
    let label = "old";
    const resolve = vi.fn(async () => { const current = label; await new Promise((done) => setTimeout(done, 20)); return new Map([[M1, card(current)]]); });
    const resolver = new SyncedPreviewResolver({ getText: () => M1, resolve, apply: (map) => applied.push(map), delayMs: 1 });
    resolver.schedule();
    await vi.advanceTimersByTimeAsync(5);
    label = "new";
    resolver.schedule(true); // supersedes the answer still in flight
    await vi.advanceTimersByTimeAsync(60);
    expect(applied).toHaveLength(1);
    expect(applied[0]!.get(M1)).toMatchObject({ label: "new" });
    vi.useRealTimers();
  });
});

describe("createSyncedPreviewMap", () => {
  const child: PreviewSyncedBlock = { kind: "resolved", marker: M1, target: "1.md", fileId: "f1", displayName: "1.md", markdown: "本文" };

  it("LNK-04: opens only resolved blocks that know their file, and keeps the marker as the key", () => {
    const opened: unknown[] = [];
    const host = { onOpenSyncedBlock: (block: unknown) => opened.push(block), onOpenInternal: () => undefined, onOpenExternal: () => undefined };
    const map = createSyncedPreviewMap(new Map<string, PreviewSyncedBlock>([
      [M1, child],
      [M2, { kind: "unresolved", marker: M2, target: "2.md", message: "Synced document is missing." }]
    ]), host);
    expect(map.get(M1)).toMatchObject({ state: "resolved", label: "1.md" });
    map.get(M1)!.open!();
    expect(opened).toEqual([{ fileId: "f1", target: "1.md" }]);
    expect(map.get(M2)).toMatchObject({ state: "unresolved", label: "2.md", message: "Synced document is missing." });
    expect(map.get(M2)!.open).toBeUndefined();
    expect(map.get(M2)!.renderBody).toBeUndefined();
  });

  it("changes its signature with the child's content, children and quotes only", () => {
    const same = syncedBlockSignature({ ...child });
    expect(syncedBlockSignature({ ...child })).toBe(same);
    expect(syncedBlockSignature({ ...child, markdown: "別の本文" })).not.toBe(same);
    const nested: PreviewSyncedBlock = { ...child, children: new Map([[M2, { kind: "resolved", marker: M2, markdown: "孫" }]]) };
    expect(syncedBlockSignature(nested)).not.toBe(same);
  });
});
