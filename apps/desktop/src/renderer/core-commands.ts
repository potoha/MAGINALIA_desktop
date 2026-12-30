import { IME_COMPOSING_MESSAGE, type WritingController } from "./controller";
import type { ContextKeyService } from "./command-context";
import type { CommandRegistry } from "./command-registry";
import { changedPart, cycleHeading, insertLink, setBlockStyle, toggleInline, toggleLinePrefix } from "./markdown-commands";

export interface CoreCommandActions {
  readonly writing: WritingController;
  readonly setPreviewDirection: (direction: "horizontal" | "vertical") => void;
  readonly refreshReferences: () => void | Promise<void>;
  readonly exportMarkdown: () => void | Promise<void>;
  readonly exportPdf: () => void | Promise<void>;
  readonly exportDocx: () => void | Promise<void>;
  readonly saveDocument: () => void | Promise<void>;
  readonly contextKeys: ContextKeyService;
}

function assertNotComposing(writing: Pick<WritingController, "isComposing">): void {
  if (writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
}

function currentTextEdit(writing: WritingController, transform: (text: string, start: number, end: number) => { readonly text: string; readonly changed: boolean }): void {
  assertNotComposing(writing);
  const document = writing.getDocumentState();
  if (document === null) return;
  const selection = writing.getSelection();
  const result = transform(document.currentText, selection.start, selection.end);
  if (!result.changed) return;
  const target = writing.captureInsertionTarget();
  if (target === null) { writing.replaceText(result.text); return; }
  const edit = changedPart(document.currentText, result.text, selection);
  const applied = writing.applyCommandEdit({ ...target, range: edit.range, replacement: edit.replacement }, edit.selection);
  if (applied.kind !== "applied") throw new Error("文書が変更されたため実行できませんでした。もう一度お試しください。");
}

/** Register Core actions once.  Surfaces use these IDs instead of private handlers. */
export function registerCoreCommands(registry: CommandRegistry, actions: CoreCommandActions): void {
  const register = (id: string, title: string, handler: () => void | Promise<void>, category = "Editor", keywords: readonly string[] = [], when = "editor.hasDocument") => {
    registry.register({ id, title, category, keywords, when }, handler);
  };
  register("maginalia.editor.undo", "Undo", () => { assertNotComposing(actions.writing); actions.writing.undo(); }, "Editor", ["undo"]);
  register("maginalia.editor.redo", "Redo", () => { assertNotComposing(actions.writing); actions.writing.redo(); }, "Editor", ["redo"]);
  register("maginalia.editor.setParagraph", "Set Paragraph", () => currentTextEdit(actions.writing, (text, start, end) => setBlockStyle(text, start, end, 0)), "Editor", ["paragraph", "block"]);
  registry.register({
    id: "maginalia.editor.cycleHeading",
    title: "見出し（押すたびにレベルを下げる）",
    description: "カーソルのある段落を見出し 1 にします。続けて実行すると見出し 2、3 … 6 と下がり、6 の次は本文に戻ります。",
    category: "Editor",
    keywords: ["heading", "level", "cycle", "見出し", "レベル", "本文"],
    when: "editor.hasDocument"
  }, () => {
    assertNotComposing(actions.writing);
    const document = actions.writing.getDocumentState();
    const target = actions.writing.captureInsertionTarget();
    if (document === null || target === null) return;
    const edit = cycleHeading(document.currentText, target.range.start, target.range.end);
    const result = actions.writing.applyCommandEdit({ ...target, range: edit.range, replacement: edit.replacement }, edit.selection);
    if (result.kind !== "applied") throw new Error("見出しにできませんでした。もう一度押してください。");
  });
  for (let level = 1; level <= 6; level += 1) {
    const heading = level;
    register(`maginalia.editor.setHeading${heading}`, `Set Heading ${heading}`, () => currentTextEdit(actions.writing, (text, start, end) => setBlockStyle(text, start, end, heading)), "Editor", [`h${heading}`, "heading", "block"]);
  }
  register("maginalia.editor.toggleBold", "Toggle Bold", () => currentTextEdit(actions.writing, (text, start, end) => toggleInline(text, start, end, "**")), "Editor", ["bold"], "editor.hasSelection");
  register("maginalia.editor.toggleItalic", "Toggle Italic", () => currentTextEdit(actions.writing, (text, start, end) => toggleInline(text, start, end, "*")), "Editor", ["italic"], "editor.hasSelection");
  register("maginalia.editor.toggleInlineCode", "Toggle Inline Code", () => currentTextEdit(actions.writing, (text, start, end) => toggleInline(text, start, end, "`")), "Editor", ["code"], "editor.hasSelection");
  register("maginalia.editor.toggleBulletList", "Toggle Bulleted List", () => currentTextEdit(actions.writing, (text, start, end) => toggleLinePrefix(text, start, end, "- ")), "Editor", ["bullet", "list"]);
  register("maginalia.editor.toggleNumberedList", "Toggle Numbered List", () => currentTextEdit(actions.writing, (text, start, end) => toggleLinePrefix(text, start, end, "1. ")), "Editor", ["number", "list"]);
  register("maginalia.editor.toggleBlockquote", "Toggle Blockquote", () => currentTextEdit(actions.writing, (text, start, end) => toggleLinePrefix(text, start, end, "> ")), "Editor", ["quote", "blockquote"]);
  register("maginalia.editor.insertInternalLink", "Insert Internal Link", () => currentTextEdit(actions.writing, (text, start, end) => insertLink(text, start, end, "internal")), "Editor", ["wiki", "link"]);
  register("maginalia.editor.insertExternalLink", "Insert External Link", () => currentTextEdit(actions.writing, (text, start, end) => insertLink(text, start, end, "external")), "Editor", ["url", "link"]);
  register("maginalia.document.save", "Save Document", actions.saveDocument, "Document", ["save"], "editor.hasDocument");
  register("maginalia.renderer.setHorizontal", "書き出しを横書きに", () => actions.setPreviewDirection("horizontal"), "Renderer", ["horizontal", "orientation", "yokogaki", "横書き"]);
  register("maginalia.renderer.setVertical", "書き出しを縦書きに", () => actions.setPreviewDirection("vertical"), "Renderer", ["vertical", "orientation", "tategaki", "縦書き"]);
  register("maginalia.references.refresh", "Refresh References", actions.refreshReferences, "References", ["bibliography", "quote"], "editor.hasDocument");
  // Export needs both a document and a wired export runtime; surfaces must not
  // offer an export that could only no-op.
  register("maginalia.document.export", "Export Markdown", actions.exportMarkdown, "Document", ["export", "markdown"], "editor.hasDocument && export.available");
  register("maginalia.document.exportPdf", "Export PDF", actions.exportPdf, "Document", ["export", "pdf"], "editor.hasDocument && export.available");
  register("maginalia.document.exportDocx", "Export DOCX", actions.exportDocx, "Document", ["export", "docx", "word"], "editor.hasDocument && export.available");
}
