# IPC contract (`features/quote-library/shared/ipc-contract.ts`)

Channels start with `maginalia:quote-library:`. Main accepts a live main window only. No absolute path crosses. Errors: `{ kind: "error", message }` in Japanese.

| Channel | Purpose |
|---|---|
| `list` | `{ rows, tags, unreadable, truncated, tagState: "ok" / "read-only" / "broken", revision }` |
| `tags` | one operation of data-model.md; answers the changed tags and quotations, the inverse, and the new revision |
| `tags-recover` | set a broken file aside, after a confirmation in the view |
| `image` | the capture image of one quotation as bytes, resolved inside the Shelf only |
| `filters` | read and replace the saved filters |
| `changed` (push) | the Shelf, a Project or the tags changed; the renderer asks `list` again |

`list` never includes `deviceMetadata` or file names.
