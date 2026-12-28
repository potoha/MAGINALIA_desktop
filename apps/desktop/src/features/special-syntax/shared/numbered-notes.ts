/**
 * Numbered notes (#174): `[^id]` in the text and `[^id]: body` elsewhere, next to the inline `^[body]` of #120.
 * Pure functions over the Markdown text. Both kinds are the same notes to a reader, so they share one running
 * number, and the PDF / DOCX exports turn a numbered note into the inline form. Markdown exports keep it as written.
 */
import { parseSpecialSyntax, type SpecialSyntaxSpan } from "./special-syntax";

export interface NoteReference { readonly id: string; readonly from: number; readonly to: number }
export interface NoteDefinition {
  readonly id: string;
  /** The label `[^id]:` without the space after it. */
  readonly from: number;
  readonly labelTo: number;
  /** End of the last body line, before its line break. */
  readonly to: number;
  /** The body on one line; empty while nobody has written it. */
  readonly body: string;
}
export interface NumberedNotes {
  readonly references: readonly NoteReference[];
  /** The first definition of an id wins, as in Pandoc. */
  readonly definitions: ReadonlyMap<string, NoteDefinition>;
}
export interface NoteEdit {
  readonly range: { readonly start: number; readonly end: number };
  readonly replacement: string;
}

const HEADING = /^ {0,3}#{1,6}(?:[ \t]|\r?$)/gmu;

/** Same-length text with front matter, code and HTML comments blanked, so offsets stay valid. */
function maskOpaque(text: string): string {
  const blank = (match: string): string => match.replace(/[^\r\n]/gu, (char) => " ".repeat(char.length));
  return text
    .replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/u, blank)
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gmu, blank)
    .replace(/<!--[\s\S]*?-->/gu, blank)
    .replace(/`[^`\n]+`/gu, blank);
}

/** Join wrapped lines: no space between Japanese characters, one space next to a Latin word. */
function joinLines(lines: readonly string[]): string {
  return lines.map((line) => line.trim()).filter((line) => line.length > 0)
    .reduce((joined, line) => joined.length === 0 ? line : `${joined}${/[\x21-\x7e]$/u.test(joined) || /^[\x21-\x7e]/u.test(line) ? " " : ""}${line}`, "");
}

function parseMasked(text: string, masked: string): NumberedNotes {
  const definitions = new Map<string, NoteDefinition>();
  const ranges: { from: number; to: number }[] = [];
  for (const match of masked.matchAll(/^ {0,3}(\[\^([^\]\s]+)\]:)[^\r\n]*/gmu)) {
    const from = match.index + match[0].indexOf("[");
    const labelTo = from + match[1]!.length;
    let to = match.index + match[0].length;
    // Following lines belong to the body until a blank line, another definition or a heading; after a blank line only indented ones do.
    let blankBefore = false;
    let next = to;
    while (next < text.length) {
      const line = /^(\r\n|\r|\n)([^\r\n]*)/u.exec(masked.slice(next, next + 100_000));
      if (line === null) break;
      const value = line[2]!;
      if (value.trim().length === 0 && text.slice(next, next + line[0].length).trim().length === 0) blankBefore = true;
      else if (blankBefore ? !/^(?: {4}|\t)/u.test(value) : /^ {0,3}(?:\[\^[^\]\s]+\]:|#{1,6}(?:[ \t]|$))/u.test(value)) break;
      else { blankBefore = false; to = next + line[0].length; }
      next += line[0].length;
    }
    ranges.push({ from, to });
    const id = match[2]!;
    if (!definitions.has(id)) definitions.set(id, { id, from, labelTo, to, body: joinLines(text.slice(labelTo, to).split(/\r\n|\r|\n/u)) });
  }
  const references: NoteReference[] = [];
  for (const match of masked.matchAll(/\[\^([^\]\s]+)\]/gu)) {
    const from = match.index;
    if (masked[from - 1] === "\\" || ranges.some((range) => from >= range.from && from < range.to)) continue;
    references.push({ id: match[1]!, from, to: from + match[0].length });
  }
  return { references, definitions };
}

export function parseNumberedNotes(text: string): NumberedNotes {
  return text.includes("[^") ? parseMasked(text, maskOpaque(text)) : { references: [], definitions: new Map() };
}

export interface NoteNumbers extends NumberedNotes {
  /** Start offset of a `^[…]` note or a `[^id]` reference → its number. */
  readonly numbers: ReadonlyMap<number, number>;
}

/**
 * The numbers readers will see: document order over both kinds. Retreated text and notes without a body are not counted.
 * As printed, 頭注 (`^["…]`), 脚注 (`^[_…]`) and the notes of the 注 section each count from 1 (SYN-12, NTF). Not
 * `collected`: the other notes are 脚注 too, and share their count.
 */
export function numberNotes(text: string, spans: readonly SpecialSyntaxSpan[] = parseSpecialSyntax(text), collected = true): NoteNumbers {
  const notes = parseNumberedNotes(text);
  const retreats = spans.filter((span) => span.kind === "retreat-paragraph" || span.kind === "retreat-inline");
  const skipped = [...retreats, ...notes.definitions.values()];
  const placements = new Map(spans.flatMap((span) => (span.kind === "note" ? [[span.from, span.placement] as const] : [])));
  const starts = [
    ...spans.filter((span) => span.kind === "note").map((span) => span.from),
    ...notes.references.filter((reference) => (notes.definitions.get(reference.id)?.body ?? "").length > 0).map((reference) => reference.from)
  ].filter((from) => !skipped.some((range) => from >= range.from && from < range.to)).sort((left, right) => left - right);
  const counts = { default: 0, head: 0, foot: 0 };
  return { ...notes, numbers: new Map(starts.map((from) => {
    const placement = placements.get(from) ?? "default";
    return [from, counts[placement === "default" && !collected ? "foot" : placement] += 1];
  })) };
}

function balancedBrackets(body: string): boolean {
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === "\\") index += 1;
    else if (body[index] === "[") depth += 1;
    else if (body[index] === "]" && (depth -= 1) < 0) return false;
  }
  return depth === 0;
}

/**
 * PDF, preview and DOCX: every `[^id]` with a body becomes `^[body]` where it stands, so quotations in the note are
 * resolved in reading order, and the used definitions disappear. A note without a body stays visible as written.
 */
export function inlineNumberedNotes(text: string): string {
  const { references, definitions } = parseNumberedNotes(text);
  const edits: { from: number; to: number; insert: string }[] = [];
  const used = new Set<string>();
  const kept = new Set<string>();
  for (const reference of references) {
    const body = definitions.get(reference.id)?.body ?? "";
    const lineStart = Math.max(text.lastIndexOf("\n", reference.from - 1), text.lastIndexOf("\r", reference.from - 1)) + 1;
    const inTable = text.slice(lineStart, reference.from).trimStart().startsWith("|");
    if (body.length === 0 || !balancedBrackets(body) || (inTable && body.includes("|"))) { kept.add(reference.id); continue; }
    used.add(reference.id);
    // A leading `"` or `_` would mean a head or foot note; doubled it is an ordinary character.
    edits.push({ from: reference.from, to: reference.to, insert: `^[${/^["_]/u.test(body) ? body[0]! : ""}${body}]` });
  }
  for (const id of used) {
    if (kept.has(id)) continue;
    const definition = definitions.get(id)!;
    const trailing = /^(?:\r\n|\r|\n)(?:[ \t]*(?:\r\n|\r|\n))?/u.exec(text.slice(definition.to))?.[0] ?? "";
    edits.push({ from: definition.from, to: definition.to + trailing.length, insert: "" });
  }
  let output = "";
  let cursor = 0;
  for (const edit of edits.sort((left, right) => left.from - right.from)) {
    output += text.slice(cursor, edit.from) + edit.insert;
    cursor = edit.to;
  }
  return output + text.slice(cursor);
}

/** An empty `[^id]: ` just before the first heading after `after` (or at the end of the document). */
function definitionEdit(text: string, masked: string, after: number, id: string): NoteEdit & { readonly cursor: number } {
  const eol = /\r\n/u.test(text) ? "\r\n" : "\n";
  let lineEnd = after;
  while (lineEnd < text.length && text[lineEnd] !== "\n" && text[lineEnd] !== "\r") lineEnd += 1;
  HEADING.lastIndex = lineEnd;
  const heading = HEADING.exec(masked)?.index ?? text.length;
  const start = Math.max(after, text.slice(0, heading).replace(/(?:(?:\r\n|\r|\n)[ \t]*)+$/u, "").length);
  const lastLine = text.slice(0, start).split(/\r\n|\r|\n/u).at(-1)!;
  // Definitions stand together; anything else keeps a blank line above.
  const lead = /^ {0,3}\[\^[^\]\s]+\]:/u.test(lastLine) ? eol : eol + eol;
  const label = `[^${id}]: `;
  return {
    range: { start, end: heading },
    replacement: `${lead}${label}${eol}${heading < text.length ? eol : ""}`,
    cursor: start + lead.length + label.length
  };
}

/** The command: `[^N]` after the selection and its empty body before the next heading, with the caret in the body. One edit. */
export function planNumberedNote(text: string, selection: { readonly start: number; readonly end: number }): (NoteEdit & { readonly selection: { readonly start: number; readonly end: number } }) | null {
  const at = Math.max(selection.start, selection.end);
  const masked = maskOpaque(text);
  const { references, definitions } = parseMasked(text, masked);
  const ids = new Set([...definitions.keys(), ...references.map((reference) => reference.id)]);
  let number = 1;
  for (const id of ids) if (/^\d{1,9}$/u.test(id)) number = Math.max(number, Number(id) + 1);
  const reference = `[^${number}]`;
  const next = text.slice(0, at) + reference + text.slice(at);
  // Reading it back refuses code, comments, front matter and the inside of another note's body.
  const nextMasked = maskOpaque(next);
  if (!parseMasked(next, nextMasked).references.some((item) => item.from === at && item.id === String(number))) return null;
  const definition = definitionEdit(next, nextMasked, at + reference.length, String(number));
  return {
    range: { start: at, end: definition.range.end - reference.length },
    replacement: next.slice(at, definition.range.start) + definition.replacement,
    selection: { start: definition.cursor, end: definition.cursor }
  };
}

/** A person has just typed the `]` of `[^id]`: the empty body to add, or null when the label has one or is itself a definition. */
export function planTypedNoteBody(text: string, caret: number): NoteEdit | null {
  const typed = /\[\^([^\]\s]+)\]$/u.exec(text.slice(Math.max(0, caret - 200), caret));
  if (typed === null) return null;
  const from = caret - typed[0].length;
  const lineStart = Math.max(text.lastIndexOf("\n", from - 1), text.lastIndexOf("\r", from - 1)) + 1;
  // At the head of a line a `:` may follow: the writer is typing the body's own label.
  if (text.slice(lineStart, from).trim().length === 0) return null;
  const masked = maskOpaque(text);
  const { references, definitions } = parseMasked(text, masked);
  if (definitions.has(typed[1]!) || !references.some((reference) => reference.from === from)) return null;
  return definitionEdit(text, masked, caret, typed[1]!);
}
