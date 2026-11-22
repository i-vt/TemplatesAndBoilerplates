// In-memory state: rooms, sessions, sync timers, auto-pause timers.

const rooms = new Map();        // roomId -> room object
const sessions = new Map();     // sessionId -> username
const roomTimers = new Map();   // roomId -> setInterval handle (sync broadcast)
const pauseTimers = new Map();  // roomId -> setTimeout handle (auto-pause)

function createRoom() {
  return {
    videoUrl: "",
    isPlaying: false,
    anchorTime: 0,
    anchorWall: Date.now(),
    playbackRate: 1,
    duration: 0,
    autoPlay: false,          // start playing immediately on load
    replay: false,            // loop when the stream reaches its end
    pauseTimerEndsAt: null,   // wall-clock ms when the auto-pause timer fires
    lastUpdate: Date.now(),
    chat: [],
    participants: new Set(),
    ipLog: [],
  };
}

module.exports = { rooms, sessions, roomTimers, pauseTimers, createRoom };
