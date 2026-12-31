# Bug Assessment: export presets drop the note format settings

- **Slug**: exp-06-preset-note-format
- **Created**: 2026-12-31
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

Export presets drop six note format settings because `read()` in `export-settings-port.ts` omits them; `apply` has them. A failing test was added in commit 9d6ab9b. Contradicts `specs/special-syntax.md` (SYN-12: the settings are part of export presets).

## Symptom

Saving or overwriting a preset stores the defaults for `noteFormat`, `headNoteShare`, `footNoteShare`, `headNoteFontSize`, `footNoteFontSize` and `noteRule`. Applying the preset (including the Project default on open) then resets the values in use. Expected: the preset keeps the current values.

## Reproduction

1. Set the six values to non-default values.
2. Save the current settings as a preset.
3. The stored preset holds the defaults (test `EXP-06: a preset keeps the note format settings`).

## Suspected Code Paths

- `apps/desktop/src/features/export-presets/renderer/export-settings-port.ts` (`createRegistryExportSettingsPort().read`)

## Root Cause Hypothesis

`read()` does not pass the six values to `createExportPresentationSettings`, which fills in defaults. Confidence: high. Every other value written by `apply` is also read.

## Proposed Remediation

**Preferred**: read the six setting IDs in `read()`. No schema or file version change.

**Files likely to change**:
- `apps/desktop/src/features/export-presets/renderer/export-settings-port.ts`

**Tests to add or update**:
- Already added in 9d6ab9b.

## Risks & Considerations

- Presets saved before the fix hold explicit default values; they cannot be told apart from intended defaults and must be saved again.
- Presets without the fields still load and get defaults (`createExportPresentationSettings`), as SYN-12 requires.
- `MAGINALIA_IDE/plan` (31_V0_2_X_RELEASE_SEQUENCE.md, 0.2.4 / #127: project presets) does not conflict.

## Open Questions

- None.
