# Data and State Model (Phase 1 Relational Schema)

Shared state (`schemaVersion: 3`) is defined in `supabase/migrations/001_initial_schema.sql`, seeded by `scripts/init-stations.js`, and managed in the frontend by `js/state.js`.

## Entities

1. **Games (`games`)**: `id`, `name`, `status` (`SETUP` | `REGISTRATION` | `LIVE` | `FINISHED`), `createdAt`, `startedAt`, `endedAt`.
2. **Teams (`teams`)**: `id`, `gameId`, `name` (unique per game, case-insensitive), `createdAt`.
3. **Players (`players`)**: `id` (unique independent of name), `gameId`, `teamId`, `name`, `joinedAt`.
4. **Stations (`stations`)**: Exactly 50 permanent records per game: `id`, `gameId`, `qrCode` (permanent unique 6-char alphanumeric), `questionNumber` (1–50, unique per game), `description` (admin-only physical location), `questionId` (nullable, unique 1-to-1 reference to `questions.id`).
5. **Questions (`questions`)**: `id`, `gameId`, `question`, `hint`, `answer` (exact 3 content fields; all non-empty), `points` (integer `>= 0`), `createdAt`, `updatedAt`. Duplicate normalized question text (trimmed, collapsed whitespace, lowercased) is rejected per game.
6. **Solves (`solves`)**: `id`, `gameId`, `teamId`, `playerId`, `stationId`, `awardedPoints`, `solvedAt`. Enforces `UNIQUE (teamId, stationId)` to prevent duplicate point awards.
7. **Answer Attempts (`answerAttempts`)**: `id`, `gameId`, `teamId`, `playerId`, `stationId`, `submittedAnswer`, `isCorrect`, `submittedAt`. Records all submissions independently of `solves`.
8. **Activity Events (`activityEvents`)**: `id`, `gameId`, `playerId`, `teamId`, `stationId`, `awardedPoints`, `createdAt`. Emitted only on successful new solves.

## Legacy Migration (`js/migration.js`)
- `HuntMigration.migrateLegacyState()` converts `v2` snapshots (`stations`, `teams`, embedded `players`, `solvedCodes`) into the `v3` relational model.
- Legacy `station.clue` is preserved as admin-only `station.description`.
- Any missing/invalid fields, duplicate questions, or unresolvable `solvedCodes` are recorded in `report.warnings` and `report.unmigratedRecords` for administrative review rather than silently discarded.
