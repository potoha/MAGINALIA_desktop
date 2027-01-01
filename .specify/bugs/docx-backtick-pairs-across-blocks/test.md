# Bug Verification

- **Slug**: docx-backtick-pairs-across-blocks
- **Tested**: 2027-01-01
- **Result**: verified with Pandoc 3.9.0.2; opening the file in Word NOT VERIFIED

| Check | Command | Result |
|-------|---------|--------|
| Export tests | `npx vitest run src/export src/features/export- src/renderer/export` | pass (192) |
| Type check | `npm run typecheck` | pass |
| Full suite | run once after all items of this batch | see the batch report |
