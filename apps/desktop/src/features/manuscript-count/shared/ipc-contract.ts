/** IPC of the Project count. The request carries a projectId only and the answer never carries a path. */
import type { ProjectDocumentType } from "../../../project-metadata";

export const COUNT_PROJECT_MANUSCRIPTS_CHANNEL = "maginalia:manuscript-count:project";

export interface ProjectManuscriptCount {
  readonly fileId: string;
  readonly documentType: ProjectDocumentType;
  readonly body: number;
  readonly quotes: number;
  readonly notes: number;
  readonly unresolvedQuotes: number;
}

export type CountProjectManuscriptsResult =
  | { readonly kind: "counted"; readonly files: readonly ProjectManuscriptCount[]; /** Some text or quotations could not be counted. */ readonly partial: boolean }
  | { readonly kind: "error"; readonly message: string };

export interface ManuscriptCountPreloadApi {
  countProject(projectId: string): Promise<CountProjectManuscriptsResult>;
}

export function createManuscriptCountPreloadApi(invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>): ManuscriptCountPreloadApi {
  return { countProject: (projectId) => invoke(COUNT_PROJECT_MANUSCRIPTS_CHANNEL, { projectId }) as Promise<CountProjectManuscriptsResult> };
}
