# Bug Assessment: 脚注 is printed inside the sentence in プレビュー

- **Slug**: preview-footnotes-inline
- **Date**: 2026-12-28
- **Source**: pasted text (Windows test notebook F3)
- **Verdict**: valid
- **Severity**: medium

## Symptom

In プレビュー (the flow view) a horizontal 脚注 appears in the middle of its sentence in small type. 印刷ビュー and the PDF are correct.

## Root Cause

Horizontal 脚注 are `float: footnote` spans, which only the page typesetting supports; `flowDocumentHtml` showed them as ordinary inline text.

## Proposed Remediation

In `flowDocumentHtml` replace each footnote span with a numbered mark and list the notes after the text.
