# Research

- **Decision**: record the children's files in the Workdesk's own History; step over each child's `.git`.
  **Rationale**: one repository, one send, one restore. **Alternatives**: one repository per child (rejected by the Product Owner); submodules (need developer knowledge and several repositories).
- **Decision**: leave a child out only after its own first backup arrived.
  **Rationale**: at no moment is it in neither place. **Alternatives**: at creation (a gap when the first send fails).
- **Decision**: store independent Project UUIDs inside the Workdesk.
  **Rationale**: another device cannot see this PC's registry and would put the Project back.
- **Decision**: when a received version has lost a whole `projects/<folder>`, untrack it and keep the files; the receive journal carries the same rule for recovery.
  **Rationale**: the text may be edited there. **Alternatives**: normal deletion (loses text).
- **Decision**: reuse the `project-open` and `shutdown` triggers and allow them in every mode while the choice is on.
  **Rationale**: the budget, coalescing and offline handling exist already. Only one Project is edited at a time, so nothing finer is needed.
- **Decision**: raise the History path limit from 240 to 320 bytes.
  **Rationale**: `projects/<folder>/` precedes paths that were valid in the Project alone.
