// External control API (admin-only): inspect and drive rooms over HTTP.
const fs = require("fs");
const express = require("express");
const { rooms, createRoom } = require("../rooms/store");
const {
  getRoomLiveTime,
  buildRoomState,
  applyLoad,
  playRoom,
  pauseRoom,
  applySeek,
  applySpeed,
} = require("../rooms/clock");
const { roomLogPath } = require("../utils/ipLog");
const { checkAdminKey } = require("../middleware/adminAuth");

// Needs the sync broadcaster, injected from server bootstrap.
module.exports = function createApiRouter(sync) {
  const router = express.Router();

  // Room status
  router.get("/api/rooms/:room/status", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    res.json(buildRoomState(r));
  });

  // Load a stream: { url, duration?, startAt? }
  router.post("/api/rooms/:room/load", checkAdminKey, (req, res) => {
    const roomId = req.params.room;
    const { url, duration, startAt } = req.body;
    if (!url) return res.status(400).json({ error: "Missing url" });
    if (!rooms.has(roomId)) rooms.set(roomId, createRoom());
    const r = rooms.get(roomId);
    applyLoad(r, url, { startAt, duration });
    sync.ensureSyncTimer(roomId);
    sync.broadcastSync(roomId);
    res.json({ success: true, state: buildRoomState(r) });
  });

  router.post("/api/rooms/:room/play", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    playRoom(r);
    sync.broadcastSync(req.params.room);
    res.json({ success: true, state: buildRoomState(r) });
  });

  router.post("/api/rooms/:room/pause", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    pauseRoom(r);
    sync.broadcastSync(req.params.room);
    res.json({ success: true, state: buildRoomState(r) });
  });

  router.post("/api/rooms/:room/seek", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    const { time } = req.body;
    if (time === undefined) return res.status(400).json({ error: "Missing time" });
    applySeek(r, time);
    sync.broadcastSync(req.params.room);
    res.json({ success: true, state: buildRoomState(r) });
  });

  router.post("/api/rooms/:room/speed", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    const { speed } = req.body;
    if (!speed) return res.status(400).json({ error: "Missing speed" });
    applySpeed(r, speed);
    sync.broadcastSync(req.params.room);
    res.json({ success: true, state: buildRoomState(r) });
  });

  router.post("/api/rooms/:room/duration", checkAdminKey, (req, res) => {
    const r = rooms.get(req.params.room);
    if (!r) return res.status(404).json({ error: "Room not found" });
    const { duration } = req.body;
    if (duration === undefined) return res.status(400).json({ error: "Missing duration" });
    r.duration = parseFloat(duration);
    res.json({ success: true, duration: r.duration });
  });

  // List all rooms
  router.get("/api/rooms", checkAdminKey, (req, res) => {
    const result = [];
    rooms.forEach((r, id) =>
      result.push({
        room: id,
        participants: r.participants.size,
        videoUrl: r.videoUrl,
        isPlaying: r.isPlaying,
        currentTime: getRoomLiveTime(r),
        playbackRate: r.playbackRate,
        duration: r.duration,
      })
    );
    res.json(result);
  });

  // IP log for a room
  router.get("/api/rooms/:room/ips", checkAdminKey, (req, res) => {
    const logFile = roomLogPath(req.params.room);
    if (!fs.existsSync(logFile)) return res.json([]);
    try {
      const entries = fs
        .readFileSync(logFile, "utf-8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      res.json(entries);
    } catch {
      res.status(500).json({ error: "Failed to read IP log" });
    }
  });

  return router;
};
