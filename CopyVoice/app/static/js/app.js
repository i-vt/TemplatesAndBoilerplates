/* App bootstrap + hash router. BLUF: routes map to pages; theme/lang persist. */
(function () {
  "use strict";

  const THEME_KEY = "vcl.theme";

  function getTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark" || saved === "light") return saved;
    } catch (e) { /* private mode */ }
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#161818" : "#f9f9f9");
    const toggle = document.getElementById("theme-toggle");
    if (toggle) {
      const use = toggle.querySelector("use");
      if (use) use.setAttribute("href", theme === "dark" ? "/icons.svg#i-sun" : "/icons.svg#i-moon");
      toggle.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
    }
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* private mode */ }
  }

  function route() {
    const main = document.getElementById("main");
    const hash = location.hash.replace(/^#/, "") || "/";
    const path = hash.split("?")[0];
    const query = {};
    const qpart = hash.split("?")[1];
    if (qpart) {
      qpart.split("&").forEach(function (kv) {
        const p = kv.split("=");
        query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
      });
    }
    main.replaceChildren();
    // A playing <audio> keeps sounding even after its element leaves the DOM.
    document.querySelectorAll("audio").forEach(function (a) { a.pause(); });
    window.scrollTo(0, 0);
    window.dispatchEvent(new CustomEvent("vcl:route"));

    let navKey = path.split("/")[1] || "";
    let pageFn;
    if (path === "/") { pageFn = window.pages.home; navKey = ""; }
    else if (path === "/datasets") pageFn = window.pages.datasets;
    else if (path.startsWith("/datasets/")) pageFn = function (r) { window.pages.datasetDetail(r, path.split("/")[2]); };
    else if (path === "/train") pageFn = function (r) { window.pages.train(r, query); };
    else if (path === "/synthesize") pageFn = window.pages.synthesize;
    else if (path === "/compare") pageFn = window.pages.compare;
    else if (path === "/jobs") pageFn = window.pages.jobs;
    else if (path === "/system") pageFn = window.pages.system;
    else pageFn = window.pages.notFound;

    document.title = (navKey ? navKey.charAt(0).toUpperCase() + navKey.slice(1) + " - " : "") + "Voice Clone Lab";
    document.querySelectorAll(".mainnav a").forEach(function (a) {
      if (a.getAttribute("data-nav") === navKey) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    try { pageFn(main); } catch (e) {
      main.replaceChildren(window.ui.emptyState("i-alert", "Render error: " + e.message));
    }
    main.focus({ preventScroll: true });
  }

  function boot() {
    applyTheme(getTheme());
    document.getElementById("theme-toggle").addEventListener("click", function () {
      const cur = document.documentElement.getAttribute("data-theme");
      applyTheme(cur === "dark" ? "light" : "dark");
    });
    document.getElementById("lang-toggle").addEventListener("click", function () {
      window.i18n.toggle().then(function () { route(); });
    });
    window.addEventListener("hashchange", route);
    window.addEventListener("offline", function () { document.getElementById("net-badge").hidden = false; });
    window.addEventListener("online", function () { document.getElementById("net-badge").hidden = true; });
    if (window.i18n && window.i18n.ready) {
      window.i18n.ready.finally(route);
    } else {
      route();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
