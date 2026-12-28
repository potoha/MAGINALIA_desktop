# Offline manual packaging input

`マニュアル.pdf` is generated from the Markdown in `manual/` at the repository root (the same source GitBook reads). Do not edit the PDF; edit the Markdown and rebuild:

```
npx electron apps/desktop/scripts/build-manual-pdf.mjs
```

It needs `pandoc` on PATH and Japanese fonts, and also refreshes the copy in `assets/` that the README links to. Look through the PDF before committing it.

The Windows package copies `マニュアル.pdf` to `resources/manual/`; the application opens `resources/manual/マニュアル.pdf` through the existing 「取扱説明書を開く」 action. Verify that this PDF is present in the packaged application before publishing a release candidate. This README is not user documentation.
