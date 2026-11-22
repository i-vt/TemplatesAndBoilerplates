// Purpose: start the service over HTTP or HTTPS and shut down cleanly.
// Bottom line: run with Node 20 or newer. Set values in .env.

const fs = require("fs");
const http = require("http");
const https = require("https");
const { loadConfig } = require("./config");
const { createLogger } = require("./logger");
const { createApp } = require("./app");

const config = loadConfig();
const logger = createLogger(config.paths.logs, config.logLevel);
const { app, io, store } = createApp(config, { logger });

let server;
if (config.httpsEnabled) {
  try {
    const tls = {
      cert: fs.readFileSync(config.httpsCertPath),
      key: fs.readFileSync(config.httpsKeyPath),
    };
    server = https.createServer(tls, app);
    logger.info(`HTTPS enabled for domain ${config.httpsDomain || "not set"}.`);
  } catch (err) {
    logger.warn(`HTTPS is enabled but certificate files are missing or unreadable: ${err.message}`);
    logger.warn("Falling back to plain HTTP.");
    server = http.createServer(app);
  }
} else {
  server = http.createServer(app);
}

io.attach(server);

server.on("error", (err) => {
  logger.error("Server error:", err.message);
  if (err.code === "EADDRINUSE") {
    logger.error(`Port ${config.port} is already in use. Set APP_PORT in .env.`);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const scheme = server instanceof https.Server ? "https" : "http";
  const shownHost = config.host === "0.0.0.0" ? "localhost" : config.host;
  logger.info(`${config.appName} listening at ${scheme}://${shownHost}:${config.port}`);
});

function shutdown(signal) {
  logger.info(`Received ${signal}. Shutting down.`);
  store.close();
  io.close();
  server.close(() => {
    logger.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled rejection:", reason instanceof Error ? reason.stack : String(reason));
});
process.on("uncaughtException", (err) => {
  logger.error("Uncaught exception:", err.stack || err.message);
  process.exit(1);
});
