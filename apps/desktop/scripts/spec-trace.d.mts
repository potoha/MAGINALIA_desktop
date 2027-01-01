export const DEFAULT_REPO_ROOT: string;
export const PATH_ROOTS: readonly string[];

export interface Reference { path: string; symbols: string[] }
export interface Requirement {
  id: string;
  spec: string;
  /** null when the requirement has no 関連コード line. */
  code: Reference[] | null;
  /** null when the requirement has no テスト line. */
  tests: Reference[] | null;
  notVerified: boolean;
  /** File names in either field that were not read as a reference. */
  broken: string[];
}
export function specFiles(repoRoot?: string): string[];
export function resolvePath(reference: string, repoRoot?: string): string[];
export function parseReferences(text: string): Reference[];
export function parseSpec(spec: string, text: string): Map<string, Requirement>;
export function readRequirements(repoRoot?: string): Requirement[];
export function requirementsFor(query: string, repoRoot?: string): { id: string; spec: string }[];
export function findLineReferences(text: string): string[];
export function checkRequirement(requirement: Requirement, repoRoot?: string): string[];
