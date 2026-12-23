/**
 * Example MOD for the 0.2.17 MOD API (a reference for MOD authors, not a product feature).
 *
 * - A palette command that wraps the selection in 「」 (needs "editor.read" and "editor.write").
 * - An export.quote hook: a quotation whose text starts with 〔例〕 loses the marker and gets 「（見本）」
 *   after its citation. This is the hook a 詩歌 or 孫引き MOD would use.
 * - An export.document hook: every 〔MOD例〕 in the exported text becomes 「（MOD で置き換えました）」.
 * - api.storage counts how many times the command ran.
 */
export function activate(api) {
  api.registerCommand(
    {
      id: "dev.maginalia.example-hooks.wrap-selection",
      title: "選択範囲を「」で囲む（MOD の見本）",
      category: "MOD の見本",
      keywords: ["example", "見本", "かぎかっこ", "囲む"]
    },
    async () => {
      const selection = await api.editor.getSelection();
      if (selection === null) return { kind: "error", message: "文書を開いてから実行してください。" };
      const result = await api.editor.replaceSelection(`「${selection.text}」`);
      const count = Number((await api.storage.get("wrapCount")) ?? 0) + 1;
      await api.storage.set("wrapCount", count);
      await api.ui.notify(`「」で囲みました（${count} 回目）`);
      return result;
    }
  );

  api.registerTransform({ id: "dev.maginalia.example-hooks.quote", stage: "export.quote" }, (input) => ({
    quotes: input.quotes
      .filter((quote) => quote.text.startsWith("〔例〕"))
      .map((quote) => ({ index: quote.index, text: quote.text.slice("〔例〕".length), provenance: `${quote.provenance}（見本）` }))
  }));

  api.registerTransform({ id: "dev.maginalia.example-hooks.document", stage: "export.document" }, (input) => ({
    text: input.text.replaceAll("〔MOD例〕", "（MOD で置き換えました）")
  }));
}
