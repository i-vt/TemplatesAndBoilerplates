// Purpose: verify log level filtering and file output.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createLogger } = require("../../src/logger");
const { makeTempRoot } = require("../helpers");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("info lines reach app.log with level and message", async () => {
  const dir = path.join(makeTempRoot(), "logs");
  const logger = createLogger(dir, "info", { silent: true });
  logger.info("service started");
  await sleep(60);
  logger.close();

  const lines = fs.readFileSync(path.join(dir, "app.log"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.level, "info");
  assert.equal(entry.msg, "service started");
  assert.ok(entry.time);
});

test("error lines reach app.log and error.log", async () => {
  const dir = path.join(makeTempRoot(), "logs");
  const logger = createLogger(dir, "info", { silent: true });
  logger.error("disk full");
  await sleep(60);
  logger.close();

  assert.ok(fs.readFileSync(path.join(dir, "app.log"), "utf8").includes("disk full"));
  const errorLines = fs.readFileSync(path.join(dir, "error.log"), "utf8").trim().split("\n");
  assert.equal(JSON.parse(errorLines[0]).level, "error");
});

test("debug lines are hidden at info level", async () => {
  const dir = path.join(makeTempRoot(), "logs");
  const logger = createLogger(dir, "info", { silent: true });
  logger.debug("noisy detail");
  logger.warn("visible warning");
  await sleep(60);
  logger.close();

  const content = fs.readFileSync(path.join(dir, "app.log"), "utf8");
  assert.ok(!content.includes("noisy detail"));
  assert.ok(content.includes("visible warning"));
});

test("unknown level falls back to info", async () => {
  const dir = path.join(makeTempRoot(), "logs");
  const logger = createLogger(dir, "chatty", { silent: true });
  logger.info("still works");
  await sleep(60);
  logger.close();
  assert.ok(fs.readFileSync(path.join(dir, "app.log"), "utf8").includes("still works"));
});
