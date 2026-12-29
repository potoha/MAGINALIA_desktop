# Validation

1. `npx vitest run src/features/backup-sync src/sync src/repository src/workdesk` in `apps/desktop`: all pass.
2. `npm run typecheck --workspace @maginalia/desktop`.
3. `node test/backup-sync-electron-probe.mjs` in `apps/desktop` (fake host, real Electron): the child-Project steps pass.
4. By hand on Windows with the real service (NOT VERIFIED here): tick 「中のプロジェクトも含める」, sync, switch Projects, quit, give one Project its own destination, sync again, restore elsewhere.
