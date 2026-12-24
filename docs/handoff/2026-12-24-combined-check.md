# Combined check of the unmerged PRs: handoff 2026-12-24

## Where things are
- Branch `claude/project-thread-v4x9hf`, from dev0.2.x `cc53c73`. It contains the heads of PRs 197, 201 to 208 and 210, and dev-natural.
- Checked version: `3d2d3e8`. Later commits add the notebook, this file, and the changes under "Added after the checked version".
- Windows check for the owner: `docs/handoff/combined-check-human-notes.ipynb`, built by `build_combined_check_note.py` (pinned by TARGET). It replaces the per-PR notebooks for these PRs. Answers land in `combined-check-result.json` next to the notebook.
- Not included: 209 (its fixes arrived after the check started), 199, 185, 153, 162.

## Changes made because of combining
| Change | Between |
|---|---|
| Opening the Reviewer took an annotation id in one PR and a window id in the other. It now takes both, so 「この引用の誤りを直す…」 also reaches the quotation in natural's separate window and simple's page | 206 and 202 |
| natural and simple still said Workdesk; they now say Research Table | natural stack and dev0.2.x (194) |
| The image size and alignment commands and 字下げしない have a place in the list of functions | 197 and 204, 208 |
| The image preview follows the single CodeMirror surface | 197 and 210 |
| Smoke expectations: 脚注1 in `editor-cm6-smoke` (wrong since 206), Research Table in `exo-natural-reach-smoke` | 206; 204 and 194 |
| New `smoke:exo-combined`: the editor features inside natural and simple | all |

The first row is the only real defect. None of these can go back to a single PR without the other, so they stay in this branch. The exception is 脚注1, which belongs to 206.

## Evidence (Linux container, not Windows)
- PASS: typecheck, build; vitest 2,544 passed, 71 skipped, 0 failed; package tests 64 passed; Reviewer pytest 540 passed, 6 skipped.
- PASS: every Electron smoke that was run, except the next line.
- FAIL: `project-smoke`, "remembered Project and saved file after restart". It fails the same way on dev0.2.x, on 206 and on the natural stack alone: the test expects another file than the last active one. Not fixed.
- Median of 3 starts to an open document, and memory (PSS): classic 769 ms, 415 MB; natural 955 ms, 446 MB; simple 728 ms, 407 MB.
- The notebook was run in the container from the clone to the sample app. The Windows-only parts (window list, clipboard, native lock, the real Shelf chapter with a real profile) were not run on Windows.
- NOT VERIFIED: anything on Windows, a real IME, Word, real NDLOCR, `h5-smoke`, the installer and its size (compare it when the 0.3.0 exe is built).

## Added after the checked version
The Product Owner asked for these on 2026-12-25 (JST), while the notebook was running on `3d2d3e8`. The notebook and its results do not cover them.
- The logo mark stands left of MAGINALIA in natural's header, in the title strip and in the rescue screen, and before the steps in simple. Dark themes get `logo-mark-dark.png`; classic's brackets were nearly invisible there. Screens draw `var(--brand-mark-image)`, which core sets.
- The document tabs of natural close with a × (tooltip and accessible name: 閉じる).
- Linux: vitest, and the smokes exo-combined, natural dock, titlebar, exo-natural and brand-progress pass. Windows: NOT VERIFIED. To check: the mark in the three screens in the paper and night themes, and that the × closes a tab.

## Seen, not changed
- The context menu and the floating bar still show some English command names (Set Paragraph, Undo, Refresh References).
- The document-wide image alignment can be set only in classic's Properties.

## Merge, after the Windows check passes
Use one merge of this branch. It holds the resolved conflicts, so nothing has to be resolved again.
1. If fixes were needed, commit them here, not on the old branches.
2. Change the base of 197, 201 to 208 and 210 to `dev0.2.x`. GitHub marks a PR as merged only when its base receives its commits.
3. Merge this branch's PR into `dev0.2.x` with **a merge commit**. Squash or rebase would lose the link, and the ten PRs would stay open.
4. Check that the ten PRs show as merged. Close by hand, with a link to this PR, any that does not.
5. dev-natural is then contained in dev0.2.x. Move new natural work to dev0.2.x.
6. Run typecheck, build and vitest once on the merged dev0.2.x.

If only some PRs pass, merge in this order and resolve again: 197, 206, 201, 202, 203, 204, 207, 208, 210; 205 at any point after dev-natural. The conflicts are:
- 206 into dev0.2.x after 197: `specs/index.md`.
- The natural stack after 206: `cm6-editor.css`, `cm6-editor/renderer/register.ts`, `main.ts`, `preload-api.ts`, `renderer/command-readings.ts`, `renderer/main.ts`, `reviewer-view-controller.ts` and its test, `docs/design/exo-access-map.md`, `specs/index.md`.
- Take the resolved text from this branch (`git show 10af52f:<path>`). Do not merge the two access maps by hand: run `node exo/classic/scripts/build-access-map.mjs` and `node exo/natural/scripts/build-access-map.mjs`. Recount the totals in `specs/index.md`.

## PR 209 afterwards
- Its head moved from `0769af1` to `683c2d4` during this work, with fixes for the review findings. That version has not been reviewed again.
- Merge it after this branch, by merging dev0.2.x into it. `git merge-tree` shows conflicts in 9 files: `cm6-surface.ts`, `live-preview.ts`, cm6-editor `register.ts`, theme `register.ts`, `main.ts`, `renderer/main.ts`, `reviewer-view-controller.ts`, `docs/design/exo-access-map.md`, Reviewer `db.py`.
- Drop its lazy loading of Monaco (`shouldApplyEditorTheme`, `syncEditorTheme` and their test): 210 removed Monaco.
- In `reviewer-view-controller.ts` keep `open(windowId?, annotationId?)`. In `db.py` keep both the correction methods of 206 and the approval checks of 209.
- `replaceDocument` must keep the previous decorations (PR 188). Run `editor-cm6-render-smoke`, `quote-correction-smoke` and `exo-combined-smoke` after the merge.

## Plan
The canonical plan (MAGINALIA_IDE/plan) is only on the owner's PC, so it was not updated.
