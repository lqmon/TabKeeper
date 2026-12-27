// Small enhancements; the page works without them (every setup panel shows, commands can be selected).
(function () {
  document.documentElement.classList.remove("no-js");
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  // The hero demo: one window across a working day. Which of the seven tabs were open at each
  // snapshot; the last one is after a restart that brought back three.
  const demo = document.querySelector("[data-demo]");
  if (demo) {
    const LAST = 11;
    const SNAPSHOTS = [
      ["9:12 AM", [0]], ["9:40 AM", [0, 3]], ["10:05 AM", [0, 2, 3]], ["10:31 AM", [0, 2, 3]], ["11:20 AM", [0, 2, 3, 4]],
      ["12:08 PM", [0, 1, 2, 3, 4]], ["1:15 PM", [0, 1, 2, 3, 4]], ["2:02 PM", [0, 1, 2, 3, 4, 5]], ["2:47 PM", [0, 1, 2, 3, 4, 5]],
      ["3:30 PM", [0, 1, 2, 3, 4, 5, 6]], ["4:58 PM", [0, 1, 2, 3, 4, 5, 6]], ["5:04 PM", [0, 1, 3]],
    ];
    const slots = [...demo.querySelectorAll(".slot")];
    const range = demo.querySelector("input");
    const mark = demo.querySelector(".index-tab");
    const status = demo.querySelector("[data-status]");
    const count = demo.querySelector("[data-count]");
    const button = demo.querySelector("[data-restore]");
    const LOST = [2, 4, 5, 6];
    let restored = false;
    let landed = 0; // how many of the lost tabs are back so far
    let timer;

    const left = (i) => `calc(40px + (100% - 80px) * ${i / LAST})`;
    SNAPSHOTS.forEach(([, open], i) => {
      const t = document.createElement("i");
      t.style.left = `${(i / LAST) * 100}%`;
      t.style.height = `${8 + open.length * 4}px`;
      if (i === LAST - 1) t.className = "restart";
      demo.querySelector(".ticks").append(t);
    });

    const show = () => {
      const i = Number(range.value);
      const [time, saved] = SNAPSHOTS[i];
      const after = i === LAST;
      const open = after ? [...saved, ...LOST.slice(0, landed)] : saved;
      const all = landed === LOST.length;
      slots.forEach((s, n) => {
        const here = open.includes(n);
        s.classList.toggle("empty", after && !here);
        s.classList.toggle("unopened", !after && !here);
        s.classList.toggle("back", after && LOST.slice(0, landed).includes(n));
      });
      mark.textContent = time;
      mark.style.left = left(i);
      range.setAttribute("aria-valuetext", `${time}, ${open.length} tabs`);
      count.textContent = after && !all ? `${open.length} of 7 tabs` : `${open.length} ${open.length === 1 ? "tab" : "tabs"}`;
      status.textContent = !after ? (i === LAST - 1 ? "The last snapshot before the restart." : `What was open at ${time}.`) : all ? "Everything's back." : "4 tabs didn't come back.";
      button.textContent = !after ? "Go to after the restart" : restored ? "Lose them again" : "Bring them back";
      button.classList.toggle("primary", after && !restored);
    };
    // The tabs return one after another. Pressing again, or moving to another time, stops it midway.
    const settle = () => {
      clearTimeout(timer);
      landed = restored ? LOST.length : 0;
    };
    const next = () => {
      landed++;
      show();
      if (landed < LOST.length) timer = setTimeout(next, 110);
    };
    range.addEventListener("input", () => {
      settle();
      show();
    });
    button.addEventListener("click", () => {
      if (Number(range.value) !== LAST) range.value = String(LAST);
      else {
        restored = !restored;
        settle();
        if (restored && !still.matches) {
          landed = 0;
          next();
        }
      }
      show();
    });
    show();
  }

  // Offer the visitor's own system first. Phones get the list, since none of the files run there.
  const ua = navigator.userAgent, phone = /Android|iPhone|iPad|Mobile/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
  const os = phone ? null : /Windows/.test(ua) ? "windows" : /Mac/.test(ua) ? "mac" : /Linux|X11/.test(ua) ? "linux" : null;
  const mine = os && document.querySelector(`[data-os="${os}"]`), main = document.querySelector("[data-download]");
  if (mine && main) {
    mine.classList.add("mine");
    main.href = mine.href;
    main.textContent = { mac: "Download for macOS", windows: "Download for Windows", linux: "Download for Linux" }[os];
    if (os !== "mac") for (const [t, on] of [["t-mac", false], ["t-winlin", true]]) document.getElementById(t).setAttribute("aria-selected", String(on));
  } else if (phone && main) {
    main.href = "#setup";
    main.textContent = "See the downloads";
  }

  // Setup chooser: tabs with arrow-key navigation (WAI-ARIA tabs pattern).
  for (const root of document.querySelectorAll("[data-tabs]")) {
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    // The light tab slides to the one picked, passing in front of the others.
    const list = root.querySelector('[role="tablist"]');
    const slide = document.createElement("span");
    slide.className = "slide";
    list.prepend(slide);
    const place = (tab) => {
      slide.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
      slide.style.width = `${tab.offsetWidth}px`;
      slide.style.height = `${tab.offsetHeight}px`;
    };
    // Resizing and the font arriving move the tabs; follow them without sliding.
    new ResizeObserver(() => {
      list.classList.remove("moving");
      place(tabs.find((t) => t.getAttribute("aria-selected") === "true"));
    }).observe(list);

    const select = (tab, focus) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      }
      list.classList.add("moving");
      place(tab);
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
        root.scrollIntoView({ behavior: still.matches ? "auto" : "smooth" });
      });
    }
  }

  // Copy buttons on commands.
  if (navigator.clipboard) {
    for (const pre of document.querySelectorAll("main pre")) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "copy";
      const label = document.createElement("span");
      label.textContent = "Copy";
      b.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="m4 13 5 5L20 6"/></svg>';
      b.append(label);
      b.setAttribute("aria-label", "Copy command");
      let back;
      const say = (done) => {
        b.classList.toggle("done", done);
        label.textContent = done ? "Copied" : "Copy";
        b.setAttribute("aria-label", done ? "Copied" : "Copy command");
      };
      b.addEventListener("click", async () => {
        clearTimeout(back);
        try {
          await navigator.clipboard.writeText(pre.querySelector("code").textContent);
        } catch {
          return; // the browser said no; the command can still be selected
        }
        say(true);
        back = setTimeout(() => say(false), 1600);
      });
      pre.append(b);
    }
  }
})();
