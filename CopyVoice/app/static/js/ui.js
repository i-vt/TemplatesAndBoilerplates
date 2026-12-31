/* UI component library. BLUF: DOM builders, toasts, modals, tooltips, audio player. */
(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  /* el("div", {class: "x", onclick: fn, dataset: {...}}, child, child) */
  function el(tag, attrs) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        const val = attrs[key];
        if (val === null || val === undefined || val === false) return;
        if (key === "class") node.className = val;
        else if (key === "dataset") {
          Object.keys(val).forEach(function (dk) { node.dataset[dk] = val[dk]; });
        } else if (key === "style" && typeof val === "object") {
          // setProperty needs kebab-case; accept camelCase from call sites too
          Object.keys(val).forEach(function (sk) {
            node.style.setProperty(sk.replace(/[A-Z]/g, function (m) { return "-" + m.toLowerCase(); }), val[sk]);
          });
        } else if (key.startsWith("on") && typeof val === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else {
          node.setAttribute(key, val === true ? "" : String(val));
        }
      });
    }
    for (let i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }

  function append(parent, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(parent, c); }); return; }
    parent.appendChild(typeof child === "string" || typeof child === "number"
      ? document.createTextNode(String(child)) : child);
  }

  function icon(name, size) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", size || 18);
    svg.setAttribute("height", size || 18);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "/icons.svg#" + name);
    svg.appendChild(use);
    return svg;
  }

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (!isFinite(s)) return "-";  // broken media headers can report Infinity
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ":" + String(r).padStart(2, "0");
  }

  function fmtBytes(mb) {
    if (mb === undefined || mb === null) return "-";
    if (mb >= 1024) return (mb / 1024).toFixed(1) + " GB";
    return Math.round(mb) + " MB";
  }

  /* Toasts */
  function toast(kind, message, opts) {
    const root = document.getElementById("toast-root");
    const o = opts || {};
    const iconName = kind === "ok" ? "i-check" : kind === "err" ? "i-alert" : "i-info";
    const node = el("div", { class: "toast toast-" + kind, role: kind === "err" ? "alert" : "status" },
      icon(iconName, 18),
      el("div", { class: "t-msg" }, message),
      el("button", {
        class: "btn btn-ghost btn-icon t-close", type: "button",
        "aria-label": t("a11y.close"),
        onclick: function () { dismiss(); },
      }, icon("i-x", 16))
    );
    if (o.actionLabel && o.onAction) {
      node.insertBefore(
        el("button", {
          class: "btn btn-secondary", type: "button",
          onclick: function () { o.onAction(); dismiss(); },
        }, o.actionLabel),
        node.lastChild
      );
    }
    root.appendChild(node);
    requestAnimationFrame(function () { node.classList.add("show"); });
    const ttl = kind === "err" ? 0 : 4000;
    let timer = ttl ? setTimeout(dismiss, ttl) : null;
    function dismiss() {
      if (timer) clearTimeout(timer);
      node.classList.remove("show");
      setTimeout(function () { node.remove(); }, 300);
    }
    if (kind === "err") {
      node.addEventListener("keydown", function (e) {
        if (e.key === "Escape") dismiss();
      });
    }
    return { dismiss: dismiss };
  }

  /* Modal dialog. Returns {close}. focus stays inside; Esc closes. */
  function modal(title, contentNode, actions) {
    const rootEl = document.getElementById("modal-root");
    const prevFocus = document.activeElement;
    let closed = false;

    const box = el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title },
      el("h2", null, title),
      contentNode,
      el("div", { class: "modal-actions" })
    );
    (actions || []).forEach(function (a) {
      box.lastChild.appendChild(el("button", {
        class: "btn " + (a.kind || "btn-secondary"),
        type: "button",
        onclick: function () { if (!a.onClick || a.onClick() !== false) close(); },
      }, a.label));
    });

    const backdrop = el("div", { class: "modal-backdrop" }, box);
    backdrop.addEventListener("mousedown", function (e) {
      if (e.target === backdrop) close();
    });
    function onKey(e) {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key === "Tab") trapFocus(e);
    }
    function trapFocus(e) {
      const focusables = box.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
      else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
    }
    document.addEventListener("keydown", onKey, true);
    rootEl.appendChild(backdrop);
    requestAnimationFrame(function () { backdrop.classList.add("show"); });
    const focusTarget = box.querySelector("button") || box;
    focusTarget.focus();

    function close() {
      if (closed) return;
      closed = true;
      backdrop.classList.remove("show");
      document.removeEventListener("keydown", onKey, true);
      setTimeout(function () { backdrop.remove(); }, 200);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
    }
    return { close: close, box: box };
  }

  function confirmDanger(title, message, confirmLabel) {
    return new Promise(function (resolve) {
      modal(title, el("p", null, message), [
        { label: t("action.cancel"), kind: "btn-secondary", onClick: function () { resolve(false); } },
        { label: confirmLabel || t("action.delete"), kind: "btn-danger", onClick: function () { resolve(true); } },
      ]);
    });
  }

  /* Tooltip: wrap a control, show on hover/focus/tap. */
  function withTip(node, text) {
    const wrap = el("span", { "data-tip": "" }, node, el("span", { class: "tooltip", role: "tooltip" }, text));
    return wrap;
  }

  /* Badge */
  function badge(kind, text) {
    const map = { ok: "badge-ok", err: "badge-err", warn: "badge-warn", info: "badge-info", mute: "badge-mute" };
    return el("span", { class: "badge " + (map[kind] || "badge-mute") }, text);
  }

  /* Audio player: custom slim-bar controls over a hidden <audio>. */
  function player(srcUrl, title) {
    const audio = el("audio", { src: srcUrl, preload: "metadata" });
    const fill = el("span", { class: "p-fill" });
    const thumb = el("span", { class: "p-thumb" });
    const track = el("div", {
      class: "p-track", role: "slider", tabindex: "0",
      "aria-label": t("a11y.seek"), "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0",
    }, fill, thumb);
    const timeCur = el("span", null, "0:00");
    const timeTot = el("span", null, "0:00");
    const btn = el("button", { class: "p-btn", type: "button", "aria-label": t("a11y.play") }, icon("i-play", 18));

    function pctOfEvent(e) {
      const rect = track.getBoundingClientRect();
      const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
      return Math.min(1, Math.max(0, x / rect.width));
    }
    function seekTo(p) {
      if (!audio.duration) return;
      audio.currentTime = p * audio.duration;
      render();
    }
    let scrubbing = false;
    track.addEventListener("pointerdown", function (e) {
      scrubbing = true;
      track.setPointerCapture(e.pointerId);
      seekTo(pctOfEvent(e));
    });
    track.addEventListener("pointermove", function (e) {
      if (scrubbing) seekTo(pctOfEvent(e));
    });
    track.addEventListener("pointerup", function () { scrubbing = false; });
    track.addEventListener("keydown", function (e) {
      if (!audio.duration) return;
      if (e.key === "ArrowRight") { audio.currentTime = Math.min(audio.duration, audio.currentTime + 5); render(); e.preventDefault(); }
      if (e.key === "ArrowLeft") { audio.currentTime = Math.max(0, audio.currentTime - 5); render(); e.preventDefault(); }
    });

    function render() {
      const p = audio.duration ? audio.currentTime / audio.duration : 0;
      fill.style.width = (p * 100) + "%";
      thumb.style.left = (p * 100) + "%";
      timeCur.textContent = fmtDuration(audio.currentTime);
      track.setAttribute("aria-valuenow", String(Math.round(p * 100)));
    }
    btn.addEventListener("click", function () {
      if (audio.paused) { audio.play().catch(function () { toast("err", t("error.audio")); }); }
      else { audio.pause(); }
    });
    audio.addEventListener("play", function () {
      btn.replaceChildren(icon("i-pause", 18));
      btn.setAttribute("aria-label", t("a11y.pause"));
    });
    audio.addEventListener("pause", function () {
      btn.replaceChildren(icon("i-play", 18));
      btn.setAttribute("aria-label", t("a11y.play"));
    });
    audio.addEventListener("timeupdate", render);
    audio.addEventListener("loadedmetadata", function () {
      timeTot.textContent = fmtDuration(audio.duration);
      render();
    });
    audio.addEventListener("ended", render);
    audio.addEventListener("error", function () {
      timeTot.textContent = "-";
    });

    return el("div", { class: "player" },
      btn,
      el("div", { class: "p-body" },
        title ? el("div", { class: "p-title" }, title) : null,
        track,
        el("div", { class: "p-time" }, timeCur, timeTot)
      ),
      audio
    );
  }

  /* Drop zone */
  function dropzone(accept, onFiles, hint) {
    const input = el("input", { type: "file", accept: accept, multiple: true, style: { display: "none" } });
    const zone = el("div", {
      class: "dropzone", role: "button", tabindex: "0",
      "aria-label": t("a11y.dropzone"),
    },
      icon("i-upload", 32),
      el("p", null, t("drop.main")),
      el("p", { class: "dz-sub" }, hint || t("drop.sub"))
    );
    function openPicker() { input.click(); }
    zone.addEventListener("click", openPicker);
    zone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPicker(); }
    });
    // Paste-to-upload: focus the zone (click it), then Ctrl+V drops clipboard files.
    zone.addEventListener("paste", function (e) {
      const files = e.clipboardData ? Array.from(e.clipboardData.files) : [];
      if (files.length) {
        e.preventDefault();
        onFiles(files);
      }
    });
    input.addEventListener("change", function () {
      if (input.files.length) onFiles(Array.from(input.files));
      input.value = "";
    });
    ["dragenter", "dragover"].forEach(function (evt) {
      zone.addEventListener(evt, function (e) { e.preventDefault(); zone.classList.add("dragover"); });
    });
    ["dragleave", "drop"].forEach(function (evt) {
      zone.addEventListener(evt, function (e) { e.preventDefault(); zone.classList.remove("dragover"); });
    });
    zone.addEventListener("drop", function (e) {
      if (e.dataTransfer && e.dataTransfer.files.length) {
        onFiles(Array.from(e.dataTransfer.files));
      }
    });
    if (!dropzone._globalGuard) {
      // attach once, no matter how many dropzones get created over the session
      dropzone._globalGuard = true;
      document.addEventListener("dragover", function (e) { e.preventDefault(); });
      document.addEventListener("drop", function (e) { e.preventDefault(); });
    }
    return { node: zone, input: input };
  }

  /* Similarity score display */
  function simScore(value) {
    if (value === null || value === undefined) {
      return el("span", { class: "muted small" }, t("compare.noScore"));
    }
    const pct = Math.max(0, Math.min(100, Math.round(((value + 1) / 2) * 100)));
    const cls = value >= 0.55 ? "sim-good" : value >= 0.35 ? "sim-mid" : "sim-bad";
    return el("span", { class: "sim-score " + cls },
      el("span", { class: "score-bar " + cls }, el("span", { style: { width: pct + "%" } })),
      value.toFixed(3)
    );
  }

  function emptyState(iconName, title, sub) {
    return el("div", { class: "empty" },
      icon(iconName, 40),
      el("p", null, title),
      sub ? el("p", { class: "e-sub" }, sub) : null
    );
  }

  function skeletonBlock(lines) {
    const wrap = el("div", { class: "section-gap" });
    for (let i = 0; i < lines; i++) {
      wrap.appendChild(el("div", { class: "skeleton", style: { height: "16px", width: (85 - i * 7) + "%" } }));
    }
    return wrap;
  }

  window.ui = {
    el: el, icon: icon, toast: toast, modal: modal, confirmDanger: confirmDanger,
    withTip: withTip, badge: badge, player: player, dropzone: dropzone,
    simScore: simScore, emptyState: emptyState, skeletonBlock: skeletonBlock,
    fmtDuration: fmtDuration, fmtBytes: fmtBytes,
  };
})();
