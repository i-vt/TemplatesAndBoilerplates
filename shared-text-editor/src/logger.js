// Purpose: write leveled log lines to the console and to log files.
// Bottom line: all levels go to app.log. Errors also go to error.log.

const fs = require("fs");
const path = require("path");

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const MAX_BYTES = 5 * 1024 * 1024;
const KEEP_FILES = 2;
const ROTATE_CHECK_MS = 60000;

function createLogger(logsDir, level, options = {}) {
  fs.mkdirSync(logsDir, { recursive: true });
  const minLevel = LEVELS[level] !== undefined ? LEVELS[level] : LEVELS.info;
  const silent = options.silent === true;
  const appPath = path.join(logsDir, "app.log");
  const errorPath = path.join(logsDir, "error.log");
  let appStream = fs.createWriteStream(appPath, { flags: "a" });
  let errorStream = fs.createWriteStream(errorPath, { flags: "a" });
  const timer = setInterval(rotateIfNeeded, ROTATE_CHECK_MS);
  timer.unref();

  function rotateIfNeeded() {
    rotateOne(appPath, () => {
      appStream.end();
      appStream = fs.createWriteStream(appPath, { flags: "a" });
    });
    rotateOne(errorPath, () => {
      errorStream.end();
      errorStream = fs.createWriteStream(errorPath, { flags: "a" });
    });
  }

  function rotateOne(file, reopen) {
    try {
      if (fs.statSync(file).size < MAX_BYTES) return;
      for (let i = KEEP_FILES; i >= 1; i -= 1) {
        const from = `${file}.${i}`;
        const to = `${file}.${i + 1}`;
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
      fs.renameSync(file, `${file}.1`);
      reopen();
    } catch (err) {
      console.error("Log rotation failed:", err.message);
    }
  }

  function write(levelName, args) {
    if (LEVELS[levelName] > minLevel) return;
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level: levelName,
      msg: args.map(String).join(" "),
    }) + "\n";
    appStream.write(line);
    if (LEVELS[levelName] === 0) errorStream.write(line);
    if (silent) return;
    const consoleFn = levelName === "error" ? "error" : levelName === "warn" ? "warn" : "log";
    console[consoleFn](...args);
  }

  return {
    error: (...args) => write("error", args),
    warn: (...args) => write("warn", args),
    info: (...args) => write("info", args),
    debug: (...args) => write("debug", args),
    close() {
      clearInterval(timer);
      appStream.end();
      errorStream.end();
    },
  };
}

module.exports = { createLogger };
