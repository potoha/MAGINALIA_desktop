# Tasks: Quote library

Needs 004 phases 1 to 3 in the base. Tests are included because the constitution requires a test per requirement. US = user story in [spec.md](./spec.md). Write each test before its code.

## Phase 1: Setup

- [ ] T001 Verify the base, read AGENTS.md and the specs named in plan.md; create specs/quote-library.md with QLB IDs mapped to FR-001 to FR-024
- [ ] T002 Test that a Shelf holding `.maginalia/quote-tags.json` opens, syncs and accepts Collector and Reviewer writes (research.md R1). If it does not, stop and report

## Phase 2: Foundational

- [ ] T003 [P] `date` and `sourceKind` in apps/desktop/src/features/library-index/{main/builder.ts,shared/model.ts}, version raised, old cache rebuilt
- [ ] T004 [P] Pure model (fold, filter, facets, sort, group) in apps/desktop/src/features/quote-library/shared/model.ts with tests on 5,000 generated rows
- [ ] T005 `list` channel and change push in apps/desktop/src/features/quote-library/main/; alias and ID counted once; nothing cut silently; old-format quotations included with unknown date or kind (FR-024)
- [ ] T006 "library" service view in packages/exo-protocol, service-views.ts, and the third switch in exo/natural; classic and simple open it where the Reviewer view is shown

## Phase 3: US1 see and search (P1) — first deliverable

- [ ] T007 [US1] Windowed list with cards, table and by-book modes in features/quote-library/renderer/
- [ ] T008 [US1] Search, sort, counts, empty and error states
- [ ] T009 [US1] The command layer of contracts/commands.md (rules of 004): register first, then bind every control by `data-command`; names, readings, specs/commands.md rows, access maps and the coverage test. Later phases add their commands in the same commit as their controls
- [ ] T010 [US1] Smoke apps/desktop/test/quote-library-smoke.mjs: count, modes, search, SC-002 and SC-006 timings

## Phase 4: US2 tags (P1)

- [ ] T011 [US2] Tag store with the write lock, fresh re-apply, atomic replace, versions, broken file, in main/tag-store.ts; tests on real folders, with two writers
- [ ] T012 [US2] Suggestions and folding in shared/tag-names.ts
- [ ] T013 [US2] Tagging one and many, undo, rename, merge, delete in the view
- [ ] T014 [US2] Smoke: 100 tag operations leave every other Shelf file byte-identical; restart; copied Shelf

## Phase 5: US3 filters (P1)

- [ ] T015 [US3] Facet column, all / any for tags, ranges, chips, `tag:` in the query parser
- [ ] T016 [US3] Saved filters

## Phase 6: US4 detail and use (P2)

- [ ] T017 [US4] Detail pane, image or URL, uses, copy with source
- [ ] T018 [US4] Insert one and many at the remembered position through the present path; correct through the present service; open a use; missing document or Project shows a recoverable state (FR-023)
- [ ] T019 [US4] Live refresh that keeps selection and scroll
- [ ] T020 [US4] Test that memo and tags never reach export, publication or AI payloads

## Phase 7: US5 tags at review (P3)

- [ ] T021 [US5] Tag field in features/quote-review/renderer/ and main/pending-tags.ts; late sync, restart and trash cases

## Phase 8: Polish

- [ ] T022 Wording, keyboard and narrow-window pass; FR-021 behind the debug setting
- [ ] T023 Carry requirements into specs/quote-library.md, library-index.md, index.md and commands.md; manual chapter
- [ ] T024 `/speckit-converge`, full test suite, type check, smokes; PASS / FAIL / NOT VERIFIED table, plan write-back text and a draft ADR for the tag file
