import { describe, expect, it, vi } from "vitest";
import { REVIEWER_UNAVAILABLE_TEXT, createReviewerWindowView } from "./reviewer-window-view";

function element() {
  const listeners = new Map<string, () => void>();
  const node: any = {
    children: [] as any[], hidden: false, textContent: "", className: "", type: "",
    append: (...items: any[]) => node.children.push(...items),
    remove: vi.fn(),
    setAttribute: () => undefined,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    click: () => listeners.get("click")?.(),
    getBoundingClientRect: () => ({ x: 0.4, y: 0, width: 800, height: 600 })
  };
  return node;
}

function harness(kind: string) {
  const view = { ResizeObserver: class { observe() {} disconnect() {} }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const host = element();
  host.ownerDocument = { defaultView: view, createElement: () => element() };
  const api = {
    openReviewerView: vi.fn(async (_id?: string, _annotationId?: string) => ({ kind })),
    closeReviewerView: vi.fn(async () => undefined),
    setReviewerViewBounds: vi.fn(async () => undefined)
  };
  const onState = vi.fn();
  const mount = createReviewerWindowView({ api, windowIdOf: () => "work-reviewer", onState });
  return { host: host as HTMLElement, api, onState, mount, parts: () => (host.children[0] as any).children };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reviewer window view", () => {
  it("opens in the host's window, places the view, and closes it on dispose", async () => {
    const h = harness("opened");
    const dispose = h.mount(h.host);
    await settle();
    expect(h.api.openReviewerView).toHaveBeenCalledWith("work-reviewer");
    expect(h.api.setReviewerViewBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 800, height: 600 });
    dispose();
    dispose();
    expect(h.api.closeReviewerView).toHaveBeenCalledOnce();
    expect(h.onState.mock.calls).toEqual([["opened"], ["closed"]]);
  });

  it("goes to a quotation asked for while loading, and again while it is shown", async () => {
    const h = harness("opened");
    const dispose = h.mount(h.host);
    h.mount.showAnnotation("first");
    expect(h.api.openReviewerView).toHaveBeenCalledOnce();
    await settle();
    h.mount.showAnnotation("second");
    expect(h.api.openReviewerView.mock.calls).toEqual([["work-reviewer"], ["work-reviewer", "first"], ["work-reviewer", "second"]]);
    dispose();
  });

  it("says so when the Reviewer is unavailable, and tries again", async () => {
    const h = harness("unavailable");
    h.mount(h.host);
    await settle();
    const [message, retry] = h.parts();
    expect(message.textContent).toBe(REVIEWER_UNAVAILABLE_TEXT);
    expect(retry.hidden).toBe(false);
    retry.click();
    await settle();
    expect(h.api.openReviewerView).toHaveBeenCalledTimes(2);
    expect(h.api.setReviewerViewBounds).not.toHaveBeenCalled();
  });
});
