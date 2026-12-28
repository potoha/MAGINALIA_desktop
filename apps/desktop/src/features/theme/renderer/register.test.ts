import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../../../renderer/command-registry";
import { MemoryStorage, createFakeDocument } from "./theme-test-support";

const createMonacoThemePort = vi.fn(() => ({ apply: vi.fn() }));
vi.mock("./monaco-theme", () => ({ createMonacoThemePort }));

import { registerTheme } from "./register";

describe("registerTheme lazy Monaco loading", () => {
  it("defers loading monaco-theme until syncEditorTheme when shouldApplyEditorTheme returns false", async () => {
    createMonacoThemePort.mockClear();
    let useMonaco = false;
    const { doc } = createFakeDocument();
    const registration = registerTheme({
      document: doc,
      commandRegistry: new CommandRegistry(),
      api: undefined,
      openSettingsCategory: () => undefined,
      reportStatus: () => undefined,
      storage: new MemoryStorage(),
      shouldApplyEditorTheme: () => useMonaco
    });
    await registration.ready;
    await Promise.resolve();
    expect(createMonacoThemePort).not.toHaveBeenCalled();

    useMonaco = true;
    registration.syncEditorTheme();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(createMonacoThemePort).toHaveBeenCalledTimes(1);
    registration.dispose();
  });
});
