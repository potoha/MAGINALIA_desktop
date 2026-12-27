# Implementation Handoff Report: basics tutorial (TUT-01 to TUT-08)

- Request: PO, 2026-12-26. Three levels are planned; only 基礎 was asked for now.
- Branch: `claude/project-thread-b0q9m0`, stacked on `claude/project-thread-hux3ec` (PR #220).
- Specification: `specs/tutorial.md`.

## What was built

`apps/desktop/src/features/tutorial/`

- `shared/engine.ts`: steps, completion, going back, and the guard for the practice manuscript. No DOM.
- `shared/basics.ts`: the script (15 pages) as words, command ids and ring targets.
- `renderer/card.ts`, `ring.ts`, `register.ts`: the floating card, the ring, the six commands, and a 200 ms clock that runs only while the tutorial is open.
- `main/tutorial-main.ts`: adds the three bundled quotations with the first-run setup's add-only routine.
- `renderer/pictures/`: six pictures of the real Capture and Reviewer. The page of text in them is a specimen made for this, not a scan.

Outside the feature:

- `maginalia.workdesk.createProject` and `maginalia.explorer.new*` accept an optional `title` and then do not ask for it.
- natural's panel buttons carry `data-command`, as its toolbar and menus already did.
- The level chooser opens once after the first-run setup, over 「マキナの置き手紙」. It is also in the ヘルプ menu.

## Decisions made here (not confirmed by the PO)

- "Commands as used in the tests" was read as the command registry.
- A quotation is inserted at the end of the practice manuscript, and the line 「さいわいとは何か」 is written for the heading step.
- 初級 and 応用 are listed as 準備中 so that the three levels can be seen.

## Checks (Linux container)

| Check | Result |
| --- | --- |
| Typecheck, build | PASS |
| Desktop unit tests (2,710 passed, 71 skipped); toolkit (9 passed) | PASS |
| `smoke:tutorial`: classic, natural, simple, each automatic and by mouse, from an empty profile to a PDF on disk | PASS |
| `smoke:first-run`, exo-natural-reach, exo-natural-explorer, exo-simple smokes | PASS |
| Windows, a real Japanese IME, native dialogs, the installed build | NOT VERIFIED |

The smokes replace the native folder and save dialogs, and switch the screen through stored state rather than the chooser.

## Known limits

- Switching the screen reloads the page and ends the tutorial.
- The ring cannot reach buttons in natural's detached windows.
- The bundled quotation from 『新編 銀河鉄道の夜』 has an Aozora path as its page label, so the citation reads 「p.aozora/000081/card456/…」. This is existing seed data and was not changed.

## Plan write-back

`MAGINALIA_IDE` could not be written: its remote is empty. Text to add to the plan: "Tutorial levels are 初級, 基礎 and 応用 (PO 2026-12-26). 基礎 is implemented as `features/tutorial` (TUT-01 to TUT-08); 初級 and 応用 are not started."

## Next

1. The PO runs `docs/handoff/tutorial-human-notes.ipynb` on Windows.
2. Write the scripts of 初級 and 応用 as further `TutorialScript` values; the engine and the card do not need to change.
