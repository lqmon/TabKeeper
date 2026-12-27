// Light or dark, set before the page is first drawn. Follows the system until the visitor uses the
// button; that choice is kept in this browser only.
(function () {
  const root = document.documentElement, dark = matchMedia("(prefers-color-scheme: dark)"), KEY = "theme";
  let chosen = null;
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark") chosen = v;
  } catch { /* storage is off: follow the system */ }

  const button = () => document.querySelector("[data-theme-button]");
  function apply() {
    const now = chosen ?? (dark.matches ? "dark" : "light");
    root.dataset.theme = now;
    const b = button();
    if (b) b.setAttribute("aria-label", now === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  apply();
  dark.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    button()?.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      // Back to what the system says: forget the choice, so the page follows it again.
      chosen = next === (dark.matches ? "dark" : "light") ? null : next;
      try {
        if (chosen) localStorage.setItem(KEY, chosen);
        else localStorage.removeItem(KEY);
      } catch { /* it still applies to this visit */ }
      apply();
    });
  });
})();
