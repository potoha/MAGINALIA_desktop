/**
 * The tutorial's engine: a list of steps, the one being shown, and what has been done. A step ends by itself when the
 * person has done it, by whatever way (mouse, shortcut, palette), or when 「代わりにやる」 has run the same commands.
 * No DOM and no core objects here: `TutorialTools` is everything a step may use.
 */

/** What the app looks like now, read several times a second while the tutorial is open. */
export interface TutorialSnapshot {
  /** The screen showing: buttons have other names in each. */
  readonly screen: "classic" | "natural" | "simple" | "rescue";
  /** The Research Table itself is open (no Project). */
  readonly atHome: boolean;
  /** There is a Research Table to go back to. */
  readonly homeKnown: boolean;
  /** The open Project; null at home. */
  readonly projectId: string | null;
  readonly documentId: string | null;
  readonly text: string;
  readonly shelf: { readonly query: string; readonly found: number; readonly searching: boolean; readonly selected: string | null; readonly error: string | null };
  readonly viewMode: "edit" | "source" | "preview" | "print";
  /** PDFs written since the app started. */
  readonly pdfCount: number;
  readonly exportState: "idle" | "cancelled" | "error";
  /** The last problem core has on screen ("" when none). */
  readonly problem: string;
  /** Project IDs created through the app's creation flow in this session. */
  readonly createdProjects: readonly string[];
  /** Document IDs created through the app's creation flow in this session. */
  readonly createdDocuments: readonly string[];
}

export interface TutorialTools {
  /** The app as it is at this moment. */
  now(): TutorialSnapshot;
  /** Runs a command through the registry. False when it failed or cannot run now. */
  run(command: string, args?: Readonly<Record<string, string>>): Promise<boolean>;
  /** Brings a panel forward in whichever screen is showing. */
  showPanel(panel: string): Promise<void>;
  /** Where one writes: the editor, not a finished look. */
  showWriting(): Promise<void>;
  addQuotes(): Promise<{ readonly kind: "ready"; readonly added: number; readonly conflicts: number } | { readonly kind: "no-shelf" } | { readonly kind: "error" }>;
  /** Ids of the quotations found, best first. */
  found(): readonly string[];
  projectTitles(): readonly string[];
  /** Puts `text` at `offset` of the open manuscript, and the caret at `caret`. */
  insertText(offset: number, text: string, caret: number): void;
  caretTo(offset: number): void;
  /** Opens the practice manuscript again, if its Project is still open. */
  reopenDocument(documentId: string): Promise<boolean>;
}

/** Where to draw the ring: the first visible element that matches, in a `row` that contains `text` when they are given. */
export interface TutorialTarget { readonly selector: string; readonly row?: string; readonly text?: string }
export interface TutorialPicture { readonly id: string; readonly caption: string; readonly alt: string }

/** What the steps remember about each other. */
export interface TutorialMemory {
  /** The practice Project, made in this run. */
  projectId: string | null;
  /** The practice manuscript, made in this run. */
  documentId: string | null;
  /** The practice quotations are on the shelf. */
  quotesReady: boolean;
  /** How many quotations the manuscript had before one was chosen. */
  quotesBefore: number;
}

export interface TutorialStep {
  readonly id: string;
  /** Index into `TutorialScript.chapters`; null for the first and last page. */
  readonly chapter: number | null;
  readonly title: string | ((now: TutorialSnapshot) => string);
  readonly body: readonly string[] | ((now: TutorialSnapshot) => readonly string[]);
  readonly pictures?: readonly TutorialPicture[];
  readonly targets?: readonly TutorialTarget[];
  /** Run when the step is shown for the first time, before `start` is taken. */
  readonly prepare?: (tools: TutorialTools, now: TutorialSnapshot, memory: TutorialMemory) => void | Promise<void>;
  /** Absent: a page to read. `start` is the app as it was when the step was shown. */
  readonly done?: (now: TutorialSnapshot, start: TutorialSnapshot, memory: TutorialMemory) => boolean;
  /** Said at the top of the next step. */
  readonly praise?: string;
  readonly doIt?: {
    readonly label: string | ((now: TutorialSnapshot) => string);
    /** Resolves with a sentence when it could not be done. */
    readonly run: (tools: TutorialTools, now: TutorialSnapshot, memory: TutorialMemory) => Promise<string | void>;
  };
  /** Works in the practice Project: never creates files in another Project. */
  readonly needsProject?: boolean;
  /** Works on the practice manuscript: never touches another document. */
  readonly needsManuscript?: boolean;
  /** Later steps cannot do without it. */
  readonly required?: boolean;
  /** Passed over when it is already done on the way forward. */
  readonly passWhenDone?: boolean;
}

export interface TutorialScript { readonly id: string; readonly title: string; readonly chapters: readonly string[]; readonly steps: readonly TutorialStep[] }

export interface TutorialView {
  readonly stepId: string;
  readonly chapters: readonly string[];
  readonly chapter: number | null;
  readonly progress: number;
  readonly title: string;
  readonly body: readonly string[];
  readonly pictures: readonly TutorialPicture[];
  readonly targets: readonly TutorialTarget[];
  readonly praise: string;
  readonly problem: string;
  readonly doIt: string | null;
  readonly next: "次へ" | "とばす" | "おわる" | null;
  readonly canGoBack: boolean;
  readonly busy: boolean;
}

export interface TutorialEngine {
  start(): Promise<void>;
  next(): Promise<void>;
  back(): Promise<void>;
  doIt(): Promise<void>;
  /** Looks at the app and moves on when the step has been done. */
  tick(): Promise<void>;
  view(): TutorialView;
  /** True after 「おわる」. */
  finished(): boolean;
}

const FAILED = "うまくいきませんでした。もう一度押すか、自分で操作してみてください。";
const LOST_TITLE = "練習の原稿にもどりましょう";
const LOST_BODY = ["今は、ほかの文書が開いています。ここからの操作は、練習の原稿でおこないます。"];
const LOST_PROJECT_TITLE = "練習の Project にもどりましょう";
const LOST_PROJECT_BODY = ["今は、ほかの Project や画面が開いています。ここからの操作は、チュートリアルで作った練習用の Project でおこないます。"];

export function createTutorialEngine(script: TutorialScript, tools: TutorialTools, settleMs = 3000): TutorialEngine {
  const read = tools.now;
  const { steps } = script;
  const memory: TutorialMemory = { projectId: null, documentId: null, quotesReady: false, quotesBefore: 0 };
  const completed = new Set<string>();
  const prepared = new Set<string>();
  let index = 0;
  let start = read();
  let praise = "";
  let problem = "";
  let busy = false;
  let moving = false;
  let over = false;

  const step = (): TutorialStep => steps[index]!;
  const targetMismatch = (candidate: TutorialStep, now: TutorialSnapshot): boolean => {
    if (candidate.needsManuscript === true) {
      return memory.documentId === null || now.atHome || now.documentId !== memory.documentId
        || (memory.projectId !== null && now.projectId !== memory.projectId);
    }
    if (candidate.needsProject === true) {
      return memory.projectId === null || now.atHome || now.projectId !== memory.projectId;
    }
    return false;
  };
  const lost = (now: TutorialSnapshot): boolean => targetMismatch(step(), now);
  const isDone = (now: TutorialSnapshot): boolean => step().done?.(now, start, memory) === true;
  const guardedTools = (candidate: TutorialStep): TutorialTools => ({
    ...tools,
    run: async (command, args) => {
      if (targetMismatch(candidate, read())) return false;
      return tools.run(command, args);
    },
    insertText: (offset, text, caret) => {
      if (targetMismatch(candidate, read())) return;
      tools.insertText(offset, text, caret);
    },
    caretTo: (offset) => {
      if (targetMismatch(candidate, read())) return;
      tools.caretTo(offset);
    }
  });

  /** Prepares the step on show, once, and only on the practice target. */
  async function enter(): Promise<void> {
    const current = step();
    if (!prepared.has(current.id) && !lost(read())) {
      prepared.add(current.id);
      await current.prepare?.(guardedTools(current), read(), memory);
      if (targetMismatch(current, read())) prepared.delete(current.id);
    }
    start = read();
  }

  async function goTo(target: number, said = ""): Promise<void> {
    if (moving) return;
    moving = true;
    try {
      const forward = target > index;
      index = Math.max(0, Math.min(steps.length - 1, target));
      praise = said;
      problem = "";
      await enter();
      while (forward && step().passWhenDone === true && index < steps.length - 1 && isDone(read())) {
        completed.add(step().id);
        index += 1;
        await enter();
      }
    } finally {
      moving = false;
    }
  }

  /** What a command starts may show a moment later (a document opens, a page is laid out). */
  async function settled(current: TutorialStep): Promise<boolean> {
    for (let waited = 0; ; waited += 100) {
      if (completed.has(current.id) || step() !== current || isDone(read())) return true;
      if (waited >= settleMs) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  function remember(now: TutorialSnapshot): void {
    if (step().id === "project") memory.projectId = now.projectId;
    if (step().id === "manuscript") memory.documentId = now.documentId;
  }

  const engine: TutorialEngine = {
    start: () => goTo(0),
    async next() {
      if (busy || moving || engine.view().next === null) return;
      if (index === steps.length - 1) { over = true; return; }
      await goTo(index + 1);
    },
    async back() {
      if (busy || moving || index === 0) return;
      await goTo(index - 1);
    },
    async doIt() {
      if (busy || moving) return;
      const now = read();
      const current = step();
      if (current.doIt === undefined && !lost(now)) return;
      busy = true;
      problem = "";
      try {
        if (lost(now)) {
          if (current.needsManuscript === true && memory.documentId !== null && await tools.reopenDocument(memory.documentId)) {
            await enter();
            return;
          }
          // Its Project is not open any more: make a new one.
          busy = false;
          memory.projectId = null;
          memory.documentId = null;
          for (const id of ["home", "project", "manuscript"]) { completed.delete(id); prepared.delete(id); }
          prepared.delete(current.id);
          await goTo(steps.findIndex((entry) => entry.id === "home"));
          return;
        }
        const said = await current.doIt!.run(guardedTools(current), now, memory);
        if (typeof said === "string") problem = said;
        else if (targetMismatch(current, read())) return;
        else if (!await settled(current)) problem = read().problem || FAILED;
      } catch {
        problem = FAILED;
      } finally {
        busy = false;
      }
      await engine.tick();
    },
    async tick() {
      if (moving) return;
      const current = step();
      const now = read();
      if (completed.has(current.id) || current.done === undefined || lost(now)) return;
      if (!prepared.has(current.id)) { moving = true; try { await enter(); } finally { moving = false; } return; }
      if (!isDone(now)) return;
      completed.add(current.id);
      remember(now);
      if (index < steps.length - 1) await goTo(index + 1, current.praise ?? "");
    },
    view() {
      const now = read();
      const current = step();
      const away = lost(now);
      const awayProject = away && current.needsProject === true && current.needsManuscript !== true;
      const finished = current.done === undefined || completed.has(current.id);
      const label = current.doIt?.label;
      return {
        stepId: current.id,
        chapters: script.chapters,
        chapter: current.chapter,
        progress: steps.length < 2 ? 1 : index / (steps.length - 1),
        title: awayProject ? LOST_PROJECT_TITLE : away ? LOST_TITLE : typeof current.title === "function" ? current.title(now) : current.title,
        body: awayProject ? LOST_PROJECT_BODY : away ? LOST_BODY : typeof current.body === "function" ? current.body(now) : current.body,
        pictures: away ? [] : current.pictures ?? [],
        targets: away || finished ? [] : current.targets ?? [],
        praise,
        problem,
        doIt: awayProject ? "練習の Project を作る" : away ? (memory.documentId === null ? "練習の原稿を作る" : "練習の原稿を開く") : finished && current.done !== undefined ? null : label === undefined ? null : typeof label === "function" ? label(now) : label,
        next: index === steps.length - 1 ? "おわる" : finished ? "次へ" : current.required === true || away ? null : "とばす",
        canGoBack: index > 0,
        busy
      };
    },
    finished: () => over
  };
  return engine;
}
