// Admin key persistence: stored in localStorage, auto-attached to admin calls.
// The key is saved on the first successful admin request and cleared when the
// server rejects it (403) — e.g. after a server restart regenerates the key.
const LS_KEY = "wt_admin_key";

export function getAdminKey() {
  try {
    return localStorage.getItem(LS_KEY) || "";
  } catch {
    return "";
  }
}

export function saveAdminKey(key) {
  try {
    if (key) localStorage.setItem(LS_KEY, key);
  } catch {}
}

export function clearAdminKey() {
  try {
    localStorage.removeItem(LS_KEY);
  } catch {}
}
