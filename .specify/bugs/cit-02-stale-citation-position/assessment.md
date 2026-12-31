# Bug Assessment: cursor placed on a non-citation after the document changed

- **Slug**: cit-02-stale-citation-position
- **Created**: 2026-12-31
- **Source**: pasted text (`specs/002-spec-code-traceability/findings.md`, CIT-02)
- **Verdict**: valid
- **Severity**: medium (wrong cursor position without a warning; no data change)

## Report (verbatim or summarized)

After the list was read and the document changed, choosing a place puts the cursor on a non-citation with no warning.

## Symptom

Expected: the nearest identical marker, or a warning. Observed: the old offset is revealed.

## Reproduction

1. Run "find uses", change the target document while the list is open, choose the row.
2. `register.test.ts`: "finds the same marker again..." and "says so when the marker is gone..." fail.

## Suspected Code Paths

- `features/citation-uses/renderer/register.ts` `reveal`: the "original marker" is sliced from re-read (current) text at the old offset, so it always matches.

## Root Cause Hypothesis

As above. Confidence: high.

## Proposed Remediation

**Preferred**: take the marker text from the documents collected for the list and pass them to `reveal`; drop the re-read.

**Alternatives**:
- Add the marker text to `CitationUse`: changes a shared type for no extra benefit.

**Files likely to change**: `features/citation-uses/renderer/register.ts`.

**Tests to add or update**: none; the two failing tests cover it.

## Risks & Considerations

- If the marker was removed but an identical one exists elsewhere, the nearest one is chosen, as CIT-02 requires.

## Plan check

No entry for the citation-uses list found in `MAGINALIA_IDE/plan`; no conflict.

## Open Questions

- None.
