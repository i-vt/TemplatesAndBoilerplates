// Central configuration: paths, tunables, limits.
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const UPLOADS_DIR = path.join(ROOT_DIR, "uploads");
const IP_LOG_DIR = path.join(ROOT_DIR, "ip_logs");

// Ensure runtime directories exist
for (const dir of [UPLOADS_DIR, IP_LOG_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  IP_LOG_DIR,

  PORT: process.env.PORT || 3000,

  SYNC_INTERVAL_MS: 2000,      // Server broadcasts state every 2 s (stream-tight)
  CLIENT_DRIFT_THRESHOLD: 0.5, // Client corrects drift > 0.5 s (strict stream mode)

  MAX_UPLOAD_BYTES: 10 * 1024 * 1024 * 1024, // 10 GB
  MAX_SESSIONS: 1000,
  CHAT_HISTORY_LIMIT: 50,
  UPLOAD_TIMEOUT_MS: 4 * 60 * 60 * 1000,     // 4 h, for very large uploads
};
