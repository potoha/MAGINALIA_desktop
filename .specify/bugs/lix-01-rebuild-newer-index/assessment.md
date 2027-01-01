# Bug Assessment: Rebuild as the first action overwrites an index from a newer build

- **Slug**: lix-01-rebuild-newer-index
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, Product Owner approval)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

If "rebuild the library index" is the first action after start, a newer index file is overwritten. LIX-01 / D-LIX-01 say to leave it.

## Symptom

If "rebuild the library index" is the first action after start, a newer index file is overwritten. LIX-01 / D-LIX-01 say to leave it.

## Reproduction

1. Put `{"version":9}` into `index.v1.json` and call `rebuild` first.

## Suspected Code Paths

- `apps/desktop/src/features/library-index/main/library-index-main.ts` `obtain`

## Root Cause Hypothesis

A forced build skips `loadCache`, which is the only place that sets `keepInMemoryOnly`. Confidence: high.

## Proposed Remediation

**Preferred**: A forced build calls `loadCache` when nothing is in memory yet.

**Tests to add or update**:
- `library-index.test.ts` "does not overwrite an index from a newer build when the first action is a rebuild" (existing, was failing).

## Risks & Considerations

- A corrupt file met by a first rebuild is now set aside too (same rule as a search).
- Two app builds running at once: NOT VERIFIED.
