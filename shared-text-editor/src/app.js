// Purpose: build the HTTP app, the socket layer, and wire all services together.
// Bottom line: call createApp(), attach the returned io to your server, and listen.

const path = require("path");
const fs = require("fs");
const express = require("express");
const multer = require("multer");
const { Server } = require("socket.io");

const { RoomStore } = require("./store");
const { SessionManager, isValidSessionId, readCookieValue } = require("./sessions");
const { ensureAvatarFile } = require("./avatars");
const { sanitizeRoomId, sanitizeFilename, randomId } = require("./sanitize");
const { buildUploadFilename, isValidTimeZone, FALLBACK_TIME_ZONE } = require("./filenames");

const ROOM_PATTERN_TEXT = "Use 1 to 32 letters, numbers, dashes, or underscores.";

function createApp(config, { logger } = {}) {
  const app = express();
  const io = new Server({ cors: { origin: "*" } });

  const store = new RoomStore({ roomsDir: config.paths.userRooms, logger });
  const sessions = new SessionManager({
    avatarsDir: config.paths.avatars,
    poolSize: config.avatarPoolSize,
    refillSize: config.avatarRefillSize,
    ttlMs: config.sessionTtlMs,
    graceMs: config.presenceGraceMs,
    logger,
  });

  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.paths.userUploads),
    filename: (req, file, cb) => {
      const zone = isValidTimeZone(req.uploadTimeZone) ? req.uploadTimeZone : FALLBACK_TIME_ZONE;
      const built = buildUploadFilename(file.originalname, req.uploadStartedAt || new Date(), zone, {
        timestampEnabled: config.fileTimestampEnabled,
        truncateLength: config.fileNameTruncate,
      });
      req.uploadBuilt = built;
      cb(null, built.id);
    },
  });
  const upload = multer({
    storage,
    defParamCharset: "utf8",
    limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
  });

  function sessionPayload(session) {
    return { sessionId: session.id, avatarUrl: `/avatars/${session.avatarId}` };
  }

  function cookieFlags(req) {
    const secure = req.secure || config.httpsEnabled ? "; Secure" : "";
    return `Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${Math.floor(config.sessionTtlMs / 1000)}`;
  }

  function broadcastPresence(room) {
    const roster = sessions
      .roomRoster(room)
      .map((session) => ({ sessionId: session.id, avatarUrl: `/avatars/${session.avatarId}` }));
    io.to(room).emit("presence:update", { room, sessions: roster });
  }
  sessions.onRoomLeft = (sessionId, room) => broadcastPresence(room);

  // Security headers for all responses.
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' ws: wss:",
    );
    next();
  });

  app.use(express.json());
  app.use("/uploads", express.static(config.paths.userUploads, { index: false, fallthrough: false, maxAge: "1h" }));
  app.use("/avatars", express.static(config.paths.avatars, { index: false, maxAge: "31536000", immutable: true }));

  app.get("/health", (req, res) => {
    res.json({ status: "ok", name: config.appName, time: new Date().toISOString() });
  });

  app.get("/", (req, res) => {
    res.redirect(`/room?room=${randomId(3)}`);
  });

  app.get("/room", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

  // Creates a session when the cookie is missing or fails the UUID check.
  app.get("/api/session", (req, res) => {
    const rawCookie = readCookieValue(req.headers.cookie, config.sessionCookieName);
    if (rawCookie !== null && !isValidSessionId(rawCookie)) {
      res.setHeader("Set-Cookie", `${config.sessionCookieName}=; ${cookieFlags(req)}; Max-Age=0`);
    }
    const existing = isValidSessionId(rawCookie) ? sessions.getSession(rawCookie) : null;
    const session = existing || sessions.createSession();
    if (!existing) {
      res.setHeader("Set-Cookie", `${config.sessionCookieName}=${session.id}; ${cookieFlags(req)}`);
      logger.debug(`New session ${session.id} with avatar ${session.avatarId}`);
    }
    res.json(sessionPayload(session));
  });

  // Regenerates an avatar file when it went missing, for example after a restore.
  app.get("/avatars/:id", (req, res) => {
    const file = ensureAvatarFile(config.paths.avatars, req.params.id);
    if (!file) return res.status(400).json({ error: "Invalid avatar id." });
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.sendFile(file);
  });

  app.post("/upload/:room", (req, res) => {
    const room = sanitizeRoomId(req.params.room);
    if (!room) return res.status(400).json({ error: `Invalid room code. ${ROOM_PATTERN_TEXT}` });

    // The browser sends its time zone so the stamp on the file matches the user clock.
    const requestedZone = typeof req.query.tz === "string" ? req.query.tz : "";
    req.uploadTimeZone = isValidTimeZone(requestedZone) ? requestedZone : FALLBACK_TIME_ZONE;
    req.uploadStartedAt = new Date();

    upload.single("file")(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(413).json({ error: `File is too large. Max size is ${config.maxUploadMb} MB.` });
        }
        logger.error("Upload failed:", err.message);
        return res.status(400).json({ error: "Upload failed." });
      }
      if (!req.file) return res.status(400).json({ error: "No file uploaded." });

      const fileInfo = {
        id: req.file.filename,
        name: req.uploadBuilt ? req.uploadBuilt.name : sanitizeFilename(req.file.originalname),
        size: req.file.size,
        url: `/uploads/${req.file.filename}`,
        uploadedAt: req.uploadStartedAt ? req.uploadStartedAt.getTime() : Date.now(),
      };
      store.addFile(room, fileInfo);
      io.to(room).emit("files:update", store.get(room).files);
      return res.status(201).json(fileInfo);
    });
  });

  app.delete("/delete/:room/:fileId", (req, res) => {
    const room = sanitizeRoomId(req.params.room);
    if (!room) return res.status(400).json({ error: `Invalid room code. ${ROOM_PATTERN_TEXT}` });

    const removed = store.removeFile(room, path.basename(req.params.fileId));
    if (!removed) return res.status(404).json({ error: "File not found." });

    const filePath = path.join(config.paths.userUploads, path.basename(removed.id));
    fs.promises.unlink(filePath).catch((err) => {
      logger.warn("Could not delete file from disk:", err.message);
    });
    io.to(room).emit("files:update", store.get(room).files);
    res.json({ ok: true });
  });

  io.on("connection", (socket) => {
    socket.data.sessionId = null;
    socket.data.rooms = new Set();

    socket.on("join", (payload = {}) => {
      const room = sanitizeRoomId(payload.room);
      if (!room) {
        socket.emit("error:message", { error: `Invalid room code. ${ROOM_PATTERN_TEXT}` });
        return;
      }
      const sessionId = typeof payload.session === "string" ? payload.session : "";
      const session = sessions.getSession(sessionId);
      if (!session) {
        socket.emit("error:message", { error: "Unknown session. Refresh the page." });
        return;
      }

      socket.join(room);
      socket.data.sessionId = session.id;
      socket.data.rooms.add(room);
      sessions.joinRoom(session.id, room);

      const state = store.get(room);
      socket.emit("text:sync", { text: state.text });
      socket.emit("files:update", state.files);
      broadcastPresence(room);
    });

    socket.on("text:update", (payload = {}) => {
      const room = sanitizeRoomId(payload.room);
      if (!room) return;
      const state = store.setText(room, payload.text);
      if (state) socket.to(room).emit("text:sync", { text: state.text });
    });

    socket.on("disconnect", () => {
      const sessionId = socket.data.sessionId;
      if (!sessionId) return;
      for (const room of socket.data.rooms) {
        sessions.leaveRoom(sessionId, room);
      }
      socket.data.rooms.clear();
    });
  });

  return {
    app,
    io,
    store,
    sessions,
    close() {
      sessions.close();
      store.close();
    },
  };
}

module.exports = { createApp };
