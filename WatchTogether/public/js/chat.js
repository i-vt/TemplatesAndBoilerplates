// Chat: messages, emoji picker, emoji shortcodes, notification sound toggle.
import { MY_USERNAME } from "./config.js";
import { el } from "./dom.js";
import { socket, room, store } from "./store.js";
import { fmtTimestamp } from "./utils.js";
import { SHORTCODES, replaceShortcodes } from "./emojiShortcodes.js";

function addMsg(user, text, sys, timestamp) {
  const d = document.createElement("div");
  d.className = "message" + (sys ? " system" : "");
  const ts = fmtTimestamp(timestamp);
  if (sys) {
    d.innerHTML = text + (ts ? ` <span class="system-time">${ts}</span>` : "");
  } else {
    const avatar = "https://api.dicebear.com/9.x/dylan/svg?seed=" + user;
    d.innerHTML = `<img src="${avatar}" class="msg-avatar" alt="${user}">
      <div class="msg-content">
        <span class="msg-user">${user}<span class="msg-time">${ts}</span></span>
        <span class="msg-text">${text}</span>
      </div>`;
  }
  el.chatMessages.appendChild(d);
  el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

// ── EMOJI PICKER ──
el.emojiBtn.onclick = () => {
  el.emojiPicker.style.display = el.emojiPicker.style.display === "none" ? "block" : "none";
};
el.emojiPicker.addEventListener("emoji-click", (e) => {
  el.chatInput.value += e.detail.unicode;
  el.chatInput.focus();
});
document.addEventListener("click", (e) => {
  if (!el.emojiPicker.contains(e.target) && e.target !== el.emojiBtn) el.emojiPicker.style.display = "none";
});

// ── EMOJI SHORTCODES (:weary: → 😩) ──
// Live: as soon as a closing ":" completes a known code, swap it in place.
el.chatInput.addEventListener("input", () => {
  const v = el.chatInput.value;
  const m = /:([a-z0-9_+-]+):$/i.exec(v);
  if (!m) return;
  const emoji = SHORTCODES[m[1].toLowerCase()];
  if (emoji) el.chatInput.value = v.slice(0, m.index) + emoji;
});

// ── NOTIFICATION TOGGLE ──
el.notifToggle.onclick = () => {
  store.notificationsEnabled = !store.notificationsEnabled;
  const on = store.notificationsEnabled;
  el.notifIconOn.style.display = on ? "" : "none";
  el.notifIconOff.style.display = on ? "none" : "";
  el.notifToggle.classList.toggle("active", on);
  el.notifToggle.title = "Notifications: " + (on ? "ON" : "OFF");
};

// ── SOCKET EVENTS ──
socket.on("chat:message", (d) => {
  addMsg(d.username, d.message, d.isSystem, d.timestamp);
  if (!d.isSystem && d.username !== MY_USERNAME && store.notificationsEnabled) {
    try {
      el.notifSound.currentTime = 0;
      el.notifSound.play().catch(() => {});
    } catch {}
  }
});
socket.on("chat:history", (h) => h.forEach((m) => addMsg(m.username, m.message, m.isSystem, m.timestamp)));

// ── SEND ──
el.sendBtn.onclick = () => {
  const msg = replaceShortcodes(el.chatInput.value); // catch codes added by paste
  if (msg.trim()) {
    socket.emit("chat:send", { room, username: MY_USERNAME, message: msg });
    el.chatInput.value = "";
  }
};
el.chatInput.onkeypress = (e) => {
  if (e.key === "Enter") el.sendBtn.click();
};
