# Bug Verification: PRV-05 external child change

- **Slug**: prv-05-external-child-change
- **Tested**: 2027-01-01
- **Result**: verified by unit tests; real app NOT VERIFIED

| Check | Command | Result |
|-------|---------|--------|
| Reproduction (post-fix) | `npx vitest run src/features/export-preview` | pass (26 tests) |
| Type check | `npm run typecheck` | pass |
| Full suite | run once after all items of this batch | see the batch report |
