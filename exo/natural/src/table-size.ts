/** What the table window accepts. Pure. */
export const GRID_SIZE = 8;
export const MAX_COLUMNS = 20;
export const MAX_ROWS = 100;

export type TableSize = { readonly columns: number; readonly rows: number };

/** The size typed into the two fields, or why it cannot be used. Full-width digits are what a Japanese IME types. */
export function readTableSize(columns: string, rows: string): TableSize | string {
  const number = (text: string): number => { const plain = text.normalize("NFKC").trim(); return /^\d{1,4}$/u.test(plain) ? Number(plain) : Number.NaN; };
  const size = { columns: number(columns), rows: number(rows) };
  if (Number.isNaN(size.columns) || Number.isNaN(size.rows)) return "列と行の数を、数字で入れてください。";
  if (size.columns < 1 || size.columns > MAX_COLUMNS) return `列は 1〜${MAX_COLUMNS} にしてください。`;
  if (size.rows < 2 || size.rows > MAX_ROWS) return `行は、見出しの行を入れて 2〜${MAX_ROWS} にしてください。`;
  return size;
}

/** The square an arrow key goes to; null for any other key. The first row is the heading, so there are at least two. */
export function moveOnGrid(size: TableSize, key: string): TableSize | null {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (step === undefined) return null;
  const within = (value: number, low: number): number => Math.max(low, Math.min(GRID_SIZE, value));
  return { columns: within(size.columns + step[0]!, 1), rows: within(size.rows + step[1]!, 2) };
}
