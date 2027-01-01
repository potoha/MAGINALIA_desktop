import { describe, expect, it } from "vitest";
import { TUTORIAL_COMMANDS } from "../manifest";
import { BASICS, PRACTICE_HEADING, headingLevels, practiceInsertion, practiceLine } from "./basics";
import { createTutorialEngine, type TutorialSnapshot, type TutorialTools } from "./engine";

const REF = `<!-- maginalia:quote-ref {"quoteId":"q1"} -->`;

/** A small app: enough of core for the script, driven by the same command ids. */
function fakeApp(options: { readonly projects?: readonly string[]; readonly shelf?: boolean; readonly inProject?: boolean } = {}) {
  const createdProjects = new Set<string>();
  const createdDocuments = new Set<string>();
  let now: TutorialSnapshot = {
    screen: "natural", atHome: options.inProject !== true, homeKnown: true, projectId: options.inProject === true ? "old" : null, documentId: options.inProject === true ? "old-doc" : null, text: options.inProject === true ? "大事な原稿" : "",
    shelf: { query: "", found: 0, searching: false, selected: null, error: null }, viewMode: "edit", pdfCount: 0, exportState: "idle", problem: "",
    createdProjects: [], createdDocuments: []
  };
  let caret = 0;
  let cancelNextPdf = false;
  const texts: Record<string, string> = {};
  const ran: { readonly command: string; readonly args?: Readonly<Record<string, string>> }[] = [];
  const set = (part: Partial<TutorialSnapshot>): void => {
    now = { ...now, ...part, createdProjects: [...createdProjects], createdDocuments: [...createdDocuments] };
    if (now.documentId !== null) texts[now.documentId] = now.text;
  };
  const heading = (level: number): void => {
    const start = now.text.lastIndexOf("\n", caret - 1) + 1;
    const end = now.text.indexOf("\n", start) < 0 ? now.text.length : now.text.indexOf("\n", start);
    set({ text: `${now.text.slice(0, start)}${"#".repeat(level)} ${now.text.slice(start, end).replace(/^#+ /u, "")}${now.text.slice(end)}` });
  };
  const commands: Record<string, (args?: Readonly<Record<string, string>>) => void> = {
    "maginalia.workdesk.return": () => set({ atHome: true, projectId: null, documentId: null, text: "" }),
    "maginalia.workdesk.createProject": () => {
      const id = `project-${ran.length}`;
      createdProjects.add(id);
      set({ atHome: false, projectId: id });
    },
    "maginalia.explorer.newBody": () => {
      const id = `doc-${ran.length}`;
      createdDocuments.add(id);
      set({ documentId: id, text: "# さいわいについて\n" });
    },
    "maginalia.shelf.refresh": () => undefined,
    "maginalia.shelf.search": (args) => set({ shelf: { ...now.shelf, query: args!.query!, found: 1, selected: null } }),
    "maginalia.shelf.selectResult": (args) => set({ shelf: { ...now.shelf, selected: args!.annotationId! } }),
    "maginalia.shelf.insertSelectedQuote": () => set({ text: `${now.text.slice(0, caret)}\n> 引用\n${REF}\n${now.text.slice(caret)}` }),
    "maginalia.renderer.showPrintView": () => set({ viewMode: "print" }),
    "maginalia.document.exportPdf": () => {
      if (cancelNextPdf) { cancelNextPdf = false; set({ exportState: "cancelled" }); } else set({ pdfCount: now.pdfCount + 1, exportState: "idle" });
    }
  };
  for (let level = 1; level <= 6; level += 1) commands[`maginalia.editor.setHeading${level}`] = () => heading(level);
  const tools: TutorialTools = {
    now: () => now,
    run: async (command, args) => {
      ran.push(args === undefined ? { command } : { command, args });
      const handler = commands[command];
      if (handler === undefined) throw new Error(`unexpected command ${command}`);
      handler(args);
      return true;
    },
    showPanel: async () => undefined,
    showWriting: async () => set({ viewMode: "edit" }),
    addQuotes: async () => options.shelf === false ? { kind: "no-shelf" } : { kind: "ready", added: 3, conflicts: 0 },
    found: () => now.shelf.found > 0 ? ["q1"] : [],
    projectTitles: () => options.projects ?? [],
    insertText: (offset, text, to) => { set({ text: now.text.slice(0, offset) + text + now.text.slice(offset) }); caret = to; },
    caretTo: (offset) => { caret = offset; },
    reopenDocument: async (documentId) => {
      if (texts[documentId] === undefined) return false;
      const practiceProject = [...createdProjects].at(-1) ?? "practice";
      now = { ...now, atHome: false, projectId: practiceProject, documentId, text: texts[documentId]! };
      return true;
    }
  };
  return { tools, ran, set, engine: createTutorialEngine(BASICS, tools, 0), cancelPdf: () => { cancelNextPdf = true; }, get now() { return now; } };
}

/** Presses 「代わりにやる」 where there is one, else 「次へ」, until `stepId` is on show. */
async function goUntil(app: ReturnType<typeof fakeApp>, stepId: string): Promise<void> {
  for (let guard = 0; guard < 40 && app.engine.view().stepId !== stepId; guard += 1) {
    const before = app.engine.view();
    if (before.doIt !== null) await app.engine.doIt(); else await app.engine.next();
    if (app.engine.view().stepId === before.stepId) throw new Error(`stuck at ${before.stepId}: ${before.problem}`);
  }
}

// TUT-02, TUT-04
describe("the basics script", () => {
  it("goes from an open Project to the end by itself", async () => {
    const app = fakeApp({ inProject: true, projects: ["はじめてのレポート"] });
    await app.engine.start();
    await goUntil(app, "finish");
    expect(app.ran).toContainEqual({ command: "maginalia.workdesk.createProject", args: { title: "はじめてのレポート 2" } });
    expect(app.now.pdfCount).toBe(1);
    expect(app.now.text).toContain(REF);
    // The practice heading ends one level down, above the quotation.
    expect(headingLevels(app.now.text)).toContainEqual({ level: 2, title: PRACTICE_HEADING });
    expect(practiceLine(app.now.text)).toBeLessThan(app.now.text.indexOf(REF));
    expect(app.engine.finished()).toBe(false);
    await app.engine.next();
    expect(app.engine.finished()).toBe(true);
  });

  it("passes over 「Research Table にもどる」 when already there", async () => {
    const app = fakeApp();
    await app.engine.start();
    await app.engine.next();
    expect(app.engine.view().stepId).toBe("project");
  });

  it("moves on when the person does it by hand, with a word of praise", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "search");
    await app.engine.tick();
    expect(app.engine.view().stepId).toBe("search");
    app.set({ shelf: { ...app.now.shelf, query: "さいわい", found: 2 } });
    await app.engine.tick();
    expect(app.engine.view()).toMatchObject({ stepId: "choose", praise: "見つかりました。" });
  });

  it("notices a quotation chosen and inserted in one press (classic の Insert)", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "choose");
    app.set({ shelf: { ...app.now.shelf, selected: "q1" }, text: `${app.now.text}\n${REF}\n` });
    await app.engine.tick();
    expect(app.engine.view().stepId).toBe("heading");
  });

  // TUT-07
  it("does not write in another document", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "insert");
    app.set({ documentId: "mine", text: "大事な原稿" });
    await app.engine.next();
    await app.engine.tick();
    expect(app.engine.view()).toMatchObject({ title: "練習の原稿にもどりましょう", doIt: "練習の原稿を開く", next: null, targets: [] });
    expect(app.now.text).toBe("大事な原稿");
    await app.engine.doIt();
    expect(app.now.documentId).not.toBe("mine");
    expect(app.engine.view().stepId).toBe("insert");
    await goUntil(app, "finish");
  });

  it("starts again from the Project when the practice manuscript cannot be opened", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "insert");
    app.tools.reopenDocument = async () => false;
    app.set({ documentId: "mine", text: "大事な原稿" });
    await app.engine.doIt();
    expect(app.engine.view().stepId).toBe("home");
    await goUntil(app, "finish");
    expect(app.now.text).toContain(REF);
  });

  // TUT-08
  it("stays with a reason when there is no shelf, or the PDF was cancelled", async () => {
    const bare = fakeApp({ shelf: false });
    await bare.engine.start();
    await goUntil(bare, "samples");
    await bare.engine.doIt();
    expect(bare.engine.view()).toMatchObject({ stepId: "samples", next: "とばす" });
    expect(bare.engine.view().problem).toContain("本棚");

    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "pdf");
    app.cancelPdf();
    await app.engine.doIt();
    expect(app.engine.view().stepId).toBe("pdf");
    expect(app.engine.view().problem).toContain("やめました");
    await app.engine.doIt();
    expect(app.engine.view().stepId).toBe("finish");
  });

  it("goes back without redoing anything, and forward again", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "print");
    const text = app.now.text;
    await app.engine.back();
    expect(app.engine.view()).toMatchObject({ stepId: "level", next: "次へ", doIt: null });
    await app.engine.next();
    expect(app.engine.view().stepId).toBe("print");
    expect(app.now.text).toBe(text);
  });

  it("does not let the Project and the manuscript be skipped", async () => {
    const app = fakeApp();
    await app.engine.start();
    await app.engine.next();
    expect(app.engine.view().next).toBeNull();
    await app.engine.next();
    expect(app.engine.view().stepId).toBe("project");
  });

  // TUT-05
  it("has pictures with captions and descriptions, and a sentence on every page for every screen", () => {
    const app = fakeApp();
    for (const step of BASICS.steps) {
      for (const screen of ["classic", "natural", "simple", "rescue"] as const) {
        const body = typeof step.body === "function" ? step.body({ ...app.now, screen }) : step.body;
        expect(body.length, step.id).toBeGreaterThan(0);
        expect(body.join(""), step.id).not.toContain("undefined");
      }
      for (const picture of step.pictures ?? []) expect(picture.caption !== "" && picture.alt !== "").toBe(true);
    }
  });

  it("does not complete project when an existing real Project is opened, and returns home before creating a practice Project", async () => {
    const app = fakeApp();
    await app.engine.start();
    await app.engine.next();
    expect(app.engine.view().stepId).toBe("project");
    app.set({ atHome: false, projectId: "real-thesis-project", documentId: "real-doc", text: "卒業論文" });
    await app.engine.tick();
    expect(app.engine.view().stepId).toBe("project");
    await app.engine.doIt();
    expect(app.ran.map((entry) => entry.command)).toEqual(["maginalia.workdesk.return", "maginalia.workdesk.createProject"]);
    expect(app.engine.view().stepId).toBe("manuscript");
  });

  it("does not complete manuscript when an existing real manuscript is opened", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "manuscript");
    app.set({ documentId: "real-chapter1", text: "# 第一章\n\n卒業論文" });
    await app.engine.tick();
    expect(app.engine.view().stepId).toBe("manuscript");
    expect(app.now.text).toBe("# 第一章\n\n卒業論文");
  });

  it("refuses to create a practice manuscript inside an existing real Project on manuscript step", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "manuscript");
    app.set({ projectId: "real-thesis-project", documentId: null, text: "" });
    expect(app.engine.view()).toMatchObject({ targets: [], next: null });
    await app.engine.doIt();
    expect(app.ran.some((entry) => entry.command === "maginalia.explorer.newBody")).toBe(false);
    expect(app.engine.view().stepId).toBe("home");
  });

  it("refuses to write or run editing commands when the user switches to a real document mid-await", async () => {
    const app = fakeApp();
    await app.engine.start();
    await goUntil(app, "insert");
    const originalShowWriting = app.tools.showWriting;
    app.tools.showWriting = async () => {
      await originalShowWriting();
      app.set({ documentId: "real-doc", text: "大事な本番原稿" });
    };
    await app.engine.doIt();
    expect(app.now.documentId).toBe("real-doc");
    expect(app.now.text).toBe("大事な本番原稿");

    const headingApp = fakeApp();
    await headingApp.engine.start();
    await goUntil(headingApp, "choose");
    headingApp.set({ shelf: { ...headingApp.now.shelf, selected: "q1" } });
    await headingApp.engine.tick();
    const headingShowWriting = headingApp.tools.showWriting;
    headingApp.tools.showWriting = async () => {
      await headingShowWriting();
      headingApp.set({ documentId: "real-doc", text: "大事な本番原稿" });
    };
    await headingApp.engine.next();
    expect(headingApp.now.documentId).toBe("real-doc");
    expect(headingApp.now.text).toBe("大事な本番原稿");
    await headingApp.engine.doIt();
    expect(headingApp.now.text).toBe("大事な本番原稿");
    expect(headingApp.ran.some((entry) => entry.command.startsWith("maginalia.editor.setHeading"))).toBe(false);
  });
});

describe("the practice line", () => {
  it("goes above the first quotation, or at the end", () => {
    const text = `# 題\r\n\r\n${REF}\r\n> 引用\r\n`;
    const at = practiceInsertion(text);
    expect(text.slice(at.offset)).toMatch(/^<!-- maginalia:quote-ref/u);
    expect(at.text).toBe(`${PRACTICE_HEADING}\r\n\r\n`);
    expect(practiceInsertion("本文")).toEqual({ offset: 2, text: `\n\n${PRACTICE_HEADING}\n`, caret: 4 + PRACTICE_HEADING.length });
  });

  it("does not count headings inside code", () => {
    expect(headingLevels("# 一\n```\n# 違う\n```\n## 二")).toEqual([{ level: 1, title: "一" }, { level: 2, title: "二" }]);
  });
});

// TUT-01
it("keeps the card's own commands to an open tutorial", () => {
  for (const command of TUTORIAL_COMMANDS) {
    const always = command.id.endsWith(".open") || command.id.endsWith(".basics");
    expect("when" in command, command.id).toBe(!always);
  }
});
