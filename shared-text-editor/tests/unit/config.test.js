// Purpose: verify configuration loading, .env parsing, and validation.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { loadConfig } = require("../../src/config");
const { makeTempRoot } = require("../helpers");

test("defaults apply when no values are set", () => {
  const root = makeTempRoot();
  const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data" });
  assert.equal(config.appName, "shared-text-editor");
  assert.equal(config.port, 3000);
  assert.equal(config.maxUploadMb, 25);
  assert.equal(config.httpsEnabled, false);
  assert.equal(config.avatarPoolSize, 100);
  assert.equal(config.avatarRefillSize, 100);
  assert.equal(config.sessionTtlMs, 24 * 3600 * 1000);
  assert.equal(config.presenceGraceMs, 15000);
  assert.equal(config.sessionCookieName, "ste_session");
  assert.equal(config.fileTimestampEnabled, true);
  assert.equal(config.fileNameTruncate, 50);
  assert.equal(config.nodeEnv, "production");
  assert.ok(fs.existsSync(path.join(config.dataDir, "user", "uploads")));
  assert.ok(fs.existsSync(path.join(config.dataDir, "user", "rooms")));
  assert.ok(fs.existsSync(path.join(config.dataDir, "app", "avatars")));
  assert.ok(fs.existsSync(path.join(config.dataDir, "app", "logs")));
  assert.ok(fs.existsSync(path.join(config.dataDir, "certs")));
});

test(".env file values load and real environment wins", () => {
  const root = makeTempRoot();
  fs.writeFileSync(
    path.join(root, ".env"),
    ['APP_PORT=4567', 'MAX_UPLOAD_MB=9', 'HTTPS_ENABLED=true', 'AVATAR_POOL_SIZE=25', 'FILE_NAME_TRUNCATE=30'].join("\n"),
  );
  const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data" });
  assert.equal(config.port, 4567);
  assert.equal(config.maxUploadMb, 9);
  assert.equal(config.httpsEnabled, true);
  assert.equal(config.avatarPoolSize, 25);
  assert.equal(config.fileNameTruncate, 30);
});

test("values from the process environment beat .env values", () => {
  const root = makeTempRoot();
  fs.writeFileSync(path.join(root, ".env"), "APP_PORT=4567");
  const previous = process.env.APP_PORT;
  process.env.APP_PORT = "7654";
  try {
    const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data" });
    assert.equal(config.port, 7654);
  } finally {
    if (previous === undefined) delete process.env.APP_PORT;
    else process.env.APP_PORT = previous;
  }
});

test("explicit overrides beat everything", () => {
  const root = makeTempRoot();
  const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data", APP_PORT: "9123", HTTPS_ENABLED: "yes" });
  assert.equal(config.port, 9123);
  assert.equal(config.httpsEnabled, true);
});

test("invalid port is rejected", () => {
  const root = makeTempRoot();
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", APP_PORT: "70000" }), /APP_PORT/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", APP_PORT: "abc" }), /APP_PORT/);
});

test("invalid upload size is rejected", () => {
  const root = makeTempRoot();
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", MAX_UPLOAD_MB: "0" }), /MAX_UPLOAD_MB/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", MAX_UPLOAD_MB: "99999999" }), /MAX_UPLOAD_MB/);
});

test("large uploads inside the cap are accepted", () => {
  const root = makeTempRoot();
  const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data", MAX_UPLOAD_MB: "25000" });
  assert.equal(config.maxUploadMb, 25000);
});

test("invalid file name truncate values are rejected", () => {
  const root = makeTempRoot();
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_NAME_TRUNCATE: "0" }), /FILE_NAME_TRUNCATE/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_NAME_TRUNCATE: "999" }), /FILE_NAME_TRUNCATE/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_NAME_TRUNCATE: "abc" }), /FILE_NAME_TRUNCATE/);
});

test("file timestamp toggle parses like other booleans", () => {
  const root = makeTempRoot();
  assert.equal(loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_TIMESTAMP_ENABLED: "false" }).fileTimestampEnabled, false);
  assert.equal(loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_TIMESTAMP_ENABLED: "0" }).fileTimestampEnabled, false);
  assert.equal(loadConfig({ APP_ROOT: root, DATA_DIR: "./data", FILE_TIMESTAMP_ENABLED: "yes" }).fileTimestampEnabled, true);
});

test("invalid avatar pool values are rejected", () => {
  const root = makeTempRoot();
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", AVATAR_POOL_SIZE: "0" }), /AVATAR_POOL_SIZE/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", AVATAR_REFILL_SIZE: "0" }), /AVATAR_REFILL_SIZE/);
});

test("invalid session values are rejected", () => {
  const root = makeTempRoot();
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", SESSION_TTL_HOURS: "0" }), /SESSION_TTL_HOURS/);
  assert.throws(() => loadConfig({ APP_ROOT: root, DATA_DIR: "./data", PRESENCE_GRACE_SECONDS: "9999" }), /PRESENCE_GRACE_SECONDS/);
});

test("legacy PORT variable still works", () => {
  const root = makeTempRoot();
  const config = loadConfig({ APP_ROOT: root, DATA_DIR: "./data", PORT: "4111" });
  assert.equal(config.port, 4111);
});
