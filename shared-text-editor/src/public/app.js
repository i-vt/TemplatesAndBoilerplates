// Purpose: drive the room page. Handles the session avatar, theme, live text, files, and presence.
// Bottom line: join the room, type, drop files. Your avatar comes from a cookie session.

(function () {
  "use strict";

  function $(id) {
    return document.getElementById(id);
  }

  var els = {
    themeSegmented: $("themeSegmented"),
    themeLight: $("themeLight"),
    themeDark: $("themeDark"),
    selfAvatarChip: $("selfAvatarChip"),
    selfAvatar: $("selfAvatar"),
    statusPill: $("statusPill"),
    statusText: $("statusText"),
    roomCode: $("roomCode"),
    joinRoomBtn: $("joinRoomBtn"),
    newRoomBtn: $("newRoomBtn"),
    copyRoomBtn: $("copyRoomBtn"),
    editor: $("editor"),
    charCount: $("charCount"),
    copyTextBtn: $("copyTextBtn"),
    fullscreenBtn: $("fullscreenBtn"),
    presenceStack: $("presenceStack"),
    presenceCount: $("presenceCount"),
    dropZone: $("dropZone"),
    fileInput: $("fileInput"),
    fileList: $("fileList"),
    filesEmpty: $("filesEmpty"),
    editorOverlay: $("editorOverlay"),
    overlayEditor: $("overlayEditor"),
    overlayClose: $("overlayClose"),
    overlayCopy: $("overlayCopy"),
    overlayCount: $("overlayCount"),
    toasts: $("toasts"),
  };

  var params = new URLSearchParams(location.search);
  var room = sanitizeRoom(params.get("room")) || "main";

  var THEME_KEY = "shared-text-editor:theme";
  var THEME_COOKIE = "theme";

  var TRASH_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>';

  /* ---------- Small helpers ---------- */

  function sanitizeRoom(value) {
    if (typeof value !== "string") return null;
    var cleaned = value.trim().toLowerCase();
    return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned) ? cleaned : null;
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  function timeAgo(timestamp) {
    var seconds = Math.max(1, Math.floor((Date.now() - Number(timestamp)) / 1000));
    if (seconds < 60) return "just now";
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + " min ago";
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + " h ago";
    return Math.floor(hours / 24) + " d ago";
  }

  function toast(message, type) {
    var node = document.createElement("div");
    node.className = "toast" + (type === "error" ? " toast-error" : "");
    node.textContent = message;
    els.toasts.appendChild(node);
    setTimeout(function () {
      node.classList.add("toast-out");
      setTimeout(function () {
        node.remove();
      }, 260);
    }, 3200);
  }

  function copyText(text, successMessage) {
    function fallback() {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        toast(successMessage);
      } catch (err) {
        toast("Copy failed.", "error");
      }
      area.remove();
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () {
        toast(successMessage);
      }, fallback);
    } else {
      fallback();
    }
  }

  /* ---------- Theme ---------- */

  function readCookie(name) {
    var match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
    return match ? match[2] : null;
  }

  function applyTheme(theme, persist) {
    document.documentElement.setAttribute("data-theme", theme);
    els.themeSegmented.setAttribute("data-active", theme);
    els.themeLight.checked = theme === "light";
    els.themeDark.checked = theme === "dark";
    if (!persist) return;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (err) { /* storage is optional */ }
    document.cookie = THEME_COOKIE + "=" + theme + "; max-age=31536000; path=/; SameSite=Lax";
  }

  function initialTheme() {
    var saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch (err) { /* storage is optional */ }
    if (saved !== "light" && saved !== "dark") saved = readCookie(THEME_COOKIE);
    return saved === "light" || saved === "dark" ? saved : "dark";
  }

  els.themeSegmented.addEventListener("change", function (event) {
    if (event.target.name === "theme") applyTheme(event.target.value, true);
  });

  /* ---------- Session avatar ---------- */

  var mySession = null;

  function loadSession() {
    return fetch("/api/session", { credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Session request failed.");
        return response.json();
      })
      .then(function (body) {
        mySession = body;
        els.selfAvatar.src = body.avatarUrl;
        els.selfAvatarChip.hidden = false;
        return body;
      });
  }

  /* ---------- Connection status ---------- */

  function setStatus(online) {
    els.statusPill.classList.toggle("online", online);
    els.statusText.textContent = online ? "Live" : "Offline";
  }

  /* ---------- Editor ---------- */

  function activeEditor() {
    return els.editorOverlay.hidden ? els.editor : els.overlayEditor;
  }

  function syncCounts() {
    var count = activeEditor().value.length;
    var label = count + " characters";
    els.charCount.textContent = label;
    els.overlayCount.textContent = label;
  }

  function emitEditorInput(source) {
    syncCounts();
    socket.emit("text:update", { room: room, text: source.value });
  }

  els.editor.addEventListener("input", function () {
    emitEditorInput(els.editor);
  });

  els.overlayEditor.addEventListener("input", function () {
    emitEditorInput(els.overlayEditor);
  });

  els.copyTextBtn.addEventListener("click", function () {
    copyText(els.editor.value, "Text copied.");
  });

  els.overlayCopy.addEventListener("click", function () {
    copyText(els.overlayEditor.value, "Text copied.");
  });

  function openOverlay() {
    els.overlayEditor.value = els.editor.value;
    els.editorOverlay.hidden = false;
    document.body.classList.add("overlay-open");
    syncCounts();
    els.overlayEditor.focus();
  }

  function closeOverlay() {
    els.editor.value = els.overlayEditor.value;
    els.editorOverlay.hidden = true;
    document.body.classList.remove("overlay-open");
    syncCounts();
    emitEditorInput(els.editor);
    els.editor.focus();
  }

  els.fullscreenBtn.addEventListener("click", openOverlay);
  els.overlayClose.addEventListener("click", closeOverlay);

  els.editorOverlay.addEventListener("click", function (event) {
    if (event.target === els.editorOverlay) closeOverlay();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !els.editorOverlay.hidden) closeOverlay();
  });

  /* ---------- Room controls ---------- */

  els.roomCode.value = room;
  document.title = "Room " + room + " - Live Shared Text and Files";

  function joinRoom() {
    var code = sanitizeRoom(els.roomCode.value);
    if (!code) {
      toast("Use 1 to 32 letters, numbers, dashes, or underscores.", "error");
      return;
    }
    location.href = "/room?room=" + encodeURIComponent(code);
  }

  els.joinRoomBtn.addEventListener("click", joinRoom);
  els.roomCode.addEventListener("keydown", function (event) {
    if (event.key === "Enter") joinRoom();
  });

  els.newRoomBtn.addEventListener("click", function () {
    var alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
    var bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    var code = "";
    for (var i = 0; i < bytes.length; i += 1) code += alphabet[bytes[i] % alphabet.length];
    location.href = "/room?room=" + code;
  });

  els.copyRoomBtn.addEventListener("click", function () {
    copyText(location.href, "Room link copied.");
  });

  /* ---------- Files ---------- */

  function fileIconSvg(name) {
    var ext = String(name).split(".").pop().toLowerCase();
    var icon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
    if (/^(png|jpe?g|gif|webp|svg|avif)$/.test(ext)) {
      return icon + '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
    }
    if (/^(js|ts|json|html|css|py|java|c|cpp|sh|yml|yaml|xml|md)$/.test(ext)) {
      return icon + '<path d="m8 6-6 6 6 6"/><path d="m16 6 6 6-6 6"/></svg>';
    }
    if (/^(zip|tar|gz|bz2|xz|7z|rar)$/.test(ext)) {
      return icon + '<path d="M4 4h16v16H4z"/><path d="M10 4v4h4V4"/><path d="M12 12v6"/></svg>';
    }
    if (/^(mp3|wav|ogg|flac|m4a)$/.test(ext)) {
      return icon + '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
    }
    if (/^(mp4|mkv|webm|mov|avi)$/.test(ext)) {
      return icon + '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>';
    }
    return icon + '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
  }

  function renderFiles(files) {
    var list = Array.isArray(files) ? files : [];
    els.fileList.textContent = "";
    els.filesEmpty.hidden = list.length > 0;
    list.forEach(function (file) {
      var item = document.createElement("li");
      item.className = "file-item";

      var icon = document.createElement("span");
      icon.className = "file-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = fileIconSvg(file.name);

      var link = document.createElement("a");
      link.className = "file-name";
      link.href = file.url;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = file.name;
      link.setAttribute("data-tooltip", "Open " + file.name + " in a new tab.");

      var meta = document.createElement("span");
      meta.className = "file-meta";
      meta.textContent = formatBytes(file.size) + " - " + timeAgo(file.uploadedAt);

      var del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn danger";
      del.setAttribute("data-tooltip", "Remove this file for everyone in the room.");
      del.setAttribute("aria-label", "Delete " + file.name);
      del.innerHTML = TRASH_ICON;
      del.addEventListener("click", function () {
        deleteFile(file.id);
      });

      item.appendChild(icon);
      item.appendChild(link);
      item.appendChild(meta);
      item.appendChild(del);
      els.fileList.appendChild(item);
    });
  }

  function uploadAll(fileList) {
    Array.prototype.slice.call(fileList).forEach(uploadFile);
  }

  // Time zone used for the stamp on uploaded files. Resolved once per page load.
  var userTimeZone = "UTC";
  try {
    userTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (ignore) {
    userTimeZone = "UTC";
  }

  function uploadFile(file) {
    var form = new FormData();
    form.append("file", file);
    var target = "/upload/" + encodeURIComponent(room) + "?tz=" + encodeURIComponent(userTimeZone);
    fetch(target, { method: "POST", body: form })
      .then(function (response) {
        if (response.status === 413) {
          toast('"' + file.name + '" is too large for this server.', "error");
          return null;
        }
        if (!response.ok) {
          toast("Upload of " + file.name + " failed.", "error");
          return null;
        }
        toast("Uploaded " + file.name + ".");
        return null;
      })
      .catch(function () {
        toast("Upload of " + file.name + " failed.", "error");
      });
  }

  function deleteFile(id) {
    fetch("/delete/" + encodeURIComponent(room) + "/" + encodeURIComponent(id), { method: "DELETE" })
      .then(function (response) {
        if (response.status === 404) toast("File already removed.", "error");
      })
      .catch(function () {
        toast("Delete failed.", "error");
      });
  }

  els.dropZone.addEventListener("click", function () {
    els.fileInput.click();
  });

  els.dropZone.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      els.fileInput.click();
    }
  });

  els.fileInput.addEventListener("change", function () {
    uploadAll(els.fileInput.files);
    els.fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach(function (type) {
    els.dropZone.addEventListener(type, function (event) {
      event.preventDefault();
      els.dropZone.classList.add("dragging");
    });
  });

  ["dragleave", "drop"].forEach(function (type) {
    els.dropZone.addEventListener(type, function (event) {
      event.preventDefault();
      els.dropZone.classList.remove("dragging");
    });
  });

  els.dropZone.addEventListener("drop", function (event) {
    if (event.dataTransfer && event.dataTransfer.files.length > 0) {
      uploadAll(event.dataTransfer.files);
    }
  });

  /* ---------- Presence (who else is online) ---------- */

  function renderPresence(sessions) {
    var entries = Array.isArray(sessions) ? sessions : [];
    var seen = {};
    entries.forEach(function (entry) {
      if (entry && typeof entry.sessionId === "string") seen[entry.sessionId] = true;
    });

    var nodes = els.presenceStack.querySelectorAll(".presence-avatar");
    Array.prototype.forEach.call(nodes, function (node) {
      if (!seen[node.getAttribute("data-session")]) {
        node.classList.add("leaving");
        setTimeout(function () {
          node.remove();
        }, 210);
      }
    });

    entries.forEach(function (entry) {
      var id = entry.sessionId;
      if (els.presenceStack.querySelector('[data-session="' + id + '"]')) return;
      var isSelf = mySession && id === mySession.sessionId;
      var img = document.createElement("img");
      img.className = "presence-avatar pop-in" + (isSelf ? " self" : "");
      img.src = entry.avatarUrl;
      img.alt = "";
      img.setAttribute("data-session", id);
      img.setAttribute("data-tooltip", isSelf ? "This is you" : "Another session in this room");
      els.presenceStack.appendChild(img);
    });

    els.presenceCount.textContent = entries.length > 0 ? entries.length + " online" : "";
  }

  /* ---------- Live channel ---------- */

  var socket = io();

  function emitJoin() {
    if (mySession) socket.emit("join", { room: room, session: mySession.sessionId });
  }

  socket.on("connect", function () {
    setStatus(true);
    emitJoin();
  });

  socket.on("disconnect", function () {
    setStatus(false);
  });

  socket.on("text:sync", function (payload) {
    if (!payload || typeof payload.text !== "string") return;
    var target = activeEditor();
    if (document.activeElement === target) return;
    target.value = payload.text;
    syncCounts();
  });

  socket.on("files:update", renderFiles);

  socket.on("presence:update", function (payload) {
    if (!payload || payload.room !== room) return;
    renderPresence(payload.sessions);
  });

  socket.on("error:message", function (payload) {
    if (!payload || typeof payload.error !== "string") return;
    if (payload.error.indexOf("Unknown session") !== -1) {
      // The server lost our session, for example after a restart. Start a new one.
      mySession = null;
      loadSession().then(emitJoin);
      return;
    }
    toast(payload.error, "error");
  });

  /* ---------- Start ---------- */

  applyTheme(initialTheme(), false);
  syncCounts();

  loadSession().then(function () {
    if (socket.connected) emitJoin();
  });
})();
