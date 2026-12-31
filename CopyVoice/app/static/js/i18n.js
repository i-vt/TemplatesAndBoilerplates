/* i18n. BLUF: strings live in locale files; language persists in localStorage. */
(function () {
  "use strict";

  const STORAGE_KEY = "vcl.locale";
  let current = "en";
  let catalog = {};

  function detect() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "en" || saved === "ru") return saved;
      const nav = (navigator.language || "en").toLowerCase();
      return nav.startsWith("ru") ? "ru" : "en";
    } catch (e) {
      return "en";
    }
  }

  async function load(lang) {
    const res = await fetch("/locales/" + lang + ".json", { cache: "no-cache" });
    if (!res.ok) throw new Error("locale load failed");
    catalog = await res.json();
    current = lang;
    document.documentElement.lang = lang;
    applyStatic();
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* private mode */ }
  }

  function t(key, vars) {
    let s = catalog[key];
    if (s === undefined) return key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.replace("{" + k + "}", String(vars[k]));
      });
    }
    return s;
  }

  function applyStatic() {
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria")));
    });
  }

  async function toggle() {
    await load(current === "en" ? "ru" : "en");
    window.dispatchEvent(new CustomEvent("vcl:locale"));
  }

  window.i18n = {
    t: t, load: load, toggle: toggle,
    get current() { return current; },
    ready: load(detect()).catch(function () { /* catalog stays empty; keys shown raw */ }),
  };
  window.t = t;
})();
