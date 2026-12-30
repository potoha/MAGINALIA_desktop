# MAGINALIA Desktop Constitution

This document condenses the rules in `AGENTS.md` that every spec, plan, task list and bug fix is
checked against. `AGENTS.md` holds the full text. If the two differ, `AGENTS.md` wins and this file
MUST be corrected.

## Core Principles

### I. Local-First, Portable Data
Research data MUST stay on the user's machine in ordinary formats (Markdown, YAML, JSON, images)
under explicit, versioned contracts. Machine-local absolute paths MUST NOT become canonical project
or user data. Rationale: users must be able to read their work without MAGINALIA.

### II. Never Damage the Manuscript
Renderer and presentation changes MUST NOT silently change Markdown source. Opening and saving a
file without editing it MUST keep it byte-identical. QuoteRef identity MUST remain the opaque
Reviewer `annotationId`. Project, Workdesk and Private Shelf MUST remain separate authorities.

### III. Usable Without Developer Knowledge
Normal use MUST NOT require Git, Node, Python, a shell or PATH editing. Every user action MUST have
a stable command ID and be reachable both with the mouse and from the Command Palette; all surfaces
MUST dispatch the same command.

### IV. Specification and Code Change Together
Requirements live in `specs/<feature>.md` with an ID (for example `EDT-18`) and are listed in
`specs/index.md`. A change that alters, removes or replaces behavior MUST update the affected
requirements, including their status, in the same pull request. Each new requirement MUST name its
test file, and that test MUST cite the requirement ID. Code references MUST use file and symbol
names, not line numbers.

### V. Honest Evidence
Acceptance MUST be reported as PASS, FAIL or NOT VERIFIED. Missing evidence is NOT VERIFIED. Mocks
MUST NOT stand in for evidence that needs a real process, real Electron, a restart or Windows.
A status of 検証済み MUST rest on a recorded check.

### VI. Bounded Scope
Work MUST stay inside what the Product Owner asked for. Unrelated defects MUST be reported, not
fixed in passing. Behavior in a planned area MUST be checked against `MAGINALIA_IDE/plan`; if the
plan cannot be read, that MUST be stated instead of assumed.

## Text and Language

Engineering artifacts are English-first. UI strings, user documents, quotations, and the existing
Japanese `specs/*.md` stay in Japanese. Text handling MUST be Unicode-first (UTF-8).

## Workflow

- Bugs: `/speckit-bug-assess`, then `/speckit-bug-fix`, then `/speckit-bug-test`. Reports live in
  `.specify/bugs/<slug>/`. A bug whose fix changes a requirement also follows Principle IV.
- New features: `/speckit-specify` through `/speckit-converge`. The `specs/NNN-name/` directory is
  the work record of that change; before the pull request is finished, its accepted requirements
  MUST be carried into `specs/<feature>.md` and `specs/index.md`, which remain the maintained
  contract.
- The repository is public. Reports MUST NOT contain secrets, personal names, private document text
  or machine-local paths.
- Merging and releasing need the Product Owner's explicit approval.

## Governance

The latest explicit Product Owner instruction outranks this document, followed by accepted
`MAGINALIA_IDE` decisions and `AGENTS.md`. Amendments are made by pull request and approved by the
Product Owner. Versions follow semantic versioning: MAJOR for removed or redefined principles, MINOR
for added ones, PATCH for wording. Reviews MUST check compliance and justify any exception.

**Version**: 1.0.0 | **Ratified**: 2026-12-27 | **Last Amended**: 2026-12-27
