# Bug Assessment: copy of the selected words fails after a triple click

- **Slug**: reference-copy-after-triple-click
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook test note 3)
- **Verdict**: valid
- **Severity**: low

## Symptom

別の Project の文書: 「選んだ所をコピー」 says nothing is selected.

## Root Cause

The end of a triple click on the last paragraph lies just outside the frame.

## Proposed Remediation

Accept a selection that starts inside and takes no words from outside.
