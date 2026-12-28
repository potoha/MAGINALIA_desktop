# natural N4 (layout persistence) handoff, 2026-12-23

## Where things are
- Worktree: the folder that holds this file (the folder name says n2, the branch is what counts). Branch `natural/n4-layout`, based on `dev-natural` d19b562 (N1-N3 merged; N3 = PR 198).
- N4 is committed on this branch and up as a draft PR to `dev-natural` (2026-12-24). Marking it ready and merging need the Product Owner's OK.
- Left uncommitted on purpose: outputs in `docs/notebooks/n2-*.ipynb` and `n3-*.ipynb` (the owner's runs), `specs/natural-toolbar.md` and the NTB rows in `specs/index.md` (separate toolbar work).

## Done
- Exo protocol 1.2: file storage per Project / app, quarantine, flush before close, file export/import, settings section.
- `exo/natural/src/layout/`: format v1, limits, bundled layouts, persistence, named layouts, controller, manager screen.
- 表示 > 配置 menu, settings section 配置, `natural.layout.*` commands with readings.
- Review (Sonnet): 0 critical, 2 must-fix and 5 of 6 minor fixed. The fixes themselves were not reviewed again.

## Evidence
- PASS: typecheck, build, unit tests of exo/renderer; six natural smokes (layout 17, dock 42, natural 9, theme 62, export 5, workspaces).
- Full vitest after the review fixes (2026-12-24, Windows): one failure, `shelf-native-mutex.test.ts` (the native addon is not built on this PC).
- Flaky, cause unknown: layout smoke once failed at startup (window closed), dock smoke failed now and then on different checks. 17 repeats did not reproduce it. The smokes now print details on failure.
- NOT VERIFIED: the owner's Windows check (`docs/notebooks/n4-natural-layout-check.ipynb`, L1-L8).

## Next step
1. Owner runs the notebook; read `n4-natural-layout-check.result.json`; fix any FAIL.
2. Ask, then mark the PR ready and merge.
3. Then N5 (dedicated windows: export, settings, reviewer, MOD management).

## For the owner to decide (list in the PR)
- 執筆: the design says the bottom pane starts closed; it is open now (as in N3). Recommend keeping it open.
- Layout changes enter the Project's local History, as the design says. Recommend keeping.
- 配置 is its own settings category, not an item under 見た目. Recommend keeping.
- The ✓ stays on a layout after it was rearranged by hand. Recommend keeping.
- Deferred: バージョン情報 (2c), core has no `getAboutInfo()` yet.
- `MAGINALIA_IDE/plan` has no natural entry, so nothing was written back.
