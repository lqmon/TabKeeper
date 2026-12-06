// Small enhancements; the page works without them (every setup panel shows, commands can be selected).
(function () {
  document.documentElement.classList.remove("no-js");

  // The hero's missing tabs come back once, unless the reader prefers less motion.
  const strip = document.querySelector(".strip");
  if (strip && !matchMedia("(prefers-reduced-motion: reduce)").matches) strip.classList.add("restoring");

  // Setup chooser: tabs with arrow-key navigation (WAI-ARIA tabs pattern).
  for (const root of document.querySelectorAll("[data-tabs]")) {
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const select = (tab, focus) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      }
      if (focus) tab.focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => select(t, false));
      t.addEventListener("keydown", (e) => {
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        select(tabs[(next + tabs.length) % tabs.length], true);
      });
    });
    select(tabs.find((t) => t.getAttribute("aria-selected") === "true") ?? tabs[0], false);
    // Links that point into a panel open its tab first.
    for (const a of document.querySelectorAll("[data-open-tab]")) {
      a.addEventListener("click", (e) => {
        const tab = document.getElementById(a.dataset.openTab);
        if (!tab || !root.contains(tab)) return;
        e.preventDefault();
        select(tab, true);
        root.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      });
    }
  }

  // Copy buttons on commands.
  if (navigator.clipboard) {
    for (const pre of document.querySelectorAll("pre")) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "copy";
      b.textContent = "Copy";
      b.setAttribute("aria-label", "Copy command");
      b.addEventListener("click", async () => {
        await navigator.clipboard.writeText(pre.querySelector("code").textContent);
        b.textContent = "Copied";
        setTimeout(() => (b.textContent = "Copy"), 1500);
      });
      pre.append(b);
    }
  }
})();
