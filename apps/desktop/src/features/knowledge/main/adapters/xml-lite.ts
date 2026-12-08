/**
 * A small, strict-enough XML reader for Office Open XML parts (DOCX). No external entities, no DTD processing:
 * a DOCTYPE is refused, so entity expansion attacks cannot happen. Produces a plain element tree.
 */
export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly (XmlElement | string)[];
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/gu, (whole, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return ENTITIES[body] ?? whole;
  });
}

export class XmlParseError extends Error {}

export function parseXml(text: string): XmlElement {
  const source = text.replace(/^﻿/u, "");
  if (/<!DOCTYPE/iu.test(source)) throw new XmlParseError("DOCTYPE is not allowed.");
  const root: { name: string; attributes: Record<string, string>; children: (XmlElement | string)[] } = { name: "#document", attributes: {}, children: [] };
  const stack = [root];
  let index = 0;
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/gyu;
  const attribute = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  while (index < source.length) {
    const next = source.indexOf("<", index);
    if (next === -1) {
      const tail = source.slice(index);
      if (tail.trim().length > 0) stack.at(-1)!.children.push(decodeEntities(tail));
      break;
    }
    if (next > index) stack.at(-1)!.children.push(decodeEntities(source.slice(index, next)));
    if (source.startsWith("<?", next)) {
      const end = source.indexOf("?>", next);
      if (end === -1) throw new XmlParseError("Unclosed processing instruction.");
      index = end + 2;
      continue;
    }
    if (source.startsWith("<!--", next)) {
      const end = source.indexOf("-->", next);
      if (end === -1) throw new XmlParseError("Unclosed comment.");
      index = end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", next)) {
      const end = source.indexOf("]]>", next);
      if (end === -1) throw new XmlParseError("Unclosed CDATA.");
      stack.at(-1)!.children.push(source.slice(next + 9, end));
      index = end + 3;
      continue;
    }
    tag.lastIndex = next;
    const match = tag.exec(source);
    if (match === null) throw new XmlParseError(`Malformed tag at ${next}.`);
    const [, closing, name, rawAttributes, selfClosing] = match;
    if (closing === "/") {
      const open = stack.pop();
      if (open === undefined || open === root || open.name !== name) throw new XmlParseError(`Unexpected closing tag ${name}.`);
    } else {
      const attributes: Record<string, string> = {};
      for (const pair of rawAttributes!.matchAll(attribute)) attributes[pair[1]!] = decodeEntities(pair[2] ?? pair[3] ?? "");
      const element = { name: name!, attributes, children: [] as (XmlElement | string)[] };
      stack.at(-1)!.children.push(element);
      if (selfClosing !== "/") stack.push(element);
    }
    index = tag.lastIndex;
  }
  if (stack.length !== 1) throw new XmlParseError("Unclosed element.");
  const top = root.children.find((child): child is XmlElement => typeof child !== "string");
  if (top === undefined) throw new XmlParseError("No root element.");
  return top;
}

export function childElements(element: XmlElement, name?: string): XmlElement[] {
  return element.children.filter((child): child is XmlElement => typeof child !== "string" && (name === undefined || child.name === name));
}

export function firstDescendant(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of element.children) {
    if (typeof child === "string") continue;
    if (child.name === name) return child;
    const found = firstDescendant(child, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function descendants(element: XmlElement, name: string, into: XmlElement[] = []): XmlElement[] {
  for (const child of element.children) {
    if (typeof child === "string") continue;
    if (child.name === name) into.push(child);
    descendants(child, name, into);
  }
  return into;
}
