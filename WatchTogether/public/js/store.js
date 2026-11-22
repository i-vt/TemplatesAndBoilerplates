// Shared client state + the socket connection + room id.
import { el } from "./dom.js";

export const socket = io();
export const room = new URLSearchParams(location.search).get("room") || "default";

// Mutable shared state, imported by feature modules.
export const store = {
  lastServerState: null,
  localDuration: 0,
  currentPlayerUrl: "",    // tracks what src is actually loaded
  ignorePlayer: false,     // suppress feedback during programmatic changes
  isSeeking: false,        // user is dragging the slider
  pendingSeekPct: null,    // slider value captured during drag
  notificationsEnabled: true,
};

// Interpolated playback position derived from the last server state.
export function estimatedTime() {
  const s = store.lastServerState;
  if (!s) return el.player.currentTime || 0;
  if (!s.isPlaying) return s.currentTime;
  const elapsed = ((Date.now() - s.serverTimestamp) / 1000) * s.playbackRate;
  return s.currentTime + elapsed;
}
