# Bug Assessment: Picker offers GIF, and import refusal reasons are English

- **Slug**: bed-06-gif-and-english-reasons
- **Created**: 2027-01-01
- **Source**: pasted text (work order; recorded in PR #257, `specs/002-spec-code-traceability/findings.md`)
- **Verdict**: valid
- **Severity**: low

## Report

The image picker allows GIF but the import rejects it, with an English reason. Approved fix (2027-01-01): remove GIF from the picker and give refusal reasons in Japanese.

## Symptom

A user can pick a file that is then refused, and cannot read why in Japanese.

## Reproduction

1. Open a Project document and run the image import command.
2. Pick a GIF.
3. The import is refused with an English message.

## Suspected Code Paths

- `apps/desktop/src/renderer/main.ts` `chooseImageForImport` — `accept` includes `image/gif`.
- `apps/desktop/src/project-assets.ts` `importDroppedImageForOwner`, `project-assets-ipc.ts`, `renderer/dropped-image.ts` — English messages.

## Root Cause Hypothesis

The picker's accept list and the main process's `IMAGE_TYPES` are maintained separately. Confidence: high.

## Proposed Remediation

**Preferred**: define the accept list once (`IMPORTABLE_IMAGE_TYPES`) matching the main process, and translate the refusal messages.

**Files likely to change**: `main.ts`, `dropped-image.ts`, `project-assets.ts`, `project-assets-ipc.ts` and their tests.

**Tests to add or update**: accept list equals PNG/JPEG/WebP; every refusal reason is Japanese.

## Risks & Considerations

- Other English Project messages stay as they are (out of scope).

## Open Questions

- None.
