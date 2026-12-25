import { createRequire } from "node:module";

// Git and image processing add about 12-16 MB to the main process, and many
// sessions never use either. They are therefore required on first use instead
// of at startup. Import only their types elsewhere in production code; a value
// import would load them at startup again.
type Git = typeof import("isomorphic-git");
type Sharp = typeof import("sharp");

const nodeRequire = createRequire(__filename);

let loadedGit: Git | undefined;
let loadedSharp: Sharp | undefined;

export function git(): Git {
  loadedGit ??= nodeRequire("isomorphic-git") as Git;
  return loadedGit;
}

export function sharp(): Sharp {
  loadedSharp ??= nodeRequire("sharp") as Sharp;
  return loadedSharp;
}
