// Auto-pause timer: pauses the room N minutes after being set, no matter what
// happens in between — video swaps, seeks, replay loops, auto-play. The
// deadline is wall-clock based and lives on the room, so late joiners see the
// same countdown. One timer per room; setting a new one replaces the old.
const { rooms, pauseTimers } = require("./store");
const { pauseRoom } = require("./clock");

module.exports = function createAutoPause(sync) {
  function clearPauseTimer(roomId) {
    const handle = pauseTimers.get(roomId);
    if (handle) {
      clearTimeout(handle);
      pauseTimers.delete(roomId);
    }
    const r = rooms.get(roomId);
    if (r) r.pauseTimerEndsAt = null;
  }

  function setPauseTimer(roomId, minutes) {
    const r = rooms.get(roomId);
    if (!r) return false;
    clearPauseTimer(roomId);
    const ms = Math.max(0.05, parseFloat(minutes)) * 60 * 1000;
    r.pauseTimerEndsAt = Date.now() + ms;
    pauseTimers.set(
      roomId,
      setTimeout(() => {
        pauseTimers.delete(roomId);
        r.pauseTimerEndsAt = null;
        pauseRoom(r); // no-op if already paused
        sync.broadcastSync(roomId);
      }, ms)
    );
    return true;
  }

  return { setPauseTimer, clearPauseTimer };
};
