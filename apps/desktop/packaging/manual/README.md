# Offline manual packaging input

`マニュアル.pdf` and `index.html` are generated from the Markdown in `manual/` at the repository root (the same source GitBook reads). Do not edit them; edit the Markdown and rebuild:

```
npx electron apps/desktop/scripts/build-manual-pdf.mjs
node apps/desktop/scripts/build-manual-html.mjs
```

Both need `pandoc` on PATH. The PDF also needs Japanese fonts, and also refreshes the copy in `assets/` that the README links to. Look through the PDF before committing it.

The Windows package copies both to `resources/manual/`, with the pictures of `manual/images`. 「取扱説明書を開く」 opens the GitBook site (`USER_GUIDE_URL` in `src/user-guide.ts`), and `resources/manual/index.html` when the site cannot be reached; that page links to the PDF. Verify that both files are present in the packaged application before publishing a release candidate. This README is not user documentation.
