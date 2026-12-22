// ===================================================================
//  Bass Log settings — the only file you need to edit.
//  Find both values in Supabase: Project Settings → API Keys / Data API.
// ===================================================================
window.BASSLOG_CONFIG = {
  // Your Supabase project URL, e.g. 'https://abcdefghijklm.supabase.co'
  SUPABASE_URL: 'PASTE-YOUR-PROJECT-URL-HERE',

  // Your publishable key (starts sb_publishable_…) or the older "anon public" key.
  // This key is safe to put here: the database rules stop anyone outside your group.
  SUPABASE_KEY: 'PASTE-YOUR-PUBLISHABLE-KEY-HERE',

  // Name shown at the top of the app.
  APP_NAME: 'Bass Log',

  // Recreational bass rules, from the MMO's 2026 UK bass guidance.
  // Check the current rules for where you fish and change these if they differ.
  BASS_RULES: {
    min_length_cm: 42,          // minimum size you may keep
    daily_bag: 3,               // bass per angler per day
    catch_and_release_months: [2, 3]  // February and March: release only
  }
};
