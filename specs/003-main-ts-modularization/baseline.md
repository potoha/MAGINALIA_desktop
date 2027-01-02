# Baseline: before M1 (main `849c04d`, Windows 11, 2027-01-02)

- `npm run build`: success
- `npm run typecheck`: success
- `npx vitest run --config vitest.config.mts` (apps/desktop): 3,384 passed, 16 failed, 38 skipped (7 of 322 files)
- `main.ts`: 3244 lines; `renderer/main.ts`: 6725 lines

## Smoke (quickstart.md M1)

| smoke | result |
|---|---|
| electron, brand-progress, first-run, settings, writing, workspace, project, quotation, repository, shelf, d5, export, h, workdesk-persistence | PASS |
| g | FAIL before the change: `G smoke timed out waiting for open internal link while A Properties form is dirty: Open Internal Link at Cursor in the Palette.` |
| h5 | FAIL before the change: `The approval notification did not reload and expose the materialized Private Shelf.` |
| workdesk-navigation-acceptance | NOT VERIFIED: needs a real Research Table and Project folder as arguments; exits with its usage message |

## Tests failing before the change

```
 FAIL  src/export-docx.test.ts > Pandoc DOCX adapter > keeps every `![[…]]` embed beside an unpaired backtick, in the text or in a file name (EDT-16)
 FAIL  src/features/backup-sync/main/workdesk-projects.test.ts > one Workdesk backup that holds its child Projects (SYNC-34) > keeps a Project in the Workdesk until its own first backup has arrived
 FAIL  src/features/backup-sync/main/workdesk-projects.test.ts > one Workdesk backup that holds its child Projects (SYNC-34) > sends them together, restores them, and drops one that becomes independent without losing a file
 FAIL  src/installer-shortcut.test.ts > optional Desktop shortcut installer policy > retires the ALPHA1 Desktop shortcut on upgrade
 FAIL  src/installer-shortcut.test.ts > optional Desktop shortcut installer policy > retires the ALPHA2 Desktop shortcut on upgrade
 FAIL  src/installer-shortcut.test.ts > optional Desktop shortcut installer policy > retires the PRERELEASE Desktop shortcut on upgrade
 FAIL  src/project-service.test.ts > Project service > returns at most one hundred documents and counts every match (SLF-04)
 FAIL  src/shelf-native-mutex.test.ts > addon loading policy > the development loader resolves the built addon in this checkout
 FAIL  src/sync/sync-orchestrator.test.ts > runSync follows the decision table (S8) > offline, 503 and rate limit are PENDING; saving still works (SYNC-24, F1, F3, F17)
 FAIL  src/sync/sync-orchestrator.test.ts > runSync follows the decision table (S8) > the remote moving between fetch and push is caught before pushing, and nothing is forced (EXT-02)
 FAIL  src/sync/sync-review-fixes.test.ts > 2: an interrupted receive finishes by itself (SYNC-28) > clears the journal without touching post-receive edits, reverts, or deletes when main and index already match to
 FAIL  src/sync/sync-review-fixes.test.ts > 2: an interrupted receive finishes by itself (SYNC-28) > handles clean dir-to-file replacement and blocks untracked children or parent file collisions
 FAIL  src/sync/sync-review-fixes.test.ts > 2: an interrupted receive finishes by itself (SYNC-28) > recovers project.magi after the user moves the conflicting marker aside
 FAIL  src/sync/sync-review-fixes.test.ts > 2: an interrupted receive finishes by itself (SYNC-28) > writes nothing when one file is neither version, and a History operation finishes it afterwards
 FAIL  src/sync/sync-review-fixes.test.ts > 4: locks left by a dead process > are reclaimed; another tool's lock is left alone
 FAIL  src/sync/sync-review-fixes.test.ts > 6: large or secret-looking files that are never recorded > do not stop setup
```

## After M1 (same machine, same commands)

- build and typecheck: success
- vitest: 3,422 passed, 5 failed, 38 skipped (27 tests added). All 5 failures are in the list above.
- smoke: every result and printed marker is the same as before. `g` and `h5` fail with the same message.
- `main.ts`: 3,244 → 2,392 lines; `renderer/main.ts`: 6,725 → 6,725 lines
- Beyond the prepared patch, `smoke/smoke-runner.ts` was corrected to match the old `main.ts`:
  - the Research Table persistence "window closed" message had lost the word `smoke`;
  - a rejected `loadFile` does not fail the persistence run;
  - the Repository smoke checks the security preferences before the page loads.
