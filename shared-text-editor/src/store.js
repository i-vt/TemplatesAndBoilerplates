// Purpose: keep room text and file metadata in memory and persist it to disk.
// Bottom line: each room maps to one JSON file under DATA_DIR/user/rooms.

const fs = require("fs");
const path = require("path");
const { sanitizeRoomId } = require("./sanitize");

const MAX_TEXT_CHARS = 200000;

function normalizeRoom(raw) {
  return {
    text: typeof raw.text === "string" ? raw.text : "",
    files: Array.isArray(raw.files) ? raw.files.filter((f) => f && typeof f.id === "string") : [],
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

class RoomStore {
  constructor({ roomsDir, persistDelayMs = 500, logger } = {}) {
    if (!roomsDir) throw new Error("roomsDir is required.");
    this.roomsDir = roomsDir;
    this.persistDelayMs = persistDelayMs;
    this.logger = logger || { warn() {}, debug() {} };
    this.rooms = new Map();
    this.timers = new Map();
    fs.mkdirSync(roomsDir, { recursive: true });
    this.loadAll();
  }

  roomFile(room) {
    return path.join(this.roomsDir, `${room}.json`);
  }

  loadAll() {
    for (const file of fs.readdirSync(this.roomsDir)) {
      if (!file.endsWith(".json")) continue;
      const room = file.slice(0, -5);
      if (!sanitizeRoomId(room)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.roomsDir, file), "utf8"));
        this.rooms.set(room, normalizeRoom(raw));
      } catch (err) {
        this.logger.warn("Skipped unreadable room file:", file, err.message);
      }
    }
  }

  get(room) {
    const id = sanitizeRoomId(room);
    if (!id) return null;
    if (!this.rooms.has(id)) {
      this.rooms.set(id, { text: "", files: [], updatedAt: Date.now() });
    }
    return this.rooms.get(id);
  }

  setText(room, text) {
    const state = this.get(room);
    if (!state) return null;
    state.text = String(text || "").slice(0, MAX_TEXT_CHARS);
    state.updatedAt = Date.now();
    this.schedulePersist(state);
    return state;
  }

  addFile(room, fileInfo) {
    const state = this.get(room);
    if (!state) return null;
    state.files.push(fileInfo);
    state.updatedAt = Date.now();
    this.schedulePersist(state);
    return state;
  }

  removeFile(room, fileId) {
    const state = this.get(room);
    if (!state) return null;
    const index = state.files.findIndex((f) => f.id === fileId);
    if (index === -1) return null;
    const [removed] = state.files.splice(index, 1);
    state.updatedAt = Date.now();
    this.schedulePersist(state);
    return removed;
  }

  schedulePersist(state) {
    const room = this.roomIdOf(state);
    if (this.timers.has(room)) return;
    this.timers.set(
      room,
      setTimeout(() => {
        this.timers.delete(room);
        this.persist(room);
      }, this.persistDelayMs),
    );
  }

  roomIdOf(state) {
    for (const [room, value] of this.rooms) {
      if (value === state) return room;
    }
    return null;
  }

  persist(room) {
    const state = this.rooms.get(room);
    if (!state) return;
    try {
      const target = this.roomFile(room);
      fs.writeFileSync(`${target}.tmp`, JSON.stringify(state));
      fs.renameSync(`${target}.tmp`, target);
    } catch (err) {
      this.logger.warn("Could not persist room:", room, err.message);
    }
  }

  flush() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const room of this.rooms.keys()) this.persist(room);
  }

  close() {
    this.flush();
  }
}

module.exports = { RoomStore };
