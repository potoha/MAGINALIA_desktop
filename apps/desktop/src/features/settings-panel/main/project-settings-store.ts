import { lstat } from "node:fs/promises";
import path from "node:path";
import {
  PROJECT_SETTINGS_RELATIVE_PATH,
  PROJECT_SETTINGS_TEMPLATE_RELATIVE_PATH,
  USER_SETTINGS_RELATIVE_PATH
} from "../shared/settings-schema";
import { writeFileExclusive } from "./atomic-file";
import {
  SettingsFileStore,
  projectSettingsCodec,
  userSettingsCodec,
  type SettingsFileStoreOptions
} from "./settings-file-store";

/** `<userData>/settings/user-settings.json` */
export function createUserSettingsStore(userDataPath: string, options: SettingsFileStoreOptions = {}) {
  return new SettingsFileStore(path.join(userDataPath, ...USER_SETTINGS_RELATIVE_PATH.split("/")), userSettingsCodec, options);
}

async function assertPlainMetadataFolder(projectRoot: string): Promise<void> {
  const folder = path.join(projectRoot, path.dirname(PROJECT_SETTINGS_RELATIVE_PATH));
  let stats;
  try {
    stats = await lstat(folder);
  } catch (error: unknown) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  // A symlinked or non-directory `.maginalia` could redirect writes outside the project.
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error("The project metadata folder is not a plain directory.");
  }
}

/** `<project>/.maginalia/settings.json`; `projectRoot` is a main-resolved canonical root. */
export function createProjectSettingsStore(projectRoot: string, options: SettingsFileStoreOptions = {}) {
  return new SettingsFileStore(path.join(projectRoot, ...PROJECT_SETTINGS_RELATIVE_PATH.split("/")), projectSettingsCodec, {
    ...options,
    guard: async () => {
      await assertPlainMetadataFolder(projectRoot);
      await options.guard?.();
    }
  });
}

/** Writes the template with `wx`; an existing template is left untouched. */
export async function writeProjectSettingsTemplate(projectRoot: string, text: string): Promise<"created" | "exists"> {
  await assertPlainMetadataFolder(projectRoot);
  return writeFileExclusive(path.join(projectRoot, ...PROJECT_SETTINGS_TEMPLATE_RELATIVE_PATH.split("/")), text);
}
