import * as path from "node:path";
import { realpath } from "node:fs/promises";
import {
  LibraryService,
  type ActivePrivateShelfResult,
  type LibraryFailure,
  type LibraryOpenResult,
} from "./library-service";
import { ShelfLocationRegistry } from "./shelf-location-registry";

function configurationFailure(message: string): LibraryFailure {
  return Object.freeze({ kind: "error", code: "invalid-library-config", message });
}

/**
 * The single "same Shelf root" comparator: resolved paths, compared
 * case-insensitively on Windows. Every caller that decides whether two
 * canonical Shelf roots are the same (active Shelf vs. registry, Reviewer
 * write coordination) must use this rather than a second implementation.
 * `platform` is injectable only so the Windows rule can be tested anywhere.
 */
export function sameShelfRootPath(
  left: string,
  right: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  // The path flavor follows the injected platform so the rule behaves the same on any host OS.
  const normalize = (value: string) => platform === "win32"
    ? path.win32.resolve(value).toLowerCase()
    : path.posix.resolve(value);
  return normalize(left) === normalize(right);
}

async function samePath(left: string, right: string): Promise<boolean> {
  try {
    return sameShelfRootPath(left, await realpath(right));
  } catch {
    return false;
  }
}

/**
 * Makes the explicit registry the authority for normal Private Shelf reads.
 * It never persists Shelf data and never exposes paths outside the main
 * process. Failed configuration reads deliberately do not return an older
 * active snapshot.
 */
export class ConfiguredPrivateShelf {
  public constructor(
    private readonly locations: ShelfLocationRegistry,
    private readonly libraries: LibraryService,
  ) {}

  public async getActive(owner: object): Promise<ActivePrivateShelfResult> {
    const configured = await this.loadPrivateShelf();
    if (typeof configured !== "string") return configured;

    const active = this.libraries.getActivePrivateShelfForOwner(owner);
    if (active.kind === "private-shelf" && await samePath(active.canonicalRoot, configured)) return active;

    const opened = await this.libraries.openConfiguredPrivateShelfForOwner(owner, configured);
    if (opened.kind !== "opened") return this.configuredOpenFailure(opened);
    return this.libraries.getActivePrivateShelfForOwner(owner);
  }

  public async reload(owner: object): Promise<LibraryOpenResult> {
    const configured = await this.loadPrivateShelf();
    if (typeof configured !== "string") return configured;

    const active = this.libraries.getActivePrivateShelfForOwner(owner);
    if (active.kind === "private-shelf" && await samePath(active.canonicalRoot, configured)) {
      const reloaded = await this.libraries.reloadForOwner(owner);
      return reloaded.kind === "opened" ? reloaded : this.configuredOpenFailure(reloaded);
    }
    const opened = await this.libraries.openConfiguredPrivateShelfForOwner(owner, configured);
    return opened.kind === "opened" ? opened : this.configuredOpenFailure(opened);
  }

  /** True only for a valid registry whose Private Shelf is explicitly null. */
  public async isPrivateShelfUnconfigured(): Promise<boolean> {
    const loaded = await this.locations.load();
    return loaded.kind === "loaded" && loaded.config.privateShelf.registry === null;
  }

  /**
   * Bind a user-selected canonical Shelf only after LibraryService accepts it,
   * then persist just its registry location and return the normal owner view.
   */
  public async configureAndOpen(owner: object, registry: string): Promise<ActivePrivateShelfResult> {
    const opened = await this.libraries.openConfiguredPrivateShelfForOwner(owner, registry);
    if (opened.kind !== "opened") return this.configuredOpenFailure(opened);

    const saved = await this.locations.savePrivateShelfRegistry(registry);
    if (saved.kind === "error") return configurationFailure(saved.message);
    return this.libraries.getActivePrivateShelfForOwner(owner);
  }

  private async loadPrivateShelf(): Promise<string | LibraryFailure> {
    const loaded = await this.locations.load();
    if (loaded.kind === "error") return configurationFailure(loaded.message);
    const registry = loaded.config.privateShelf.registry;
    if (registry === null) {
      return configurationFailure(
        `Private Shelf is not configured: private_shelf.registry is null.\n${this.locations.configurationPath}`,
      );
    }
    return registry;
  }

  private configuredOpenFailure(result: LibraryFailure): LibraryFailure {
    return configurationFailure(`Configured Private Shelf could not be opened: ${result.message}`);
  }
}
