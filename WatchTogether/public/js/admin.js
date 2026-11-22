// Admin features: stream loading, file browser, upload, rename, delete.
// The admin key is remembered in the browser (localStorage) after the first
// successful call, so it only ever needs to be typed once. A 403 (e.g. after
// a server restart) clears the stored key and asks again.
import { el } from "./dom.js";
import { socket, room, store } from "./store.js";
import { fmtTime, showToast } from "./utils.js";
import { getAdminKey, saveAdminKey, clearAdminKey } from "./keys.js";

// Prefill from storage on page load
el.adminKey.value = getAdminKey();

// Key used for requests: whatever is in the box, else the stored one.
function currentKey() {
  return el.adminKey.value.trim() || getAdminKey();
}

el.forgetKeyBtn.onclick = () => {
  clearAdminKey();
  el.adminKey.value = "";
  refreshOptionAccess();
  showToast("Saved Admin Key forgotten", "info");
};

// fetch wrapper: attaches the key automatically (query string for GET/DELETE,
// JSON body otherwise), remembers it on success, forgets it on 403.
async function adminFetch(url, { method = "GET", body } = {}) {
  const key = currentKey();
  const opts = { method };
  let fullUrl = url;
  if (body !== undefined) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify({ ...body, key });
  } else {
    fullUrl += (url.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key);
  }
  const res = await fetch(fullUrl, opts);
  if (res.status === 403) {
    clearAdminKey();
    el.adminKey.value = "";
    throw new Error("Invalid or expired Admin Key");
  }
  if (res.ok) {
    saveAdminKey(key);
    el.adminKey.value = key;
    refreshOptionAccess(); // key proven valid — unlock admin toggles
  }
  return res;
}

// ── LOAD VIDEO WITH OPTIONAL START TIME ──
function loadStream(url, startAt) {
  socket.emit("video:load", { room, url, startAt });
  el.controlsPanel.classList.remove("open");
  showToast(startAt > 0 ? `Stream loaded from ${fmtTime(startAt)}` : "Stream loaded", "success");
}

el.loadBtn.onclick = () => {
  const url = el.videoUrl.value.trim();
  const startAt = parseFloat(el.startAtTime.value) || 0;
  if (!url) return showToast("Please enter a video URL", "error");
  loadStream(url, startAt);
};

// ── FILE BROWSER ──
el.browseBtn.onclick = async () => {
  if (!currentKey()) return showToast("Admin Key required", "error");
  if (el.fileBrowser.style.display === "block") {
    el.fileBrowser.style.display = "none";
    return;
  }
  el.browseBtn.textContent = "Loading…";
  try {
    const res = await adminFetch("/files");
    if (!res.ok) throw new Error("Invalid Key or Server Error");
    const files = await res.json();
    el.fileBrowser.innerHTML = "";
    files.forEach((f) => {
      const row = document.createElement("div");
      row.className = "file-item";
      row.innerHTML = `
        <div class="file-info">
          <div class="file-name" title="${f.name}">${f.name}</div>
          <div class="file-size">${f.size}</div>
        </div>
        <div class="file-actions">
          <button class="btn btn-xs" data-action="load" title="Load">▶</button>
          <button class="btn btn-xs btn-warning" data-action="rename" title="Rename">✏️</button>
          <button class="btn btn-xs btn-danger" data-action="delete" title="Delete">🗑️</button>
        </div>`;
      row.querySelector('[data-action="load"]').onclick = () => {
        const startAt = parseFloat(el.startAtTime.value) || 0;
        loadStream(f.url, startAt);
      };
      row.querySelector('[data-action="rename"]').onclick = () => renameFile(f.name);
      row.querySelector('[data-action="delete"]').onclick = () => deleteFile(f.name);
      el.fileBrowser.appendChild(row);
    });
    el.fileBrowser.style.display = "block";
  } catch (e) {
    showToast(e.message, "error");
  } finally {
    el.browseBtn.textContent = "📂 Browse Files";
  }
};

// Close + reopen the browser to refresh the listing
function refreshBrowser() {
  el.browseBtn.click();
  setTimeout(() => el.browseBtn.click(), 50);
}

async function deleteFile(filename) {
  if (!confirm("Delete " + filename + "?")) return;
  try {
    const res = await adminFetch("/files/" + encodeURIComponent(filename), { method: "DELETE" });
    if (res.ok) {
      showToast("Deleted", "success");
      refreshBrowser();
    } else showToast("Failed to delete", "error");
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function renameFile(oldName) {
  const newName = prompt("New name:", oldName);
  if (!newName || newName === oldName) return;
  try {
    const res = await adminFetch("/files/rename", { method: "POST", body: { oldName, newName } });
    const data = await res.json();
    if (res.ok) {
      showToast("Renamed", "success");
      refreshBrowser();
    } else showToast(data.error || "Failed to rename", "error");
  } catch (e) {
    showToast(e.message, "error");
  }
}

// ── UPLOAD ──
el.uploadBtn.onclick = () => {
  const file = el.uploadInput.files[0];
  const key = currentKey();
  if (!file) return showToast("Choose a video file first", "error");
  if (!key) return showToast("Admin Key required", "error");
  const form = new FormData();
  form.append("video", file);
  const xhr = new XMLHttpRequest();
  el.uploadProgress.style.display = "block";
  xhr.upload.addEventListener("progress", (e) => {
    if (e.lengthComputable) el.progressFill.style.width = (e.loaded / e.total) * 100 + "%";
  });
  xhr.onload = () => {
    el.uploadProgress.style.display = "none";
    if (xhr.status === 200) {
      saveAdminKey(key); // proven valid — remember it
      const data = JSON.parse(xhr.responseText);
      const startAt = parseFloat(el.startAtTime.value) || 0;
      loadStream(data.url, startAt);
      showToast("Upload complete!", "success");
    } else if (xhr.status === 403) {
      clearAdminKey();
      el.adminKey.value = "";
      showToast("Invalid or expired Admin Key", "error");
    } else showToast("Upload failed", "error");
  };
  xhr.open("POST", "/upload?key=" + encodeURIComponent(key));
  xhr.send(form);
};

// ── ROOM OPTIONS (admin-gated): auto-play + replay ──
// Toggles unlock once an admin key is available; the server validates on change.
function refreshOptionAccess() {
  const allowed = !!currentKey();
  el.autoPlayToggle.disabled = !allowed;
  el.replayToggle.disabled = !allowed;
}

function renderOptionToggle(btn, label, on) {
  btn.textContent = `${label}: ${on ? "ON" : "OFF"}`;
  btn.classList.toggle("btn-success", !!on);
  btn.classList.toggle("btn-secondary", !on);
}

// Reflect server state into the toggle buttons
socket.on("video:state", (s) => {
  if (!s) return;
  renderOptionToggle(el.autoPlayToggle, "▶ Auto-Play", s.autoPlay);
  renderOptionToggle(el.replayToggle, "🔁 Replay", s.replay);
});

function pushOptions(patch) {
  const current = store.lastServerState || {};
  const next = { autoPlay: !!current.autoPlay, replay: !!current.replay, ...patch };
  socket.emit("video:set-options", { room, key: currentKey(), ...next }, (res) => {
    if (res?.error) {
      clearAdminKey();
      el.adminKey.value = "";
      refreshOptionAccess();
      showToast(res.error, "error");
    }
  });
}

el.autoPlayToggle.onclick = () => pushOptions({ autoPlay: !store.lastServerState?.autoPlay });
el.replayToggle.onclick = () => pushOptions({ replay: !store.lastServerState?.replay });

el.adminKey.addEventListener("input", refreshOptionAccess);
refreshOptionAccess();
