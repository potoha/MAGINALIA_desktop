# Data model

## Sidecar SQLite (additive, migrated on `Workspace.initialize`)

`ocr_queue`

| Column | Meaning |
|---|---|
| `page_id` TEXT PRIMARY KEY | references `pages.id`, deleted with the page |
| `position` INTEGER | order; new entries go last |
| `requested_at` TEXT | ISO time |

`workspace_state` key/value: `ocr_queue_paused` = `0` or `1`. If a key/value table already exists, use it.

An older app opening this database ignores both.

## Page status

`PENDING` (順番待ち if queued, otherwise まだ読み取っていない) → `RUNNING` → `NEEDS_REVIEW` or `FAILED` → `APPROVED`. Queue membership is not a new status.

- Enqueue accepts `PENDING` and `FAILED`; others are skipped and counted.
- The worker takes the lowest `position` whose page is still `PENDING`/`FAILED`, sets `RUNNING`, reads, saves, and removes the row in the same transaction as the result.
- `recover_interrupted` puts `RUNNING` pages back to `PENDING` and keeps their queue row, so they are read first after a restart.
- Trashing a page removes its row; a `RUNNING` page refuses rotate, trash and orientation with 409 and the present Japanese message.

## Batch progress (derived, not stored)

`done` / `total` for the current batch: the batch starts when the queue goes from empty to non-empty and ends when it is empty. Kept in memory; after a restart `total` is what remains.

## Settings

| ID | Type | Default | Category |
|---|---|---|---|
| `maginalia.review.autoRecognize` | boolean, user | true | 引用の確認 |
| `maginalia.debug.showDebugFeatures` | boolean, user | false | 開発者向け |
