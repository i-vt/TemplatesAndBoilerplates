// Room sync broadcasting. Factory takes the socket.io server instance so this
// module stays decoupled from server bootstrap.
const { SYNC_INTERVAL_MS } = require("../config");
const { rooms, roomTimers } = require("./store");
const { buildRoomState } = require("./clock");

module.exports = function createSync(io) {
  function broadcastSync(roomId) {
    const r = rooms.get(roomId);
    if (!r) return;
    io.to(roomId).emit("video:state", buildRoomState(r));
  }

  function ensureSyncTimer(roomId) {
    if (roomTimers.has(roomId)) return;
    roomTimers.set(roomId, setInterval(() => broadcastSync(roomId), SYNC_INTERVAL_MS));
  }

  return { broadcastSync, ensureSyncTimer };
};
