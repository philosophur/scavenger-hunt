# QR Scavenger Hunt — System Architecture (Phase 1)

## 1. Overview
The **QR Scavenger Hunt** is a multi-display web application designed for static hosting (e.g., **GitHub Pages**) backed by a centralized **Supabase (PostgreSQL)** database, with a local relational fallback for offline/single-device development. It coordinates three operational surfaces over a normalized relational data model:

1. **Player View (`index.html`, `css/player.css`, `js/player.js`)**: Mobile-first interface for joining or switching teams, scanning permanent station QR codes (or entering codes manually), reading the assigned question and hint, submitting answers (recorded as `answerAttempts` and converted into `solves` on first correct team answer), and tracking progress. Player sessions (`teamId`, `playerId`, `selectedQrCode`) are stored per-device in `sessionStorage`.
2. **Main Display / Public Scoreboard (`scoreboard.html`, `css/scoreboard.css`, `js/scoreboard.js`)**: Leaderboard displaying real-time team rankings, solved question ratios, total points computed authoritatively from `solves`, and aggregate event metrics.
3. **Admin Dashboard (`admin.html`, `css/admin.css`, `js/admin.js`)**: Organizer control surface for creating, editing, and deleting independent `questions` (`question`, `hint`, `answer`, `points`), assigning questions to the 50 permanent `stations`, generating/downloading station QR codes, managing teams/players, and exporting/importing/resetting state (including automatic migration of legacy `v2` snapshots).

## 2. Directory & Module Layout

```text
/
├── index.html
├── register.html
├── scoreboard.html
├── admin.html
├── css/
│   ├── theme.css
│   ├── player.css
│   ├── scoreboard.css
│   └── admin.css
├── js/
│   ├── config.js
│   ├── stations-seed.js
│   ├── migration.js
│   ├── state.js
│   ├── register.js
│   ├── player.js
│   ├── scoreboard.js
│   └── admin.js
├── scripts/
│   └── init-stations.js
├── supabase/
│   └── migrations/
│       ├── 001_initial_schema.sql
│       ├── 002_seed_default_game_and_stations.sql
│       └── 003_phase2_3_4_rpc_and_lifecycle.sql
├── tests/
│   ├── phase1.test.js
│   ├── phases2_3_4.test.js
│   ├── integration_phases1_4.test.js
│   ├── phases5_6.test.js
│   ├── phase6.test.js
│   └── phase7.test.js
└── documentation/
    ├── architecture.md
    ├── data_and_state_model.md
    └── deployment.md
```

## 3. Synchronization & Multi-Device Topology
- **Local Persistence & Multi-Tab Reactivity**: `js/state.js` persists the relational store (`schemaVersion: 3`) to `localStorage` under `HUNT_CONFIG.storageKey` and notifies open tabs via `BroadcastChannel` and the `storage` event.
- **Device-Local Player Session**: Active `teamId`, `playerId`, and `selectedQrCode` are stored in `sessionStorage` (`HUNT_CONFIG.sessionStorageKey`) so independent players/devices never overwrite each other's active view.
- **Centralized Multi-Device Backend (Supabase)**: `supabase/migrations/001_initial_schema.sql` defines PostgreSQL tables with database-enforced uniqueness constraints (including `UNIQUE (team_id, station_id)` on `solves`, `UNIQUE (qr_code)` on `stations`). `supabase/migrations/003_phase2_3_4_rpc_and_lifecycle.sql` provides `submit_answer_atomic()` for server-authoritative answer validation and atomic point awards. `js/state.js` exposes `submitAnswerAsync()`, `pullFromSupabase()`, `pushSnapshotToSupabase()`, and `initSync()`.
- **Question Discard / Revisit & Cross-Browser QR Scanning**: `js/player.js` supports skipping/discarding a question in the player's local `sessionStorage` without creating `answerAttempts` or locking the station, revisiting it later via QR scan or manual code, and `jsQR` fallback decoding for iOS Safari / Firefox.

## 4. Permanent Station Identity
- `scripts/init-stations.js` deterministically initializes **50 permanent stations** (`questionNumber` 1–50) with fixed UUIDs and unique 6-character alphanumeric `qrCode`s.
- Station `description` (physical location note) is admin-only and explicitly omitted from `player_station_view` (SQL) and `HuntState.getPlayerStationView()` (JS).
