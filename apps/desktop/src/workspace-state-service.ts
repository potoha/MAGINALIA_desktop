import { readFile } from "node:fs/promises";
import { KeyedSerialQueue, writeFileAtomic } from "./atomic-file";
import {
  EMPTY_WORKSPACE_STATE,
  isWorkspaceState,
  type WorkspaceState
} from "./workspace-state-ipc";

/** Small atomic JSON store under Electron userData; failures are non-fatal. */
export class FileWorkspaceStateStore {
  private readonly queue = new KeyedSerialQueue();

  public constructor(private readonly filePath: string) {}

  public async load(): Promise<WorkspaceState> {
    try {
      const value: unknown = JSON.parse(await readFile(this.filePath, "utf8"));
      return isWorkspaceState(value) ? value : EMPTY_WORKSPACE_STATE;
    } catch {
      return EMPTY_WORKSPACE_STATE;
    }
  }

  /**
   * Saves are serialized (the last request wins) and each one is written through
   * a unique temporary file, so overlapping IPC requests never share or tear a
   * temporary file.
   */
  public save(state: WorkspaceState): Promise<void> {
    const text = `${JSON.stringify(state)}\n`;
    return this.queue.run("state", () => writeFileAtomic(this.filePath, text));
  }
}
