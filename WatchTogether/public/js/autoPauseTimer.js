// Auto-pause timer: header countdown badge + set/cancel controls.
// The deadline comes from the server (pauseTimerEndsAt), so everyone in the
// room sees the same countdown and the pause happens even if you disconnect.
import { el } from "./dom.js";
import { socket, room, store } from "./store.js";
import { showToast } from "./utils.js";

// mm:ss under an hour, hh:mm:ss above
function fmtCountdown(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    sec = s % 60;
  const mm = String(m).padStart(2, "0"),
    ss = String(sec).padStart(2, "0");
  return h > 0 ? `${String(h).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

function updateTimerBadge() {
  const endsAt = store.lastServerState?.pauseTimerEndsAt;
  const active = !!endsAt;
  el.timerBadge.classList.toggle("active", active);
  if (active) el.timerTime.textContent = fmtCountdown((endsAt - Date.now()) / 1000);
}

setInterval(updateTimerBadge, 500);
updateTimerBadge();

// ── SET / CANCEL ──
el.setTimerBtn.onclick = () => {
  const mins = parseFloat(el.pauseTimerMinutes.value);
  if (!mins || mins <= 0) return showToast("Enter minutes (e.g. 25)", "error");
  socket.emit("video:set-pause-timer", { room, minutes: mins });
  showToast(`Stream will auto-pause in ${mins} min`, "success");
  el.controlsPanel.classList.remove("open");
};

el.cancelTimerBtn.onclick = () => {
  socket.emit("video:set-pause-timer", { room, minutes: 0 });
  showToast("Auto-pause timer cancelled", "info");
  el.controlsPanel.classList.remove("open");
};
