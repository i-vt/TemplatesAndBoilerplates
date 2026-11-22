// Purpose: shared helpers for the test suites.
// Bottom line: startTestServer() gives each test a fresh app on a random port.

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { loadConfig } = require("../src/config");
const { createLogger } = require("../src/logger");
const { createApp } = require("../src/app");

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ste-test-"));
}

async function startTestServer(envOverrides = {}) {
  const root = makeTempRoot();
  const config = loadConfig({
    APP_ROOT: root,
    DATA_DIR: "./data",
    LOG_LEVEL: "error",
    ...envOverrides,
  });
  const logger = createLogger(config.paths.logs, "error", { silent: true });
  const created = createApp(config, { logger });
  const server = http.createServer(created.app);
  created.io.attach(server);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    ...created,
    root,
    config,
    logger,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    port: server.address().port,
    async stop() {
      await created.io.close();
      created.store.close();
      server.close();
      logger.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

module.exports = { startTestServer, makeTempRoot };
