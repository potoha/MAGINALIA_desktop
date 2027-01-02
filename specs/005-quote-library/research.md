# Research: Quote library

Read at `main` babacf1 on 2027-01-02.

## R1. Where user tags are stored

- **Decision**: one JSON file inside the Shelf folder, `.maginalia/quote-tags.json`.
- **Why**: the Annotation schema v0.4 refuses unknown fields and is shared with the Collector host and the capture flow. The Shelf reader and the record lister take only the configured `books` and `annotations` folders, and folders whose name starts with a dot are skipped, so the file cannot be read as a record. It moves with the Shelf folder.
- **Rejected**: schema v0.5 (every writer changes at once, and each tag would rewrite an Annotation and its journal digest); `userData` (lost when the Shelf moves to another PC); one file per quotation (500 writes for one bulk action); tags in the index cache (a cache may be thrown away).
- **Limit**: two PCs writing one cloud-synced Shelf at the same moment can make a conflict copy. The lock is for one PC. Report a second file with the same stem; do not merge it by guess.
- **Check first**: confirm with a test that a Shelf with this folder still opens, syncs and accepts Collector writes, and that `assertShelfWriteLayoutCurrent` accepts it.

## R2. Listing everything

The Shelf panel stops at 100 and the index search at 200 results. Both limits stay for those surfaces; the library uses its own list channel. The renderer holds the rows: 5,000 rows of about 1 KB is about 5 MB.

## R3. Kana folding

`foldText` is NFKC + lower case. Tag names also fold katakana to hiragana and collapse spaces, for equality and suggestions only; the name is kept as typed.

## R4. Automatic labels

Kind comes from `source.kind`; Project names come from QuoteRefs. Both change or vanish by themselves when the source changes, so nothing stale is stored (issue #122). "自分の記事" is shown only if the Shelf has a source kind for it; check `spec/shelf-book.schema.json` and do not invent a rule.
