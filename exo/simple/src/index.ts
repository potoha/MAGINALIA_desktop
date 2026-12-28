import type { ExoAction, ExoDeactivate, ExoModule, ExoProtocol, ExoServiceViewId, ExoUiSnapshot } from "@maginalia/exo-protocol";
import { createRunner, disabledCommands, plainMessage } from "@maginalia/toolkit";
import { button, el } from "./dom";
import { createFunctionsPage } from "./functions-page";
import { createPanelView, type PanelView } from "./panel-view";
import { PAGE_TITLES, STEPS, canGo, follow, isReading, type Page, type Place, type Seen, type Step } from "./steps";
import "./simple.css";

const SHELF = "library";
const FILES = "workspace";
/** What a report needs while writing; everything else is in 「すべての機能」. */
const TOOLS: readonly (readonly ExoAction[])[] = [
  [
    { label: "取り消す", command: "maginalia.editor.undo" },
    { label: "やり直す", command: "maginalia.editor.redo" }
  ],
  [
    { label: "見出しにする", command: "maginalia.editor.setHeading2" },
    { label: "本文にもどす", command: "maginalia.editor.setParagraph" },
    { label: "太字", command: "maginalia.editor.toggleBold" }
  ],
  [
    { label: "引用を入れる", command: "simple.panel.show", args: { panel: SHELF } },
    { label: "注を入れる", command: "maginalia.authoring.insertNote" },
    { label: "画像を入れる", command: "maginalia.editor.importImage" }
  ]
];
const CHOOSE_FIRST = new Set(["maginalia.explorer.newBody", "maginalia.explorer.newMemo", "maginalia.workdesk.createProject", "maginalia.workdesk.registerProject"]);
const ON_ROWS = new Set(["maginalia.explorer.rename", "maginalia.explorer.delete"]);

/**
 * simple: a report in four steps (choose, write, check, submit), one at a time, with buttons named in words. No docks,
 * no floating parts, no UI library. Design: docs/design/exo-simple.md.
 */
export const simple: ExoModule = {
  activate(exo: ExoProtocol, root: HTMLElement): ExoDeactivate {
    const doc = root.ownerDocument;
    const ui = exo.state.ui;
    const disposers: (() => void)[] = [];
    root.classList.add("exo-simple");
    root.setAttribute("data-exo", "simple");

    // ---------------------------------------------------------- frame
    const problem = el(doc, "span", "exo-simple-problem");
    problem.setAttribute("role", "alert");
    const execute = createRunner(exo, (message) => { problem.textContent = plainMessage(message); });
    const run = (action: ExoAction): Promise<boolean> => execute(action.command, action.args);
    const press = (command: string) => (): void => { void execute(command); };

    const header = el(doc, "header", "exo-simple-header");
    const steps = el(doc, "nav", "exo-simple-steps");
    steps.setAttribute("aria-label", "レポートの進め方");
    const stepButtons = new Map(STEPS.map((step, index) => {
      const made = button(doc, "", press(step.command), "exo-simple-step");
      made.append(el(doc, "span", "exo-simple-step-number", String(index + 1)), el(doc, "span", undefined, step.label));
      made.dataset.step = step.id;
      steps.append(made);
      return [step.id, made] as const;
    }));
    const side = el(doc, "div", "exo-simple-header-side");
    side.append(button(doc, "すべての機能", press("simple.functions.show")), button(doc, "設定", press("maginalia.settings.open")));
    header.append(steps, side);

    const main = el(doc, "main", "exo-simple-main");

    const footer = el(doc, "footer", "exo-simple-footer");
    const title = el(doc, "strong", "exo-simple-document");
    const status = el(doc, "span", "exo-simple-status");
    status.setAttribute("role", "status");
    const count = el(doc, "span", "exo-simple-count");
    const notice = el(doc, "span", "exo-simple-notice");
    notice.setAttribute("role", "status");
    footer.append(title, status, count, notice, problem);

    // ---------------------------------------------------------- 1 choose
    const choose = el(doc, "section", "exo-simple-page");
    const files = createPanelView(doc, {
      run: async (action) => {
        // Renaming or deleting closes and opens documents by itself: the person is still at the list.
        if (ON_ROWS.has(action.command)) {
          tidying += 1;
          try { return await run(action); } finally { refresh(); tidying -= 1; }
        }
        const done = await run(action);
        // Also when the document in front is the one chosen, which core does not report.
        if (done && action.command === "maginalia.project.openFile") await goStep("write");
        return done;
      },
      primary: (action) => CHOOSE_FIRST.has(action.command) || (action.command === "maginalia.project.open" && ui.panel(FILES).rows.length === 0),
      omit: (action) => ON_ROWS.has(action.command)
    });
    const place1 = el(doc, "p", "exo-simple-where");
    choose.append(el(doc, "h1", undefined, "どの文書を書きますか"), place1, files.element);

    // ---------------------------------------------------------- 2 write, 3 check
    const desk = el(doc, "section", "exo-simple-desk");
    const tools = el(doc, "div", "exo-simple-tools");
    tools.setAttribute("role", "toolbar");
    tools.setAttribute("aria-label", "原稿の道具");
    const toolButtons = TOOLS.flatMap((group) => {
      const box = el(doc, "div", "exo-simple-tool-group");
      return group.map((action) => {
        const made = button(doc, action.label, () => { void run(action); });
        // The caret and the selection stay in the manuscript.
        made.addEventListener("mousedown", (event) => event.preventDefault());
        made.dataset.command = action.command;
        box.append(made);
        if (box.parentElement === null) tools.append(box);
        return { action, made };
      });
    });
    const reading = el(doc, "p", "exo-simple-reading", "提出するときの見た目です。ここでは書き直せません。直すときは「書く」にもどります。");
    const editorHost = el(doc, "div", "exo-simple-editor");
    const sheet = el(doc, "aside", "exo-simple-sheet");
    const sheetTitle = el(doc, "h2");
    const sheetBody = el(doc, "div", "exo-simple-sheet-body");
    const sheetHead = el(doc, "div", "exo-simple-sheet-head");
    sheetHead.append(sheetTitle, button(doc, "閉じる", () => { sheetPanel = null; update(); }));
    sheet.append(sheetHead, sheetBody);
    desk.append(tools, reading, editorHost, sheet);

    // ---------------------------------------------------------- 4 submit
    const submit = el(doc, "section", "exo-simple-page");
    const attention = el(doc, "p", "exo-simple-attention");
    const card = (label: string, text: string, command: string): HTMLElement => {
      const made = button(doc, "", press(command), "exo-simple-card");
      made.dataset.command = command;
      made.append(el(doc, "strong", undefined, label), el(doc, "span", undefined, text));
      return made;
    };
    const cards = el(doc, "div", "exo-simple-cards");
    cards.append(
      card("Word ファイルにする", "あとから Word で直せます。提出先が Word を指定しているときに。", "maginalia.document.exportDocx"),
      card("PDF にする", "どのパソコンでも同じ見た目になります。印刷するときにも。", "maginalia.document.exportPdf")
    );
    const before = el(doc, "div", "exo-simple-actions");
    before.append(button(doc, "引用と注の抜けを調べる", press("maginalia.document.preflight")), button(doc, "余白や書式をえらぶ…", press("maginalia.export.openSettings")));
    // The footer says it aloud; here it is large and beside the buttons.
    const outcome = el(doc, "p", "exo-simple-outcome");
    outcome.setAttribute("aria-hidden", "true");
    submit.append(el(doc, "h1", undefined, "提出するファイルを作ります"), attention, before, cards, outcome);

    // ---------------------------------------------------------- pages over the steps
    const over = el(doc, "section", "exo-simple-over");
    const overTitle = el(doc, "h1");
    const overBody = el(doc, "div", "exo-simple-over-body");
    const overHead = el(doc, "div", "exo-simple-over-head");
    const back = button(doc, "← もどる", () => go({ ...place, page: null }));
    overHead.append(back, overTitle);
    over.append(overHead, overBody);
    main.append(choose, desk, submit, over);
    root.append(header, main, footer);

    // ---------------------------------------------------------- state
    const look = (last: string | null): ExoUiSnapshot & Seen => {
      const now = ui.snapshot();
      return { ...now, project: now.documents.some((document) => document.active) ? exo.storage.currentProject() : last };
    };
    let seen = look(null);
    let place: Place = follow({ step: "choose", page: null }, null, seen);
    let tidying = 0;
    let sheetPanel: string | null = null;
    let sheetView: { readonly id: string; readonly view: PanelView } | null = null;
    let page: { readonly id: Page; readonly update: () => void; readonly dispose: () => void } | null = null;
    let deskShown = false;

    function openPage(id: Page): NonNullable<typeof page> {
      if (id === "functions") {
        const functions = createFunctionsPage(exo, doc, (command) => {
          // Back on the document first: many functions act on what is there.
          go({ ...place, page: null });
          void execute(command);
        }, (panel) => showPanel(panel));
        overBody.replaceChildren(functions.element);
        queueMicrotask(functions.focus);
        return { id, update: functions.update, dispose: () => overBody.replaceChildren() };
      }
      const host = el(doc, "div", "exo-simple-service");
      overBody.replaceChildren(host);
      const release = exo.toolkit.mountServiceView(id, host);
      queueMicrotask(() => back.focus());
      return { id, update: () => undefined, dispose: () => { release(); overBody.replaceChildren(); } };
    }

    function closePage(): void {
      const closing = page;
      page = null;
      closing?.dispose();
    }

    function update(): void {
      const disabled = disabledCommands(exo);
      if (page?.id !== (place.page ?? undefined)) {
        closePage();
        if (place.page !== null) page = openPage(place.page);
      }
      const step: Step = place.step;
      const covered = place.page !== null;
      over.hidden = !covered;
      choose.hidden = covered || step !== "choose";
      submit.hidden = covered || step !== "submit";
      const deskNow = !covered && (step === "write" || step === "check");
      desk.hidden = !deskNow;
      desk.dataset.view = step;
      tools.hidden = step !== "write";
      reading.hidden = step !== "check";
      sheet.hidden = step !== "write" || sheetPanel === null;
      // The editor measures itself, and could not while it was hidden.
      if (deskNow && !deskShown) doc.defaultView?.dispatchEvent(new Event("resize"));
      deskShown = deskNow;

      for (const [id, made] of stepButtons) {
        made.disabled = !canGo(id, seen);
        if (!covered && id === step) made.setAttribute("aria-current", "step");
        else made.removeAttribute("aria-current");
      }
      for (const { action, made } of toolButtons) {
        made.disabled = action.command === "maginalia.editor.undo" ? !seen.canUndo
          : action.command === "maginalia.editor.redo" ? !seen.canRedo : disabled.has(action.command);
        const keys = exo.commands.keybindingFor(action.command);
        made.title = made.disabled && action.command === "maginalia.editor.toggleBold" ? "先に、太くしたい文字を選びます"
          : keys === null ? "" : `${action.label}（${keys}）`;
        if (action.args?.panel === SHELF) made.setAttribute("aria-expanded", String(sheetPanel === SHELF));
      }
      if (page !== null) {
        overTitle.textContent = PAGE_TITLES[page.id];
        page.update();
      }
      if (!choose.hidden) {
        place1.textContent = seen.location.slice(0, seen.documents.some((document) => document.active) ? -1 : undefined).map((part) => part.label).join(" › ");
        files.update(ui.panel(FILES), disabled);
      }
      if (!sheet.hidden && sheetPanel !== null) {
        if (sheetView?.id !== sheetPanel) {
          const view = createPanelView(doc, {
            run,
            ...(sheetPanel === SHELF ? { onCurrent: { label: "この引用を原稿に入れる", command: "maginalia.shelf.insertSelectedQuote" } } : {})
          });
          sheetView = { id: sheetPanel, view };
          sheetBody.replaceChildren(view.element);
          queueMicrotask(view.focus);
        }
        sheetTitle.textContent = sheetPanel === SHELF ? "引用を入れる" : ui.panels().find((panel) => panel.id === sheetPanel)?.title ?? "";
        sheetView!.view.update(ui.panel(sheetPanel), disabled);
      } else {
        sheetView = null;
      }
      const active = seen.documents.find((document) => document.active);
      title.textContent = active?.title ?? "";
      status.textContent = plainMessage(seen.saveStatus);
      count.textContent = seen.manuscriptCount ?? "";
      notice.textContent = plainMessage(seen.notice ?? "");
      outcome.textContent = notice.textContent;
      attention.hidden = seen.attentionCount === 0;
      attention.textContent = `出典が見つからない引用が ${seen.attentionCount} 件あります。提出の前に「引用と注の抜けを調べる」で確かめてください。`;
      for (const made of submit.querySelectorAll<HTMLButtonElement>("[data-command]")) made.disabled = disabled.has(made.dataset.command!);
    }

    function go(next: Place): void {
      place = next;
      update();
    }

    async function goStep(step: Step): Promise<void> {
      if (!canGo(step, seen)) return;
      go({ step, page: null });
      // The finished look is a view of core's; every other step has the editor ready to write in.
      if (step === "check") await execute("maginalia.renderer.showPrintView");
      else if (isReading(ui.snapshot())) await execute("maginalia.renderer.showEdit");
    }

    function showPanel(id: string | undefined): void {
      if (id === FILES || !canGo("write", seen)) { void goStep("choose"); return; }
      sheetPanel = id === undefined ? SHELF : id;
      void goStep("write");
    }

    function refresh(): void {
      const now = look(seen.project);
      if (tidying === 0) place = follow(place, seen, now);
      seen = now;
      update();
    }

    // ---------------------------------------------------------- wiring
    const takeDown = (): void => {
      closePage();
      for (const dispose of disposers.splice(0).reverse()) {
        try { dispose(); } catch (error: unknown) { console.warn("simple: take down", error); }
      }
      root.replaceChildren();
      root.classList.remove("exo-simple");
      root.removeAttribute("data-exo");
    };
    try {
      disposers.push(exo.toolkit.mountEditor(editorHost));
      disposers.push(exo.toolkit.setServiceViewPresenter({
        open: async (view: ExoServiceViewId) => { go({ ...place, page: view }); return true; },
        close: async (view) => { if (place.page === view) go({ ...place, page: null }); }
      }));
      const register = (id: string, name: string, handler: (panel?: string) => void | Promise<void>): void => {
        disposers.push(exo.commands.register({ id, title: name, category: "画面", keywords: ["simple", "シンプル"] }, (args) => handler(args?.panel)));
      };
      for (const step of STEPS) register(step.command, `「${step.label}」へ進む`, () => goStep(step.id));
      register("simple.functions.show", "すべての機能を見る", () => go({ ...place, page: "functions" }));
      register("simple.panel.show", "原稿の横に開く", showPanel);
      disposers.push(ui.onDidChange(refresh));
      disposers.push(exo.commands.onDidChange(refresh));
      // A document of another Project is shown beside the manuscript, so its step is the one to see it in.
      let beside = exo.state.context.get("referenceView.document") ?? "";
      disposers.push(exo.state.context.onDidChange((context) => {
        const now = context["referenceView.document"] ?? "";
        if (now === beside) return;
        beside = now;
        if (now === "") return;
        if (canGo("write", seen)) void goStep("write");
        else problem.textContent = "選んだ文書は、「書く」で原稿の横に出ます。先に、書く文書を選んでください。";
      }));
      update();
    } catch (error: unknown) {
      takeDown();
      throw error;
    }
    return takeDown;
  }
};

export const activate: ExoModule["activate"] = (exo, root) => simple.activate(exo, root);
