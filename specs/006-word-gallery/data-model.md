# Data model

## Word (computed, not stored as authority)

`id`, `kind: "quote" | "own"`, `text` (a substring of `passage`), `start`, `passage`, `date?`, `chosen: boolean`, and either `quoteId`, `bookId`, `tagIds` or `projectKey`, `relativePath`, `line`, `quoteIds` (used in that paragraph).

- Quote ID: `quote:<Annotation ID>`, alias counted once as in 005.
- Own ID: `own:` + hash of project key, path, and the normalised paragraph text, with an ordinal for equal paragraphs. Editing a paragraph makes a new word; moving it inside the file does not.
- At most 5,000 words are placed: chosen first, then those with a citation link, then the newest. The view receives `total` and `placed`.

## `.maginalia/word-highlights.json` (Shelf and Project)

```json
{
  "format": "maginalia-word-highlights",
  "version": "1.0",
  "items": [
    { "quoteId": "ann:01J00000000000000000000001", "exact": "隣の席", "prefix": "三等車の読者は、", "suffix": "にも聞こえる" }
  ]
}
```

- Own text uses `path` (Project-relative, `/`) in place of `quoteId`.
- `exact` is 1 to 40 graphemes on one line; `prefix` and `suffix` up to 32 characters each.
- Lookup: exact with both sides, then exact with one side, then a single occurrence of exact. More than one candidate, or none: not resolved. Keep the item and fall back to the automatic word.
- One item per quotation and per paragraph. Sorted, two-space indent, UTF-8.
- Versions, unknown keys, broken files, locking, fresh re-apply and atomic replace: as `quote-tags.json` in [005](../005-quote-library/data-model.md). The Project file uses the Project's present write path, not a new one.

## Caches and local state (`userData/word-gallery/`)

- `passages.v1.json`, `layout.v1.json`: may be deleted at any time.
- `seen.json`: `{ "version": 1, "seen": { "<word ID>": "2027-01-02" } }`, at most 20,000, oldest dropped. Written at most every 10 seconds.
- View settings (kind, slider, drift on or off, last library section) in user settings storage.

## Lucky choice

Weight = days since last seen + 1, capped at 365; never seen = 365. The current word is left out, and so are the last 30 shown when more than 31 words exist.

## Writing record

Unchanged: `maginalia.writingStats.v1` and `maginalia.writingStats.prefs.v1`.
