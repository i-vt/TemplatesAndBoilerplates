// Page routes: room entry, session handling, and the per-session client config.
const path = require("path");
const express = require("express");
const { v4: uuidv4 } = require("uuid");
const { PUBLIC_DIR, MAX_SESSIONS, CLIENT_DRIFT_THRESHOLD } = require("../config");
const { sessions } = require("../rooms/store");
const { generateUsername } = require("../utils/username");

const router = express.Router();

// Root → random room
router.get("/", (_, res) => res.redirect("/room?room=" + Math.random().toString(36).substring(2, 8)));

// Room page: resolve or create a session, then serve the static app shell.
router.get("/room", (req, res) => {
  let sessionId = req.cookies.sessionId;
  if (!(sessionId && sessions.has(sessionId))) {
    sessionId = uuidv4();
    sessions.set(sessionId, generateUsername());
    if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    res.cookie("sessionId", sessionId, { maxAge: 31536000000, httpOnly: true });
  }
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// Per-session client config, loaded by index.html as a plain script.
router.get("/config.js", (req, res) => {
  const username = (req.cookies.sessionId && sessions.get(req.cookies.sessionId)) || "Guest";
  res
    .type("application/javascript")
    .send(`window.APP_CONFIG = ${JSON.stringify({ username, clientDriftThreshold: CLIENT_DRIFT_THRESHOLD })};`);
});

module.exports = router;
