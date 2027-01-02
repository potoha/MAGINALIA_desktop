# Research: word gallery and writing record

Read at `main` babacf1 on 2027-01-02. Nothing here was prototyped in the application.

## R1. Own text

- The Library Index keeps one entry per document and cuts its text at 4,000 characters, without line numbers, so it cannot supply passages.
- **Decision**: a passage reader in main that reuses the index's project list, `listMarkdown`, the size limits and the fingerprint check of `features/library-index/main/`. Export what is needed; do not copy it. The result is a cache in `userData`, like the index.
- **Rejected**: storing passages in the index (its 64 MiB and 50,000-entry limits serve search).

## R2. Choosing the words

- **Decision**: a pure, deterministic function. Order: the person's own choice; the part a manuscript quotes, when a partial quotation exists (#126); otherwise one clause.
- Clause rule: split at `、。，．！？!?：；「」『』（）()` and line breaks. Keep clauses of 4 to 16 graphemes. Prefer the clause whose terms (`Intl.Segmenter`, `ja`, word-like) are rarest in the whole collection, then the one nearest 9 graphemes, then the first. When none fits, take the longest run of whole segments up to 16 graphemes. Strip Markdown marks first.
- No model, dictionary or network. Output must be a substring of the source.
- **Check first**: print the chosen words for about 50 fictional passages and show them to the Product Owner before building the view. This rule is a proposal and has not been tried on real text.

## R3. Arrangement

- **Decision**: `d3-force` in a Worker with a seeded random source. Forces: date position (x), links, collision by measured word box. Compute five stops of the slider (0, 25, 50, 75, 100), each starting from the previous result, then move in a straight line between stops. Cache by a hash of word IDs, dates, links and the algorithm version.
- Check the licence and add the notice as the repository requires; if a new dependency is refused, a small own force loop with a grid for collision is the alternative.
- Links: 1.0 for two quotations in one document and for a quotation with the paragraph that uses it; 0.25 for the same Book or a shared user tag. Keep the strongest 8 per word, otherwise one long manuscript makes thousands of links.
- **Rejected**: one live simulation that follows the slider (words jitter, and the result depends on the path taken).

## R4. Drawing

- **Decision**: one Canvas 2D, only visible words, text boxes measured once per font. Accessibility comes from a list of words in the DOM (`listbox`, windowed), which also is the "一覧で読む" form of FR-021; the canvas is `aria-hidden` and mirrors the active option.
- Redraw only when something moves. Drift is at most 30 frames per second, stops on hover, on focus, when hidden and with `prefers-reduced-motion`.
- **Rejected**: one DOM element per word (the mock does this with 24 words; it is not evidence for 3,000).

## R5. The writing record

- `features/writing-stats/renderer/stats-dialog.ts` builds panels from a model of plain functions and already redraws after each command. The panels can be mounted in a view; the dialog shell goes.
- Storage is renderer localStorage (`maginalia.writingStats.v1`, preferences beside it). It stays. Moving it is a separate decision and would risk the record.
- Entry points to keep: `maginalia.writingStats.open`, `.openTitles`, the record panel of `exo-ui-state.ts`, `exo/natural/src/panels.ts`, and the title notice.

## R6. Where chosen words are kept

- Quotations: `<Shelf>/.maginalia/word-highlights.json`, beside the tags file of 005 and under the same rules. Own text: `<Project>/.maginalia/word-highlights.json`, so a choice travels with the manuscript and its backup. Manuscript text never goes into the Shelf.
