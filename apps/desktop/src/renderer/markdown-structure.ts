import { isMarkdownFenceClosing, openingMarkdownFence, parseMarkdownHeading, type MarkdownFence } from "./markdown-fence";

export interface MarkdownListItem {
  readonly ordered: boolean;
  readonly contentStart: number;
  readonly content: string;
}

/** Renderer-authoring structural predicates shared by export projections. */
export function parseMarkdownListItem(line: string): MarkdownListItem | null {
  const match = /^(?:([-*+])\s+|(\d+)\.\s+)(.+)$/u.exec(line);
  return match === null
    ? null
    : {
      ordered: match[2] !== undefined,
      contentStart: match[0].length - match[3]!.length,
      content: match[3]!
    };
}

/** A list item that is a check box: `[ ] 買う`, `[x] 済んだ` (the content after the list mark). */
export function parseTaskItem(content: string): { readonly checked: boolean; readonly content: string } | null {
  const match = /^\[([ xX])\]\s+(.+)$/u.exec(content);
  return match === null ? null : { checked: match[1] !== " ", content: match[2]! };
}

/** `---`, `***` or `___` alone on a line. Under a line of text it is not a rule. */
export function isMarkdownRule(line: string): boolean {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u.test(line);
}

export function isMarkdownBlockquoteLine(line: string): boolean {
  return line.startsWith(">");
}

export { parseMarkdownHeading };

/**
 * A quotation's lines without their `>`, cut where inline syntax cannot pair across: at each empty quoted line outside
 * a fenced block. Every export reads inline code this way; joining the parts with "\n" gives the whole text back.
 */
export function quoteParagraphs(lines: readonly string[]): readonly string[] {
  const parts: string[][] = [];
  let fence: MarkdownFence | null = null;
  let open = false;
  for (const line of lines.map((quoted) => quoted.replace(/^>\s?/u, ""))) {
    const blank = fence === null && /^[\s>]*$/u.test(line);
    if (blank || !open) parts.push([line]);
    else parts.at(-1)!.push(line);
    open = !blank;
    if (fence !== null) {
      if (isMarkdownFenceClosing(line, fence)) fence = null;
    } else fence = openingMarkdownFence(line);
  }
  return parts.map((part) => part.join("\n"));
}
