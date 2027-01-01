# Bug Assessment: full path shown in an export error message

- **Slug**: fix-02-path-in-error-message
- **Created**: 2026-12-31
- **Source**: pasted text (`specs/002-spec-code-traceability/findings.md`, FIX-02)
- **Verdict**: valid
- **Severity**: low (the user's own path shown to the user; violates FIX-02 "no path in the message")

## Report (verbatim or summarized)

An uncommon export error code (e.g. `EIO`) with a Japanese path shows the full path.

## Symptom

Expected: the generic sentence. Observed: the OS message, including the absolute path.

## Reproduction

1. `describeExportWriteError` with an `EIO` error naming `C:\Users\me\原稿\secret.docx`.
2. `export-error-message.test.ts` "...uncommon error on a Japanese path" fails.

## Suspected Code Paths

- `apps/desktop/src/export-error-message.ts` `isUserFacing`: any message with Japanese characters passes.

## Root Cause Hypothesis

As above. Confidence: high.

## Proposed Remediation

**Preferred**: a message holding an absolute path (drive letter, UNC, `file:`, rooted POSIX) is not user-facing. Project-relative paths, used by the image messages, still pass.

**Alternatives**:
- Reject every error that has a `code`: would not cover a path inside the PDF engine's detail text.

**Files likely to change**: `export-error-message.ts`, `export-error-message.test.ts`.

**Tests to add or update**: each absolute path form is dropped; a relative-path message is kept.

## Risks & Considerations

- A writer message that quotes an absolute image target now becomes the generic sentence.

## Plan check

`MAGINALIA_IDE/plan` (19, 29) keeps absolute paths out of normal UI. The fix follows it.

## Open Questions

- None.
