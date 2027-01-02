# IPC contract (`features/word-gallery/shared/ipc-contract.ts`)

Channels start with `maginalia:word-gallery:`. Main accepts a live main window only. No absolute path crosses. Errors: `{ kind: "error", message }` in Japanese.

| Channel | Purpose |
|---|---|
| `passages` | own paragraphs with quote IDs, and the Projects that could not be read |
| `highlights` | set, clear and restore one chosen part; answers the inverse and the new revision |
| `highlights-list` | chosen parts of the Shelf and of readable Projects, with `ok` / `read-only` / `broken` per file |
| `seen` | read, add, clear |
| `changed` (push) | passages or chosen parts changed |

Quotation rows, uses and tags come from the `list` channel of 005. The writing record has no IPC and stays in the renderer.
