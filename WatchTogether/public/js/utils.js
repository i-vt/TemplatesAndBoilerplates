// Small shared helpers: time formatting + toast notifications.
import { el } from "./dom.js";

export function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, "0")).join(":");
}

export function fmtTimestamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const h = d.getHours(),
    min = d.getMinutes();
  return (h % 12 || 12) + ":" + String(min).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM");
}

export function showToast(msg, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  el.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
