# Deployment & Production Setup Guide

## 1. Clean Production Database Setup (Supabase)

1. Create a fresh [Supabase](https://supabase.com/) project (keep development/test databases separate from production).
2. In the Supabase **SQL Editor**, run the migrations in exact order:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_seed_default_game_and_stations.sql` (initializes 1 `SETUP` game and the 50 permanent unassigned stations)
   3. `supabase/migrations/003_phase2_3_4_rpc_and_lifecycle.sql`
   4. `supabase/migrations/004_phase8_rls_and_security.sql` (enables RLS, protects `questions.answer` and `stations.description` from `anon`, grants `player_station_view` and `submit_answer_atomic` RPC)
3. Verify `Database → Replication` has `supabase_realtime` enabled for `games`, `teams`, `players`, `stations`, `questions`, `solves`, and `activity_events`.

## 2. Production Environment Configuration

1. Copy `js/env.example.js` to `js/env.js` (do **not** commit real secrets or `service_role` keys).
2. Set your production values in `js/env.js`:
   ```js
   window.HUNT_ENV = {
     supabase: {
       enabled: true,
       url: "https://<your-project-ref>.supabase.co",
       anonKey: "<your-supabase-anon-key>",
       gameId: "00000000-0000-4000-8000-000000000001"
     },
     adminPasscode: "<your-organizer-passcode>",
     deterCopyPaste: true
   };
   ```
3. Load `<script src="js/env.js"></script>` before `js/config.js` in `index.html`, `register.html`, `scoreboard.html`, and `admin.html` (or configure via your hosting build step).

## 3. Deploying Frontend (GitHub Pages / Static HTTPS)

- **HTTPS is required** in production for browser camera access (`navigator.mediaDevices.getUserMedia`) during QR scanning. GitHub Pages serves over HTTPS by default.
- Push to `main` and enable **Settings → Pages → Deploy from branch (`main`, `/ (root)`)**.

## 4. Post-Deployment Verification

1. Run automated tests locally before deploying:
   ```bash
   node --test --test-concurrency=2 tests/phase1.test.js tests/phases2_3_4.test.js tests/integration_phases1_4.test.js tests/phases5_6.test.js tests/phase6.test.js tests/phase7.test.js tests/phase8_9.test.js tests/station_registry.test.js
   ```
2. Open `admin.html` over HTTPS, unlock with your `adminPasscode`, verify 50 unassigned stations exist, create a test team and question, and download a station QR code.
3. Open `register.html` on a mobile phone, register a player, start the game, scan the QR code, and verify `scoreboard.html` updates.
