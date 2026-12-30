import * as path from "node:path";
import { effectiveFolderMarkerIdentity, inspectFolderMarkers } from "../../../folder-identity";
import type { DocumentHome } from "./history-store";

/** The nearest folder above the document that carries a `.magi` identity. */
export async function findDocumentHome(documentPath: string): Promise<DocumentHome | null> {
  for (let folder = path.dirname(documentPath); ; folder = path.dirname(folder)) {
    const inspected = await inspectFolderMarkers(folder).catch(() => null);
    if (inspected?.kind === "valid") {
      return { projectId: effectiveFolderMarkerIdentity(inspected.marker), relativePath: path.relative(folder, documentPath).split(path.sep).join("/") };
    }
    if (inspected?.kind === "conflict" || path.dirname(folder) === folder) return null;
  }
}
