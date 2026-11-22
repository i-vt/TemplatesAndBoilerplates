// Socket.IO handlers: join/leave, playback control, chat, room options.
// All playback changes go through the server-authoritative clock, then broadcast.
const { CHAT_HISTORY_LIMIT } = require("../config");
const { ADMIN_KEY } = require("../adminKey");
const { rooms, createRoom } = require("../rooms/store");
const {
  buildRoomState,
  applyLoad,
  playRoom,
  pauseRoom,
  applySeek,
  applySpeed,
} = require("../rooms/clock");
const { getClientIp, logIpToRoom } = require("../utils/ipLog");

function pushChat(r, msg) {
  r.chat.push(msg);
  if (r.chat.length > CHAT_HISTORY_LIMIT) r.chat.shift();
}

function systemMsg(text) {
  return { username: "System", message: text, isSystem: true, timestamp: new Date().toISOString() };
}

module.exports = function registerSocketHandlers(io, sync, autoPause) {
  io.on("connection", (socket) => {
    // ── Join a room ──
    socket.on("join", ({ room: roomId, username }) => {
      socket.join(roomId);
      socket.username = username;
      socket.room = roomId;

      if (!rooms.has(roomId)) rooms.set(roomId, createRoom());
      sync.ensureSyncTimer(roomId);

      const r = rooms.get(roomId);
      r.participants.add(username);
      logIpToRoom(roomId, getClientIp(socket), username, "join");

      // New joiner immediately receives current stream position
      socket.emit("video:state", buildRoomState(r));
      socket.emit("chat:history", r.chat);

      const joinMsg = systemMsg(`${username} joined`);
      pushChat(r, joinMsg);
      io.to(roomId).emit("chat:message", joinMsg);
      io.to(roomId).emit("room:users", Array.from(r.participants));
    });

    // ── Load a video — optional startAt (seconds) ──
    socket.on("video:load", ({ room: roomId, url, startAt }) => {
      const r = rooms.get(roomId);
      if (!r || !url) return;
      applyLoad(r, url, { startAt, resetDuration: true });
      sync.broadcastSync(roomId);
    });

    socket.on("video:play", ({ room: roomId, time }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      playRoom(r, time);
      sync.broadcastSync(roomId);
    });

    socket.on("video:pause", ({ room: roomId }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      pauseRoom(r);
      sync.broadcastSync(roomId);
    });

    // Seek comes only from the custom slider — never from the raw player
    socket.on("video:seek", ({ room: roomId, time }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      applySeek(r, time);
      sync.broadcastSync(roomId);
    });

    socket.on("video:speed", ({ room: roomId, speed }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      applySpeed(r, speed);
      sync.broadcastSync(roomId);
    });

    socket.on("video:request-sync", ({ room: roomId }) => {
      const r = rooms.get(roomId);
      if (r) socket.emit("video:state", buildRoomState(r));
    });

    socket.on("video:report-duration", ({ room: roomId, duration }) => {
      const r = rooms.get(roomId);
      if (r && duration > 0 && !r.duration) r.duration = duration;
    });

    // ── Auto-pause timer: pauses the room when the countdown ends ──
    // minutes <= 0 cancels. Keeps running across video swaps by design.
    socket.on("video:set-pause-timer", ({ room: roomId, minutes }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      const mins = parseFloat(minutes);
      if (mins > 0) autoPause.setPauseTimer(roomId, mins);
      else autoPause.clearPauseTimer(roomId);
      sync.broadcastSync(roomId);
    });

    // ── Room options (admin-gated): autoPlay + replay ──
    socket.on("video:set-options", ({ room: roomId, key, autoPlay, replay }, cb) => {
      const r = rooms.get(roomId);
      if (!r) return;
      if (key !== ADMIN_KEY) {
        if (typeof cb === "function") cb({ error: "Invalid Admin Key" });
        return;
      }
      r.autoPlay = !!autoPlay;
      r.replay = !!replay;
      sync.broadcastSync(roomId);
      if (typeof cb === "function") cb({ success: true });
    });

    // ── Chat ──
    socket.on("chat:send", ({ room: roomId, username, message }) => {
      const r = rooms.get(roomId);
      if (!r) return;
      const msg = { username, message, isSystem: false, timestamp: new Date().toISOString() };
      pushChat(r, msg);
      io.to(roomId).emit("chat:message", msg);
    });

    // ── Disconnect ──
    socket.on("disconnect", () => {
      if (!socket.room) return;
      const r = rooms.get(socket.room);
      if (!r) return;
      r.participants.delete(socket.username);
      logIpToRoom(socket.room, getClientIp(socket), socket.username, "leave");
      const leaveMsg = systemMsg(`${socket.username} left`);
      pushChat(r, leaveMsg);
      io.to(socket.room).emit("chat:message", leaveMsg);
      io.to(socket.room).emit("room:users", Array.from(r.participants));
    });
  });
};
