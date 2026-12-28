# Bug Assessment: a 称号 notice covers the button the tutorial points at

- **Slug**: notice-covers-tutorial-target
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook tutorial smoke)
- **Verdict**: valid
- **Severity**: medium

## Symptom

With the backup footer in the classic screen, the 称号 notice at the bottom right lies over 引用's 「Insert/Select」, so the press opens 執筆の記録 and the tutorial does not go on.

## Root Cause

The notice is fixed at the bottom right. The footer moves the shelf results up under it.

## Proposed Remediation

While a tutorial card is open, show the notice at the top.
