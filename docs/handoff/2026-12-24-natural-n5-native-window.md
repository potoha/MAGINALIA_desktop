# natural N5 (native windows) handoff, 2026-12-24

## Where things are
- Branch `natural/n5-native-window`, stacked on `natural/n4-layout` (c666990, PR 201, on hold). N4 merges first. If the N4 Windows check leads to fixes, bring them into this branch.
- Spec and acceptance: `specs/natural-windows.md` (NWN-01 to 13). Status there is 実装済み; 検証済み only after the owner's check.
- Check notebook: `docs/notebooks/n5-natural-window-check.ipynb` (built by `build_n5_note.py`).

## Done
- Core: exo protocol 1.3 (`windows`, `setServiceViewPresenter`, `mountServiceView`), `features/exo-windows` (one-time grants, bounds correction, icon, no preload, no menu, teardown), `renderer/exo-windows.ts` (styles, theme and shortcuts in a child document), AppUserModelID.
- Work windows: 書き出し, 設定, レビュワー, MOD 管理; one per kind, bounds kept app-wide. Classic and rescue show these views as before.
- Panel windows: open one panel or a frame, return to the same place, saved in the layout's `windows`.
- Title bar: natural only, chosen from `settings/user-settings.json` when the window is made; switching the screen form replaces the window when the frame differs.
- Two reviews (Sonnet, core and natural): 0 critical, 7 must-fix and most minor ones fixed. The fixes themselves were not reviewed again.

## Evidence
2026-12-24, Windows: typecheck, build, whole vitest (2452 passed, 1 known failure), eight natural smokes, settings-smoke and electron-smoke (classic) passed after the review fixes. Then every automatic cell of the notebook passed (build, the eight natural smokes, related vitest, seed, launch). Known failure: `shelf-native-mutex.test.ts` (native addon not built in this worktree).
- Memory with 3 panel windows: about +9 to +22 MB (target +30 MB), no new renderer process.
- Flaky, cause unknown: the workspaces smoke once lost the window during its first launch and passed on a rerun.

## NOT VERIFIED (owner's Windows check, W1 onward)
Second monitor, Japanese IME in a child, dragging the band, Alt+Space, taskbar icon and grouping, OS dialog placement, packaged installer.

## Known limits
- Taskbar "close all windows" may save windowed panels as returned to the main window. Nothing is lost.
- `docs/design/exo-natural.md` has no §4.9, which the work order names as the icon table; its item 3b was followed.
- `MAGINALIA_IDE/plan` has no natural entry, so nothing was written back.

## Next step
1. Owner runs the notebook; read `n5-natural-window-check.result.json`; fix any FAIL.
2. Draft PR to `natural/n4-layout` (or to `dev-natural` once N4 is merged), with 「決めてほしいこと」 from the spec.
3. Then N6.
