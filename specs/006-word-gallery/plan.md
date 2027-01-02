# Implementation Plan: word gallery and writing record in the library

**Branch**: `claude/project-thread-j5a180` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## Summary

The library view of 005 gets three sections: quotations, the word gallery, and the writing record. The record is moved from its dialog into a section without touching counting or storage. The gallery is a new module, `features/word-gallery`, that draws short fragments of quotations and of the person's own manuscripts and arranges them between time and citation links.

## Technical Context

**Language/Version**: TypeScript (Electron main / preload / renderer / Worker)
**Primary Dependencies**: `features/quote-library` (005), `features/library-index`, `features/writing-stats`; proposed new dependency `d3-force` ([research.md](./research.md) R3)
**Storage**: `word-highlights.json` in the Shelf and in Projects; caches and seen dates in `userData`
**Testing**: Vitest, real-Electron smoke, frame timing in Electron
**Target Platform**: Windows 10/11; Linux container for development
**Project Type**: desktop app
**Performance Goals**: SC-002, SC-003, SC-007
**Constraints**: offline, no AI, 8 GB laptops, working memory target 500 MB for the whole application
**Scale/Scope**: 3,000 words as the target, 5,000 as the limit

## Constitution Check

| Principle | Result |
|---|---|
| I. Local-first, portable | PASS. Chosen words are versioned JSON beside what they describe, with relative paths. |
| II. Never damage the manuscript | PASS. Manuscripts are read only; opening uses the normal document command. Shelf and Project data stay apart. |
| III. No developer knowledge | PASS. [contracts/commands.md](./contracts/commands.md). |
| IV. Spec and code together | New `specs/word-gallery.md` (WGL-01 onward); `writing-stats.md` STA-02, STA-06 and `quote-library.md` updated; `index.md`, `commands.md`. |
| V. Honest evidence | Speed on the Product Owner's PC and the quality of the chosen words are NOT VERIFIED until tried. |
| VI. Bounded scope | No AI links (#62), no importer text, no record sync. |

**Canonical plan**: `MAGINALIA_IDE/plan/31` lists the gallery under a future major release. The Product Owner's instruction of 2027-01-02 supersedes that row; write it back, with the three answers to #114's open questions, after acceptance.

## Design

1. **Sections.** One small table in `features/quote-library/renderer/` (ID, title, mount, unmount). Each section keeps its own state; unmounting the gallery stops its Worker and frames.
2. **Record.** Split `stats-dialog.ts` into panels and shell. Mount the panels in the section; remove the shell. The existing command IDs open the section.
3. **Passages.** `main/passages.ts` per R1. Paragraphs come from the shared Markdown structure code, not from a new regular expression. Include the quote IDs found in each paragraph.
4. **Words and links.** Pure functions in `shared/`: choose, link, rank to 5,000, lucky weight.
5. **Arrangement and drawing.** R3 and R4. Loop, distance scale and hit testing are pure functions with tests.
6. **Filters.** The gallery receives the filtered quote IDs from 005's model and applies free text and Project to own text.
7. **Chosen words.** `main/highlight-store.ts` with the store helpers of 005's `tag-store.ts`. Extract shared helpers instead of copying.

## Project Structure

```text
apps/desktop/src/features/word-gallery/
├── manifest.ts
├── shared/      # ipc-contract.ts, choose-words.ts, links.ts, geometry.ts, lucky.ts
├── main/        # word-gallery-main.ts, passages.ts, highlight-store.ts, seen-store.ts
└── renderer/    # register.ts, view, canvas, word list, detail, arrange.worker.ts, css
apps/desktop/src/features/writing-stats/renderer/   # panels separated from the dialog shell
apps/desktop/src/features/quote-library/renderer/   # section table
specs/word-gallery.md
```

**Structure Decision**: a new module. `main.ts` and `renderer/main.ts` get a registration call only.

## Complexity Tracking

| Addition | Why needed | Simpler alternative |
|---|---|---|
| Worker and `d3-force` | 3,000 words with collision must not delay typing (SC-003) | Fixed rows by date: keeps US2, cannot do US3 |
| Canvas with a DOM list | frame time with 3,000 words, and FR-021 | DOM only: try it in T010 first; keep it if SC-002 holds |
