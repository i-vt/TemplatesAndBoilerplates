// Purpose: track browser sessions and assign avatars from a local pool.
// Bottom line: the session id is a UUID stored in a cookie. The server checks
// the cookie format strictly and never trusts client input.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ensureAvatarFile } = require("./avatars");

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// Hard check for cookie values. Anything else is rejected before use.
function isValidSessionId(value) {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

// Reads one cookie from a raw Cookie header without extra dependencies.
function readCookieValue(header, name) {
  if (typeof header !== "string" || header.length > 4096) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value.length <= 64 ? value : null;
    }
  }
  return null;
}

class SessionManager {
  constructor({
    avatarsDir,
    poolSize = 100,
    refillSize = 100,
    ttlMs = 24 * 3600 * 1000,
    graceMs = 15 * 1000,
    sweepIntervalMs = SWEEP_INTERVAL_MS,
    logger,
  } = {}) {
    if (!avatarsDir) throw new Error("avatarsDir is required.");
    this.avatarsDir = avatarsDir;
    this.poolSize = poolSize;
    this.refillSize = refillSize;
    this.ttlMs = ttlMs;
    this.graceMs = graceMs;
    this.logger = logger || { warn() {}, debug() {}, info() {} };
    this.pool = [];
    this.sessions = new Map();
    this.roomTimers = new Map();
    // Wired by the app layer to broadcast presence when a session leaves a room.
    this.onRoomLeft = () => {};
    this.bootPool();
    this.sweepTimer = setInterval(() => this.sweepExpired(), sweepIntervalMs);
    this.sweepTimer.unref();
  }

  // Builds the free avatar pool from disk and tops it up to the pool size.
  bootPool() {
    fs.mkdirSync(this.avatarsDir, { recursive: true });
    const onDisk = fs
      .readdirSync(this.avatarsDir)
      .filter((f) => f.endsWith(".svg"))
      .map((f) => f.slice(0, -4))
      .filter(isValidSessionId);
    this.pool = onDisk;
    this.refill(Math.max(0, this.poolSize - this.pool.length));
    this.logger.debug(`Avatar pool ready with ${this.pool.length} avatars.`);
  }

  // Generates n new avatars and adds them to the pool.
  refill(count) {
    for (let i = 0; i < count; i += 1) {
      const id = crypto.randomUUID();
      ensureAvatarFile(this.avatarsDir, id);
      this.pool.push(id);
    }
  }

  takeAvatar() {
    if (this.pool.length === 0) {
      this.refill(this.refillSize);
      this.logger.info(`Avatar pool ran out. Refilled ${this.refillSize} new avatars.`);
    }
    return this.pool.pop();
  }

  releaseAvatar(avatarId) {
    if (!isValidSessionId(avatarId)) return;
    const inUse = [...this.sessions.values()].some((s) => s.avatarId === avatarId);
    if (!inUse && !this.pool.includes(avatarId)) this.pool.push(avatarId);
  }

  createSession() {
    const session = {
      id: crypto.randomUUID(),
      avatarId: this.takeAvatar(),
      createdAt: Date.now(),
      lastSeen: Date.now(),
      rooms: new Map(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  // Returns the session when the id is a valid UUID and the session exists.
  getSession(id) {
    if (!isValidSessionId(id)) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    session.lastSeen = Date.now();
    return session;
  }

  joinRoom(sessionId, room) {
    const session = this.getSession(sessionId);
    if (!session) return null;
    const entry = session.rooms.get(room);
    if (entry) entry.count += 1;
    else session.rooms.set(room, { count: 1 });
    this.cancelRoomTimer(sessionId, room);
    return session;
  }

  // Drops one presence count. The session stays in the room roster during
  // the grace period, so a page refresh does not flicker the avatar out.
  // Returns true while at least one socket remains in the room.
  leaveRoom(sessionId, room) {
    const session = this.sessions.get(sessionId);
    if (!session || !session.rooms.has(room)) return false;
    const entry = session.rooms.get(room);
    entry.count = Math.max(0, entry.count - 1);
    if (entry.count > 0) return true;
    this.scheduleRoomRemoval(sessionId, room);
    return false;
  }

  scheduleRoomRemoval(sessionId, room) {
    this.cancelRoomTimer(sessionId, room);
    const key = `${sessionId}:${room}`;
    const timer = setTimeout(() => {
      this.roomTimers.delete(key);
      const session = this.sessions.get(sessionId);
      const entry = session && session.rooms.get(room);
      if (entry && entry.count === 0) {
        session.rooms.delete(room);
        this.onRoomLeft(sessionId, room);
      }
    }, this.graceMs);
    timer.unref();
    this.roomTimers.set(key, timer);
  }

  cancelRoomTimer(sessionId, room) {
    const key = `${sessionId}:${room}`;
    const timer = this.roomTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.roomTimers.delete(key);
    }
  }

  // Presence roster for a room: sessions with at least one active socket in it.
  roomRoster(room) {
    const roster = [];
    for (const session of this.sessions.values()) {
      if (session.rooms.has(room)) roster.push(session);
    }
    return roster;
  }

  // Ends a session and returns its avatar to the pool.
  destroySession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    for (const room of session.rooms.keys()) {
      this.cancelRoomTimer(sessionId, room);
      this.onRoomLeft(sessionId, room);
    }
    this.sessions.delete(sessionId);
    this.releaseAvatar(session.avatarId);
    return true;
  }

  // Removes sessions idle for longer than the TTL and returns their avatars.
  sweepExpired() {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now - session.lastSeen > this.ttlMs) {
        this.destroySession(id);
      }
    }
  }

  sessionCount() {
    return this.sessions.size;
  }

  close() {
    clearInterval(this.sweepTimer);
    for (const timer of this.roomTimers.values()) clearTimeout(timer);
    this.roomTimers.clear();
  }
}

module.exports = { SessionManager, isValidSessionId, readCookieValue, SESSION_ID_PATTERN };
