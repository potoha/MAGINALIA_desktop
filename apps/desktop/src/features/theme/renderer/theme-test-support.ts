/** Tiny fake document for the theme engine tests (node environment, no jsdom). */
export class FakeStyle {
  public textContent = "";
  public parent: FakeHead | null = null;
  public constructor(public id: string, public readonly tagName = "STYLE") {}
  public remove(): void {
    this.parent?.removeChild(this);
  }
  public compareDocumentPosition(other: FakeStyle): number {
    const list = this.parent?.children ?? [];
    return list.indexOf(other) < list.indexOf(this) ? 2 : 4;
  }
}

export class FakeHead {
  public readonly children: FakeStyle[] = [];
  public appendChild(node: FakeStyle): FakeStyle {
    this.removeChild(node);
    node.parent = this;
    this.children.push(node);
    return node;
  }
  public removeChild(node: FakeStyle): void {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    node.parent = null;
  }
}

export function createFakeDocument() {
  const head = new FakeHead();
  const documentElement = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  const doc = {
    head,
    documentElement,
    createElement: (tag: string) => new FakeStyle("", tag.toUpperCase()),
    getElementById: (id: string) => head.children.find((child) => child.id === id) ?? null
  };
  return { doc: doc as unknown as Document, head, root: documentElement };
}

export class MemoryStorage {
  public readonly map = new Map<string, string>();
  public getItem(key: string): string | null { return this.map.get(key) ?? null; }
  public setItem(key: string, value: string): void { this.map.set(key, value); }
  public removeItem(key: string): void { this.map.delete(key); }
}
