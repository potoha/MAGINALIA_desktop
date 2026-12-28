# Bug Assessment: a folder put back from the recycle bin is not listed

- **Slug**: restored-folder-not-listed
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook test note 3)
- **Verdict**: valid
- **Severity**: low

## Symptom

Test note 3, F6: the restored folder shows only after the Project is opened again.

## Root Cause

The list is read when a Project opens and after actions inside the app.

## Proposed Remediation

Read the list again when the window gets the focus.
