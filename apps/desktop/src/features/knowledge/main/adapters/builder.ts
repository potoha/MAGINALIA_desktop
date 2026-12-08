/** Shared helper for adapters: numbers segments in reading order and keeps ids unique. */
import { UNKNOWN, type Figure, type ImportIssue, type Locator, type Segment, type SegmentKind, type Table, type Unknown } from "../../shared/normalized-document";

export class DocumentBuilder {
  public readonly segments: Segment[] = [];
  public readonly figures: Figure[] = [];
  public readonly tables: Table[] = [];
  public readonly issues: ImportIssue[] = [];
  public readonly assets: { name: string; mediaType: string; bytes: Uint8Array }[] = [];
  private order = 0;

  public locator(page: number | Unknown = UNKNOWN): Locator {
    return { page, order: this.order };
  }

  public segment(kind: SegmentKind, text: string, options: { level?: number; page?: number | Unknown; ref?: string; origin?: "ocr" } = {}): Segment {
    const locator: Locator = { page: options.page ?? UNKNOWN, order: this.order };
    const segment: Segment = {
      id: `s${this.order}`,
      kind,
      level: options.level ?? UNKNOWN,
      text,
      locator,
      ...(options.ref === undefined ? {} : { ref: options.ref }),
      ...(options.origin === undefined ? {} : { origin: options.origin })
    };
    this.order += 1;
    this.segments.push(segment);
    return segment;
  }

  public table(rows: readonly (readonly string[])[], page: number | Unknown = UNKNOWN): Table {
    const id = `t${this.tables.length + 1}`;
    const table: Table = { id, rows: rows.map((row) => [...row]), locator: { page, order: this.order } };
    this.tables.push(table);
    this.segment("table", rows.map((row) => row.join("\t")).join("\n"), { page, ref: id });
    return table;
  }

  public figure(asset: string | Unknown, caption: string | Unknown, page: number | Unknown = UNKNOWN): Figure {
    const id = `f${this.figures.length + 1}`;
    const figure: Figure = { id, asset, caption, locator: { page, order: this.order } };
    this.figures.push(figure);
    this.segment("figure", caption === UNKNOWN ? "" : caption, { page, ref: id });
    return figure;
  }

  public issue(issue: ImportIssue): void {
    this.issues.push(issue);
  }
}

/** Collapse whitespace the way search and excerpts want it. */
export function cleanText(value: string): string {
  return value.replace(/\r\n?/gu, "\n").replace(/[ \t 　]+/gu, (match) => match.includes("　") ? "　" : " ").replace(/ *\n */gu, "\n").trim();
}
