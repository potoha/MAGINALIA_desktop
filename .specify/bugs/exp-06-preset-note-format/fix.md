# Bug Fix: export presets drop the note format settings

- **Slug**: exp-06-preset-note-format
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

`read()` now reads the six note format settings, so presets store the values in use.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/features/export-presets/renderer/export-settings-port.ts` | modified | six values added to `read()` |
| `specs/002-spec-code-traceability/findings.md` | modified | row relabelled CNT-06 to EXP-06, marked fixed |

## Tests Added or Updated

- `export-presets-service.test.ts` "EXP-06: a preset keeps the note format settings" (added in 9d6ab9b).

## Local Verification

- See test.md.

## Deviations from Assessment

None.

## Follow-ups

- Presets saved before the fix need to be saved again.
