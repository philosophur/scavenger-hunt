// Copy this file to `js/env.js` for production deployment and fill in your values.
// Never commit real service-role keys or private secrets to version control.
window.HUNT_ENV = {
  supabase: {
    enabled: false,
    url: "",
    anonKey: "",
    gameId: "00000000-0000-4000-8000-000000000001"
  },
  // Set a non-empty passcode to gate access to admin.html in production.
  adminPasscode: "",
  // Optional answer-field copy/paste deterrent (does not restrict general page text selection).
  deterCopyPaste: true
};
