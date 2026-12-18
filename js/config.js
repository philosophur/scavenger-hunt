(function (global) {
  const defaultQuestions = [];
  const defaultTeams = [];

  const envSource =
    (global && global.HUNT_ENV) ||
    (typeof process !== "undefined" && process.env
      ? {
          supabase: {
            enabled: process.env.HUNT_SUPABASE_ENABLED === "true",
            url: process.env.HUNT_SUPABASE_URL || "",
            anonKey: process.env.HUNT_SUPABASE_ANON_KEY || "",
            gameId: process.env.HUNT_GAME_ID || "00000000-0000-4000-8000-000000000001"
          },
          adminPasscode: process.env.HUNT_ADMIN_PASSCODE || "HUNT2026",
          deterCopyPaste: process.env.HUNT_DETER_COPY_PASTE !== "false"
        }
      : {});

  const config = {
    appName: "QR Scavenger Hunt",
    storageKey: "qr_scavenger_hunt_v3",
    legacyStorageKey: "qr_scavenger_hunt_state_v2",
    sessionStorageKey: "qr_scavenger_hunt_player_session_v1",
    adminSessionKey: "qr_scavenger_hunt_admin_auth_v1",
    channelName: "qr_scavenger_hunt_sync",
    adminPasscode: envSource.adminPasscode || "HUNT2026",
    deterCopyPaste: envSource.deterCopyPaste !== false,
    submissionCooldownMs: 1200,
    supabase: {
      enabled: true,
      url: "https://ijpfeztrcukdkusopipg.supabase.co",
      anonKey: "sb_publishable_BOCOf0q5lLGipM_T3OxKlA_L4QMrKNt",
      gameId: "00000000-0000-4000-8000-000000000001"

    },
    defaultQuestions,
    defaultTeams
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = config;
  }
  if (global) {
    global.HUNT_CONFIG = config;
  }
})(typeof window !== "undefined" ? window : globalThis);
