# Tasks: word gallery and writing record

Needs 005 phases 1 to 3 in the base. Tests are included because the constitution requires a test per requirement. US = user story in [spec.md](./spec.md). Write each test before its code.

## Phase 1: Setup

- [ ] T001 Verify the base, read AGENTS.md and the specs named in plan.md; create specs/word-gallery.md with WGL IDs mapped to FR-001 and FR-007 to FR-023

## Phase 2: US1 the record in the library (P1) — first deliverable

- [ ] T002 [US1] Section table, switch and remembered section in apps/desktop/src/features/quote-library/renderer/ (FR-001)
- [ ] T003 [US1] Separate the panels of apps/desktop/src/features/writing-stats/renderer/stats-dialog.ts from the dialog and mount them in the section; remove the dialog (FR-002 to FR-006)
- [ ] T004 [US1] Route every present entry point to the section; update exo-ui-state.ts, exo/natural panels, access maps, tutorial steps that open the record
- [ ] T005 [US1] Extend apps/desktop/test/writing-stats-smoke.mjs: a record written by the previous build shows the same figures and titles (SC-001)

## Phase 3: US2 looking at words (P1)

- [ ] T006 [US2] `choose-words.ts` with tests (Japanese, English, no punctuation, emoji, always a substring, same input same output). Show the output for about 50 fictional passages to the Product Owner and stop until they answer
- [ ] T007 [US2] `main/passages.ts` on the index helpers: what is left out (FR-007), limits, unreadable Projects, cache, change check
- [ ] T008 [US2] [P] `geometry.ts`: loop, distance scale, nearest word in a direction, hit test
- [ ] T009 [US2] Commands of contracts/commands.md registered before their controls, with readings, specs/commands.md rows, access maps and the coverage test
- [ ] T010 [US2] View with time order, pan, passage on hover and focus, detail, kinds, filters of 005. Measure 3,000 words as DOM first; use Canvas with the DOM list if SC-002 fails
- [ ] T011 [US2] Word list for reading and keyboard use (FR-021), reduced motion, drift setting, pause when hidden
- [ ] T012 [US2] Smoke apps/desktop/test/word-gallery-smoke.mjs: counts, keyboard-only path, open source, files unchanged, SC-002 and SC-007

## Phase 4: US3 time and links (P2)

- [ ] T013 [US3] `links.ts` with caps and weak links; words without links stay
- [ ] T014 [US3] Worker arrangement with five stops, seed, cache; licence check of the dependency; typing delay during the first run (SC-003)
- [ ] T015 [US3] Slider with keyboard and spoken values; same arrangement after restart

## Phase 5: US4 lucky (P2)

- [ ] T016 [US4] `lucky.ts`, `seen-store.ts`, movement to the word, clearing after confirmation

## Phase 6: US5 choosing the words (P3)

- [ ] T017 [US5] `highlight-store.ts` for Shelf and Project on the shared store helpers; anchor lookup, unresolved items kept; tests on real folders
- [ ] T018 [US5] Choose by candidate or by selecting text in the detail, reset, undo

## Phase 7: Polish

- [ ] T019 Empty and partial states, wording, narrow window, both themes
- [ ] T020 Carry requirements into specs/word-gallery.md, writing-stats.md (STA-02, STA-06), quote-library.md, index.md and commands.md; manual chapter
- [ ] T021 `/speckit-converge`, full test suite, type check, smokes; PASS / FAIL / NOT VERIFIED table; plan write-back text and the update for #114
