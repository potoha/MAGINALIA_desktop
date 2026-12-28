# Bug Assessment: the heading's right-click menu has no 章番号を付けない

- **Slug**: heading-unnumber-menu-missing
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook C3)
- **Verdict**: valid
- **Severity**: medium

## Symptom

Right-clicking a heading does not offer この見出しに章番号を付けない; typing `>>` works.

## Root Cause

The menu item's `when` was `editor.blockType == 'heading'`. `matchesWhen` accepts no quotes, so the clause was never true.

## Proposed Remediation

Write the clause without quotes and pin it with a test.
