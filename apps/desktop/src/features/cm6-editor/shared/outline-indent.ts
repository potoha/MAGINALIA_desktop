/**
 * Outline indent (0.2.5): body text is indented by the depth of the heading it belongs to, like Python blocks
 * or the numbered sections of a mathematics paper. Display only; the Markdown is never changed.
 *
 * A heading of level n sits at depth n - 1; the lines under it sit at depth n. Lines before the first heading,
 * front matter and the lines of a fenced code block follow the same rule as ordinary body lines.
 */
export function outlineDepths(lines: readonly string[]): number[] {
  const depths: number[] = [];
  let current = 0;
  let fence: string | null = null;
  let frontMatter = lines.length > 0 && lines[0]!.replace(/^﻿/u, "") === "---";
  lines.forEach((line, index) => {
    if (frontMatter) {
      depths.push(0);
      if (index > 0 && (line === "---" || line === "...")) frontMatter = false;
      return;
    }
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/u.exec(line);
    if (fence !== null) {
      depths.push(current);
      if (fenceMatch !== null && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length && line.trim() === fenceMatch[1]) fence = null;
      return;
    }
    if (fenceMatch !== null) {
      fence = fenceMatch[1]!;
      depths.push(current);
      return;
    }
    const heading = /^ {0,3}(#{1,6})(?:[ \t]|$)/u.exec(line);
    if (heading !== null) {
      const level = heading[1]!.length;
      depths.push(level - 1);
      current = level;
      return;
    }
    depths.push(current);
  });
  return depths;
}
