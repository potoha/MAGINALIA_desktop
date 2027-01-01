# Bug Assessment: Shelf refresh reports a change in number while a query is active

- **Slug**: slf-03-search-refresh-delta
- **Created**: 2027-01-01
- **Source**: pasted text (specs/002-spec-code-traceability/findings.md, Product Owner approval)
- **Verdict**: valid
- **Severity**: low

## Report (verbatim or summarized)

With a search query active, "refresh Shelf" says how many results were added or removed. SLF-03 says to give only the count.

## Symptom

With a search query active, "refresh Shelf" says how many results were added or removed. SLF-03 says to give only the count.

## Reproduction

1. Search "term", then refresh; the message ends with "(前回から 1 件追加)".

## Suspected Code Paths

- `apps/desktop/src/renderer/shelf-refresh-feedback.ts`

## Root Cause Hypothesis

`runShelfRefresh` compares counts whenever the query is the same, and `shelfRefreshSuccessMessage` words the change for search scope too. Confidence: high.

## Proposed Remediation

**Preferred**: For search scope the message is the count only.

**Tests to add or update**:
- `shelf-refresh-feedback.test.ts` "gives only the count, with no change in number, while a query is active (SLF-03)" (added, unchanged and decreased).

## Risks & Considerations

- The message on screen in the running app: NOT VERIFIED.
