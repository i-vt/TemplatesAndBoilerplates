// Client IP extraction + per-room IP logging (in-memory and JSONL on disk).
const fs = require("fs");
const path = require("path");
const { IP_LOG_DIR } = require("../config");
const { rooms } = require("../rooms/store");

// Works for both HTTP requests and socket.io sockets.
function getClientIp(reqOrSocket) {
  if (reqOrSocket.handshake) {
    return (
      reqOrSocket.handshake.headers["x-forwarded-for"]?.split(",")[0].trim() ||
      reqOrSocket.handshake.address
    );
  }
  return (
    reqOrSocket.headers["x-forwarded-for"]?.split(",")[0].trim() ||
    reqOrSocket.connection?.remoteAddress ||
    reqOrSocket.ip
  );
}

// Filesystem-safe log path for a room.
function roomLogPath(roomId) {
  return path.join(IP_LOG_DIR, `${roomId.replace(/[^a-zA-Z0-9_-]/g, "_")}.jsonl`);
}

function logIpToRoom(roomId, ip, username, action) {
  const entry = { timestamp: new Date().toISOString(), ip, username: username || "unknown", action };
  const r = rooms.get(roomId);
  if (r) {
    if (!r.ipLog) r.ipLog = [];
    r.ipLog.push(entry);
  }
  try {
    fs.appendFileSync(roomLogPath(roomId), JSON.stringify(entry) + "\n");
  } catch (err) {
    console.error(`Failed to write IP log for room ${roomId}:`, err.message);
  }
}

module.exports = { getClientIp, logIpToRoom, roomLogPath };
