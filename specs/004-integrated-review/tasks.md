# Tasks: Quote review inside the main screen, with queued OCR

Tests are included because the constitution requires a test per requirement. US = user story in [spec.md](./spec.md). Write each test before its code. Each phase is one commit series that leaves the app working.

## Phase 1: Setup

- [ ] T001 Verify the base, read AGENTS.md, then the specs named in plan.md. Assign requirement IDs (REV-60 onward, ORQ-10 onward) for FR-001 to FR-021 and list the mapping in specs/004-integrated-review/requirement-map.md
- [ ] T002 [P] Write the FR-007 parity list with the present control, its endpoint and its new place in specs/004-integrated-review/parity.md
- [ ] T003 On Windows, run the packaged NDLOCR-Lite exe with `--sourcedir` on two test images; record the result in specs/004-integrated-review/research.md. On Linux mark NOT VERIFIED and go on

## Phase 2: Foundational

- [ ] T004 Feature skeleton in apps/desktop/src/features/quote-review/{manifest.ts,shared,main,renderer}; registration calls only in apps/desktop/src/main.ts and apps/desktop/src/renderer/main.ts
- [ ] T005 Sidecar client and IPC (contracts/ipc.md) with tests for sender check, error mapping and no path or token leak in apps/desktop/src/features/quote-review/main/
- [ ] T006 [P] The two settings (data-model.md) with tests in apps/desktop/src/features/quote-review/renderer/
- [ ] T007 Exo protocol 1.9 in packages/exo-protocol/src/index.ts and docs/exo-sdk/; an exo built for 1.8 still loads

## Phase 3: US1 review in the same screen (P1) — first deliverable

- [ ] T008 [US1] Top-bar switch and main-view host in exo/natural/src/chrome.ts and dock.ts; the dock stays mounted and inert
- [ ] T009 [US1] Queue list, image pane with overlays and zoom, form in apps/desktop/src/features/quote-review/renderer/
- [ ] T010 [US1] Save on leaving a field; approve, then next; partial-failure message (US1 scenario 4)
- [ ] T011 [US1] The command layer of contracts/commands.md, rules 1 to 6: register first, then bind every control by `data-command`; names, readings, specs/commands.md rows, access maps and the coverage test. Later phases add their commands in the same commit as their controls
- [ ] T012 [US1] `openReviewerAt` opens the quotation in the new view; remove the Reviewer window from exo/natural/src/windows/
- [ ] T013 [US1] Mount the same view in classic and simple through apps/desktop/src/renderer/service-views.ts
- [ ] T014 [US1] Electron smoke apps/desktop/test/quote-review-smoke.mjs: one window, editor state kept, file bytes unchanged after 20 switches, dialog above the photo

**Checkpoint**: show the Product Owner. OCR still runs one page at a time here.

## Phase 4: US2 queued OCR (P1)

- [ ] T015 [P] [US2] `recognize_many` with fallback in sidecars/reviewer/src/marginalia_reviewer/ocr.py; tests with a fake engine: order, missing JSON, wrong size, timeout, one launch counted
- [ ] T016 [US2] Use it for bands and selected regions in layout_probe.py and app.py; keep `--ocr-page` (page_ocr.py, OCR-09) working
- [ ] T017 [US2] Queue, worker, migration and endpoints in new ocr_queue.py, db.py and app.py; tests: order, pause, restart, failure goes on, trashed page, concurrent enqueue, one process only, FR-017
- [ ] T018 [US2] Many files by drop and by dialog, a result per file, the check, auto start in features/quote-review/{main,renderer}
- [ ] T019 [US2] Progress in the view and in the status bar; stop; read all
- [ ] T020 [US2] Extend the smoke with a fake engine: 3 files, one broken, no further click
- [ ] T021 [US2] Compare old and new text with orq_eval.py on the fictional images; measure time and typing delay. Real Windows pages are NOT VERIFIED until the Product Owner runs quickstart.md

## Phase 5: US3 tidy (P2)

- [ ] T022 [US3] Three groups, first ready quotation opened, その他 menu, empty state, combine candidates as a count
- [ ] T023 [US3] Japanese wording pass over the view, status texts in renderer/main.ts that still say "Reviewer opened…", and docs; narrow window (1024×640) check

## Phase 6: US4 debug setting (P2)

- [ ] T024 [US4] Gate every FR-019 item and its commands; a test that lists them and finds none when off
- [ ] T025 [US4] Errors stay understandable when off (US4 scenario 3)

## Phase 7: Polish

- [ ] T026 Walk parity.md. Only when every row passes, remove the old UI and the native view (plan.md, Design 7) and repair apps/desktop/src/h5-smoke.ts and other callers
- [ ] T027 Carry requirements into specs/reviewer.md, ocr-reading-quality.md, settings-panel.md, natural-windows.md, commands.md and index.md, with tests citing IDs
- [ ] T028 [P] Manual chapters in manual/ that describe the Reviewer window
- [ ] T029 `/speckit-converge`, full test suite, type check, smokes; write the PASS / FAIL / NOT VERIFIED table and the plan write-back text
