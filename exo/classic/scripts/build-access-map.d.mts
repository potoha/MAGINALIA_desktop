export const DEFAULT_REPO_ROOT: string;
export const OUTPUT_RELATIVE_PATH: string;
export const STATE_EXISTING: string;
export const STATE_INDEX_ONLY: string;
export const STATE_UNREACHABLE: string;

export interface AccessMouseEntrance { kind: string; where: string; clicks: number; source: string }
export interface AccessRow {
  id: string; title: string; group: string; mouse: AccessMouseEntrance[]; state: string; undeclared: boolean; note: string;
}
export interface AccessCounts {
  total: number; existing: number; indexOnly: number; unreachable: number; undeclared: number; internal: number; patterns: number; unclassified: number;
}
export interface AccessMap {
  rows: AccessRow[];
  internalRows: { id: string; title: string; where: string }[];
  patternRows: { pattern: string; title: string; files: string[] }[];
  counts: AccessCounts;
  unclassifiedRows: { id: string; where: string }[];
}
export function readSources(repoRoot?: string): { path: string; text: string }[];
export function collectCommands(sources: { path: string; text: string }[]): {
  commands: Map<string, { id: string; title: string | null; internal: boolean; category: string | null; when: string | null; declaredIn: Set<string> }>;
  patterns: Map<string, { pattern: string; title: string | null; internal: boolean; files: Set<string> }>;
  constants: Map<string, string>;
};
export function buildAccessMap(repoRoot?: string): AccessMap;
export function renderAccessMap(map: AccessMap): string;
export function generate(repoRoot?: string): { map: AccessMap; markdown: string };
export function checkAccessMap(repoRoot?: string): { upToDate: boolean; map: AccessMap; markdown: string; target: string };
