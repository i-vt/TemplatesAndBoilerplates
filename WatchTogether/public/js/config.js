// Per-session config injected by the server via /config.js (window.APP_CONFIG).
const cfg = window.APP_CONFIG || {};

export const MY_USERNAME = cfg.username || "Guest";
export const CLIENT_DRIFT_THRESHOLD = cfg.clientDriftThreshold ?? 0.5;
