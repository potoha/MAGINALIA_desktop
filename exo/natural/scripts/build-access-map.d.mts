export const DEFAULT_REPO_ROOT: string;
export const OUTPUT_RELATIVE_PATH: string;

export interface NaturalWay { id: string; where: string; clicks: number }
export interface NaturalAccessMap {
  rows: { id: string; title: string; menu: string; group: string; menuPath: string; menuClicks: number; ways: NaturalWay[] }[];
  classicRows: { id: string; title: string; counterpart: string | null }[];
  internalRows: { id: string; title: string; ways: NaturalWay[] }[];
  patternRows: { pattern: string; place: { menu: string; group: string } }[];
  unreachable: string[];
  undeclared: string[];
}
export function buildAccessMap(repoRoot?: string): NaturalAccessMap;
export function renderAccessMap(map: NaturalAccessMap): string;
export function generate(repoRoot?: string): { map: NaturalAccessMap; markdown: string };
export function checkAccessMap(repoRoot?: string): { upToDate: boolean; map: NaturalAccessMap; markdown: string };
