# Bug Assessment: absolute path logged when a file removal fails

- **Slug**: rev-24-absolute-path-in-log
- **Created**: 2026-12-31
- **Source**: pasted text (`specs/002-spec-code-traceability/findings.md`, REV-24)
- **Verdict**: valid
- **Severity**: low (local log only; violates REV-24's "file name only" criterion)

## Report (verbatim or summarized)

When removing a file fails, the log contains the absolute path. The same happens when removing a superseded rotated copy fails.

## Symptom

The log shows the user's absolute path; it should show the file name only.

## Reproduction

1. Make `Path.unlink` raise `PermissionError` naming the full path, then permanently delete a trashed page.
2. The traceback in the log contains the path (`test_rev_24_failed_removal_is_logged_without_the_absolute_path` fails).

## Suspected Code Paths

- `db.py` `_remove_page_files` — `exc_info=True` writes the OS exception message, which names the full path.
- `db.py` `rotate_page` — logs `old_path` itself and `exc_info=True`.
- `db.py` `sweep_orphan_imports` — same `exc_info=True` pattern (REV-26). Outside this work order; reported, not changed.

## Root Cause Hypothesis

`OSError` messages and tracebacks carry absolute paths. Confidence: high.

## Proposed Remediation

**Preferred**: log the file name and the exception type name; drop `exc_info` at both sites.

**Alternatives**:
- A log filter that redacts paths: broader and fragile.

**Files likely to change**: `db.py`, `test_reviewer_requirements.py`.

**Tests to add or update**: a rotation test for a failed removal of the superseded copy.

## Risks & Considerations

- Less diagnostic detail (no traceback); the exception type remains.

## Plan check

`MAGINALIA_IDE/plan` keeps machine paths out of portable data and normal UI; nothing requires them in logs. No conflict.

## Open Questions

- None.
