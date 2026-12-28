# Bug Verification: 脚注 is printed inside the sentence in プレビュー

- **Slug**: preview-footnotes-inline
- **Date**: 2026-12-28
- **Result**: verified

## Checks Performed

- Reproduced in real Electron (Linux) before the fix.
- `npx vitest run export-preview`: pass.

## Residual Risks

Windows is NOT VERIFIED.
