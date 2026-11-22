// Header + layout UI: room display/switching, share link, connection status,
// controls panel toggle, sidebar tabs, landscape sidebar toggle, and room join.
import { MY_USERNAME } from "./config.js";
import { el } from "./dom.js";
import { socket, room } from "./store.js";
import { showToast } from "./utils.js";

el.roomIdDisplay.textContent = room;

// ── SOCKET CONNECTION ──
socket.on("connect", () => {
  el.connectionStatus.style.background = "var(--success)";
  el.connectionStatus.title = "Connected";
  socket.emit("join", { room, username: MY_USERNAME });
});
socket.on("disconnect", () => {
  el.connectionStatus.style.background = "var(--danger)";
  el.connectionStatus.title = "Disconnected";
});

// ── CONTROLS PANEL TOGGLE ──
el.toggleControls.onclick = (e) => {
  el.controlsPanel.classList.toggle("open");
  e.currentTarget.classList.toggle("active");
};

// ── ROOM SWITCHING (in-page modal, mobile-friendly) ──
function openRoomModal() {
  el.roomModal.hidden = false;
  el.roomModalInput.value = room;
  // Focus after the modal is visible so the cursor lands reliably
  setTimeout(() => {
    el.roomModalInput.focus();
    el.roomModalInput.select();
  }, 0);
}

function closeRoomModal() {
  el.roomModal.hidden = true;
}

function submitRoomModal() {
  const newRoom = el.roomModalInput.value.trim();
  closeRoomModal();
  if (newRoom && newRoom !== room) window.location.href = "/room?room=" + encodeURIComponent(newRoom);
}

el.roomSwitcher.onclick = openRoomModal;
el.roomModalCancel.onclick = closeRoomModal;
el.roomModalJoin.onclick = submitRoomModal;
el.roomModalInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") submitRoomModal();
});
el.roomModal.onclick = (e) => {
  if (e.target === el.roomModal) closeRoomModal(); // backdrop click
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !el.roomModal.hidden) closeRoomModal();
});

// ── COPY LINK ──
el.shareBtn.onclick = () =>
  navigator.clipboard.writeText(window.location.href).then(() => showToast("Link copied!", "success"));

// ── TABS ──
function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.getElementById("chatTab").classList.toggle("active", name === "chat");
  document.getElementById("participantsTab").classList.toggle("active", name === "participants");
}
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));

// ── SIDEBAR TOGGLE (landscape phones) ──
el.sidebarToggle.onclick = () => el.sidebar.classList.toggle("open");
