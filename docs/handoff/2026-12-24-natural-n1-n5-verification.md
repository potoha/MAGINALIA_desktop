# natural N1 to N5: verification and fixes, handoff 2026-12-24

## Where things are
- Branch `claude/project-thread-bdpea0`, stacked on `natural/n5-native-window` (d1af033, PR 202), which is stacked on `natural/n4-layout` (c666990, PR 201). Merge order: 201, 202, then this one.
- N1 to N3 (PR 196, 198 and earlier) are already in `dev-natural`.
- Windows check for the owner: `docs/handoff/natural-n1-n5-human-notes.ipynb`, built by `build_natural_n1_n5_note.py`. It covers N1 to N5, so the per-stage notebooks need not be run. It is pinned to d24c631.

## Fixed here
- The 2px underline of the selected tab was drawn outside the tab strip (dockview's own `.dv-tab` padding). It is now inside at medium and large sizes.
- The 「原稿」 placeholder, shown when no document is open, had a close button that did nothing. The button is hidden. The empty screen reported against N2 was already solved by N3.
- Dragging a panel tab onto the editor showed "Open a Project document before dropping an image." The image drop now ignores drags that carry no files.
- `docs/design/exo-access-map.md` regenerated, because the change above moved two line references.

## Evidence (Linux container, not Windows)
- PASS: build and typecheck.
- PASS: natural smokes. exo-natural 9 (2 NOT VERIFIED), theme 66, export 5, dock 46, workspaces 25, layout 17, window 104, titlebar 37. The window smoke added +22.3 MB for 3 windows (target 30).
- The titlebar smoke fails "the maximized state is kept" under plain xvfb, which has no window manager. It passes with openbox running.
- Whole vitest: 2417 passed, 32 failed, 44 skipped. The failures are the known Linux ones: Collector 27, export-docx 4, repository-service.copy 1. None is from natural.
- Notebook: setup, one smoke, vitest, seed and launch, answers, stop and result cells were run in the container with stand-ins for `tasklist`, `taskkill` and PowerShell, including a kernel restart while the app was open. The code of the version, retry-output and build cells was changed or left out after that run and was only compiled.
- Flaky, cause unknown: the exo-natural smoke exited 1 on its first attempt once and passed on the retry and in 3 more runs. Its output was lost; the notebook now prints a failed first attempt.

## NOT VERIFIED
- Everything on real Windows: second monitor, Japanese IME in a child window, taskbar, Alt+Space, OS dialog placement, packaged installer.
- Rescue key during startup and fallback after a failed activation (the exo-natural smoke cannot reach them).

## Left for N6, not fixed here
- From reading the source: new document, new folder, rename and Project creation, started from natural's menus, put their input in the hidden classic screen.
- English strings (Saved, No document open, some menu names), 「Workdesk」 wording, version information in settings.

## Next step
1. Owner runs the notebook and returns `docs/handoff/natural-n1-n5-result.json`. Fix any FAIL.
2. `MAGINALIA_IDE/plan` has no natural entry, so nothing was written back.
