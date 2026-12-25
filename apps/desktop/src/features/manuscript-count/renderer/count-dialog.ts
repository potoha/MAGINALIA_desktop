/** The breakdown: what the footer numbers are made of. It follows the counter while it is open. */
import { formatCount as n, type FileCount, type ManuscriptCountSnapshot, type ProjectCount } from "../shared/snapshot";

export interface CountDialogModel {
  readonly get: () => ManuscriptCountSnapshot;
  readonly onDidChange: (listener: () => void) => () => void;
  readonly countPages: () => void;
  readonly checkQuotes: () => void;
}

export function openCountDialog(doc: Document, model: CountDialogModel): Promise<void> {
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag);
    if (className !== "") made.className = className;
    made.textContent = text;
    return made;
  };
  const button = (label: string, run: () => void): HTMLButtonElement => {
    const made = element("button", "insertion-dialog-button", label);
    made.type = "button";
    made.addEventListener("click", run);
    return made;
  };
  const dialog = element("dialog", "insertion-dialog manuscript-count-dialog");
  dialog.setAttribute("aria-labelledby", "manuscript-count-title");
  const title = element("h2", "insertion-dialog-title", "文字数の内訳");
  title.id = "manuscript-count-title";
  const file = element("section");
  const project = element("section");
  const again = button("ページ数を数える", model.countPages);
  const missing = button("見つからない引用を調べる", () => { dialog.close(); model.checkQuotes(); });
  const close = button("閉じる", () => dialog.close());
  const actions = element("div", "insertion-dialog-actions");
  actions.append(missing, again, close);
  dialog.append(title, file, project,
    element("p", "manuscript-count-note", "数え方: 空白・改行、Markdown の記号、ルビの読み、自分用のコメント（%%）、出典の表記、参考文献の一覧は数えません。"), actions);

  const lines = (heading: string, texts: readonly string[]): HTMLElement[] => [element("h3", "", heading), ...texts.map((text) => element("p", "", text))];
  function fileLines(count: FileCount): string[] {
    const { pages, genko } = count;
    const quotes = count.quoteCount === 0 ? "" : `（${n(count.quoteCount)} か所${count.unresolvedQuotes === 0 ? "" : `。見つからない引用 ${n(count.unresolvedQuotes)} か所`}）`;
    const printed = pages.state === "ready" ? `${n(pages.count ?? 0)} ページ（${pages.settingsLabel}）${pages.stale ? "。原稿か設定を直す前の数です" : ""}`
      : pages.state === "measuring" ? "数えています…"
        : pages.state === "error" ? `数えられませんでした（${pages.message ?? ""}）` : "まだ数えていません";
    return [
      `本文 ${n(count.body)} 字 ／ 引用 ${n(count.quotes)} 字${quotes} ／ 注 ${n(count.notes)} 字`,
      `合計 ${n(count.total)} 字（画面の下には本文＋引用 ${n(count.main)} 字を出しています）`,
      `原稿用紙（400 字詰め） ${n(genko.sheets)} 枚${genko.sheets === 0 ? "" : `（${n(genko.sheets)} 枚目の ${genko.lastLine} 行目まで）`}`,
      `印刷したとき ${printed}`
    ];
  }
  function projectLines(count: ProjectCount): string[] {
    const part = (label: string, type: "body" | "draft" | "other"): string => `${label} ${n(count.byType[type].files)} ファイル ${n(count.byType[type].main)} 字`;
    return [
      [part("本文", "body"), part("下書き", "draft"), part("その他", "other")].join(" ／ "),
      `メモ ${n(count.byType.memo.files)} ファイル（集計に入れていません）`,
      ...(count.partial ? ["一部の引用を数えられませんでした。"] : []),
      "開いていて保存していないファイルは、今の内容で数えています。"
    ];
  }
  function draw(): void {
    const snapshot = model.get();
    file.replaceChildren(...(snapshot.file === null ? [element("p", "", "文書を開くと、ここに文字数が出ます。")] : lines("このファイル", fileLines(snapshot.file))));
    project.replaceChildren(...(snapshot.project === null ? [] : lines(`プロジェクト（メモを除く） ${n(snapshot.project.main)} 字`, projectLines(snapshot.project))));
    project.hidden = snapshot.project === null;
    const pages = snapshot.file?.pages.state;
    again.hidden = pages === undefined;
    again.disabled = pages === "measuring";
    again.textContent = pages === "ready" ? "ページ数を数え直す" : "ページ数を数える";
    missing.hidden = (snapshot.file?.unresolvedQuotes ?? 0) === 0;
  }
  draw();
  const stop = model.onDidChange(draw);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { stop(); dialog.remove(); resolve(); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    close.focus();
  });
}
