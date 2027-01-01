# Bug Fix: Picker matches the import, reasons in Japanese

- **Slug**: bed-06-gif-and-english-reasons
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

GIF was removed from the picker's accept list and the image import refusal messages are Japanese.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `renderer/dropped-image.ts`, `renderer/main.ts` | modified | `IMPORTABLE_IMAGE_TYPES`, Japanese messages |
| `project-assets.ts`, `project-assets-ipc.ts` | modified | Japanese messages |
| `project-assets.test.ts`, `renderer/dropped-image.test.ts` | updated tests | BED-06 |
| `specs/basic-editing.md`, `findings.md` | modified | requirement and finding row |

## Tests Added or Updated

- `dropped-image.test.ts` — accept list is PNG/JPEG/WebP; renderer reasons are Japanese.
- `project-assets.test.ts` — main-process reasons are Japanese.

## Local Verification

- The updated tests failed before the code change and pass after it.

## Deviations from Assessment

None. The code is the diff in the work order, unchanged.

## Follow-ups

- Other Project messages are still English.
