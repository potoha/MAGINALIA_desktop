# Implementation Plan: Quote review inside the main screen, with queued OCR

**Branch**: `claude/project-thread-j5a180` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## Summary

Replace the native Reviewer web view (a separate window in natural) with a view drawn in the renderer's own DOM by a new feature module, `apps/desktop/src/features/quote-review/`. The Python sidecar stays the authority for captures, OCR and approval; the main process is its only client. The sidecar gets a durable one-worker OCR queue, and one NDLOCR-Lite launch reads all bands and selected regions of a page.

## Technical Context

**Language/Version**: TypeScript (Electron main / preload / renderer), Python 3 (sidecar)
**Primary Dependencies**: FastAPI + SQLite sidecar, NDLOCR-Lite 1.3.1 (pinned pack), dockview and Spectrum 2 in `exo/natural`. No new dependency.
**Storage**: the sidecar's existing SQLite workspace (additive migration); user settings through `SettingsRegistry` (`userData/settings/user-settings.json`)
**Testing**: Vitest, pytest, real-Electron smokes in `apps/desktop/test/`
**Target Platform**: Windows 10/11; Linux container for development
**Project Type**: desktop app with a local sidecar
**Performance Goals**: spec SC-002, SC-004, SC-005
**Constraints**: offline; 8 GB laptops; one NDLOCR process at a time; sidecar tokens never reach the renderer
**Scale/Scope**: hundreds of pages in the queue, tens of `.magicap` files per drop

## Constitution Check

| Principle | Result |
|---|---|
| I. Local-first | PASS. No new portable format. Paths of dropped files go to main only and are not stored. |
| II. Never damage the manuscript | PASS by design: the editor is hidden, not unmounted. SC-007 is a smoke. `annotationId` unchanged. |
| III. No developer knowledge | PASS. Every action has a command ID ([contracts/commands.md](./contracts/commands.md)) and a mouse path. |
| IV. Spec and code together | New requirements go into `specs/reviewer.md` (REV-60 onward), `ocr-reading-quality.md` (ORQ-10), `settings-panel.md`, `natural-windows.md` (NWN-04 to 06 no longer cover the Reviewer), `index.md`, `commands.md`. |
| V. Honest evidence | Windows exe timing and real-page equality are NOT VERIFIED until run on Windows. |
| VI. Bounded scope | No redesign of classic/simple; no change to the capture app or the Shelf schema. |

**Canonical plan**: checked `MAGINALIA_IDE/plan/17_CAPTURE_REVIEW_UX_SPEC.md` (sections 4, 5, 14) and `24_RESEARCH_LIBRARY_SHELF.md` (sections 2, 13). Compatible: 17 wants the three areas as repeated workspaces, one commit action and OCR detail as a recovery tool; 24 wants the centre pane. Write-back needed after implementation: 17 section 5 (navigation moves to the app's top bar; region repair is behind the debug setting) and its section 14 item "optional background OCR queue" (done). The 2026-12-18 natural decision (Reviewer in its own window; only Markdown in the centre) is superseded by the Product Owner's 2027-01-02 instruction.

## Design

1. **Shell.** Exo protocol 1.9 adds a *main view* notion: `ExoServiceViewPresenter.open("reviewer")` may be answered by the exo inside its own window. Natural draws the switch in its top bar (`chrome.ts`) and a host that covers the dock area below the top bar. The dock is hidden with `visibility:hidden` + `inert`, never unmounted or resized to zero, so the editor keeps its state. Classic and simple keep `mountServiceView("reviewer", host)`; the same DOM view is mounted there.
2. **View.** `features/quote-review/renderer/` owns state, queue, image pane and form. It reads theme variables only (`--color-*`; natural maps them to `--exo-*`). User text reaches the DOM through `textContent` or input values.
3. **IPC.** `features/quote-review/main/` proxies typed requests to the sidecar with its CSRF and desktop tokens; see [contracts/ipc.md](./contracts/ipc.md). Dropped files are resolved with `webUtils.getPathForFile` in the preload and streamed by main. Page images cross as bytes and are shown with `blob:` URLs that are revoked on page change.
4. **Queue.** See [contracts/sidecar-api.md](./contracts/sidecar-api.md) and [data-model.md](./data-model.md). One worker thread in the sidecar, started on app creation, stopped on shutdown. Progress is polled by main every second while work exists, and pushed to the renderer. No polling when idle.
5. **One launch per page.** `NdlocrLiteAdapter.recognize_many(images)` writes all crops of the page to one temporary folder and runs the verified executable with `--sourcedir`. The command template in the configuration file is unchanged: both validators (Python `ocr.py`, TypeScript `ndlocr-engine.ts`) keep accepting exactly today's shape, and the adapter derives the folder form from it after validation. Every expected JSON must exist and match its image size; otherwise the page is read the present way, one launch per image. The timeout is the present one multiplied by the number of images, capped at 10 minutes. The child runs at below-normal priority.
6. **Debug setting.** `maginalia.debug.showDebugFeatures` (boolean, default false) and `maginalia.review.autoRecognize` (boolean, default true) are registered with `SettingsRegistry` by the feature module. Debug commands use `enabled` from a context key `debugFeatures`, so they also leave the palette when off.
7. **Removal.** When FR-007's parity list passes, remove the sidecar's HTML (`ui.py` `LEGACY_INDEX_HTML` and `INDEX_HTML`), `reviewer-view-controller.ts`, `reviewer-embedded-view-host.ts`, `reviewer-preload.ts`, `renderer/reviewer-window-view.ts` and the "parking" of dialogs. Do not remove them earlier.

## Project Structure

```text
apps/desktop/src/features/quote-review/
├── manifest.ts            # feature ID, command list, setting definitions
├── shared/                # IPC contract, view model types, pure queue grouping
├── main/                  # sidecar client, IPC handlers, file import, progress
└── renderer/              # register.ts, view, queue, image pane, form, css
apps/desktop/src/main.ts                 # registration call only
apps/desktop/src/renderer/main.ts        # registration call, mounter swap, openReviewerAt
packages/exo-protocol/src/index.ts       # 1.9
exo/natural/src/{chrome,dock,index}.ts   # switch and host
sidecars/reviewer/src/marginalia_reviewer/{app,db,ocr,layout_probe}.py + new ocr_queue.py
```

**Structure Decision**: a new feature module in the existing pattern. `main.ts` and `renderer/main.ts` get registration only, because [003-main-ts-modularization] is splitting them in parallel; it leaves the Reviewer, Shelf and search parts alone until this work is in `main`.

**Related open work**: PR #209 (base `dev0.2.x`, conflicts) also touches the Reviewer. Do not merge it. Read its Reviewer changes (duplicate OCR guard, legacy HTML removal) and keep the ideas that still apply.

## Complexity Tracking

None.
