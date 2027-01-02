# Research: Quote review inside the main screen

Measured or read on 2027-01-02 at `main` babacf1. Nothing here was measured on Windows.

## R1. Draw in the renderer's DOM, not in the native web view

- **Decision**: a DOM view in the renderer.
- **Why**: the native view is painted above the page, so every dialog must park it (`suspend`/`resume` in `renderer/main.ts`), it cannot read the theme, and its actions have no command IDs (`specs/reviewer.md`, unresolved item 3).
- **Rejected**: restyling `ui.py` in place (keeps all three problems); an iframe to the sidecar (gives the page a loopback origin and its tokens).

## R2. Why OCR is slow

Real NDLOCR-Lite 1.3.1 (source, commit 6feccb29), Linux, 4 cores, one photographed page with 4 bands and one selected region:

| Way | Launches | Time |
|---|---|---|
| Today (page 4 + region 2) | 6 | about 55 s |
| One launch with `--sourcedir`, same 6 images | 1 | 15.4 s |

About 7 s of every launch loads four models; reading one image takes 1.2 to 1.5 s. The text of all 6 images was identical. Peak memory of the child was 919 MB.

- **Decision**: one launch per page.
- **Alternative kept for later**: one launch for several pages. It would save about 7 s per page more, but a crash or a stop would cost several pages and progress would jump. Measure on Windows first; do not build it in this feature.
- **Must check first on Windows**: the packaged exe accepts `--sourcedir`. If it does not, the fallback keeps today's behaviour and SC-002 fails; report it.

## R3. Where the queue lives

- **Decision**: in the sidecar, in its SQLite workspace, with one worker thread.
- **Why**: page status, results and the OCR lock are already there, and work survives a renderer reload.
- **Rejected**: a loop in the renderer over `POST /api/pages/{id}/ocr` (stops with the window, loses order on restart).

## R4. Keeping user input

`save_ocr` runs when the worker ends, possibly after the person typed the quotation by hand. The form saves on leaving a field. `save_ocr` must fill only quotations whose text the person has not touched (spec FR-017); check the present rule in `db.py` and add a test before changing it.

## R5. Separate-window code in natural

`exo/natural/src/windows/` also serves export, settings and MOD windows. Only the `reviewer` entry leaves.
