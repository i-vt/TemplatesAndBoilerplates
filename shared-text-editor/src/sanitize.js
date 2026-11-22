// Purpose: make user supplied values safe for storage and display.

const crypto = require("crypto");

function sanitizeRoomId(room) {
  if (typeof room !== "string") return null;
  const cleaned = room.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) return null;
  return cleaned;
}

function sanitizeFilename(name) {
  const base = String(name || "file").split(/[\\/]/).pop();
  const cleaned = base.replace(/[^\w.\- ]+/g, "").trim().slice(0, 100);
  if (!cleaned || /^\.+$/.test(cleaned)) return "file";
  return cleaned;
}

function sanitizeDisplayName(name) {
  return String(name || "").trim().replace(/\s+/g, " ").slice(0, 32);
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString("hex");
}

module.exports = { sanitizeRoomId, sanitizeFilename, sanitizeDisplayName, formatBytes, randomId };
