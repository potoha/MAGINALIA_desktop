# Bug Assessment: the table ＋ stays over a cell after the column widens

- **Slug**: table-add-column-covers-cell
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook test note 3)
- **Verdict**: valid
- **Severity**: low

## Symptom

A press on the next cell adds a column.

## Root Cause

The tools are placed again only for text or geometry changes, not for a caret move.

## Proposed Remediation

Place them again on selection changes too.
