# Data Model

- **SyncRemoteEntry** (machine-local): `includeProjects?: true`, Workdesk entries only; absent means off. A received version that gains or loses `projects/` switches it.
- **Independent record** (portable, `.maginalia/workdesk-independent-projects.json`): `{ "schemaVersion": 1, "projects": [UUID, …] }`, sorted, lower case, only Projects listed in the Workdesk. Ids are added, never removed.
- **Child state**: *included* (listed, inside the Workdesk folder, not independent) → *independent* (own entry whose `lastSyncedCommit` is set, or in the record). *Outside* (listed, not found inside the folder) is shown but not sent.
- **BackupStatusView**: `projects { include, included, independent, outside }` for the Workdesk; `heldByWorkdesk` for a Project whose status is the Workdesk's.
