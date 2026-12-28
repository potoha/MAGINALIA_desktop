import { describe, expect, it, vi } from "vitest";
import { createServiceViews } from "./service-views";

const dispose = vi.fn();
const mount = vi.fn(() => dispose);
const create = () => createServiceViews(() => ({ reviewer: mount, export: mount, settings: mount, mods: mount }));

describe("service views", () => {
  it("opens nothing without a presenter, and goes to it while it is set", async () => {
    const views = create();
    expect(await views.open("settings")).toBe(false);
    const presenter = { open: vi.fn(async () => true), close: vi.fn(async () => undefined) };
    const off = views.setPresenter(presenter);
    expect(await views.open("settings")).toBe(true);
    await views.close("settings");
    expect(presenter.close).toHaveBeenCalledExactlyOnceWith("settings");
    off();
    expect(await views.open("settings")).toBe(false);
  });

  it("reports a failing presenter as not opened", async () => {
    const views = create();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    views.setPresenter({ open: async () => { throw new Error("x"); }, close: async () => undefined });
    expect(await views.open("mods")).toBe(false);
    warn.mockRestore();
  });

  it("an older disposer does not remove the newer presenter", async () => {
    const views = create();
    const first = views.setPresenter({ open: async () => false, close: async () => undefined });
    views.setPresenter({ open: async () => true, close: async () => undefined });
    first();
    expect(await views.open("export")).toBe(true);
  });

  it("mounts the named view", () => {
    const host = {} as HTMLElement;
    expect(create().mount("reviewer", host)).toBe(dispose);
    expect(mount).toHaveBeenCalledWith(host);
  });
});
