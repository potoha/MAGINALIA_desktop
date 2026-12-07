/** CodeMirror editor manifest (0.2.5, #77/#72/#120): settings and commands. Pure data. */
export const CM6_EDITOR_FEATURE_ID = "maginalia.editor.cm6";
export const CM6_EDITOR_SETTINGS_OWNER = "maginalia.editor.cm6";
export const CM6_EDITOR_CATEGORY = "エディタ";

export const CM6_EDITOR_SETTINGS = Object.freeze({
  engine: "maginalia.editor.engine",
  livePreview: "maginalia.editor.live-preview",
  outlineIndent: "maginalia.editor.outline-indent"
} as const);

export const CM6_EDITOR_COMMANDS = Object.freeze([
  {
    id: "maginalia.editor.toggleEngine",
    title: "エディタを切り替え（Monaco／CodeMirror）",
    description: "書く画面のエディタを CodeMirror（既定）と従来の Monaco で切り替えます。文書と選択範囲はそのまま引き継ぎます。",
    keywords: ["editor", "engine", "codemirror", "cm6", "monaco", "エディタ", "切り替え"]
  },
  {
    id: "maginalia.editor.toggleLivePreview",
    title: "ライブプレビューを切り替え（CodeMirror）",
    description: "CodeMirror エディタで、Markdown の記号を隠して見たまま書く表示と、記号をそのまま見せる表示を切り替えます。",
    keywords: ["live preview", "wysiwyg", "raw", "markdown", "ライブプレビュー", "見たまま"]
  },
  {
    id: "maginalia.editor.toggleOutlineIndent",
    title: "見出しに合わせた字下げを切り替え（CodeMirror）",
    description: "見出しの階層に合わせて本文を字下げして表示します。ファイルの中身は変えません。",
    keywords: ["outline", "indent", "heading", "アウトライン", "字下げ", "インデント", "階層"]
  }
] as const);
