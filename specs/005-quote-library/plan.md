# Implementation Plan: Quote library

**Branch**: `claude/project-thread-j5a180` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## Summary

A new main view, `apps/desktop/src/features/quote-library/`, lists every quotation of the Private Shelf in cards, a table or by book. Shelf records stay read-only for this feature. User tags live in one versioned side file inside the Shelf folder; kind and Project labels are derived. The list is joined in the main process from the Library Index, filtered and drawn in the renderer with a windowed list.

## Technical Context

**Language/Version**: TypeScript (Electron main / preload / renderer)
**Primary Dependencies**: `features/library-index` (index, citation use, query parser), `shelf-native-write-lock.ts`, `features/quote-correction`, the `maginalia.shelf.insertSelectedQuote` path. No new dependency.
**Storage**: `<Shelf>/.maginalia/quote-tags.json` ([data-model.md](./data-model.md)); saved filters and view choice in user settings storage
**Testing**: Vitest (pure model, tag store on real temporary folders), real-Electron smoke
**Target Platform**: Windows 10/11; Linux container for development
**Project Type**: desktop app
**Performance Goals**: spec SC-002, SC-006
**Constraints**: offline; no write to Book or Annotation files; 8 GB laptops
**Scale/Scope**: 5,000 quotations as the target, 50,000 index entries as the existing hard limit

## Constitution Check

| Principle | Result |
|---|---|
| I. Local-first, portable | PASS. Tags are plain JSON with a version, inside the Shelf, without absolute paths. |
| II. Never damage the manuscript | PASS. Only insertion and correction touch other files, through the existing commands. |
| III. No developer knowledge | PASS. [contracts/commands.md](./contracts/commands.md). |
| IV. Spec and code together | New `specs/quote-library.md` with IDs QLB-01 onward; rows in `index.md` and `commands.md`; `library-index.md` D-LIX-05 and its known limit updated. |
| V. Honest evidence | Speed on the Product Owner's PC and Drive-synced Shelves are NOT VERIFIED until tried. |
| VI. Bounded scope | No schema change, no deletion, no image materials. |

**Canonical plan**: checked `MAGINALIA_IDE/plan/24_RESEARCH_LIBRARY_SHELF.md` sections 1 to 8, 13, 14 and issues #43, #44, #46, #114, #117, #122 (table in spec.md). Compatible: centre view with Shelf View (本ごと) and Collection View (カード), bibliography before ISBN, live navigation through the normal document path, rebuild never modifies sources. Differences to write back after implementation: a table mode is added; tag storage (open in #122) is decided as a Shelf side file, which needs an ADR once the Product Owner confirms.

## Design

1. **Data.** `features/library-index/main/builder.ts` already reads Books, Annotations, both quote IDs and every QuoteRef. Extend its quote entries with `date` (`get.date`) and `sourceKind`, raise `LIBRARY_INDEX_VERSION`, and let the existing version check rebuild old caches. Do not write a second Shelf reader.
2. **List IPC.** A new channel returns all quotation rows, not the 200-capped search ([contracts/ipc.md](./contracts/ipc.md)). Rows are joined with use counts (an ID and its alias count as one) and tag IDs in main. If the index reached `MAX_INDEX_ENTRIES`, say so in the view; never cut silently.
3. **Renderer model.** Pure functions in `shared/`: fold, filter, facet counts (each facet counted with its own choice left out, tags under "all" counted as the result of adding them), sort, group by book. Free text uses the existing query parser and folding of `library-index/shared/model.ts`, with `tag:` / `タグ:` added.
4. **Drawing.** Windowed rows for all three modes; a card row has a fixed column count per width and measured heights. A mode is one entry in a small table (ID, title, draw function), so a mode can be added without touching search, filters or selection. [006](../006-word-gallery/plan.md) then adds the word gallery and the writing record as sections beside this whole view: keep the view mountable and its filter result readable from outside. The image pane and detail follow 004's layout and theme variables.
5. **Tag store.** `main/tag-store.ts`. Writes run inside `withNativeShelfWriteSection`, re-read the file, compare the SHA-256 the change was based on, re-apply the operation (not the whole state) on the fresh content, then replace atomically. Operations: create, assign, unassign, rename, merge, delete. Each returns its inverse for undo.
6. **Actions.** Insertion calls the present insert path with an explicit quote ID at the remembered editor position. Correction calls `maginalia.shelf.correctSelected`'s service. Opening a use goes through the normal document command.
7. **Tags at review.** The review form keeps draft tags by Reviewer `annotationId` in the sidecar-independent file `userData/quote-library/pending-tags.json`; when the Shelf sync reports the matching `ann:` ID, main assigns them and removes the draft.

## Project Structure

```text
apps/desktop/src/features/quote-library/
├── manifest.ts
├── shared/      # ipc-contract.ts, model.ts (pure), tag-names.ts (normalising)
├── main/        # quote-library-main.ts, tag-store.ts, pending-tags.ts
└── renderer/    # register.ts, view, facets, windowed list, detail, tag dialogs, css
apps/desktop/src/features/library-index/   # two fields, `tag:` in the parser
packages/exo-protocol/src/index.ts         # "library" added to ExoServiceViewId (1.9 or next)
specs/quote-library.md                     # maintained requirements
```

**Structure Decision**: a new feature module; `main.ts` and `renderer/main.ts` get a registration call only.

## Complexity Tracking

None.
