# Bug Verification: the heading's right-click menu has no 章番号を付けない

- **Slug**: heading-unnumber-menu-missing
- **Date**: 2026-12-28
- **Result**: verified

## Checks Performed

- Reproduced in real Electron (Linux): the menu had no such item.
- `npx vitest run chapter-outline`: pass.

## Residual Risks

Windows is NOT VERIFIED.
