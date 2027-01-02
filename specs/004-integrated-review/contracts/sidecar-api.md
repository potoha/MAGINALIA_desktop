# Sidecar API additions

Same CSRF and origin rules as the existing mutation endpoints.

| Method and path | Body | Answer |
|---|---|---|
| `POST /api/ocr-queue` | `{"pageIds": ["…"]}` or `{"importIds": ["…"]}` or `{"all": true}` | 202 `{"queued": n, "skipped": n}`; clears the pause |
| `GET /api/ocr-queue` | – | `{"paused": bool, "running": pageId or null, "waiting": [pageId], "done": n, "total": n, "available": bool}` |
| `POST /api/ocr-queue/pause` | – | 200; the running page finishes, the rest stays |
| `DELETE /api/ocr-queue/{page_id}` | – | 204; 409 when running |

- `available` is false when the OCR component is missing. Enqueue then answers 503 with the existing Japanese message and queues nothing.
- `POST /api/pages/{id}/ocr` stays for one release as "put this page first and wait", using the same worker. There is never a second NDLOCR process.
- `ocr_lock` is replaced by the worker. Rotation checks the status of its own page only.
- `GET /api/pages` gains `queued` (boolean) per page.
