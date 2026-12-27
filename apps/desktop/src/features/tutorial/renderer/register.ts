/** Wires the tutorial: its commands, the card, the ring, and the clock that notices what the person has done. */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { TUTORIAL_BACK, TUTORIAL_BASICS, TUTORIAL_CATEGORY, TUTORIAL_CLOSE, TUTORIAL_COMMANDS, TUTORIAL_DO_IT, TUTORIAL_NEXT, TUTORIAL_OPEN } from "../manifest";
import { BASICS } from "../shared/basics";
import { createTutorialEngine, type TutorialEngine, type TutorialTools } from "../shared/engine";
import { createCard, type TutorialCard } from "./card";
import { PICTURES } from "./pictures";
import { createRing, findTarget, type TutorialRing } from "./ring";
import "./tutorial.css";

const TICK_MS = 200;

export interface RegisterTutorialDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly execute: (command: string) => void;
  /** Sets the context key `tutorial.active`, which the card's commands wait for. */
  readonly setActive: (active: boolean) => void;
  readonly tools: TutorialTools;
}

export function registerTutorial(deps: RegisterTutorialDeps): void {
  let card: TutorialCard | null = null;
  let ring: TutorialRing | null = null;
  let engine: TutorialEngine | null = null;
  let clock: ReturnType<typeof setInterval> | null = null;

  const draw = (): void => {
    if (card === null || engine === null) return;
    const view = engine.view();
    card.showStep(view);
    // A window that asks something comes first: nothing behind it can be pressed.
    const asking = deps.document.querySelector("dialog:modal") !== null;
    const target = asking || view.busy ? null : findTarget(deps.document, view.targets);
    ring?.show(target);
    card.place(target?.getBoundingClientRect() ?? null);
  };
  const close = (): void => {
    if (clock !== null) clearInterval(clock);
    clock = null;
    engine = null;
    ring?.dispose();
    ring = null;
    card?.dispose();
    card = null;
    deps.setActive(false);
  };
  const open = (): TutorialCard => {
    close();
    card = createCard(deps.document, (id) => PICTURES[id] ?? "", deps.execute);
    deps.setActive(true);
    return card;
  };
  const act = (work: (current: TutorialEngine) => Promise<void>) => async (): Promise<void> => {
    const current = engine;
    if (current === null) return;
    const working = work(current);
    draw();
    await working;
    if (current.finished() && engine === current) close();
    else draw();
  };

  const handlers: Record<string, () => void | Promise<void>> = {
    [TUTORIAL_OPEN]: () => open().showLevels(),
    [TUTORIAL_BASICS]: async () => {
      open();
      ring = createRing(deps.document);
      const started = engine = createTutorialEngine(BASICS, deps.tools);
      clock = setInterval(() => { void started.tick().catch((error: unknown) => console.warn("tutorial", error)).then(draw); }, TICK_MS);
      await started.start();
      draw();
    },
    [TUTORIAL_NEXT]: act((current) => current.next()),
    [TUTORIAL_BACK]: act((current) => current.back()),
    [TUTORIAL_DO_IT]: act((current) => current.doIt()),
    [TUTORIAL_CLOSE]: close
  };
  for (const command of TUTORIAL_COMMANDS) {
    deps.commandRegistry.register({ ...command, category: TUTORIAL_CATEGORY }, handlers[command.id]!);
  }
}
