// ═══════════════════════════════════════════════════
// SERVER-DRIVEN SYNC — clients are dumb displays
// ═══════════════════════════════════════════════════
import { CLIENT_DRIFT_THRESHOLD } from "./config.js";
import { el } from "./dom.js";
import { socket, room, store } from "./store.js";
import { fmtTime } from "./utils.js";

socket.on("video:state", applyServerState);

function applyServerState(state) {
  if (!state) return;
  store.lastServerState = state;

  const t = state.currentTime;
  const dur = state.duration || store.localDuration;

  // Update UI controls (not while user is dragging slider)
  if (!store.isSeeking) {
    el.currentTimeEl.textContent = fmtTime(t);
    el.totalTimeEl.textContent = fmtTime(dur);
    el.seekSlider.value = dur ? Math.min(100, (t / dur) * 100) : 0;
  }
  el.totalTimeEl.textContent = fmtTime(dur);
  el.speedSelector.value = String(state.playbackRate);
  el.liveBadge.classList.toggle("active", state.isPlaying);
  el.playPauseBtn.textContent = state.isPlaying ? "⏸" : "▶";

  // Sync the actual <video> element
  store.ignorePlayer = true;
  const needsSrc = state.videoUrl && state.videoUrl !== store.currentPlayerUrl;
  if (needsSrc) {
    store.currentPlayerUrl = state.videoUrl;
    el.player.src = state.videoUrl;
    el.player.load();
    el.player.addEventListener(
      "loadedmetadata",
      function onMeta() {
        el.player.removeEventListener("loadedmetadata", onMeta);
        store.localDuration = el.player.duration || 0;
        if (!state.duration && store.localDuration > 0)
          socket.emit("video:report-duration", { room, duration: store.localDuration });
        syncPlayer(state);
      },
      { once: true }
    );
  } else {
    syncPlayer(state);
  }
}

function syncPlayer(state) {
  const drift = Math.abs(el.player.currentTime - state.currentTime);
  if (drift > CLIENT_DRIFT_THRESHOLD) el.player.currentTime = state.currentTime;

  if (state.isPlaying && el.player.paused) el.player.play().catch(() => {});
  if (!state.isPlaying && !el.player.paused) el.player.pause();
  if (el.player.playbackRate !== state.playbackRate) el.player.playbackRate = state.playbackRate;

  setTimeout(() => {
    store.ignorePlayer = false;
  }, 120);
}

// ── LOCAL INTERPOLATION (smooth display between server pings) ──
(function localTick() {
  if (store.lastServerState && !store.isSeeking) {
    const s = store.lastServerState;
    const t = s.isPlaying
      ? s.currentTime + ((Date.now() - s.serverTimestamp) / 1000) * s.playbackRate
      : s.currentTime;
    const dur = (s.duration || store.localDuration) || 0;
    el.currentTimeEl.textContent = fmtTime(t);
    if (dur > 0) el.seekSlider.value = Math.min(100, (t / dur) * 100);
    if (dur > 0) el.totalTimeEl.textContent = fmtTime(dur);
  }
  requestAnimationFrame(localTick);
})();

// ── BUFFERING INDICATOR (mobile-robust: debounce + timeupdate kill-switch) ──
// FIX: mobile fires 'waiting'/'stalled' even during smooth playback.
// Debounce the show; check readyState for stalled; use timeupdate to cancel.
let _bufTimer = null;
const hideBuf = () => {
  clearTimeout(_bufTimer);
  el.bufferingEl.classList.remove("show");
};
el.player.addEventListener("waiting", () => {
  if (!store.ignorePlayer) {
    clearTimeout(_bufTimer);
    _bufTimer = setTimeout(() => el.bufferingEl.classList.add("show"), 300);
  }
});
el.player.addEventListener("stalled", () => {
  if (!store.ignorePlayer) {
    clearTimeout(_bufTimer);
    _bufTimer = setTimeout(() => {
      if (el.player.readyState < 3) el.bufferingEl.classList.add("show");
    }, 500);
  }
});
el.player.addEventListener("canplay", hideBuf);
el.player.addEventListener("canplaythrough", hideBuf);
el.player.addEventListener("playing", hideBuf);
el.player.addEventListener("timeupdate", hideBuf); // time advancing = definitely not buffering

// ── DURATION REPORT ──
el.player.addEventListener("loadedmetadata", () => {
  if (el.player.duration && isFinite(el.player.duration)) {
    store.localDuration = el.player.duration;
    socket.emit("video:report-duration", { room, duration: store.localDuration });
  }
});
