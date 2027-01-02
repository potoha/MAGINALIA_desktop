# Quickstart: checking the feature

Use a generated Shelf with fictional quotations (`apps/desktop/test/shelf-smoke.mjs`, `createConfiguredShelf`, shows how). Keep a copy of the folder to compare bytes.

1. Open ライブラリ with 5,000 quotations. The count equals the number of Annotation files. Scroll to the end in all three modes.
2. Search in full-width, half-width, hiragana and by memo. Combine two tags and a Project.
3. Select 20, add a tag, undo, add again. Rename it to an existing name and merge. Delete a tag.
4. Compare the Shelf with the copy: only `.maginalia/quote-tags.json` differs.
5. Restart; then copy the Shelf elsewhere, register the copy; the tags are there.
6. Insert one and several quotations; open the use from the detail.
7. Damage the tag file, then raise its version to 2.0: quotations stay visible and nothing is overwritten.
8. Export the manuscript: no memo and no tag in the PDF, DOCX or Markdown.
