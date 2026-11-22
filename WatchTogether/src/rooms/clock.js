// Server-authoritative playback clock.
// A room stores an "anchor" (video time + wall-clock time); the live position
// is derived from the anchor, so the server is always the source of truth.
// All room playback mutations live here so sockets and the HTTP API share them.

function getRoomLiveTime(r) {
  if (!r) return 0;
  if (!r.isPlaying) return r.anchorTime;
  const elapsed = ((Date.now() - r.anchorWall) / 1000) * r.playbackRate;
  let t = r.anchorTime + elapsed;
  if (r.duration && t >= r.duration) {
    if (r.replay && r.duration > 0) {
      // Replay on: loop back and keep playing instead of stopping at the end
      r.anchorTime = t % r.duration;
      r.anchorWall = Date.now();
      return r.anchorTime;
    }
    t = r.duration;
    r.isPlaying = false;
    r.anchorTime = r.duration;
    r.anchorWall = Date.now();
  }
  return Math.max(0, t);
}

function buildRoomState(r) {
  return {
    videoUrl: r.videoUrl,
    isPlaying: r.isPlaying,
    currentTime: getRoomLiveTime(r),
    playbackRate: r.playbackRate,
    duration: r.duration || 0,
    autoPlay: !!r.autoPlay,
    replay: !!r.replay,
    // Wall-clock time the auto-pause timer fires (null when unset)
    pauseTimerEndsAt: r.pauseTimerEndsAt || null,
    serverTimestamp: Date.now(),
  };
}

// Re-anchor: freeze the current live time as the new anchor point.
function anchorNow(r) {
  r.anchorTime = getRoomLiveTime(r);
  r.anchorWall = Date.now();
}

// Load a new stream. Starts paused unless the room has autoPlay on.
// NOTE: the auto-pause timer is intentionally NOT touched here — it keeps
// running across video swaps, as requested.
// resetDuration mirrors the socket flow (duration unknown until metadata);
// the API flow keeps a previously known duration unless one is provided.
function applyLoad(r, url, { startAt, duration, resetDuration = false } = {}) {
  r.videoUrl = url;
  r.anchorTime = startAt ? Math.max(0, parseFloat(startAt)) : 0;
  r.anchorWall = Date.now();
  r.isPlaying = !!r.autoPlay;
  r.playbackRate = 1;
  if (duration) r.duration = parseFloat(duration);
  else if (resetDuration) r.duration = 0;
}

// Resume playback; `time` optionally overrides the resume position.
function playRoom(r, time) {
  if (r.isPlaying) return;
  r.anchorTime = time !== undefined ? parseFloat(time) : getRoomLiveTime(r);
  r.anchorWall = Date.now();
  r.isPlaying = true;
}

// Pause (no-op if already paused).
function pauseRoom(r) {
  if (!r.isPlaying) return;
  anchorNow(r);
  r.isPlaying = false;
}

function applySeek(r, time) {
  anchorNow(r);
  r.anchorTime = Math.max(0, parseFloat(time));
  r.anchorWall = Date.now();
}

function applySpeed(r, speed) {
  anchorNow(r);
  r.playbackRate = parseFloat(speed);
}

module.exports = {
  getRoomLiveTime,
  buildRoomState,
  anchorNow,
  applyLoad,
  playRoom,
  pauseRoom,
  applySeek,
  applySpeed,
};
