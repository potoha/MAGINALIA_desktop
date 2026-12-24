/**
 * Japanese words for the commands core still names in English, and for the save state. The exos' menus,
 * lists of functions and buttons use them; the palette keeps core's names. A line can go when core's title is Japanese.
 */
const TITLES: Readonly<Record<string, string>> = {
  "maginalia.document.save": "保存",
  "maginalia.document.export": "Markdown に書き出す",
  "maginalia.document.exportDocx": "Word（DOCX）に書き出す",
  "maginalia.document.exportPdf": "PDF に書き出す",
  "maginalia.workbench.showQuickOpen": "名前で文書を開く…",
  "maginalia.workbench.showCommandPalette": "コマンドを検索…",
  "maginalia.project.open": "Project を開く…",
  "maginalia.project.openFile": "Project の文書を開く…",
  "maginalia.workdesk.open": "Research Table を開く…",
  "maginalia.workdesk.create": "新しい Research Table…",
  "maginalia.workdesk.createProject": "新しい Project…",
  "maginalia.workdesk.registerProject": "今ある Project を加える…",
  "maginalia.workdesk.openProject": "Project の一覧を見る",
  "maginalia.workdesk.copyToProject": "この文書を Project へコピー…",
  "maginalia.workdesk.newMemo": "Research Table に新しいメモ…",
  "maginalia.workdesk.newDraft": "Research Table に新しい下書き…",
  "maginalia.workdesk.newOther": "Research Table に新しいその他の文書…",
  "maginalia.repository.open": "保管場所を開く…",
  "maginalia.repository.create": "保管場所を作る…",
  "maginalia.repository.activate": "開いた保管場所を使う",
  "maginalia.repository.history.record": "今の状態を版として残す",
  "maginalia.repository.history.openCopy": "選んだ版の写しを開く",
  "maginalia.repository.history.refresh": "版の一覧を読み直す",
  "maginalia.shelf.refresh": "本棚を更新",
  "maginalia.mods.openFolder": "MOD のフォルダーを開く",
  "maginalia.mods.reload": "MOD を読み込み直す",
  "maginalia.editor.undo": "取り消し",
  "maginalia.editor.redo": "やり直し",
  "maginalia.editor.setParagraph": "本文にする",
  "maginalia.editor.setHeading1": "見出し 1 にする",
  "maginalia.editor.setHeading2": "見出し 2 にする",
  "maginalia.editor.setHeading3": "見出し 3 にする",
  "maginalia.editor.setHeading4": "見出し 4 にする",
  "maginalia.editor.setHeading5": "見出し 5 にする",
  "maginalia.editor.setHeading6": "見出し 6 にする",
  "maginalia.editor.cycleHeading": "見出し（押すたびにレベルを下げる）",
  "maginalia.editor.toggleBold": "太字",
  "maginalia.editor.toggleItalic": "斜体",
  "maginalia.editor.toggleInlineCode": "コード",
  "maginalia.editor.toggleBlockquote": "字下げ（引用の段落）",
  "maginalia.editor.toggleBulletList": "箇条書き",
  "maginalia.editor.toggleNumberedList": "番号付きの箇条書き",
  "maginalia.editor.importImage": "画像を入れる…",
  "maginalia.editor.insertTable": "表を入れる",
  "maginalia.editor.insertExternalLink": "外部へのリンクを入れる",
  "maginalia.editor.insertInternalLink": "文書へのリンクを入れる",
  "maginalia.table.addRowAbove": "上に行を足す",
  "maginalia.table.addRowBelow": "下に行を足す",
  "maginalia.table.addColumnBefore": "左に列を足す",
  "maginalia.table.addColumnAfter": "右に列を足す",
  "maginalia.table.deleteRow": "行を消す",
  "maginalia.table.deleteColumn": "列を消す",
  "maginalia.link.openExternalAtCursor": "カーソルの所の外部リンクを開く",
  "maginalia.link.openInternalAtCursor": "カーソルの所の文書リンクを開く",
  "maginalia.syncedBlock.insertDocument": "文書を同期ブロックとして挿入",
  "maginalia.syncedBlock.openSource": "同期ブロックの元の文書を開く",
  "maginalia.references.refresh": "注と引用を読み直す"
};

export const wordsForCommand = (id: string, title: string): string => TITLES[id] ?? title;
export const NAMED_COMMANDS: readonly string[] = Object.keys(TITLES);

const SAVE_STATES: Readonly<Record<string, string>> = {
  "Saved": "保存しました", "Modified": "まだ保存していません", "Saving…": "保存しています…", "Saving soon…": "まもなく保存します", "No document open": "文書を開いていません"
};
/** Only the plain states: anything else (an error above all) is shown as core says it. */
export const wordsForSaveState = (text: string): string => SAVE_STATES[text.trim()] ?? text;
