// The front-page film. draw(t) paints any moment of it, so playing, pausing and skipping are the same thing.
(function () {
  const END = 27, $ = (s) => document.querySelector(s), stage = $("#stage");
  const row = (a, b, c, k = "") => `<div class="${k}"><b>${a}</b><span>${b}</span><i>${c}</i></div>`;
  // title, address, favicon color and letter, page
  const T = [
    ["Inbox (3)", "mail.example.com/inbox", "#c5392b", "M", `<div class="cols"><div class="side"><b>Inbox (3)</b><br>Starred<br>Sent<br>Drafts<br>Archive</div><div class="main rowz">${[["Mum", "Photos from Sunday. Your dad found the old camera", "16:41", "new"], ["Ravi Shah", "Re: Q3 planning, can we move it to Thursday?", "15:20", "new"], ["Letting agent", "Viewing confirmed: two-bed flat, Tuesday 18:30", "14:02", "new"], ["Book club", "Next month's vote closes tonight", "12:17", ""], ["City Library", "Your reservation is ready to collect", "11:05", ""], ["Priya N.", "Lunch on Friday? The noodle place reopened", "Yesterday", ""], ["Water company", "Your bill is ready to view", "Yesterday", ""], ["Tom", "Fwd: tickets for the 14th", "Thu", ""]].map((r) => row(...r)).join("")}</div></div>`],
    ["Flights to Osaka", "flights.example.com/lon-osa", "#0e7490", "F", `<div><h3>London to Osaka</h3><p><small>Tue 9 March to Tue 23 March, 1 adult, economy</small></p><div class="rowz fly">${[["09:25 to 08:10", "1 stop in Helsinki, 13 h 45 min", "£684"], ["11:40 to 11:55", "1 stop in Seoul, 15 h 15 min", "£712"], ["19:05 to 18:30", "1 stop in Tokyo, 14 h 25 min", "£748"], ["12:15 to 14:50", "1 stop in Singapore, 17 h 35 min", "£655"], ["21:30 to 21:20", "1 stop in Hong Kong, 14 h 50 min", "£731"]].map((r) => row(...r)).join("")}</div></div>`],
    ["Q3 planning doc", "docs.example.com/q3-planning", "#2f6fdb", "D", `<div class="doc"><article><h3>Q3 planning</h3><p><small>Last edited 4 minutes ago</small></p><p>We have eleven weeks and three things that matter: finish the billing move, cut support replies to under a day, and hire one more engineer.</p><p><b>What we stop doing</b><br>The weekly export goes away once the new reports are live. Nobody has opened it since May.</p><p><b>Open questions</b><br>Who owns the migration after August? Ravi has the history but he is out for two weeks. I've left notes in the comments below.</p></article></div>`],
    ["Hacker News", "news.ycombinator.com", "#e8650f", "Y", `<div><div class="orange">Hacker News</div><ol>${[["Show HN: I mapped every bench in my city", "214 points, 61 comments"], ["The case for boring backups", "388 points, 172 comments"], ["How a lighthouse lens is made", "156 points, 23 comments"], ["Why my database was slow on Tuesdays", "502 points, 148 comments"], ["Ask HN: What do you keep open all day?", "97 points, 205 comments"], ["A tiny Rust kernel, explained line by line", "341 points, 54 comments"], ["The last typewriter repair shop", "118 points, 31 comments"]].map(([a, b]) => `<li><b>${a}</b><small>${b}</small></li>`).join("")}</ol></div>`],
    ["Rust book: lifetimes", "doc.rust-lang.org/book", "#4b4b4b", "R", `<div class="cols"><div class="side">8. Collections<br>9. Error handling<br><b>10. Lifetimes</b><br>11. Tests<br>12. A small program<br>13. Iterators</div><div class="main"><h3>Validating references with lifetimes</h3><p>Every reference has a lifetime: the part of the program for which it is valid. Most of the time the compiler works it out for you.</p><pre>fn longest&lt;'a&gt;(x: &amp;'a str, y: &amp;'a str) -&gt; &amp;'a str {
    if x.len() &gt; y.len() { x } else { y }
}</pre><p>The annotation doesn't change how long anything lives. It describes how the lifetimes relate, so the compiler can check the calls.</p></div></div>`],
    ["Two-bed flat, 3rd floor", "homes.example.com/listing/20418", "#6d3fc0", "H", `<div class="flat"><div class="shot"></div><div><div class="price">£1,650 a month</div><h3>Two-bed flat, third floor</h3><p>Facing the hills, five minutes from the station. Gas hob, bath, room for a desk by the window.</p><p><small>Available from 1 March<br>Unfurnished, 68 m²<br>Viewings Tuesday evening</small></p></div></div>`],
    ["That one Stack Overflow answer", "stackoverflow.com/questions", "#b57812", "S", `<div><h3>How do I undo the last commit but keep my changes?</h3><p><small>Asked 14 years ago, viewed 13 million times</small></p><div class="vote"><b>27k<i>✓</i></b><div><p>If you haven't pushed it yet, move the branch back one step and leave the files alone:</p><pre>git reset --soft HEAD~1</pre><p>Your changes stay staged, so you can fix them and commit again. Leave out <b>--soft</b> to unstage them too.</p><p><small>Answered by the person you've thanked in your head eleven times</small></p></div></div></div>`],
  ];
  const LOST = [2, 4, 5, 6];
  const clamp = (x) => Math.max(0, Math.min(1, x)), seg = (t, a, b) => clamp((t - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
  const ease = (x) => 1 - (1 - x) ** 3, smooth = (x) => x * x * x * (x * (6 * x - 15) + 10);
  const rnd = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
  const show = (s, v) => { $(s).hidden = !v; };
  const at = (e) => { const a = e.getBoundingClientRect(), b = stage.getBoundingClientRect(); return [a.left - b.left + a.width / 2, a.top - b.top + a.height / 2]; };

  const strip = $(".tabsrow"), pg = $(".pg"), spines = $(".sp");
  const tabs = T.map(([, , color, letter, html]) => {
    const e = document.createElement("div"); e.className = "tb"; e.style.setProperty("--c", color);
    e.innerHTML = "<u></u><span></span><em>×</em>"; e.dataset.l = letter; strip.append(e);
    const s = document.createElement("i"); s.style.setProperty("--c", color); spines.append(s);
    pg.insertAdjacentHTML("beforeend", html); return e;
  });
  const pages = [...pg.children]; const waitPage = document.createElement("div"); pg.append(waitPage);

  const CARDS = [[2.4, 4.3, "Seven tabs, a\u00a0report, some\u00a0code."], [9.6, 11.4, "Then the computer restarted."], [16, 17.8, "Three tabs came back."], [24.2, 99, "TabKeeper brought it all back."]];
  const opens = (i) => (i ? 4.8 + i * 0.4 : 0), fails = (k) => 14.1 + k * 0.35, returns = (k) => 20.85 + k * 0.28;
  // After the tabs: the documents, which the app offers separately. Second click at 22.6.
  const DOCS = 22.05, CLICK2 = 22.6, REPORT = 22.9, CODE = 23.2;
  let button = [0, 0];

  function draw(t) {
    // Old stock dissolves into a clean picture just after the click.
    const clean = smooth(seg(t, 20.5, 21.9)), st = document.body.style;
    st.setProperty("--k", seg(t, 21.05, 21.25)); document.body.classList.toggle("now", t >= 21.1);
    st.setProperty("--perf", Math.max(18, Math.min(58, innerWidth * 0.042)) * (1 - smooth(seg(t, 20.7, 22.1))) + "px");
    const card = CARDS.find(([a, b]) => t >= a && t < b), last = t >= 24.2;
    show("#lead", t < 2.4); show("#card", !!card); show("#scene", t >= 2.4 && (!card || (last && t < 24.9))); $("#card").classList.toggle("clean", last);
    if (t < 2.4) { $("#lead b").textContent = 3 - Math.floor(t / 0.8); $("#lead i").style.setProperty("--sweep", ((t / 0.8) % 1) * 360 + "deg"); }
    if (card) {
      $("#card p").textContent = card[2];
      $("#card").style.opacity = last ? smooth(seg(t, 24.2, 24.9)) : 1;
      $("#card p").style.opacity = last ? smooth(seg(t, 24.6, 25.5)) : Math.min(seg(t, card[0] + 0.05, card[0] + 0.35), 1 - seg(t, card[1] - 0.3, card[1] - 0.05));
    }
    if (t >= 2.4 && (!card || last)) scene(Math.min(t, 24.19));
    stock(t, clean);
  }

  function scene(t) {
    const first = t < 9.6, third = t >= 17.8, phone = stage.clientWidth < 700;
    $("#clock").textContent = first ? "Fri 4:58 PM" : "Fri 5:04 PM";
    show(".win", first ? t < 8.95 : t > 12); $(".win").style.opacity = first ? 1 : ease(seg(t, 12, 12.18));
    show("#dlg", first && t > 7.95 && t < 8.95); show("#off", (t > 9.08 && t < 9.6) || (!first && t < 11.6)); $("#off").style.opacity = first ? 1 : 1 - seg(t, 11.4, 11.6);
    const full = (strip.clientWidth - (phone ? 10 : 92)) / 7; let act = 0;
    tabs.forEach((e, i) => {
      const k = LOST.indexOf(i); let cls = "tb", title = T[i][0], icon = e.dataset.l, w = 1, spin = 0;
      if (first) { w = i ? ease(seg(t, opens(i), opens(i) + 0.16)) : 1; if (w > 0) act = i; }
      else if (!third) {
        const ready = 13 + i * 0.13;
        if (k < 0 ? t < ready : t < fails(k)) { cls += " load"; title = "Loading…"; icon = ""; spin = t * 420; }
        else if (k >= 0) { cls += " fail"; title = "Can’t open page"; icon = "!"; w = 1 - ease(seg(t, 15.45, 15.65)); }
      } else if (k >= 0) { w = ease(seg(t, returns(k), returns(k) + 0.2)); if (w > 0 && t < 22.5) act = i; if (t < returns(k) + 0.32) { cls += " load"; icon = ""; spin = t * 420; } }
      e.className = cls; e.children[0].textContent = icon; e.children[0].style.transform = `rotate(${spin}deg)`; e.children[1].textContent = title;
      e.style.width = w * full + "px"; e.style.display = w > 0.01 ? "" : "none";
    });
    tabs.forEach((e, i) => e.classList.toggle("on", i === act));
    const k = LOST.indexOf(act), blank = first ? act && t < opens(act) + 0.07 : third ? k >= 0 && t < returns(k) + 0.22 : t < 13;
    pages.forEach((p, i) => { p.hidden = i !== act || !!blank; }); waitPage.hidden = !blank; $(".url").textContent = T[act][1];

    // The island, as it looks in the app
    const g = third ? smooth(seg(t, 18.2, 18.62)) : 0, docs = t >= DOCS, done = t >= CODE + 0.3, iw = Math.min(400, stage.clientWidth - 24), isl = $("#isl"), s = done ? smooth(seg(t, CODE + 0.3, CODE + 0.6)) : 0;
    isl.style.setProperty("--iw", iw + "px"); isl.style.width = mix(185, iw, g) + "px"; isl.style.height = mix(30, mix(150, 96, s), g) + "px"; isl.style.borderRadius = `0 0 ${mix(13, 22, g)}px ${mix(13, 22, g)}px`;
    $("#isl > div").style.opacity = seg(t, 18.5, 18.75); $("#isl b span").textContent = done ? "Everything’s back" : docs ? "2 documents didn’t come back" : "4 tabs didn’t come back";
    $("#isl p").textContent = done ? "4 tabs and 2 documents reopened" : docs ? "Report.docx and save.rs were open before." : "Your browser reopened with 3 tabs. You had 7."; $(".acts").style.opacity = 1 - s * 3;
    [...spines.children].forEach((e, i) => {
      e.hidden = docs && i > 1; e.style.setProperty("--c", docs ? ["#4a86dc", "#a582ff"][i] : T[i][2]);
      e.classList.toggle("gone", docs ? t < [REPORT, CODE][i] : LOST.includes(i) && t < returns(LOST.indexOf(i)));
    });
    const press = (t > 20.36 && t < 20.48) || (t > CLICK2 - 0.04 && t < CLICK2 + 0.08); $(".acts u").style.filter = press ? "brightness(.75)" : ""; if (!done) button = at($(".acts u"));

    // The other two apps: open before the restart, gone after it, and back in front at the end
    [[".wd", REPORT], [".ed", CODE]].forEach(([q, at]) => {
      const e = $(q), k = first ? 1 : third ? ease(seg(t, at, at + 0.2)) : 0;
      e.hidden = first ? t >= 8.95 : k <= 0; e.classList.toggle("front", third); e.style.opacity = k; e.style.transform = `scale(${mix(0.985, 1, k)})`;
    });

    // The pointer moves the way a hand does: off quickly, slowing into the target, on a slight arc.
    const W = stage.clientWidth, H = stage.clientHeight; let p = [W * 0.6, H * 0.58];
    if (first) {
      const plus = (n) => [Math.min(W - 24, strip.getBoundingClientRect().left - stage.getBoundingClientRect().left + (phone ? 5 : 82) + n * full + 14), at(strip)[1]];
      const n = tabs.filter((e) => e.style.display !== "none").length, k1 = smooth(seg(t, 4.35, 5.1)), k2 = smooth(seg(t, 7.35, 7.95)), q = plus(Math.min(7, Math.max(1, n)));
      p = [mix(mix(p[0], q[0], k1), W * 0.55, k2), mix(mix(p[1], q[1], k1), H * 0.62, k2) + Math.sin(Math.PI * k1) * 16];
    } else if (third) {
      const k = smooth(seg(t, 18.95, 20.2)), k2 = smooth(seg(t, 23.1, 24.1)); p = [mix(mix(W * 0.66, button[0] + 14, k), W * 0.62, k2), mix(mix(H * 0.7, button[1] + 3, k), H * 0.66, k2) - Math.sin(Math.PI * k) * 22];
    }
    $("#cur").style.transform = `translate(${p[0]}px,${p[1]}px)`; show("#cur", first ? t < 9.08 : t > 11.6);
  }

  // Tint, grain, dust, scratches, exposure and the frame's slight weave in the projector gate
  function stock(t, clean) {
    const old = 1 - clean, f = Math.floor(t * 18), gone = clean >= 1;
    ["#tint", "#vig", "#grain", "#dust", "#scr", "#flick"].forEach((s) => show(s, !gone));
    document.querySelectorAll(".perf i").forEach((e) => e.style.setProperty("--roll", (Math.min(t, 22) * 150) % 64));
    const sc = $("#scene"); sc.style.filter = gone ? "" : `contrast(${mix(1, 1.12, old)}) brightness(${mix(1, 0.94, old)}) blur(${0.55 * old}px)`;
    sc.style.transform = gone ? "" : `translate(${((rnd(f + 3) - 0.5) * 0.9 + Math.sin(t * 2.1) * 0.5) * old}px,${(rnd(f + 5) - 0.5) * 1.3 * old}px)`;
    if (gone) return;
    $("#tint").style.background = t < 9.6 ? "#8f8067" : "#7a838c"; $("#tint").style.opacity = old; $("#vig").style.opacity = old;
    $("#grain").style.transform = `translate(${rnd(f) * 320 - 160}px,${rnd(f + 9) * 320 - 160}px)`; $("#grain").style.opacity = 0.3 * old;
    $("#flick").style.opacity = (0.05 + 0.045 * rnd(Math.floor(t * 9)) + 0.03 * Math.sin(t * 5.3)) * old;
    const d = Math.floor(t * 12); $("#dust").style.backgroundPosition = `0 ${Math.floor(rnd(d + 2) * 6) * 20}%`; $("#dust").style.transform = `scale(${rnd(d + 7) < 0.5 ? -1 : 1},${rnd(d + 11) < 0.5 ? -1 : 1})`; $("#dust").style.opacity = (rnd(d) < 0.45 ? 0.75 : 0.12) * old;
    const s = $("#scr"), g = Math.floor(t * 0.7); s.hidden = rnd(g + 1) < 0.4; s.style.left = rnd(g + 2) * 96 + 2 + Math.sin(t * 3) * 0.15 + "%"; s.style.opacity = (0.25 + 0.4 * rnd(f + 21)) * old;
  }

  // Playing
  let t = matchMedia("(prefers-reduced-motion: reduce)").matches ? END : 0, on = t < END, prev, sound = false, away = false;
  const btn = $("#play"), seek = $("#seek"), snd = $("#snd"), au = new Audio("assets/score.mp3"); au.preload = "metadata";
  const line = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const PLAY = '<svg width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3 1v14l12-7z"/></svg>', PAUSE = '<svg width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 1h4v14H2zM10 1h4v14h-4z"/></svg>', AGAIN = line + '<path d="M4 4v6h6"/><path d="M4.5 10a8.5 8.5 0 1 1-.6 5"/></svg>';
  function ui() {
    const over = !on && t >= END; btn.innerHTML = on ? PAUSE : over ? AGAIN : PLAY; btn.setAttribute("aria-label", on ? "Pause the film" : over ? "Play the film again" : "Play the film");
    snd.innerHTML = line + '<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/>' + (sound ? '<path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/></svg>Sound on' : '<path d="m17 9 5 6m0-6-5 6"/></svg>Sound off'); snd.setAttribute("aria-pressed", sound);
  }
  function sync() {
    if (!(sound && on && t < END)) { if (!au.paused) au.pause(); return; }
    if (Math.abs(au.currentTime - t) > 0.12 && au.seekable.length) au.currentTime = t;
    if (au.paused) au.play().catch(() => { sound = false; ui(); });
  }
  const play = (v) => { on = v; if (on && t >= END) t = 0; ui(); sync(); };
  const jump = (v) => { t = v; play(false); draw(t); };
  btn.onclick = () => play(!on);
  snd.onclick = () => { sound = !sound; if (sound && t >= END) { t = 0; on = true; } ui(); sync(); };
  seek.oninput = () => jump(+seek.value);
  addEventListener("resize", () => draw(t)); setInterval(sync, 200);
  // Scrolled away: the film waits, and goes on when it is back in view.
  new IntersectionObserver(([e]) => { if (!e.isIntersecting && on) { away = true; play(false); } else if (e.isIntersecting && away) { away = false; if (t < END) play(true); } }, { threshold: 0.15 }).observe(stage);
  // Played to the end: rest on the last picture for a moment, then move down to the page. Not if the
  // visitor has already scrolled, or does anything at all in that moment.
  function moveOn() {
    if (scrollY > 40) return;
    const doing = ["wheel", "touchstart", "pointerdown", "keydown"], stop = () => { clearTimeout(wait); doing.forEach((e) => removeEventListener(e, stop)); };
    const wait = setTimeout(() => { stop(); if (scrollY <= 40 && !on) $(".intro").scrollIntoView({ behavior: "smooth", block: "start" }); }, 900);
    doing.forEach((e) => addEventListener(e, stop, { passive: true }));
  }
  function loop(now) {
    const dt = Math.min(0.1, (now - (prev ?? now)) / 1000); prev = now;
    if (on) { t = Math.min(END, t + dt); draw(t); seek.value = t; seek.setAttribute("aria-valuetext", `${Math.round(t)} of ${END} seconds`); if (t >= END) { play(false); moveOn(); } }
    requestAnimationFrame(loop);
  }
  ui(); draw(t); seek.value = t; requestAnimationFrame(loop);
})();
