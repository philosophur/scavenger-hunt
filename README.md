# QR Scavenger Hunt

A multi-display QR scavenger hunt web application designed for static hosting (GitHub Pages) with a centralized **Supabase (PostgreSQL)** backend and a local relational fallback for offline/development use.

## Technology Stack
- **Frontend**: Vanilla HTML5, CSS3, ES6+ JavaScript (zero build step)
- **QR Generation & Scanning**: `qrcode@1.5.0` (Admin), native `BarcodeDetector` + `jsQR@1.4.0` fallback (Player)
- **Backend & Persistence**: Supabase (PostgreSQL, PostgREST, RLS, atomic `submit_answer_atomic` RPC) + `localStorage` / `sessionStorage` / `BroadcastChannel`
- **Testing**: Node.js built-in test runner (`node --test`)

## Project Structure

```text
/
├── index.html               # Player scanner, question/hint & answer view
├── register.html            # Mobile player registration page
├── scoreboard.html          # Public live scoreboard & activity feed
├── admin.html               # Organizer dashboard (stations, questions, teams, lifecycle)
├── css/                     # Theme & per-view responsive stylesheets
├── js/
│   ├── env.example.js       # Safe environment config template (copy to js/env.js)
│   ├── config.js            # App & environment configuration
│   ├── stations-seed.js     # 50 permanent station IDs & QR tokens
│   ├── state.js             # Relational data-access layer, validation & Supabase sync
│   ├── player.js            # Player session, QR scan, discard/revisit & submission
│   ├── register.js          # Player registration workflow
│   ├── scoreboard.js        # Live rankings, toast queue & reconnection recovery
│   └── admin.js             # Station registry, question builder, CSV exports & reset
├── scripts/
│   └── init-stations.js     # Deterministic 50-station seed generator
├── supabase/
│   └── migrations/          # Ordered SQL migrations (001 through 004)
├── tests/                   # Automated unit, integration & E2E tests (33 tests)
└── documentation/           # Architecture, Data Model, Admin Guide & Deployment Guide
```

## Local Development
1. Serve the project root over HTTP/HTTPS (e.g. `npx serve .` or VS Code Live Server). Camera QR scanning requires `localhost` or `https://`.
2. No production credentials are needed for local development (`HUNT_CONFIG.supabase.enabled` defaults to `false`).
3. Optional: copy `js/env.example.js` to `js/env.js` and include `<script src="js/env.js"></script>` before `js/config.js` if you want to test with Supabase or an admin passcode.

## Environment Variables (`js/env.js` / Node `process.env`)
- `supabase.enabled` (`HUNT_SUPABASE_ENABLED`): `true` | `false`
- `supabase.url` (`HUNT_SUPABASE_URL`): Supabase project URL
- `supabase.anonKey` (`HUNT_SUPABASE_ANON_KEY`): Supabase public anon key (never commit `service_role` keys)
- `supabase.gameId` (`HUNT_GAME_ID`): Active game UUID
- `adminPasscode` (`HUNT_ADMIN_PASSCODE`): Optional organizer passcode for `admin.html`
- `deterCopyPaste` (`HUNT_DETER_COPY_PASTE`): `true` | `false` (deters pasting in `#answerInput`)

## Running Tests

```bash
node --test tests/phase1.test.js tests/phases2_3_4.test.js tests/integration_phases1_4.test.js tests/phases5_6.test.js tests/phase6.test.js tests/phase7.test.js tests/phase8_9.test.js
```

## Further Documentation
- [Architecture](documentation/architecture.md)
- [Data & State Model](documentation/data_and_state_model.md)
- [Administrator Guide](documentation/admin_guide.md)
- [Deployment Guide](documentation/deployment.md)
