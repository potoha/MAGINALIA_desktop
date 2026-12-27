/**
 * What moves together when a part of the manuscript is dragged (2026-12-26). Pure: no DOM, no editor.
 *
 * - a heading with everything under it, its sub-headings included;
 * - a list item with the items indented under it;
 * - a paragraph, quotation, table or code block, with the lines indented under it.
 */
import { isMarkdownFenceClosing, openingMarkdownFence, type MarkdownFence } from "../../../renderer/markdown-fence";
import { headingLines } from "./numbering";

export type UnitKind = "section" | "item" | "block";

export interface OutlineUnit {
  readonly kind: UnitKind;
  /** First line (0-based). */
  readonly start: number;
  /** One past the last line with text; blank lines after it are not part of the unit. */
  readonly end: number;
  /** Heading level of a section; indent width of an item or a block; 0 otherwise. */
  readonly depth: number;
}

const ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])(?:[ \t]|$)/u;
const FOOTNOTE_DEF = /^[ \t]*\[\^[^\]\n]+\]:/u;
const blank = (line: string): boolean => line.trim().length === 0;
const indentOf = (line: string): number => /^[ \t]*/u.exec(line)![0].replace(/\t/gu, "    ").length;

/** True when a line opens a paragraph-level `%%` retreat (no closing `%%` later on the same line). */
function startsRetreatParagraph(line: string): boolean {
  const match = /^[ \t]*%%/u.exec(line);
  if (match === null) return false;
  return !line.slice(match[0].length).includes("%%");
}

/** Tracks unclosed `^[...]` note bracket depth across lines, ignoring escapes and inline code spans. */
function noteBracketDepth(line: string, initialDepth: number): number {
  let depth = initialDepth;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (ch === "\\") { index += 1; continue; }
    if (ch === "`") {
      let run = 1;
      while (line[index + run] === "`") run += 1;
      const close = line.indexOf("`".repeat(run), index + run);
      if (close >= 0) { index = close + run - 1; continue; }
      index += run - 1;
      continue;
    }
    if (ch === "^" && line[index + 1] === "[") {
      depth += 1;
      index += 1;
      continue;
    }
    if (depth > 0) {
      if (ch === "[") depth += 1;
      else if (ch === "]") depth -= 1;
    }
  }
  return depth;
}

/** Every unit of the document, in order of their first line. */
export function outlineUnits(lines: readonly string[]): OutlineUnit[] {
  const units: OutlineUnit[] = [];
  const headings = headingLines(lines);
  const headingAt = new Map(headings.map((heading) => [heading.line, heading.level] as const));
  const trimmedEnd = (start: number, end: number): number => {
    while (end > start + 1 && blank(lines[end - 1]!)) end -= 1;
    return end;
  };
  let index = 0;
  // Front matter is never moved and nothing is moved above it.
  if (lines.length > 0 && lines[0]!.replace(/^\uFEFF/u, "").trimEnd() === "---") {
    const close = lines.findIndex((line, at) => at > 0 && /^(?:---|\.\.\.)[ \t]*$/u.test(line));
    if (close > 0) index = close + 1;
  }
  while (index < lines.length) {
    const line = lines[index]!;
    if (blank(line)) { index += 1; continue; }
    const level = headingAt.get(index);
    if (level !== undefined) {
      const next = headings.find((heading) => heading.line > index && heading.level <= level);
      units.push({ kind: "section", start: index, end: trimmedEnd(index, next?.line ?? lines.length), depth: level });
      index += 1;
      continue;
    }
    if (ITEM.test(line)) {
      const depth = indentOf(line);
      let openNote = noteBracketDepth(line, 0);
      let inOpeningNote = openNote > 0;
      let noteEnd = index + 1;
      let end = index + 1;
      while (end < lines.length) {
        const current = lines[end]!;
        if (blank(current)) {
          if (end + 1 < lines.length && !blank(lines[end + 1]!) && indentOf(lines[end + 1]!) > depth) {
            openNote = 0;
            inOpeningNote = false;
            end += 1;
            continue;
          }
          break;
        }
        if (openNote > 0) {
          openNote = noteBracketDepth(current, openNote);
          end += 1;
          if (inOpeningNote) {
            noteEnd = end;
            if (openNote === 0) inOpeningNote = false;
          }
          continue;
        }
        if (indentOf(current) > depth) {
          openNote = noteBracketDepth(current, 0);
          end += 1;
          continue;
        }
        break;
      }
      units.push({ kind: "item", start: index, end: trimmedEnd(index, end), depth });
      index = noteEnd;
      continue;
    }
    // A paragraph-like block: up to a blank line, a heading or a list item. Fences, retreat paragraphs, footnote defs and open notes stay whole.
    let end = index;
    let fence: MarkdownFence | null = openingMarkdownFence(line.replace(/^\uFEFF/u, ""));
    if (fence !== null) {
      end += 1;
      while (end < lines.length && !isMarkdownFenceClosing(lines[end]!.replace(/\r$/u, ""), fence)) end += 1;
      end = Math.min(lines.length, end + 1);
      fence = null;
    } else if (startsRetreatParagraph(line)) {
      end += 1;
      while (end < lines.length && !blank(lines[end]!)) end += 1;
    } else if (FOOTNOTE_DEF.test(line)) {
      const baseIndent = indentOf(line);
      end += 1;
      while (end < lines.length) {
        const current = lines[end]!;
        if (blank(current)) {
          if (end + 1 < lines.length && !blank(lines[end + 1]!) && indentOf(lines[end + 1]!) > baseIndent) {
            end += 1;
            continue;
          }
          break;
        }
        if (indentOf(current) <= baseIndent) break;
        end += 1;
      }
      end = trimmedEnd(index, end);
    } else {
      let openNote = noteBracketDepth(line, 0);
      end += 1;
      while (end < lines.length && !blank(lines[end]!)) {
        const current = lines[end]!;
        if (openNote === 0 && (headingAt.has(end) || ITEM.test(current) || openingMarkdownFence(current) !== null)) break;
        openNote = noteBracketDepth(current, openNote);
        end += 1;
      }
    }
    units.push({ kind: "block", start: index, end, depth: indentOf(line) });
    index = end;
  }
  return units;
}

/** The unit that starts on `line`, or else the smallest one that holds it. */
export function unitAt(units: readonly OutlineUnit[], line: number): OutlineUnit | null {
  let best: OutlineUnit | null = null;
  for (const unit of units) {
    if (unit.start === line) return unit;
    if (unit.start < line && line < unit.end && (best === null || unit.end - unit.start <= best.end - best.start)) best = unit;
  }
  return best;
}

/** A place a unit can be put: in front of `line` (lines.length: at the end). */
export interface DropPlace {
  readonly line: number;
  /** Just behind the unit that ends at `line`, rather than in front of what starts there. */
  readonly behind?: boolean;
  /** The indent the moved item takes, to stand beside the item it is put next to. */
  readonly indent: number | null;
}

export function dropPlaces(lines: readonly string[], units: readonly OutlineUnit[], moved: OutlineUnit): DropPlace[] {
  const places: DropPlace[] = [];
  const inside = (line: number): boolean => line > moved.start && line < moved.end;
  for (const unit of units) {
    if (inside(unit.start) || unit.start === moved.start) continue;
    // A section goes between sections only; an item or a block goes in front of anything.
    if (moved.kind === "section" && unit.kind !== "section") continue;
    places.push({ line: unit.start, indent: moved.kind === "item" && unit.kind === "item" ? unit.depth : null });
    // Behind a list item too: after the last one of a list there is nothing to drop in front of.
    if (moved.kind === "item" && unit.kind === "item" && !(unit.end > moved.start && unit.end <= moved.end)) places.push({ line: unit.end, behind: true, indent: unit.depth });
  }
  const last = [...units].reverse().find((unit) => unit.start < moved.start || unit.start >= moved.end);
  if (last !== undefined) places.push({ line: lines.length, indent: moved.kind === "item" && last.kind === "item" ? last.depth : null });
  return places;
}

function reindent(line: string, delta: number): string {
  if (blank(line) || delta === 0) return line;
  const width = Math.max(0, indentOf(line) + delta);
  return `${" ".repeat(width)}${line.replace(/^[ \t]*/u, "")}`;
}

export interface MoveResult {
  readonly lines: readonly string[];
  /** Where the moved unit now starts and ends. */
  readonly start: number;
  readonly end: number;
}

/** The document with the unit taken out and put in front of `place.line`; null when nothing would change. */
export function moveUnit(lines: readonly string[], moved: OutlineUnit, place: DropPlace): MoveResult | null {
  if (place.line > moved.start && place.line < moved.end) return null;
  const delta = moved.kind === "item" && place.indent !== null ? place.indent - moved.depth : 0;
  let fence: MarkdownFence | null = null;
  let fenceIndent = 0;
  const chunk = lines.slice(moved.start, moved.end).map((line) => {
    if (delta === 0) return line;
    const raw = line.replace(/\r$/u, "");
    const trimmedLead = raw.replace(/^[ \t]+/u, "");
    if (fence !== null) {
      if (indentOf(raw) <= fenceIndent + 3 && isMarkdownFenceClosing(trimmedLead, fence)) {
        fence = null;
        return reindent(line, delta);
      }
      return line;
    }
    const opened = openingMarkdownFence(trimmedLead);
    if (opened !== null) {
      fence = opened;
      fenceIndent = indentOf(raw);
      return reindent(line, delta);
    }
    return reindent(line, delta);
  });
  let after = moved.end;
  while (after < lines.length && blank(lines[after]!)) after += 1;
  const target = place.line >= moved.end && place.line < after ? after : place.line;
  if ((target === moved.start || target === after) && delta === 0) return null;
  const endsWithNewline = lines.length > 1 && lines.at(-1) === "";
  const rest = [...lines.slice(0, moved.start), ...lines.slice(after)];
  // The unit's own gap goes with it: what stood before it now meets what stood behind.
  let at = target >= after ? target - (after - moved.start) : target;
  if (endsWithNewline && rest.at(-1) !== "") rest.push("");
  const limit = endsWithNewline ? rest.length - 1 : rest.length;
  at = Math.min(at, limit);
  const before = rest.slice(0, at);
  const behind = rest.slice(at);
  // List items stay close together; everything else is set apart by one blank line.
  const tight = (line: string | undefined): boolean => moved.kind === "item" && line !== undefined && ITEM.test(line);
  while (before.length > 0 && blank(before.at(-1)!)) before.pop();
  const lead = before.length === 0 || tight(before.at(-1)) ? [] : [""];
  while (behind.length > 1 && blank(behind[0]!)) behind.shift();
  const atEnd = behind.every(blank);
  const tail = atEnd ? (endsWithNewline ? [""] : []) : tight(behind[0]) ? [] : [""];
  const result = [...before, ...lead, ...chunk, ...tail, ...(atEnd ? [] : behind)];
  const start = before.length + lead.length;
  return { lines: result, start, end: start + chunk.length };
}

/** The unit moved past its neighbour of the same kind (-1 up, +1 down); null when there is none. */
export function moveUnitBy(lines: readonly string[], units: readonly OutlineUnit[], moved: OutlineUnit, step: -1 | 1): MoveResult | null {
  // The neighbours: units of the same kind and depth, with nothing higher in the outline between them.
  const peers = units.filter((unit) => unit.kind === moved.kind && unit.depth === moved.depth);
  const next = step < 0
    ? [...peers].reverse().find((unit) => unit.end <= moved.start)
    : peers.find((unit) => unit.start >= moved.end);
  if (next === undefined) return null;
  const [from, to] = step < 0 ? [next.start, moved.start] : [moved.start, next.start];
  if (units.some((unit) => unit.kind === "section" && unit.start > from && unit.start < to && (moved.kind !== "section" || unit.depth < moved.depth))) return null;
  if (moved.kind === "item" && units.some((unit) => unit.kind === "item" && unit.depth < moved.depth && unit.start > from && unit.start < to)) return null;
  let line = next.start;
  if (step > 0) {
    line = next.end;
    while (line < lines.length && blank(lines[line]!)) line += 1;
  }
  return moveUnit(lines, moved, { line, indent: null });
}
