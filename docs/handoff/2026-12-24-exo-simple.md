# exo simple: handoff 2026-12-24

## Where things are
- Branch `claude/project-thread-onrlov`, PR 208, stacked on PR 207. Merge order: 201, 202, 203, 204, 207, 208.
- Design, comparison with other ideas and open decisions: `docs/design/exo-simple.md`.
- Windows check for the owner: `docs/handoff/exo-simple-human-notes.ipynb`, built by `build_exo_simple_note.py` (pinned by TARGET).

## Evidence (Linux container, not Windows)
- Typecheck and build pass.
- Smokes with no FAIL: exo-simple 27, natural dock 46, reach 22, export 5, exo-natural 9, window 104, writing-stats 18. Not run: natural theme, layout, workspaces, titlebar.
- Whole vitest: 2457 passed, 32 failed, 44 skipped. The 32 are the known Linux failures that PR 205 fixes: Collector 27, export-docx 4, repository-service.copy 1.
- Memory (PSS) and time to an open document: classic 432 MB, 0.94 s; natural 449 MB, 1.16 s; simple 431 MB, 0.95 s.

## NOT VERIFIED
- Windows, Japanese IME, a real Reviewer inside the screen (the container only shows why it is missing), and DOCX from simple (it fails in this container; export-docx tests fail here too).

## Notes for the next change
- PR 206 is on another stack and conflicts with this one in 8 files, the same number as with PR 207 alone. The two access maps are generated: rebuild them with the two `build-access-map.mjs` scripts.
- `functions.ts`, `words.ts` and `run.ts` moved from `exo/natural/src` to `packages/toolkit/src`.
