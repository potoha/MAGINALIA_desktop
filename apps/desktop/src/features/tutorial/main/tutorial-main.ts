/**
 * Adds the tutorial's three quotations to the open Private Shelf, with the same add-only routine as the first-run
 * setup: nothing that is already there is replaced.
 */
import * as path from "node:path";
import type { ActivePrivateShelfResult } from "../../../library-service";
import { materializeTutorialShelfSeed, type TutorialSeedResult } from "../../../tutorial-seed";
import { ADD_TUTORIAL_QUOTES_CHANNEL, type AddTutorialQuotesResult } from "../shared/ipc-contract";

export interface TutorialMainOptions {
  readonly ipcMain: { handle(channel: string, listener: (event: { readonly sender: object }, ...args: unknown[]) => unknown): void };
  readonly isTrustedSender: (sender: object) => boolean;
  readonly getActivePrivateShelf: (owner: object) => ActivePrivateShelfResult | Promise<ActivePrivateShelfResult>;
  readonly tutorialRoot: () => string;
  readonly addSeed?: (manifestPath: string, shelfRoot: string) => Promise<TutorialSeedResult>;
}

export function registerTutorialMain(options: TutorialMainOptions): void {
  const addSeed = options.addSeed ?? materializeTutorialShelfSeed;
  options.ipcMain.handle(ADD_TUTORIAL_QUOTES_CHANNEL, async (event, ...args): Promise<AddTutorialQuotesResult> => {
    if (args.length !== 0 || !options.isTrustedSender(event.sender)) return { kind: "error" };
    try {
      const shelf = await options.getActivePrivateShelf(event.sender);
      if (shelf.kind !== "private-shelf") return { kind: "no-shelf" };
      const result = await addSeed(path.join(options.tutorialRoot(), "installer-copy-manifest.json"), shelf.canonicalRoot);
      return { kind: "ready", added: result.annotationsAdded, conflicts: result.conflicts.length };
    } catch {
      return { kind: "error" };
    }
  });
}
