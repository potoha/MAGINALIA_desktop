# Bug Assessment: An unreadable index file is overwritten instead of set aside

- **Slug**: lix-01-unreadable-index
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, Product Owner approval)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

When reading the index cache fails (permission, lock), the app rebuilds and writes over the file. LIX-01 says to set it aside first.

## Symptom

When reading the index cache fails (permission, lock), the app rebuilds and writes over the file. LIX-01 says to set it aside first.

## Reproduction

1. Make `readFile` of `index.v1.json` fail with EACCES, then search.

## Suspected Code Paths

- `apps/desktop/src/features/library-index/main/library-index-main.ts` `loadCache`, `quarantine`

## Root Cause Hypothesis

The last `catch` of `loadCache` treats every error like a missing file; a failed quarantine is also ignored before writing. Confidence: high.

## Proposed Remediation

**Preferred**: Only ENOENT counts as missing; any other failure sets the file aside (`setAside`). If it cannot be set aside, the index is kept in memory only.

**Tests to add or update**:
- `library-index.test.ts` "sets an unreadable file aside before writing a new one".
- "keeps an unreadable file it cannot set aside (LIX-01)".

## Risks & Considerations

- A real lock or permission on Windows: NOT VERIFIED (the failure is injected).

## Follow-up (2027-01-01): concurrent first reads

Two calls (search and rebuild) could both read a corrupt cache. The second found the file already set aside, its rename failed with ENOENT, and `keepInMemoryOnly` stopped the index from being saved until restart. Severity: low.
