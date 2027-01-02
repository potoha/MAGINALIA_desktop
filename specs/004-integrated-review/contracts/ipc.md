# IPC contract (`features/quote-review/shared/ipc-contract.ts`)

Channels start with `maginalia:quote-review:`. Main accepts them from a live main window only. IDs are opaque strings; no absolute path, token or sidecar URL is ever sent to the renderer. Errors are `{ kind: "error", message, detail? }`; `message` is Japanese and safe to show, `detail` is shown only with the debug setting.

| Channel | Direction | Purpose |
|---|---|---|
| `list` | invoke | pages, captures, combine candidates, supplements needed, trash count |
| `page` | invoke | one page with its captures |
| `image` | invoke | image bytes, type, width, height |
| `import` | invoke (paths from the preload's `webUtils.getPathForFile`) | result per file: `imported` / `duplicate` / `failed` + message; `importIds` |
| `queue` | invoke `start` / `pause` / `remove` | |
| `progress` | push | the `GET /api/ocr-queue` answer |
| `save`, `approve` | invoke | save the form; approve after saving, reported separately |
| `rotate`, `orientation`, `title`, `supplement`, `combine`, `uncombine`, `trash`, `restore`, `purge` | invoke | existing endpoints, one each |
| `debug` | invoke | `ocr-details`, region save; refused unless the debug setting is on |

After `import`, main reads `maginalia.review.autoRecognize` from the value the renderer passes with the call (settings are owned by the renderer) and enqueues the imported IDs itself, so that leaving the view cannot lose the start.

Approval triggers the existing Shelf sync (`reviewer-shelf-sync.ts`); the answer says whether the quotation reached the Shelf.
