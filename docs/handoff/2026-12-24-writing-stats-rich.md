# Writing record: dashboard and titles, handoff 2026-12-24

## Where things are
- Branch `claude/project-thread-wr27s4`, stacked on `claude/project-thread-q9oqda` (PR 204). Merge order: 201, 202, 203, 204, then this one. Final target `dev-natural`.
- Spec: `specs/writing-stats.md`, STA-06 to STA-10 and D-STA-06 to D-STA-09. Origin: issue #76 (closed) and the owner's request of 2026-12-24.
- Windows check for the owner: `docs/handoff/writing-stats-rich-human-notes.ipynb`, built by `build_writing_stats_rich_note.py`.

## Done
- 「執筆の記録」 has four views: figures with a 53-week calendar, charts (day / month / year, and hour of day), a table, and titles.
- Pasted text (characters and UTF-8 bytes) and the hour of typing are counted apart. The stored key and version are unchanged; older records load as they are.
- 30 titles in three tiers. Progress and dates are computed from the daily counters (`shared/achievements.ts`), nothing extra is stored. The ten ids of 0.2.14 are kept.
- A notice of six seconds when a title is reached. It never takes the focus. One reached title can be displayed in the view and in the exo panel `record`.
- New commands: `maginalia.writingStats.openTitles`, `maginalia.writingStats.toggleNotices`. Both access maps are regenerated.

## Evidence (Linux container, not Windows)
- PASS: typecheck, build, writing-stats smoke 18, natural reach smoke 22, natural dock smoke 46.
- Whole vitest: 2443 passed, 32 failed, 44 skipped. The failures are the known Linux ones (Collector 27, export-docx 4, repository-service.copy 1), which PR 205 addresses.
- The five calendar steps pass a contrast and lightness check in the four bundled themes.
- Notebook: generated and every code cell compiles; it has not been run on Windows.

## NOT VERIFIED
- Real Windows, a real Japanese IME, and a screen reader.

## Left
- Merging with PR 206 conflicts in the generated `docs/design/exo-access-map.md`: run both `build-access-map.mjs` scripts again.
- The view is a dialog in both exos. It could become a natural work window later.
- Canonical plan write-back to MAGINALIA_IDE was not done: that repository has no commits in this container.
