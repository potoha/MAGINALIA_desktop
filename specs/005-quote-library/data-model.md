# Data model

## `<Shelf>/.maginalia/quote-tags.json`

```json
{
  "format": "maginalia-quote-tags",
  "version": "1.0",
  "tags": [{ "id": "tag:01J00000000000000000000000", "name": "車内の読書" }],
  "quotes": { "ann:01J00000000000000000000001": ["tag:01J00000000000000000000000"] }
}
```

- UTF-8, two-space indent, keys and arrays sorted by ID, so a diff shows only the change.
- `id` is `tag:` + ULID and never changes. `name` is 1 to 60 characters, one line, unique after folding (research R3).
- `quotes` uses the canonical Annotation ID, never the Reviewer alias. A quotation without tags has no entry.
- An entry whose quotation is missing is kept. An entry that names an unknown tag is ignored when read and dropped at the next write.
- No file means no tags. The file is created at the first tag.
- Same major version with unknown top-level keys: keep them on write. Higher major version: read-only. Not valid JSON or shape: read-only, show the problem, and only on the person's request move it to `quote-tags.broken-<time>.json` and start new.
- Limits: 2,000 tags, 50 tags per quotation, 16 MB.

## Operations

| Operation | Effect | Inverse |
|---|---|---|
| `create(name)` | returns the existing tag if the folded name exists | delete if unused |
| `assign(tag, quotes)` / `unassign` | only quotations that change are listed | the other one, on those quotations |
| `rename(tag, name)` | refused as `exists` when another tag has the folded name; the view then offers a merge | rename back |
| `merge(from, into)` | union, then `from` is removed | restores `from`, its name and its quotations |
| `delete(tag)` | removes it everywhere | restores it with its quotations |

Undo covers the last 20 operations of the session and re-applies the inverse to the fresh file.

## Library row (main to renderer, not stored)

`quoteId`, `alias?`, `bookId`, `quote`, `title?`, `authors?`, `publisher?`, `year?`, `locator?`, `url?`, `memo?`, `date`, `sourceKind`, `tagIds`, `uses: [{ projectKey, projectTitle, relativePath, line }]`, `hasImage`.

## Saved filters and view choice

Saved filters: `{ id, name, query, tags, tagMode: "all" | "any", kind?, bookId?, projectKey?, yearFrom?, yearTo?, dateFrom?, dateTo?, scope }`, at most 50, in `userData/quote-library/filters.json`. Tags are referred to by ID. Mode and sort are user settings.
