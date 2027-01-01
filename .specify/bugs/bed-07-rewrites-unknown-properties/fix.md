# Bug Fix: Edit only the changed properties

- **Slug**: bed-07-rewrites-unknown-properties
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The properties form now replaces only the spans of the changed properties, and writes nothing unless the result reads back as requested with unknown items equal.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/renderer/document-properties.ts` | modified | `editYaml`, `propertyText`, `otherItems`; `toJS()` moved inside the `try` |
| `apps/desktop/src/renderer/document-properties.test.ts` | added tests | BED-07 |
| `specs/basic-editing.md`, `specs/002-spec-code-traceability/findings.md` | modified | requirement and finding rows; EDT-16 recorded |

## Tests Added or Updated

- `document-properties.test.ts` — line-level preservation (LF, CRLF with BOM), quotes/block lists/comments, alias and `{…}` refusal, alias without anchor.

## Local Verification

- The new tests failed before the code change (5 in `document-properties.test.ts`) and pass after it.
- A temporary probe of empty values, block scalars, quoted keys, anchors, indented maps and CRLF lists showed only the changed item being edited (probe not committed).

## Deviations from Assessment

A review found cases where the diff in the work order still broke BED-07. Each was reproduced by a failing test (10 failures) and fixed:

- Tags with outer spaces or empty entries counted as changed on a title-only edit, which rewrote or deleted them. Tags are now compared in the form's normalized shape, also in the read-back check.
- A comment between a key and its value, on a block text header, or after an empty value that becomes a list was dropped or moved. These now change nothing and show the reason.
- `trimEnd()` cut full-width spaces that YAML treats as content; only YAML white space is trimmed now.
- A tag or anchor written before a later key was left behind on removal; this is now refused.

Kept as designed: a missing `type` / `title` is still appended, and removing an item removes its line including a trailing comment.

## Follow-ups

- Comments inside a changed block list are dropped (same as before the fix).
- `imageAlignEdit` (EDT-16) still rewrites the whole YAML.
