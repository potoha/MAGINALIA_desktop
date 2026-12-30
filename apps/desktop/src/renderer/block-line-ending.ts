/** The document's line ending (the majority one), so inserted blocks never mix LF into a CRLF file. */
export function documentLineEnding(text: string): "\r\n" | "\n" {
  const crlf = text.match(/\r\n/gu)?.length ?? 0;
  const lf = (text.match(/\n/gu)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/** Blank-line padding around an inserted block, aware of CRLF documents. */
export function blockPadding(before: string, after: string, eol: string): { readonly prefix: string; readonly suffix: string } {
  const prefix = before.length > 0 && !/\r?\n\r?\n$/u.test(before) ? (/\r?\n$/u.test(before) ? eol : eol + eol) : "";
  const suffix = after.length > 0 && !/^\r?\n\r?\n/u.test(after) ? (/^\r?\n/u.test(after) ? eol : eol + eol) : "";
  return { prefix, suffix };
}
