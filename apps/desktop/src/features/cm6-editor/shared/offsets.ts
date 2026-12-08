/**
 * Offset mapping between Writing Core (UTF-16 offsets over the file text, with its real line endings and an
 * optional BOM) and CodeMirror (one character per line break, no BOM). Pure; used by the CM6 surface.
 */
export type LineEnding = "\n" | "\r\n" | "\r";

export interface LineStartTable {
  /** CodeMirror position of the start of each line (index 0 = line 1). */
  readonly starts: readonly number[];
}

/** Majority line ending of a text (D-01); LF when the text has none. */
export function detectLineEnding(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\r") {
      if (text[index + 1] === "\n") { crlf += 1; index += 1; } else cr += 1;
    } else if (char === "\n") lf += 1;
  }
  if (crlf > lf && crlf >= cr) return "\r\n";
  if (cr > lf && cr > crlf) return "\r";
  return "\n";
}

/** Text offset → CodeMirror position, given the line starts of the CodeMirror text. */
export function textToPos(offset: number, table: LineStartTable, eolLength: number, bom: boolean): number {
  let value = bom ? Math.max(0, offset - 1) : offset;
  if (eolLength === 1) return value;
  const extra = eolLength - 1;
  // Largest line n (0-based) whose text start (starts[n] + n * extra) <= value.
  let low = 0;
  let high = table.starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (table.starts[mid]! + mid * extra <= value) low = mid; else high = mid - 1;
  }
  value -= low * extra;
  // An offset inside a CRLF pair maps to the end of the line.
  const nextStart = table.starts[low + 1];
  if (nextStart !== undefined && value >= nextStart) value = nextStart - 1;
  return value;
}

/** CodeMirror position → text offset. `line` is the 0-based line index of `pos`. */
export function posToText(pos: number, line: number, eolLength: number, bom: boolean): number {
  return pos + line * (eolLength - 1) + (bom ? 1 : 0);
}
