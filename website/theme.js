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
  // The new theme spreads out from the button. Where that isn't possible or wanted, it just changes.
  function reveal(e) {
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
    const r = e.currentTarget.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(() => root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
      { duration: 420, easing: "cubic-bezier(.3, .7, .2, 1)", pseudoElement: "::view-transition-new(root)" },
    )).catch(() => { /* pressed again before it started: the theme has changed all the same */ });
  }
  apply();
  dark.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    button()?.addEventListener("click", (e) => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      // Back to what the system says: forget the choice, so the page follows it again.
      chosen = next === (dark.matches ? "dark" : "light") ? null : next;
      try {
        if (chosen) localStorage.setItem(KEY, chosen);
        else localStorage.removeItem(KEY);
      } catch { /* it still applies to this visit */ }
      reveal(e);
    });
  });
})();
