/** The script of チュートリアル（基礎）: from a new Project to a PDF. Words and commands only; the engine does the rest. */
import type { TutorialScript, TutorialSnapshot, TutorialTools } from "./engine";

export const PRACTICE_PROJECT = "はじめてのレポート";
export const PRACTICE_MANUSCRIPT = "さいわいについて";
export const PRACTICE_QUERY = "さいわい";
export const PRACTICE_HEADING = "さいわいとは何か";
const QUOTE_REF = "<!-- maginalia:quote-ref ";

/** Heading levels by line, outside fenced code. */
export function headingLevels(text: string): readonly { readonly level: number; readonly title: string }[] {
  const found: { level: number; title: string }[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/u)) {
    if (/^\s{0,3}(?:```|~~~)/u.test(line)) { fenced = !fenced; continue; }
    const match = fenced ? null : /^ {0,3}(#{1,6})\s+(.*\S)/u.exec(line);
    if (match !== null) found.push({ level: match[1]!.length, title: match[2]! });
  }
  return found;
}

/** What the buttons are called on each screen. */
const NAMES = {
  natural: { newProject: "新しい Project…", newBody: "新しい本文…", shelf: "「本棚」の検索欄", insert: "選んだ引用を挿入", heading: "H（見出し）", print: "印刷ビューで見る", pdf: "PDF に書き出す…" },
  classic: { newProject: "New Project", newBody: "+ New」から「body", shelf: "右の「Shelf」の検索欄", insert: "Insert", heading: "見出し", print: "印刷ビュー", pdf: "Export PDF" },
  simple: { newProject: "新しい Project…", newBody: "新しい本文…", shelf: "「引用を入れる」の検索欄", insert: "この引用を原稿に入れる", heading: "見出しにする", print: "仕上がりを見る", pdf: "PDF にする" }
} as const;
const names = (now: TutorialSnapshot) => NAMES[now.screen === "rescue" ? "classic" : now.screen];

const count = (text: string, part: string): number => text.split(part).length - 1;
const practiceLevel = (now: TutorialSnapshot): number => headingLevels(now.text).find((heading) => heading.title.startsWith(PRACTICE_HEADING))?.level ?? 0;
const levelSum = (now: TutorialSnapshot): number => headingLevels(now.text).reduce((sum, heading) => sum + heading.level, 0);

/** The start of the practice line (with its marks), or -1. */
export function practiceLine(text: string): number {
  return new RegExp(`^(?:#{1,6} +)?${PRACTICE_HEADING}`, "mu").exec(text)?.index ?? -1;
}

/** Where the practice line goes: above the first quotation, or at the end. */
export function practiceInsertion(text: string): { readonly offset: number; readonly text: string; readonly caret: number } {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const quote = text.indexOf(QUOTE_REF);
  if (quote >= 0) {
    const offset = text.lastIndexOf("\n", quote - 1) + 1;
    return { offset, text: `${PRACTICE_HEADING}${newline}${newline}`, caret: offset + PRACTICE_HEADING.length };
  }
  const lead = text === "" || /\n\r?\n$/u.test(text) ? "" : text.endsWith("\n") ? newline : `${newline}${newline}`;
  return { offset: text.length, text: `${lead}${PRACTICE_HEADING}${newline}`, caret: text.length + lead.length + PRACTICE_HEADING.length };
}

/** The caret on the practice line, written first when it is not there. */
async function readyToHead(tools: TutorialTools): Promise<void> {
  await tools.showWriting();
  const { text } = tools.now();
  if (practiceLine(text) >= 0) { toPracticeLine(text, tools.caretTo); return; }
  const line = practiceInsertion(text);
  tools.insertText(line.offset, line.text, line.caret);
}

const toPracticeLine = (text: string, caretTo: (offset: number) => void): void => {
  const line = practiceLine(text);
  if (line >= 0) caretTo(text.indexOf(PRACTICE_HEADING, line) + PRACTICE_HEADING.length);
};

const HEADING_BUTTON = [
  { selector: "[data-command='maginalia.editor.cycleHeading'], [data-command-id='maginalia.editor.cycleHeading'], #editor-utility-bar [title^='見出し（']" },
  { selector: ".exo-simple [data-command='maginalia.editor.setHeading2']" }
];

const isCreatedSince = (id: string | null, nowList: readonly string[], startList: readonly string[]): boolean => id !== null && nowList.includes(id) && !startList.includes(id);

export const BASICS: TutorialScript = {
  id: "basics",
  title: "基礎",
  chapters: ["Project を作る", "引用を集める", "引用をさがす", "引用を置く", "見出しを付ける", "PDF にする"],
  steps: [
    {
      id: "welcome",
      chapter: null,
      title: "短いレポートを 1 つ作りましょう",
      body: [
        "Project を作り、引用を入れて、PDF にするまでをたどります。5 分ほどです。",
        "光る枠のところを自分で押してみてください。できたら、案内は自分で次へ進みます。迷ったら「代わりにやる」を押すと、同じ操作を MAGINALIA がおこないます。"
      ]
    },
    // ------------------------------------------------------------ 1 Project
    {
      id: "home",
      chapter: 0,
      title: (now) => now.homeKnown ? "Research Table にもどる" : "Research Table を作る",
      body: (now) => now.homeKnown || now.atHome
        ? ["Research Table は、Project を並べておく机です。新しい Project はここで作ります。"]
        : ["Research Table は、Project を並べておく机です。まだ 1 つも開いていないので、名前と置き場所を決めて作ります。"],
      targets: [
        { selector: "[data-command='maginalia.workdesk.return'], #workdesk-home" },
        { selector: "[data-command='maginalia.workdesk.create'], #workdesk-create" }
      ],
      prepare: (tools) => tools.showPanel("workspace"),
      done: (now) => now.atHome,
      passWhenDone: true,
      required: true,
      doIt: {
        label: (now) => now.homeKnown ? "代わりにやる" : "Research Table を作る",
        run: async (tools, now) => { await tools.run(now.homeKnown ? "maginalia.workdesk.return" : "maginalia.workdesk.create"); }
      }
    },
    {
      id: "project",
      chapter: 0,
      title: "新しい Project を作る",
      body: (now) => [
        "Project は、レポート 1 本分の入れものです。原稿も画像もこの中に入ります。",
        `「${names(now).newProject}」を押して、名前を付けます。名前は「${PRACTICE_PROJECT}」など、好きなもので大丈夫です。`
      ],
      targets: [{ selector: "[data-command='maginalia.workdesk.createProject'], #workdesk-new-project" }],
      prepare: (tools) => tools.showPanel("workspace"),
      done: (now, start) => !now.atHome && isCreatedSince(now.projectId, now.createdProjects, start.createdProjects),
      required: true,
      praise: "Project ができました。",
      doIt: {
        label: "代わりにやる",
        run: async (tools, now) => {
          if (!now.atHome && now.homeKnown) await tools.run("maginalia.workdesk.return");
          if (!tools.now().atHome) return;
          const taken = new Set(tools.projectTitles());
          let title = PRACTICE_PROJECT;
          for (let number = 2; taken.has(title); number += 1) title = `${PRACTICE_PROJECT} ${number}`;
          await tools.run("maginalia.workdesk.createProject", { title });
        }
      }
    },
    {
      id: "manuscript",
      chapter: 0,
      title: "原稿を 1 つ作る",
      body: (now) => [`「${names(now).newBody}」を押して、題名を付けます。題名は「${PRACTICE_MANUSCRIPT}」にしてみましょう。`, "書いたものは自動で保存されます。"],
      targets: [
        { selector: "[data-command='maginalia.explorer.newBody'], #workspace-navigation [data-document-type='body']" },
        { selector: "#project-new" }
      ],
      needsProject: true,
      prepare: (tools) => tools.showPanel("workspace"),
      done: (now, start, memory) => !now.atHome && now.projectId !== null
        && (memory.projectId === null || now.projectId === memory.projectId)
        && isCreatedSince(now.documentId, now.createdDocuments, start.createdDocuments),
      required: true,
      praise: "原稿ができました。",
      doIt: { label: "代わりにやる", run: async (tools) => { await tools.run("maginalia.explorer.newBody", { title: PRACTICE_MANUSCRIPT }); } }
    },
    // ------------------------------------------------------------ 2 collecting
    {
      id: "capture",
      chapter: 1,
      title: "スマホで、本のページから引用を集める",
      body: ["本のページは、スマホの MAGINALIA Capture で撮ります。ここでは画面の見本で流れを見ます。"],
      pictures: [
        { id: "capture-1-book", caption: "本を登録する。裏表紙のバーコード（ISBN）を読み取ります。", alt: "Capture の本の登録画面。ISBN の欄と「ISBNを読み取る」ボタン" },
        { id: "capture-2-photo", caption: "引用したいページを撮る。前に撮った写真も使えます。", alt: "Capture の「ページ画像を取り込む」画面。「ページを撮影する」ボタン" },
        { id: "capture-3-select", caption: "引用したい所を、指でなぞって囲む。", alt: "縦書きのページの 1 文が赤い枠で囲まれている画面" },
        { id: "capture-4-send", caption: "引用を選んで書き出す。できた .magicap ファイルを PC に送ります。", alt: "Capture の引用を選ぶ画面。「選択した引用を書き出す」ボタン" }
      ]
    },
    {
      id: "import",
      chapter: 1,
      title: "PC に取り込んで、確かめる",
      body: ["スマホから送ったファイルは、「取り込む・確認する」で本棚に入れます。確かめて承認した引用だけが、本棚に並びます。"],
      pictures: [
        { id: "capture-5-import", caption: "「ファイルを選択」で .magicap ファイルを選び、「取り込む」を押す。", alt: "「スマホから引用を取り込む」の欄。「ファイルを選択」と「取り込む」ボタン" },
        { id: "capture-6-approve", caption: "写真と見比べて本文とページを直し、「承認して次へ」を押す。", alt: "引用本文・ページ・メモの欄と「承認して次へ」ボタン" }
      ]
    },
    {
      id: "samples",
      chapter: 1,
      title: "練習用の引用を本棚に入れる",
      body: ["今日は、用意してある引用を使います。宮沢賢治と三木清から 3 件です。", "あなたの本棚に足すだけで、今ある引用は変わりません。自分の引用で練習するなら、とばしても大丈夫です。"],
      done: (_now, _start, memory) => memory.quotesReady,
      praise: "練習用の引用が本棚に入りました。",
      doIt: {
        label: "3 件を本棚に入れる",
        run: async (tools, _now, memory) => {
          const result = await tools.addQuotes();
          if (result.kind === "no-shelf") return "本棚（Private Shelf）がまだ決まっていないか、開けません。「Shelf の登録先を変更…」で本棚を選んでから、もう一度押してください。";
          if (result.kind === "error") return "本棚に入れられませんでした。本棚の内容は変わっていません。";
          memory.quotesReady = true;
          await tools.run("maginalia.shelf.refresh");
        }
      }
    },
    // ------------------------------------------------------------ 3 finding
    {
      id: "search",
      chapter: 2,
      title: "本棚から引用をさがす",
      body: (now) => [`${names(now).shelf}に「${PRACTICE_QUERY}」と入れて、Enter を押します。`, "引用の文のほか、書名や著者名でもさがせます。"],
      targets: [{ selector: "#library-query, .exo-natural-panel input.exo-natural-search[aria-label='本棚を検索'], .exo-simple-sheet .exo-simple-search-input" }],
      prepare: (tools) => tools.showPanel("library"),
      done: (now) => now.shelf.query.trim() !== "" && !now.shelf.searching && now.shelf.found > 0,
      praise: "見つかりました。",
      doIt: {
        label: "代わりにやる",
        run: async (tools, _now, memory) => {
          await tools.showPanel("library");
          await tools.run("maginalia.shelf.search", { query: PRACTICE_QUERY });
          if (tools.found().length === 0) return memory.quotesReady ? "見つかりませんでした。少し待って、もう一度押してください。" : `「${PRACTICE_QUERY}」の引用は、まだ本棚にありません。前にもどって練習用の引用を入れるか、自分の引用にある言葉でさがしてください。`;
        }
      }
    },
    {
      id: "choose",
      chapter: 2,
      title: "使う引用をえらぶ",
      body: (now) => [now.screen === "classic" ? "使いたい引用の「Select」を押します。どの本の引用かも、いっしょに出ています。" : "見つかった引用を押してえらびます。どの本の引用かも、いっしょに出ています。"],
      targets: [
        { selector: "#library-results button[aria-pressed]", row: "li", text: "ほんとうのさいわい" },
        { selector: ".exo-natural-row, .exo-simple-sheet .exo-simple-row-face", text: "ほんとうのさいわい" },
        { selector: "#library-results button[aria-pressed], .exo-simple-sheet .exo-simple-row-face" }
      ],
      prepare: async (tools, now, memory) => {
        memory.quotesBefore = now.documentId === memory.documentId ? count(now.text, QUOTE_REF) : 0;
        await tools.showPanel("library");
      },
      done: (now) => now.shelf.selected !== null,
      doIt: {
        label: "代わりにやる",
        run: async (tools) => {
          const [first] = tools.found();
          if (first === undefined) return "えらべる引用がありません。前にもどって、もう一度さがしてください。";
          await tools.run("maginalia.shelf.selectResult", { annotationId: first });
        }
      }
    },
    // ------------------------------------------------------------ 4 placing
    {
      id: "insert",
      chapter: 3,
      title: "引用を原稿に置く",
      body: (now) => ["引用は、原稿のカーソルの所に入ります。カーソルは文末に置いておきました。", `「${names(now).insert}」を押すと、文だけでなく出典もいっしょに入ります。参考文献は書き出すときに自動で並びます。`],
      targets: [
        { selector: "[data-command='maginalia.shelf.insertSelectedQuote'], #library-results button[aria-pressed='true'] + button" }
      ],
      needsManuscript: true,
      prepare: async (tools) => {
        await tools.showWriting();
        tools.caretTo(tools.now().text.length);
        await tools.showPanel("library");
      },
      done: (now, _start, memory) => count(now.text, QUOTE_REF) > memory.quotesBefore,
      passWhenDone: true,
      praise: "引用が、出典といっしょに入りました。",
      doIt: {
        label: "代わりにやる",
        run: async (tools, now) => {
          if (now.shelf.selected === null) {
            const [first] = tools.found();
            if (first === undefined) return "引用がえらばれていません。前にもどって、えらんでください。";
            await tools.run("maginalia.shelf.selectResult", { annotationId: first });
          }
          await tools.run("maginalia.shelf.insertSelectedQuote");
        }
      }
    },
    // ------------------------------------------------------------ 5 headings
    {
      id: "heading",
      chapter: 4,
      title: "見出しにする",
      body: (now) => [`見出しにする 1 行「${PRACTICE_HEADING}」を書いておきました。カーソルもそこにあります。`, `「${names(now).heading}」を押すと、その行が見出しになります。`],
      targets: HEADING_BUTTON,
      needsManuscript: true,
      prepare: (tools) => readyToHead(tools),
      done: (now, start) => headingLevels(now.text).length > headingLevels(start.text).length,
      praise: "見出しになりました。",
      doIt: { label: "代わりにやる", run: async (tools) => { await readyToHead(tools); await tools.run("maginalia.editor.setHeading1"); } }
    },
    {
      id: "level",
      chapter: 4,
      title: "見出しのレベルを変える",
      body: (now) => [
        `見出しにはレベルがあります。1 は題名、2 は章、3 は節に使います。数字が大きいほど、小さなまとまりになります。今は、レベル ${practiceLevel(now) || 1} です。`,
        now.screen === "simple"
          ? "この画面の「見出しにする」はレベル 2 の見出しを作ります。ほかのレベルは「すべての機能」にあります。「代わりにやる」で 1 つ下げてみましょう。"
          : `もう一度「${names(now).heading}」を押して、1 つ下げましょう。押すたびに 1 つずつ下がり、6 の次はふつうの文にもどります。`
      ],
      targets: [HEADING_BUTTON[0]!],
      needsManuscript: true,
      prepare: (tools) => readyToHead(tools),
      done: (now, start) => levelSum(now) > levelSum(start) && headingLevels(now.text).length === headingLevels(start.text).length,
      praise: "見出しのレベルが変わりました。",
      doIt: {
        label: "代わりにやる",
        run: async (tools, now) => {
          const level = practiceLevel(now);
          if (level === 0 || level >= 6) return "見出しが見つかりません。前にもどって、見出しを作ってください。";
          await readyToHead(tools);
          await tools.run(`maginalia.editor.setHeading${level + 1}`);
        }
      }
    },
    // ------------------------------------------------------------ 6 PDF
    {
      id: "print",
      chapter: 5,
      title: "仕上がりを見る",
      body: (now) => [`「${names(now).print}」で、PDF と同じページの形を見ます。引用の下に出典、最後に参考文献が付いています。`],
      targets: [
        { selector: ".exo-natural [data-command='maginalia.renderer.showPrintView'], [data-command-id='maginalia.renderer.showPrintView'], .exo-simple [data-step='check']" }
      ],
      needsManuscript: true,
      prepare: async (tools, now) => {
        if (now.screen === "natural") await tools.showPanel("export");
      },
      done: (now) => now.viewMode === "print",
      doIt: { label: "代わりにやる", run: async (tools) => { await tools.run("maginalia.renderer.showPrintView"); } }
    },
    {
      id: "pdf",
      chapter: 5,
      title: "PDF に書き出す",
      body: (now) => [`${now.screen === "simple" ? "「提出する」に進んで、" : ""}「${names(now).pdf}」を押すと、保存先を聞かれます。見つけやすい場所を選んで保存してください。`],
      targets: [{ selector: "[data-command='maginalia.document.exportPdf'], #export-pdf" }, { selector: ".exo-simple [data-step='submit']" }],
      needsManuscript: true,
      prepare: async (tools, now) => {
        if (now.screen === "classic") await tools.showPanel("menu");
      },
      done: (now, start) => now.pdfCount > start.pdfCount,
      praise: "PDF ができました。",
      doIt: {
        label: "PDF に書き出す",
        run: async (tools, now) => {
          await tools.run("maginalia.document.exportPdf");
          const after = tools.now();
          if (after.pdfCount === now.pdfCount && after.exportState === "cancelled") return "書き出しをやめました。もう一度押すと、保存先を選べます。";
        }
      }
    },
    {
      id: "finish",
      chapter: null,
      prepare: (tools) => tools.showWriting(),
      title: "これで一周です",
      body: (now) => [
        "Project を作り、引用をさがして置き、見出しを付けて、PDF にしました。レポートはこの繰り返しで書けます。",
        `作った Project はそのまま残っています。続きを書いても、消してもかまいません。この案内は${now.screen === "simple" ? "「すべての機能」" : "メニューの「ヘルプ」"}から、いつでも開けます。`
      ]
    }
  ]
};
