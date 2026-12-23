import type { ExoCommandResult, ExoProtocol } from "@maginalia/exo-protocol";
import { describe, expect, it } from "vitest";
import { createRunner, disabledCommands } from "./run";

const exo = (result: ExoCommandResult): ExoProtocol => ({
  commands: {
    execute: async () => result,
    list: (options?: { includeDisabled?: boolean }) => [
      { id: "a.on", title: "できる" },
      ...(options?.includeDisabled === true ? [{ id: "a.off", title: "保存" }] : [])
    ]
  }
}) as unknown as ExoProtocol;

describe("natural command results", () => {
  const report = async (result: ExoCommandResult): Promise<[boolean, string[]]> => {
    const said: string[] = [];
    return [await createRunner(exo(result), (message) => said.push(message))("a.off"), said];
  };

  it("says why a command did not run, and clears it on success", async () => {
    expect(await report({ kind: "failed", error: new Error("壊れた") })).toEqual([false, ["Command failed: 壊れた"]]);
    expect(await report({ kind: "disabled" })).toEqual([false, ["「保存」は今は使えません"]]);
    expect(await report({ kind: "executed" })).toEqual([true, [""]]);
    expect(await report({ kind: "missing" })).toEqual([false, ["この操作は見つかりません（a.off）"]]);
  });

  it("lists the registered commands that cannot run now", () => {
    expect([...disabledCommands(exo({ kind: "executed" }))]).toEqual(["a.off"]);
  });
});
