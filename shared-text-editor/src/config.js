// Purpose: provide validated runtime configuration.
// Bottom line: every deployment value lives here and can be set in .env.

const fs = require("fs");
const path = require("path");

// Reads .env from the project root when present and returns its values.
// The result is merged without touching process.env, so real environment
// variables and explicit overrides keep their precedence.
function loadDotEnv(rootDir) {
  const file = path.join(rootDir, ".env");
  let content;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch {
    return {};
  }
  const values = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (key) values[key] = value;
  }
  return values;
}

function intFromEnv(key, value, fallback) {
  if (value === undefined || String(value).trim() === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) throw new Error(`${key} must be a whole number.`);
  return parsed;
}

function boolFromEnv(value, fallback) {
  if (value === undefined || String(value).trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

function buildDataPaths(dataDir) {
  return {
    dataDir,
    userUploads: path.join(dataDir, "user", "uploads"),
    userRooms: path.join(dataDir, "user", "rooms"),
    usersFile: path.join(dataDir, "user", "users.json"),
    avatars: path.join(dataDir, "app", "avatars"),
    logs: path.join(dataDir, "app", "logs"),
    certs: path.join(dataDir, "certs"),
  };
}

function ensureDataDirs(paths) {
  for (const key of ["userUploads", "userRooms", "avatars", "logs", "certs"]) {
    fs.mkdirSync(paths[key], { recursive: true });
  }
}

function loadConfig(overrides = {}) {
  const rootDir = overrides.APP_ROOT || process.env.APP_ROOT || path.join(__dirname, "..");
  const env = { ...loadDotEnv(rootDir), ...process.env, ...overrides };
  const portValue = env.APP_PORT !== undefined ? env.APP_PORT : env.PORT;

  const config = {
    appName: env.APP_NAME || "shared-text-editor",
    host: env.HOST || "0.0.0.0",
    port: intFromEnv("APP_PORT", portValue, 3000),
    dataDir: path.resolve(rootDir, env.DATA_DIR || "./data"),
    maxUploadMb: intFromEnv("MAX_UPLOAD_MB", env.MAX_UPLOAD_MB, 25),
    fileTimestampEnabled: boolFromEnv(env.FILE_TIMESTAMP_ENABLED, true),
    fileNameTruncate: intFromEnv("FILE_NAME_TRUNCATE", env.FILE_NAME_TRUNCATE, 50),
    httpsEnabled: boolFromEnv(env.HTTPS_ENABLED, false),
    httpsDomain: env.HTTPS_DOMAIN || "",
    httpsCertPath: env.HTTPS_CERT_PATH || "",
    httpsKeyPath: env.HTTPS_KEY_PATH || "",
    avatarPoolSize: intFromEnv("AVATAR_POOL_SIZE", env.AVATAR_POOL_SIZE, 100),
    avatarRefillSize: intFromEnv("AVATAR_REFILL_SIZE", env.AVATAR_REFILL_SIZE, 100),
    sessionTtlMs: intFromEnv("SESSION_TTL_HOURS", env.SESSION_TTL_HOURS, 24) * 3600 * 1000,
    presenceGraceMs: intFromEnv("PRESENCE_GRACE_SECONDS", env.PRESENCE_GRACE_SECONDS, 15) * 1000,
    sessionCookieName: env.SESSION_COOKIE_NAME || "ste_session",
    logLevel: env.LOG_LEVEL || "info",
    nodeEnv: env.NODE_ENV || "production",
  };

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("APP_PORT must be a whole number from 1 to 65535.");
  }
  if (!Number.isInteger(config.maxUploadMb) || config.maxUploadMb < 1 || config.maxUploadMb > 1048576) {
    throw new Error("MAX_UPLOAD_MB must be a whole number from 1 to 1048576.");
  }
  if (!Number.isInteger(config.fileNameTruncate) || config.fileNameTruncate < 1 || config.fileNameTruncate > 150) {
    throw new Error("FILE_NAME_TRUNCATE must be a whole number from 1 to 150.");
  }
  if (config.avatarPoolSize < 1 || config.avatarPoolSize > 10000) {
    throw new Error("AVATAR_POOL_SIZE must be a whole number from 1 to 10000.");
  }
  if (config.avatarRefillSize < 1 || config.avatarRefillSize > 10000) {
    throw new Error("AVATAR_REFILL_SIZE must be a whole number from 1 to 10000.");
  }
  if (config.sessionTtlMs < 3600 * 1000 || config.sessionTtlMs > 720 * 3600 * 1000) {
    throw new Error("SESSION_TTL_HOURS must be a whole number from 1 to 720.");
  }
  if (config.presenceGraceMs < 0 || config.presenceGraceMs > 3600 * 1000) {
    throw new Error("PRESENCE_GRACE_SECONDS must be a whole number from 0 to 3600.");
  }

  config.paths = buildDataPaths(config.dataDir);
  ensureDataDirs(config.paths);
  return config;
}

module.exports = { loadConfig, buildDataPaths };
