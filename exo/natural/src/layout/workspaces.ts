/** The person's own named layouts (`workspaces.json`: a list of layout files) and their names. Pure. */
import { BUNDLED_LAYOUTS } from "./bundled";
import { parseLayoutValue } from "./format";
import type { LayoutFile } from "./types";

export const MAX_WORKSPACES = 50;
export const MAX_NAME = 80;

const bundledNames: ReadonlySet<string> = new Set(Object.values(BUNDLED_LAYOUTS).map((layout) => layout.name));
export const isBundledName = (name: string): boolean => bundledNames.has(name);

/** The name as it will be kept, or null when it cannot be one. */
export function cleanName(value: string): string | null {
  const name = value.normalize("NFC").replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  return name.length === 0 || name.length > MAX_NAME ? null : name;
}

/** `null`: not a list at all. `dropped`: some entries could not be used (the caller keeps the old file). */
export function parseWorkspaces(source: string): { readonly layouts: readonly LayoutFile[]; readonly dropped: boolean } | null {
  let value: unknown;
  try { value = JSON.parse(source.replace(/^\uFEFF/u, "")); } catch { return null; }
  if (!Array.isArray(value)) return null;
  let layouts: readonly LayoutFile[] = [];
  for (const entry of value.slice(0, MAX_WORKSPACES)) {
    const parsed = parseLayoutValue(entry);
    if (parsed.kind !== "ok") continue;
    const name = cleanName(parsed.layout.name);
    if (name === null || isBundledName(name) || layouts.some((layout) => layout.name === name)) continue;
    layouts = [...layouts, { ...parsed.layout, name }];
  }
  return { layouts, dropped: layouts.length !== value.length };
}

export const serializeWorkspaces = (layouts: readonly LayoutFile[]): string => `${JSON.stringify(layouts, null, 2)}\n`;

/** `name`, or `name 2`, `name 3`… when it is taken. */
export function freeName(name: string, layouts: readonly LayoutFile[]): string {
  const taken = (value: string): boolean => isBundledName(value) || layouts.some((layout) => layout.name === value);
  if (!taken(name)) return name;
  for (let number = 2; ; number += 1) {
    const suffix = ` ${number}`;
    const next = `${name.slice(0, MAX_NAME - suffix.length)}${suffix}`;
    if (!taken(next)) return next;
  }
}
