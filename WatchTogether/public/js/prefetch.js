// ═══════════════════════════════════════════════════
// AGGRESSIVE VIDEO PRE-FETCH
// While playback runs at the server's current time, stream-download the
// ENTIRE video file in the background so the browser keeps it in its HTTP
// cache. Chunks are discarded as they arrive (no memory bloat; the media
// element's own buffer is untouched). The result: seeks, drift corrections
// and re-buffers are served from local cache instead of the network.
// Falls back gracefully when the URL can't be fetched (CORS etc.).
// ═══════════════════════════════════════════════════
import { el } from "./dom.js";

let activeController = null;   // AbortController for the in-flight download
let activeUrl = null;          // URL currently being prefetched
let fetchedBytes = 0;
let totalBytes = 0;
let lastBadgeUpdate = 0;

function fmtBytes(n) {
  if (!n && n !== 0) return "?";
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  if (n >= 1024) return Math.round(n / 1024) + " KB";
  return n + " B";
}

function setBadge(text) {
  if (!el.prefetchBadge) return;
  el.prefetchBadge.hidden = false;
  el.prefetchText.textContent = text;
}

function hideBadgeSoon(delay = 2500) {
  setTimeout(() => {
    if (el.prefetchBadge) el.prefetchBadge.hidden = true;
  }, delay);
}

function updateBadge(force = false) {
  const now = Date.now();
  if (!force && now - lastBadgeUpdate < 250) return; // throttle DOM writes
  lastBadgeUpdate = now;
  if (totalBytes > 0) {
    const pct = Math.min(100, Math.floor((fetchedBytes / totalBytes) * 100));
    setBadge(`⤓ ${pct}% · ${fmtBytes(fetchedBytes)} / ${fmtBytes(totalBytes)}`);
  } else {
    setBadge(`⤓ ${fmtBytes(fetchedBytes)}`);
  }
}

function cancelPrefetch() {
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  activeUrl = null;
  fetchedBytes = 0;
  totalBytes = 0;
}

async function prefetchVideo(url) {
  if (!url || url === activeUrl) return; // nothing to do / already running
  cancelPrefetch();                      // src changed → abort stale download

  activeUrl = url;
  updateBadge(true);

  const controller = new AbortController();
  activeController = controller;

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      credentials: "same-origin",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    totalBytes = Number(res.headers.get("content-length")) || 0;
    updateBadge(true);

    if (!res.body || !res.body.getReader) throw new Error("No stream body");

    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      fetchedBytes += value ? value.length : 0; // discard chunk — cache keeps it
      updateBadge();
    }

    setBadge(`✓ cached · ${fmtBytes(fetchedBytes)}`);
    hideBadgeSoon(3000);
  } catch (err) {
    if (err && err.name === "AbortError") return; // src switched — normal
    console.warn("[prefetch] background download failed:", err.message);
    // External URLs without CORS can't be pulled into the HTTP cache this
    // way — fall back to letting the media element buffer as far ahead as
    // the browser allows.
    el.player.preload = "auto";
    hideBadgeSoon();
  } finally {
    if (activeUrl === url) {
      activeController = null;
      if (fetchedBytes > 0 && fetchedBytes === totalBytes) activeUrl = null;
    }
  }
}

// Kick off a full-file background download for every source the player loads.
// `currentSrc` is the resolved (absolute) URL the media element is using.
el.player.addEventListener("loadedmetadata", () => {
  prefetchVideo(el.player.currentSrc);
});

// If the src is swapped mid-download, loadedmetadata fires again and
// prefetchVideo() aborts the stale request. Also handle src clearing.
el.player.addEventListener("emptied", () => {
  if (!el.player.currentSrc) cancelPrefetch();
});

// Debug handle (console): __prefetch.status()
window.__prefetch = {
  status: () => ({
    url: activeUrl,
    fetchedBytes,
    totalBytes,
    running: !!activeController,
  }),
  cancel: cancelPrefetch,
};
