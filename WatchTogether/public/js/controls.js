// ═══════════════════════════════════════════════════
// PLAYBACK CONTROLS — all route through server
// ═══════════════════════════════════════════════════
import { el } from "./dom.js";
import { socket, room, store, estimatedTime } from "./store.js";
import { fmtTime } from "./utils.js";

// Play / Pause button → server
el.playPauseBtn.onclick = () => {
  const t = estimatedTime();
  if (store.lastServerState?.isPlaying) socket.emit("video:pause", { room, time: t });
  else socket.emit("video:play", { room, time: t });
};

// Click on video overlay → server (same as play/pause btn)
el.videoOverlay.onclick = () => {
  const t = estimatedTime();
  if (store.lastServerState?.isPlaying) {
    socket.emit("video:pause", { room, time: t });
    showFlash("⏸");
  } else {
    socket.emit("video:play", { room, time: t });
    showFlash("▶");
  }
};

function showFlash(icon) {
  el.playFlash.textContent = icon;
  el.playFlash.classList.add("show");
  setTimeout(() => el.playFlash.classList.remove("show"), 500);
}

// ── SEEK SLIDER — preview while dragging, commit on release ──
// Only the slider (not native player controls) can change stream time.
el.seekSlider.addEventListener("mousedown", () => {
  store.isSeeking = true;
});
el.seekSlider.addEventListener("touchstart", () => {
  store.isSeeking = true;
}, { passive: true });

el.seekSlider.addEventListener("input", (e) => {
  if (!store.isSeeking) return;
  store.pendingSeekPct = parseFloat(e.target.value);
  const dur = (store.lastServerState?.duration || store.localDuration) || 0;
  if (dur > 0) el.currentTimeEl.textContent = fmtTime((store.pendingSeekPct / 100) * dur);
});

function commitSeek() {
  if (!store.isSeeking) return;
  store.isSeeking = false;
  if (store.pendingSeekPct !== null) {
    const dur = (store.lastServerState?.duration || store.localDuration) || 0;
    if (dur > 0) {
      const seekTime = (store.pendingSeekPct / 100) * dur;
      socket.emit("video:seek", { room, time: seekTime });
    }
    store.pendingSeekPct = null;
  }
}
el.seekSlider.addEventListener("mouseup", commitSeek);
el.seekSlider.addEventListener("touchend", commitSeek);
// Fallback for programmatic changes
el.seekSlider.addEventListener("change", commitSeek);

// ── SPEED SELECTOR → server ──
el.speedSelector.onchange = (e) => {
  const speed = parseFloat(e.target.value);
  socket.emit("video:speed", { room, speed, time: estimatedTime() });
};

// ── NO server relay from raw player events (stream mode: server is master) ──
// player.onplay / player.onpause / player.onseeked intentionally NOT wired to socket.

// ── FULLSCREEN ──
// Fullscreen — iPhone-safe.
// iPhone Safari has no Fullscreen API for arbitrary elements — only
// video.webkitEnterFullscreen() works. Chain: standard API -> webkit prefix ->
// iPhone native video fullscreen -> CSS pseudo-fullscreen fallback.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const isFsActive = () =>
  !!fsElement() || !!el.player.webkitDisplayingFullscreen ||
  document.body.classList.contains("pseudo-fullscreen");

el.fullscreenBtn.onclick = async () => {
  try {
    if (isFsActive()) {
      if (fsElement() && document.exitFullscreen) await document.exitFullscreen();
      else if (fsElement() && document.webkitExitFullscreen) document.webkitExitFullscreen();
      else if (el.player.webkitDisplayingFullscreen && el.player.webkitExitFullscreen) el.player.webkitExitFullscreen();
      document.body.classList.remove("pseudo-fullscreen");
      return;
    }
    if (el.videoStage.requestFullscreen) {
      await el.videoStage.requestFullscreen();
      return;
    }
    if (el.videoStage.webkitRequestFullscreen) {
      el.videoStage.webkitRequestFullscreen();
      return;
    } // desktop Safari
    if (el.player.webkitSupportsFullscreen && el.player.webkitEnterFullscreen) {
      el.player.webkitEnterFullscreen();
      return;
    } // iPhone
    document.body.classList.add("pseudo-fullscreen");
  } catch (e) {
    document.body.classList.add("pseudo-fullscreen"); // last-resort fallback
  }
};

// Keep the button state in sync with any fullscreen transition
["fullscreenchange", "webkitfullscreenchange"].forEach((ev) =>
  document.addEventListener(ev, () => el.fullscreenBtn.classList.toggle("active", isFsActive()))
);
el.player.addEventListener("webkitbeginfullscreen", () => el.fullscreenBtn.classList.add("active"));
el.player.addEventListener("webkitendfullscreen", () => el.fullscreenBtn.classList.remove("active"));

// ── KEYBOARD ──
// Shortcuts stay inactive while typing (chat input, emoji-picker search,
// any field) or while a control is focused (native Space/Enter clicks it).
const isFormTarget = (t) =>
  t instanceof Element &&
  t.closest("input, textarea, select, button, a, emoji-picker, [contenteditable]") !== null;

document.addEventListener("keydown", (e) => {
  if (isFormTarget(e.target)) return;
  if (e.code === "Space") {
    e.preventDefault();
    el.playPauseBtn.click();
  }
  if (e.code === "KeyF") {
    e.preventDefault();
    el.fullscreenBtn.click();
  }
});
