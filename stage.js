/* Idle Cultivation — AAA Phase 2: the animated ink combat stage (render-only).
   A shared high-DPI <canvas> drawn inside each combat portrait (Martial Trials, Tribulation, Nine Heavens,
   Secret Realms, Court Raids). It only READS the surfaces + engine events InkFX already receives (InkFX.tap),
   never touches game state, RNG or timing. Classic portrait cards (zero canvas cost) when Effects is
   Reduced/Off or the footer "Stage" toggle is Classic. Loads cleanly without a DOM (Node smoke tests). */
(function (root) {
  "use strict";
  var KEY = "idleCultivation.stage.v1";
  var doc = root && root.document ? root.document : null;
  var LS = null; try { LS = root && root.localStorage ? root.localStorage : null; } catch (e) { LS = null; }
  var PI = Math.PI, TAU = PI * 2;
  var mode = "animated";
  try { var sv = LS && LS.getItem(KEY); if (sv === "classic" || sv === "animated") mode = sv; } catch (e) {}
  function now() { return root && root.performance && root.performance.now ? root.performance.now() : Date.now(); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function ease(p) { return 1 - Math.pow(1 - clamp(p, 0, 1), 3); }
  function rnd(a, b) { return a + Math.random() * (b - a); } // visual-only randomness (game RNG is never used)
  function seeded(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  // element palettes: [core, glow, highlight]
  var EL = { metal: ["#cfb46a", "#9aa8b6", "#fff6d8"], fire: ["#d8431f", "#f4a640", "#ffe2a8"], water: ["#2e5b8a", "#3fae95", "#d8f4ff"], wood: ["#2f8a4a", "#8fd16a", "#e6ffd0"],
    earth: ["#9a6a2c", "#d9b46a", "#fff0c8"], cycle: ["#6b4a8a", "#c8a253", "#f4e6ff"], none: ["#6b5a44", "#c8a253", "#fff6dc"] };
  function elc(e) { return EL[e] || EL.none; }
  // realm-tinted aura: mortal grey → jade → azure → violet → gold → white-gold
  var AURA = ["#a39c8e", "#7fb7a0", "#56b3a8", "#5f9ad8", "#7d84e2", "#a07ade", "#cf7fc0", "#e08a8a", "#e8a85a", "#ecc65a", "#f3df8a", "#fff3c4"];
  function auraOf(f) { return AURA[clamp(Math.floor((f || 0) * (AURA.length - 1) + 0.0001), 0, AURA.length - 1)]; }
  var MOTE = { main: ["rgba(255,250,235,", 0.55], trib: ["rgba(170,200,255,", 0.75], nh: ["rgba(255,226,140,", 0.8], sr: ["rgba(190,230,170,", 0.6], raid: ["rgba(255,170,80,", 0.85] };
  var DARK = { trib: true, raid: true };

  function fxLevel() { var F = root && root.InkFX; try { return F && F.level ? F.level() : "full"; } catch (e) { return "full"; } }
  var canvasOk = null;
  function hasCanvas() { if (canvasOk === null) { try { var c = doc.createElement("canvas"); canvasOk = !!(c && c.getContext && c.getContext("2d")); } catch (e) { canvasOk = false; } } return canvasOk; }
  function on() { return !!doc && mode === "animated" && fxLevel() === "full" && hasCanvas(); }
  var lastOn = null;
  function applyClass() { if (!doc || !doc.documentElement) return; var o = on(); if (o !== lastOn) { lastOn = o; doc.documentElement.classList.toggle("stage-on", o); if (!o) stopLoop(); } }

  var ST = {}, SNAP = {}, WON = {}, raf = 0, lastTap = 0, lastFrame = 0;

  /* ---------- per-surface stage ---------- */
  function stageFor(s) {
    var st = ST[s.key];
    if (st && st.host === s.foe && st.cv.isConnected) return st;
    if (st && st.cv.parentNode) st.cv.parentNode.removeChild(st.cv);
    var cv = doc.createElement("canvas"); cv.className = "ink-stage"; cv.setAttribute("aria-hidden", "true");
    s.foe.appendChild(cv); s.foe.classList.add("has-stage");
    st = { key: s.key, host: s.foe, cv: cv, ctx: cv.getContext("2d"), w: 0, h: 0, dpr: 1, bg: null, bgKey: "", s: s, lastSeen: 0,
      E: { flash: -1e9, shake: -1e9, stag: -1e9, dis: -1e9, dead: false, hpR: 1, shR: 0 }, M: { pose: "idle", t0: 0, dur: 1, hit: -1e9, el: "metal", hpR: 1 },
      act: {}, fx: [], parts: [], motes: [], bolt: null, nextBolt: now() + 1500, flash: -1e9, flashC: "255,255,255", tele: null, lastAtk: 0, lastVfx: 0 };
    ST[s.key] = st; return st;
  }
  function layout(st) {
    var w = st.w, h = st.h, s = st.s, side = s.side === "R" ? 1 : 0;
    var er = Math.min(h * 0.33, w * 0.17);
    return { w: w, h: h, gy: h * (s.mode === "raid" ? 0.86 : 0.88), px: w * (0.25 + side * 0.08), ph: h * 0.5, ex: w * 0.72, ey: h * 0.47, er: er };
  }

  /* ---------- reacting to snapshots + engine events ---------- */
  function setPose(st, p, dur, t) { st.M.pose = p; st.M.t0 = t; st.M.dur = dur; }
  function addFx(st, o, t) { o.t0 = t + (o.delay || 0); st.fx.push(o); if (st.fx.length > 40) st.fx.shift(); }
  function spark(st, x, y, n, col, spd, life, kind) {
    for (var i = 0; i < n && st.parts.length < 280; i++) { var a = rnd(0, TAU), v = rnd(0.3, 1) * spd;
      st.parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - spd * 0.3, g: kind === "drop" ? spd * 1.6 : spd * 0.5, t0: now(), life: life * rnd(0.6, 1.1), r: kind === "drop" ? rnd(1.5, 4.5) : rnd(1, 2.6), col: col, kind: kind || "spark" }); }
  }
  function slash(st, el, big, t, delay) {
    var L = layout(st), C = elc(el);
    addFx(st, { k: "slash", dur: big ? 420 : 300, c: C, a0: rnd(-2.6, -1.9), sw: rnd(2.2, 2.8) * (Math.random() < 0.5 ? 1 : -1), big: big, delay: delay || 0 }, t);
    addFx(st, { k: "impact", dur: 380, c: C, x: L.ex + rnd(-0.3, 0.3) * L.er, y: L.ey + rnd(-0.3, 0.3) * L.er, r: L.er * (big ? 0.9 : 0.55), delay: (delay || 0) + 120 }, t);
  }
  function proj(st, x0, y0, el, t, delay, big) {
    var L = layout(st), C = elc(el);
    addFx(st, { k: "proj", dur: 300, c: C, x0: x0, y0: y0, x1: L.ex - L.er * 0.2, y1: L.ey, big: !!big, delay: delay || 0 }, t);
    addFx(st, { k: "impact", dur: 360, c: C, x: L.ex - L.er * 0.2, y: L.ey, r: L.er * (big ? 0.8 : 0.5), delay: (delay || 0) + 290 }, t);
  }
  function hitEnemy(st, t, k) { st.E.flash = t; if (k > 0.04) st.E.shake = t; }
  function castFx(st, e, t) {
    var s = st.s, L = layout(st), el = e.el || st.M.el || "metal", role = e.role || "burst", ally = e.kind === "ally";
    if (s.fast && t - st.lastVfx < 140 && !e.ult) return; st.lastVfx = t;
    if (e.ult) {
      setPose(st, "ult", 1100, t); st.flash = t; st.flashC = "255,236,170";
      addFx(st, { k: "sigil", dur: 1300, c: elc(el) }, t);
      slash(st, el, true, t, 420); slash(st, el, true, t, 600);
      return;
    }
    if (/heal/.test(role)) { addFx(st, { k: "lotus", dur: 1100, c: EL.wood }, t); return; }
    if (/def|guard|shield|ward/.test(role)) { setPose(st, "guard", 800, t); addFx(st, { k: "dome", dur: 950, c: el === "none" ? EL.water : elc(el) }, t); return; }
    if (/buff/.test(role)) { addFx(st, { k: "buff", dur: 850, c: elc(el) }, t); return; }
    if (/int|control|debuff|dot|break/.test(role)) {
      setPose(st, "cast", 420, t);
      proj(st, L.px + L.ph * 0.25, L.gy - L.ph * 0.62, el, t, 120, /break|int/.test(role));
      return;
    }
    setPose(st, "lunge", 380, t); st.lastAtk = t; slash(st, el, !!e.crit || /fin|burst/.test(role) && !s.fast, t, 110);
    if (e.crit) { st.flash = t + 120; st.flashC = "255,220,200"; }
  }
  function allyPos(st, i, n) {
    var L = layout(st);
    if (n <= 1) return { x: L.px - L.w * 0.12, gy: L.gy - L.h * 0.035, s: 0.8 };
    var row = i % 2, col = Math.floor(i / 2);
    return { x: L.px - L.w * (0.1 + col * 0.075) - row * L.w * 0.035, gy: L.gy - L.h * (row ? 0.07 : 0.015), s: row ? 0.66 : 0.74 };
  }
  function partyOf(s) { return (s.party || []).slice(0, 6); }
  function allyFx(st, e, t) {
    var P = partyOf(st.s), idx = 0;
    for (var i = 0; i < P.length; i++) if (P[i].n === e.n) { idx = i; break; }
    if (!P.length) return;
    var a = P[idx], ap = allyPos(st, idx, P.length), L = layout(st);
    st.act[a.n] = t;
    var role = String(a.role || e.r || "");
    if (/heal|medic|doctor|support/i.test(role)) addFx(st, { k: "lotus", dur: 1000, c: EL.wood, delay: 200 }, t);
    else if (/guard|tank|vanguard|shield/i.test(role)) addFx(st, { k: "dome", dur: 900, c: EL.earth, delay: 200 }, t);
    else proj(st, ap.x + L.ph * ap.s * 0.3, ap.gy - L.ph * ap.s * 0.6, a.el || "cycle", t, 260, true);
  }
  function dissolve(st, t, final) {
    var L = layout(st), E = st.E;
    var fast = st.s.fast;
    if (fast) { if (t - (st.lastPop || 0) < 260) return; st.lastPop = t; E.flash = t; } // farming: a quick ink burst, the medallion stays up
    else { E.dis = t; E.dead = !!final; }
    var n = fast ? 16 : 46;
    for (var i = 0; i < n && st.parts.length < 280; i++) {
      var a = rnd(0, TAU), rr = Math.sqrt(Math.random()) * L.er;
      st.parts.push({ x: L.ex + Math.cos(a) * rr, y: L.ey + Math.sin(a) * rr, vx: Math.cos(a) * rnd(20, 90) + 30, vy: Math.sin(a) * rnd(20, 70) - 50, g: 40, t0: t, life: rnd(700, 1200), r: rnd(1.8, 5), col: Math.random() < 0.75 ? "28,20,14" : "179,38,30", kind: "drop" });
    }
  }
  function react(st, s, prev, evs, t) {
    var E = st.E, M = st.M;
    if (s.tele && s.tele.dur > 0) st.tele = { left: s.tele.left, dur: s.tele.dur, unstop: !!s.tele.unstop, at: t, kind: s.teleKind || "", side: s.teleSide || "" }; 
    else if (st.tele) { var tk = st.tele; st.tele = null; if (tk.left - (t - tk.at) / 1000 < 0.35) addFx(st, { k: "shock", dur: 600, side: tk.side, wide: tk.kind === "nuke" }, t); }
    var casts = 0;
    for (var i = 0; i < evs.length; i++) {
      var e = evs[i];
      if (e.type === "cast") { casts++; castFx(st, e, t); }
      else if (e.type === "stagger") { E.stag = t; E.shake = t; var L1 = layout(st); spark(st, L1.ex, L1.ey, 18, "226,194,117", 160, 700); }
      else if (e.type === "react") { var L2 = layout(st); addFx(st, { k: "impact", dur: 520, c: EL.cycle, x: L2.ex, y: L2.ey, r: L2.er * 1.1 }, t); }
      else if (e.type === "int") { var L3 = layout(st); spark(st, L3.ex - L3.er * 0.6, L3.ey, e.perfect ? 22 : 12, e.perfect ? "255,226,140" : "230,230,240", 150, 600); }
      else if (e.type === "ally") allyFx(st, e, t);
    }
    if (prev) {
      var killed = s.kills > prev.kills;
      if (s.foeR < prev.foeR - 0.0005 && !killed) { hitEnemy(st, t, prev.foeR - s.foeR); if (!casts && t - st.lastAtk > 420 && M.pose === "idle") { setPose(st, "lunge", 340, t); st.lastAtk = t; slash(st, M.el, false, t, 100); } }
      if (killed || (s.dead && !prev.dead)) dissolve(st, t, !!s.dead);
      if (!s.dead && prev.dead) E.dead = false;
      if (s.meR < prev.meR - 0.002) { M.hit = t; if (M.pose === "idle" || t - M.t0 > M.dur) setPose(st, "hit", 320, t); if (prev.meR - s.meR > 0.08) { st.flash = t; st.flashC = "179,38,30"; } }
    }
    if (!prev && !s.dead) { E.dead = false; E.dis = -1e9; } // a new fight: the medallion returns
    if (s.dead && !E.dead && E.dis < 0) E.dead = true;
    E.hpR = s.foeR; E.shR = s.shield > 0 ? 1 : 0; M.hpR = s.meR;
  }

  /* ---------- backdrops (pre-rendered per mode/tier/size) ---------- */
  var grain = null;
  function grainPat(c) {
    if (!grain) { grain = doc.createElement("canvas"); grain.width = grain.height = 96; var g = grain.getContext("2d"), id = g.createImageData(96, 96), r = seeded(7);
      for (var i = 0; i < id.data.length; i += 4) { var v = 120 + r() * 120; id.data[i] = v; id.data[i + 1] = v * 0.94; id.data[i + 2] = v * 0.82; id.data[i + 3] = r() * 60; } g.putImageData(id, 0, 0); }
    return c.createPattern(grain, "repeat");
  }
  function ridge(c, r, w, h, base, amp, col, rough) {
    c.beginPath(); c.moveTo(0, h);
    var f1 = rnd2(r, 1.5, 3), f2 = rnd2(r, 4, 8), p1 = r() * TAU, p2 = r() * TAU;
    for (var x = 0; x <= w; x += Math.max(2, w / 160)) { var u = x / w; var y = base - amp * (0.55 * Math.sin(u * f1 * PI + p1) + 0.3 * Math.sin(u * f2 * PI + p2) + (rough || 0.15) * (r() - 0.5)); c.lineTo(x, y); }
    c.lineTo(w, h); c.closePath(); c.fillStyle = col; c.fill();
  }
  function rnd2(r, a, b) { return a + r() * (b - a); }
  function grad(c, h, stops) { var g = c.createLinearGradient(0, 0, 0, h); stops.forEach(function (s) { g.addColorStop(s[0], s[1]); }); return g; }
  function mist(c, w, h, y, a, col) { var g = c.createLinearGradient(0, y - h * 0.08, 0, y + h * 0.08); g.addColorStop(0, "rgba(" + col + ",0)"); g.addColorStop(0.5, "rgba(" + col + "," + a + ")"); g.addColorStop(1, "rgba(" + col + ",0)"); c.fillStyle = g; c.fillRect(0, y - h * 0.08, w, h * 0.16); }
  function cloud(c, x, y, s, col) { c.fillStyle = col; c.beginPath(); for (var i = 0; i < 5; i++) { c.moveTo(x + (i - 2) * s * 0.5 + s * 0.45, y - Math.sin(i / 4 * PI) * s * 0.25); c.arc(x + (i - 2) * s * 0.5, y - Math.sin(i / 4 * PI) * s * 0.25, s * 0.45, 0, TAU); } c.fill(); }
  function makeBg(md, tier, w, h, dpr) {
    var cv = doc.createElement("canvas"); cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.max(1, Math.round(h * dpr));
    var c = cv.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    var r = seeded(hash(md + ":" + tier)), i, x;
    if (md === "trib") {
      c.fillStyle = grad(c, h, [[0, "#141722"], [0.45, "#2c3142"], [1, "#171920"]]); c.fillRect(0, 0, w, h);
      for (i = 0; i < 9; i++) cloud(c, r() * w, h * (0.08 + r() * 0.25), h * (0.18 + r() * 0.18), "rgba(" + (40 + i * 4) + "," + (44 + i * 4) + "," + (62 + i * 5) + ",0.55)");
      var tg = c.createRadialGradient(w * 0.7, h * 0.2, 0, w * 0.7, h * 0.2, h * 0.7); tg.addColorStop(0, "rgba(140,110,230,0.28)"); tg.addColorStop(1, "rgba(140,110,230,0)"); c.fillStyle = tg; c.fillRect(0, 0, w, h);
      ridge(c, r, w, h, h * 0.66, h * 0.16, "#232634", 0.4); ridge(c, r, w, h, h * 0.78, h * 0.1, "#15161d", 0.5);
      mist(c, w, h, h * 0.74, 0.18, "150,160,200");
    } else if (md === "nh") {
      c.fillStyle = grad(c, h, [[0, "#fbf3d8"], [0.55, "#eedcab"], [1, "#d8bf86"]]); c.fillRect(0, 0, w, h);
      var hg = c.createRadialGradient(w * 0.72, h * 0.42, h * 0.1, w * 0.72, h * 0.42, h * 0.75); hg.addColorStop(0, "rgba(255,246,210,0.9)"); hg.addColorStop(1, "rgba(255,246,210,0)"); c.fillStyle = hg; c.fillRect(0, 0, w, h);
      [[0.04, 0.05, 0.5], [0.15, 0.035, 0.3], [0.48, 0.03, 0.18], [0.95, 0.05, 0.5]].forEach(function (p) {
        var px = w * p[0], pw = w * p[1]; c.fillStyle = "rgba(120,86,40," + p[2] + ")"; c.fillRect(px - pw / 2, h * 0.08, pw, h * 0.8);
        c.fillRect(px - pw * 0.8, h * 0.06, pw * 1.6, h * 0.035); c.fillStyle = "rgba(200,162,83," + p[2] + ")"; c.fillRect(px - pw * 0.8, h * 0.06, pw * 1.6, h * 0.008);
        for (var k = 1; k < 5; k++) { c.fillStyle = "rgba(255,240,200," + p[2] * 0.4 + ")"; c.fillRect(px - pw * 0.35, h * (0.1 + k * 0.15), pw * 0.08, h * 0.12); }
      });
      for (i = 0; i < 14; i++) cloud(c, (i / 13) * w * 1.1 - w * 0.05, h * (0.86 + r() * 0.08), h * (0.12 + r() * 0.08), "rgba(255,252,240,0.85)");
      c.strokeStyle = "rgba(200,162,83,0.35)"; c.lineWidth = 1; for (i = 0; i < 3; i++) { c.beginPath(); c.arc(w * 0.72, h * 0.42, h * (0.42 + i * 0.07), 0, TAU); c.stroke(); }
    } else if (md === "sr") {
      c.fillStyle = grad(c, h, [[0, "#d7dbc6"], [0.5, "#a9b29e"], [1, "#5c6352"]]); c.fillRect(0, 0, w, h);
      ridge(c, r, w, h, h * 0.55, h * 0.14, "rgba(110,122,104,0.55)"); mist(c, w, h, h * 0.58, 0.45, "230,236,220");
      c.fillStyle = "rgba(48,54,44,0.78)";
      for (i = 0; i < 6; i++) { x = w * (0.03 + i * 0.09 + r() * 0.03); var ch = h * (0.25 + r() * 0.35), cw = w * 0.028; c.fillRect(x, h * 0.86 - ch, cw, ch); c.beginPath(); c.moveTo(x - cw * 0.2, h * 0.86 - ch); c.lineTo(x + cw * 0.5, h * 0.86 - ch - cw * (0.5 + r())); c.lineTo(x + cw * 1.2, h * 0.86 - ch); c.fill(); }
      c.beginPath(); c.lineWidth = w * 0.02; c.strokeStyle = "rgba(48,54,44,0.6)"; c.arc(w * 0.2, h * 0.86, h * 0.3, PI, PI * 1.62); c.stroke();
      c.lineWidth = w * 0.008; c.strokeStyle = "rgba(38,40,32,0.75)"; c.beginPath(); c.moveTo(w * 0.97, h); c.quadraticCurveTo(w * 0.93, h * 0.5, w * 0.86, h * 0.3); c.moveTo(w * 0.94, h * 0.55); c.quadraticCurveTo(w * 0.99, h * 0.4, w * 1.02, h * 0.36); c.stroke();
      mist(c, w, h, h * 0.84, 0.35, "220,228,210");
    } else if (md === "raid") {
      c.fillStyle = grad(c, h, [[0, "#26100a"], [0.5, "#6a2812"], [1, "#b97a2e"]]); c.fillRect(0, 0, w, h);
      var sg = c.createRadialGradient(w * 0.72, h * 0.5, 0, w * 0.72, h * 0.5, h * 0.8); sg.addColorStop(0, "rgba(255,200,110,0.45)"); sg.addColorStop(1, "rgba(255,200,110,0)"); c.fillStyle = sg; c.fillRect(0, 0, w, h);
      // palace hall: roof with upturned eaves, red pillars, gold trim, steps
      c.fillStyle = "rgba(24,10,6,0.9)"; c.beginPath(); c.moveTo(-w * 0.02, h * 0.2); c.quadraticCurveTo(w * 0.1, h * 0.27, w * 0.2, h * 0.24); c.lineTo(w * 0.8, h * 0.24); c.quadraticCurveTo(w * 0.9, h * 0.27, w * 1.02, h * 0.2); c.lineTo(w * 1.02, h * 0.3); c.lineTo(-w * 0.02, h * 0.3); c.fill();
      c.fillStyle = "rgba(226,194,117,0.6)"; c.fillRect(0, h * 0.3, w, h * 0.012);
      for (i = 0; i < 8; i++) { x = w * (0.04 + i * 0.13); c.fillStyle = "rgba(122,24,16,0.85)"; c.fillRect(x, h * 0.31, w * 0.025, h * 0.5); c.fillStyle = "rgba(226,194,117,0.45)"; c.fillRect(x, h * 0.31, w * 0.025, h * 0.02); c.fillRect(x, h * 0.78, w * 0.025, h * 0.02); }
      for (i = 0; i < 4; i++) { c.fillStyle = "rgba(" + (60 + i * 18) + "," + (24 + i * 8) + ",12,0.9)"; c.fillRect(0, h * (0.8 + i * 0.05), w, h * 0.05); c.fillStyle = "rgba(226,194,117,0.25)"; c.fillRect(0, h * (0.8 + i * 0.05), w, 1); }
      for (i = 0; i < 4; i++) { x = w * (0.1 + i * 0.27); var lg = c.createRadialGradient(x, h * 0.4, 0, x, h * 0.4, h * 0.08); lg.addColorStop(0, "rgba(255,190,90,0.8)"); lg.addColorStop(1, "rgba(255,120,40,0)"); c.fillStyle = lg; c.fillRect(x - h * 0.08, h * 0.32, h * 0.16, h * 0.16); c.fillStyle = "rgba(200,40,24,0.9)"; c.beginPath(); c.ellipse(x, h * 0.4, h * 0.022, h * 0.03, 0, 0, TAU); c.fill(); }
    } else { // main: Martial Trials — ink hills and mist; tier shifts the season tint
      var tints = [["#f1e6c8", "#ddcba2"], ["#eee6cf", "#cfd2b4"], ["#f3e2c6", "#e0b98f"], ["#e9e5d8", "#c9cbc4"]], tt = tints[Math.floor(tier / 100) % tints.length];
      c.fillStyle = grad(c, h, [[0, tt[0]], [1, tt[1]]]); c.fillRect(0, 0, w, h);
      c.fillStyle = "rgba(179,38,30,0.32)"; c.beginPath(); c.arc(w * 0.16, h * 0.22, h * 0.085, 0, TAU); c.fill();
      ridge(c, r, w, h, h * 0.5, h * 0.18, "rgba(96,104,108,0.28)"); mist(c, w, h, h * 0.52, 0.5, "250,244,228");
      ridge(c, r, w, h, h * 0.62, h * 0.14, "rgba(70,72,70,0.42)"); mist(c, w, h, h * 0.66, 0.45, "250,244,228");
      ridge(c, r, w, h, h * 0.76, h * 0.08, "rgba(40,36,32,0.7)", 0.3);
      c.strokeStyle = "rgba(30,24,18,0.55)"; c.lineWidth = 1.2; for (i = 0; i < 5; i++) { x = w * (0.02 + r() * 0.3); var py = h * (0.72 + r() * 0.06); c.beginPath(); c.moveTo(x, py); c.lineTo(x, py - h * 0.08); c.stroke(); cloud(c, x, py - h * 0.085, h * 0.03, "rgba(30,40,30,0.55)"); }
    }
    // ground wash + paper grain + vignette
    var gg = c.createLinearGradient(0, h * 0.8, 0, h); gg.addColorStop(0, "rgba(0,0,0,0)"); gg.addColorStop(1, DARK[md] ? "rgba(0,0,0,0.45)" : "rgba(40,30,20,0.28)"); c.fillStyle = gg; c.fillRect(0, h * 0.8, w, h * 0.2);
    try { c.globalAlpha = DARK[md] ? 0.35 : 0.6; c.fillStyle = grainPat(c); c.fillRect(0, 0, w, h); c.globalAlpha = 1; } catch (e) { c.globalAlpha = 1; }
    var vg = c.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(15,10,6,0.45)"); c.fillStyle = vg; c.fillRect(0, 0, w, h);
    return cv;
  }

  /* ---------- actors ---------- */
  function figure(c, x, gy, H, o) {
    var t = o.t / 1000, br = Math.sin(t * 2.1 + (o.ph || 0)) * 0.012, dx = 0, lift = 0, lean = 0, a = 0.95, p = o.p, ink = o.ink || "rgba(22,15,10,0.94)";
    if (o.pose === "lunge") { var w1 = p < 0.3 ? p / 0.3 : 1, s1 = p < 0.3 ? 0 : ease((p - 0.3) / 0.35); a = p < 0.3 ? 0.95 - 3.1 * w1 : -2.15 + 2.9 * s1; dx = H * 0.26 * Math.sin(clamp(p, 0, 1) * PI); lean = 0.16 * Math.sin(p * PI); }
    else if (o.pose === "cast") { a = -0.5; dx = H * 0.05 * Math.sin(p * PI); lean = 0.06; }
    else if (o.pose === "guard") { a = -1.45; dx = -H * 0.02; }
    else if (o.pose === "hit") { dx = -H * 0.09 * (1 - p); lean = -0.14 * (1 - p); }
    else if (o.pose === "ult") { lift = H * 0.12 * Math.sin(clamp(p, 0, 1) * PI); a = -1.5; }
    var sx = x + dx, gyl = gy - lift, sY = gyl - H * 0.66 * (1 + br), hY = gyl - H * 0.8 * (1 + br), hipY = gyl - H * 0.4, ux = sx + lean * H * 0.5;
    // aura
    var ar = H * (0.55 + 0.04 * Math.sin(t * 3)) * (o.pose === "ult" ? 1.5 : 1), ag = c.createRadialGradient(ux, gyl - H * 0.45, H * 0.05, ux, gyl - H * 0.45, ar);
    ag.addColorStop(0, hexA(o.aura, (o.auraA || 0.3) * (o.pose === "ult" ? 2 : 1))); ag.addColorStop(1, hexA(o.aura, 0)); c.fillStyle = ag; c.fillRect(ux - ar, gyl - H * 0.45 - ar, ar * 2, ar * 2);
    // ground shadow
    c.fillStyle = "rgba(10,6,4,0.28)"; c.beginPath(); c.ellipse(sx, gy + 1, H * 0.22 * (1 - lift / H), H * 0.035, 0, 0, TAU); c.fill();
    var fl = Math.sin(t * 2.6 + (o.ph || 0)) * H * 0.03;
    c.lineJoin = "round"; c.lineCap = "round";
    // robe tail streamer (behind)
    c.strokeStyle = ink.replace(/[\d.]+\)$/, "0.55)"); c.lineWidth = H * 0.045; c.beginPath(); c.moveTo(sx - H * 0.06, hipY); c.bezierCurveTo(sx - H * 0.2, hipY + H * 0.1 + fl, sx - H * 0.28, gyl - H * 0.18 - fl, sx - H * 0.36 - fl, gyl - H * 0.1); c.stroke();
    // robe
    c.fillStyle = ink; c.beginPath(); c.moveTo(ux - H * 0.075, sY); c.quadraticCurveTo(sx - H * 0.12, hipY, sx - H * 0.19 - fl * 0.6, gyl);
    c.quadraticCurveTo(sx - H * 0.08, gyl - H * 0.04, sx, gyl - H * 0.01); c.quadraticCurveTo(sx + H * 0.08, gyl + H * 0.01, sx + H * 0.15, gyl);
    c.quadraticCurveTo(sx + H * 0.08, hipY, ux + H * 0.075, sY); c.closePath(); c.fill();
    c.strokeStyle = hexA(o.aura, 0.55); c.lineWidth = 1.2; c.stroke();
    // sash + ribbon
    c.strokeStyle = o.sash; c.lineWidth = H * 0.028; c.beginPath(); c.moveTo(ux - H * 0.075, hipY - H * 0.06); c.lineTo(sx + H * 0.085, hipY - H * 0.04); c.stroke();
    c.lineWidth = H * 0.014; c.beginPath(); c.moveTo(sx - H * 0.05, hipY - H * 0.05); c.quadraticCurveTo(sx - H * 0.16, hipY + H * 0.02 - fl, sx - H * 0.24 - fl, hipY + H * 0.08); c.stroke();
    // head, face, topknot, hair
    c.fillStyle = ink; c.beginPath(); c.arc(ux, hY, H * 0.068, 0, TAU); c.fill();
    c.fillStyle = "rgba(236,222,196,0.95)"; c.beginPath(); c.ellipse(ux + H * 0.018, hY + H * 0.008, H * 0.042, H * 0.05, 0, 0, TAU); c.fill();
    c.fillStyle = ink; c.beginPath(); c.arc(ux - H * 0.012, hY - H * 0.07, H * 0.03, 0, TAU); c.fill();
    c.strokeStyle = ink; c.lineWidth = H * 0.032; c.beginPath(); c.moveTo(ux - H * 0.05, hY - H * 0.02); c.bezierCurveTo(ux - H * 0.12, hY + H * 0.02 + fl, ux - H * 0.16, hY + H * 0.1, ux - H * 0.24 - fl, hY + H * 0.14); c.stroke();
    c.strokeStyle = o.sash; c.lineWidth = H * 0.01; c.beginPath(); c.moveTo(ux - H * 0.02, hY - H * 0.08); c.quadraticCurveTo(ux - H * 0.12, hY - H * 0.1 + fl, ux - H * 0.2, hY - H * 0.04 - fl); c.stroke();
    // arm + weapon
    var shx = ux + H * 0.03, shy = sY + H * 0.035, dxa = Math.cos(a), dya = Math.sin(a), hx = shx + dxa * H * 0.2, hy = shy + dya * H * 0.2 + H * 0.04;
    c.strokeStyle = ink; c.lineWidth = H * 0.042; c.beginPath(); c.moveTo(shx, shy); c.lineTo(hx, hy); c.stroke();
    if (o.weapon === "fan") {
      c.fillStyle = hexA(o.sashHex || "#c8a253", 0.85); c.beginPath(); c.moveTo(hx, hy); c.arc(hx, hy, H * 0.12, a - 0.7, a + 0.7); c.closePath(); c.fill(); c.strokeStyle = ink; c.lineWidth = 1; c.stroke();
    } else if (o.weapon === "staff") {
      c.strokeStyle = "#5a3a1e"; c.lineWidth = H * 0.018; c.beginPath(); c.moveTo(hx, hy - H * 0.32); c.lineTo(hx, gyl); c.stroke(); c.fillStyle = o.sash; c.beginPath(); c.arc(hx, hy - H * 0.34, H * 0.025, 0, TAU); c.fill();
    } else {
      var bl = H * (o.pose === "ult" ? 0.62 : 0.5), tx = hx + dxa * bl, ty = hy + dya * bl;
      if (o.glow) { c.save(); c.shadowColor = o.glow; c.shadowBlur = 14; }
      c.strokeStyle = "rgba(20,14,10,0.9)"; c.lineWidth = H * 0.026; c.beginPath(); c.moveTo(hx - dxa * H * 0.04, hy - dya * H * 0.04); c.lineTo(tx, ty); c.stroke();
      c.strokeStyle = "#e4e8ec"; c.lineWidth = H * 0.012; c.beginPath(); c.moveTo(hx + dxa * H * 0.03, hy + dya * H * 0.03); c.lineTo(tx, ty); c.stroke();
      if (o.glow) c.restore();
      c.strokeStyle = "#c8a253"; c.lineWidth = H * 0.02; c.beginPath(); c.moveTo(hx - dya * H * 0.035, hy + dxa * H * 0.035); c.lineTo(hx + dya * H * 0.035, hy - dxa * H * 0.035); c.stroke();
    }
    if (o.hit > 0) { c.fillStyle = "rgba(179,38,30," + 0.35 * o.hit + ")"; c.beginPath(); c.ellipse(ux, gyl - H * 0.4, H * 0.2, H * 0.45, 0, 0, TAU); c.fill(); }
    return { hx: ux, hy: hY };
  }
  function hexA(hex, a) { if (!hex || hex.charAt(0) !== "#") return "rgba(200,162,83," + a + ")"; var n = parseInt(hex.slice(1), 16); return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + clamp(a, 0, 1) + ")"; }
  function weaponFor(role) { role = String(role || ""); return /heal|medic|support|sage|strateg|fan/i.test(role) ? "fan" : /guard|tank|vanguard|staff|monk/i.test(role) ? "staff" : "sword"; }

  function drawEnemy(st, c, t, L) {
    var s = st.s, E = st.E, x = L.ex, y = L.ey + Math.sin(t / 700) * L.er * 0.045, r = L.er, alpha = 1;
    var ks = (t - E.shake) / 260; if (ks >= 0 && ks < 1) x += Math.sin(t * 0.9) * r * 0.07 * (1 - ks);
    var kg = (t - E.stag) / 650, tilt = 0; if (kg >= 0 && kg < 1) { x += Math.sin(t * 0.6) * r * 0.12 * (1 - kg); tilt = Math.sin(kg * PI * 3) * 0.08 * (1 - kg); }
    var kd = (t - E.dis) / 460; if (kd >= 0) alpha = kd < 1 ? 1 - kd : E.dead ? clamp((kd - 1) / 0.8, 0, 0.6) : clamp((kd - 1) / 0.8, 0, 1);
    else if (E.dead) alpha = 0.6;
    // shadow
    c.fillStyle = "rgba(10,6,4," + 0.3 * alpha + ")"; c.beginPath(); c.ellipse(x, L.gy, r * 0.8, r * 0.12, 0, 0, TAU); c.fill();
    c.save(); c.globalAlpha = alpha; c.translate(x, y); c.rotate(tilt);
    // boss aura / heavenly halo
    if (s.boss) {
      var pu = 0.5 + 0.5 * Math.sin(t / 260), bg = c.createRadialGradient(0, 0, r * 0.9, 0, 0, r * 1.7);
      bg.addColorStop(0, "rgba(200,40,24," + (0.45 + 0.25 * pu) + ")"); bg.addColorStop(1, "rgba(200,40,24,0)"); c.fillStyle = bg; c.beginPath(); c.arc(0, 0, r * 1.7, 0, TAU); c.fill();
      c.fillStyle = "rgba(120,10,6,0.55)"; c.beginPath();
      for (var i = 0; i < 16; i++) { var aa = i / 16 * TAU + t / 2200, rr = r * (1.22 + 0.14 * Math.sin(t / 180 + i * 1.7)); c.lineTo(Math.cos(aa) * rr, Math.sin(aa) * rr); c.lineTo(Math.cos(aa + TAU / 32) * r * 1.1, Math.sin(aa + TAU / 32) * r * 1.1); }
      c.closePath(); c.fill();
    }
    if (s.mode === "nh" || s.mode === "raid") { c.strokeStyle = "rgba(255,226,140,0.35)"; c.lineWidth = 1.2; for (var j = 0; j < 12; j++) { var a2 = j / 12 * TAU + t / 5000; c.beginPath(); c.moveTo(Math.cos(a2) * r * 1.2, Math.sin(a2) * r * 1.2); c.lineTo(Math.cos(a2) * r * 1.55, Math.sin(a2) * r * 1.55); c.stroke(); } }
    // ornate frame: lacquer disc, gold rings, rotating studs and four cloud knobs
    c.fillStyle = "#17110c"; c.beginPath(); c.arc(0, 0, r * 1.13, 0, TAU); c.fill();
    c.strokeStyle = "#c8a253"; c.lineWidth = 2.2; c.beginPath(); c.arc(0, 0, r * 1.11, 0, TAU); c.stroke();
    c.strokeStyle = "rgba(226,194,117,0.65)"; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, r * 1.03, 0, TAU); c.stroke();
    for (var k = 0; k < 8; k++) { var a3 = k / 8 * TAU + t / 9000; c.save(); c.translate(Math.cos(a3) * r * 1.07, Math.sin(a3) * r * 1.07); c.rotate(a3 + PI / 4); c.fillStyle = k % 2 ? "#e2c275" : "#b3261e"; c.fillRect(-2.6, -2.6, 5.2, 5.2); c.restore(); }
    for (var q = 0; q < 4; q++) { var a4 = q / 4 * TAU - PI / 2; c.fillStyle = "#c8a253"; c.beginPath(); c.arc(Math.cos(a4) * r * 1.16, Math.sin(a4) * r * 1.16, r * 0.075, 0, TAU); c.fill(); c.fillStyle = "#17110c"; c.beginPath(); c.arc(Math.cos(a4) * r * 1.16, Math.sin(a4) * r * 1.16, r * 0.035, 0, TAU); c.fill(); }
    // portrait (cropped past the baked caption), clipped to the medallion
    c.save(); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.clip();
    var img = st.img && st.img.isConnected ? st.img : (st.img = st.host.querySelector("img"));
    if (img && img.complete && img.naturalWidth > 0 && !st.host.classList.contains("no-art")) {
      var nw = img.naturalWidth, nh = img.naturalHeight, side = Math.min(nh * 0.82, nw), sx0 = (nw - side) / 2;
      try { c.drawImage(img, sx0, 0, side, side, -r, -r, r * 2, r * 2); } catch (e) {}
    } else {
      c.fillStyle = "#e6d6b2"; c.fillRect(-r, -r, r * 2, r * 2); c.fillStyle = "#1c140e"; c.font = "700 " + Math.round(r * 0.9) + "px 'Idle CJK', 'Noto Serif CJK SC', serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(s.boss ? "魁" : "妖", 0, 0);
    }
    var ig = c.createRadialGradient(0, 0, r * 0.55, 0, 0, r); ig.addColorStop(0, "rgba(0,0,0,0)"); ig.addColorStop(1, "rgba(20,10,4,0.55)"); c.fillStyle = ig; c.fillRect(-r, -r, r * 2, r * 2);
    if (st.tele) { c.fillStyle = "rgba(220,30,20," + (0.12 + 0.12 * Math.sin(t / 90)) + ")"; c.fillRect(-r, -r, r * 2, r * 2); }
    var kf = (t - E.flash) / 180; if (kf >= 0 && kf < 1) { c.fillStyle = "rgba(255,248,236," + 0.6 * (1 - kf) + ")"; c.fillRect(-r, -r, r * 2, r * 2); }
    c.restore();
    // HP ring (and a jade shield ring)
    c.lineCap = "round"; c.strokeStyle = "rgba(0,0,0,0.5)"; c.lineWidth = 4; c.beginPath(); c.arc(0, 0, r * 1.2, -PI / 2, TAU - PI / 2); c.stroke();
    if (E.hpR > 0) { c.strokeStyle = "#d33a2a"; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, r * 1.2, -PI / 2, -PI / 2 + TAU * clamp(E.hpR, 0, 1)); c.stroke(); }
    if (E.shR) { c.strokeStyle = "rgba(120,220,200,0.8)"; c.lineWidth = 2; c.setLineDash([4, 4]); c.beginPath(); c.arc(0, 0, r * 1.26, 0, TAU); c.stroke(); c.setLineDash([]); }
    c.restore();
    if (E.dead && (kd < 0 || kd >= 1)) { // slain: a vermilion 斬 seal stamped over the faded medallion
      var ka = kd < 0 ? 1 : clamp((kd - 1) / 0.5, 0, 1), sc = 1 + 1.4 * (1 - ease(ka)), sz = r * 0.9;
      c.save(); c.globalAlpha = ka; c.translate(x + r * 0.35, y + r * 0.3); c.rotate(-0.12); c.scale(sc, sc);
      c.fillStyle = "#b3261e"; c.fillRect(-sz / 2, -sz / 2, sz, sz); c.strokeStyle = "rgba(253,241,224,0.75)"; c.lineWidth = 2; c.strokeRect(-sz / 2 + 4, -sz / 2 + 4, sz - 8, sz - 8);
      c.fillStyle = "#fdf1e0"; c.font = "700 " + Math.round(sz * 0.62) + "px 'Idle CJK', 'Noto Serif CJK SC', serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("斬", 0, sz * 0.03);
      c.restore();
    }
  }

  function drawTele(st, c, t, L) {
    var T = st.tele; if (!T) return;
    var left = T.left - (t - T.at) / 1000, p = clamp(1 - left / T.dur, 0, 1), wide = T.kind === "nuke";
    var cx = L.px - (wide ? L.w * 0.06 : 0), rx = wide ? L.w * 0.27 : L.w * 0.16, ry = L.h * 0.095;
    if (T.side) { cx = T.side === "R" ? L.w * 0.36 : L.w * 0.2; rx = L.w * 0.11; }
    var pulse = left < 0.6 ? 0.5 + 0.5 * Math.sin(t / 30) : 0.5 + 0.5 * Math.sin(t / 140);
    var pg = c.createLinearGradient(0, L.gy, 0, L.gy - L.h * 0.6); pg.addColorStop(0, "rgba(220,30,20," + (0.18 + 0.22 * p) * (0.6 + 0.4 * pulse) + ")"); pg.addColorStop(1, "rgba(220,30,20,0)");
    c.fillStyle = pg; c.fillRect(cx - rx, L.gy - L.h * 0.6, rx * 2, L.h * 0.6);
    c.save(); c.translate(cx, L.gy - ry * 0.2);
    c.fillStyle = "rgba(200,30,20," + (0.12 + 0.12 * pulse) + ")"; c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, TAU); c.fill();
    var fg = c.createRadialGradient(0, 0, 0, 0, 0, rx * p); fg.addColorStop(0, "rgba(255,80,40,0.15)"); fg.addColorStop(1, "rgba(220,30,20," + (0.45 + 0.25 * pulse) + ")");
    c.fillStyle = fg; c.beginPath(); c.ellipse(0, 0, Math.max(1, rx * p), Math.max(1, ry * p), 0, 0, TAU); c.fill();
    c.strokeStyle = T.unstop ? "rgba(226,194,117,0.95)" : "rgba(240,60,40,0.95)"; c.lineWidth = 2; c.setLineDash(T.unstop ? [] : [7, 5]); c.lineDashOffset = -t / 40;
    c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, TAU); c.stroke(); c.setLineDash([]);
    if (T.unstop) { c.strokeStyle = "rgba(20,10,6,0.8)"; c.lineWidth = 1; c.beginPath(); c.ellipse(0, 0, rx * 1.06, ry * 1.06, 0, 0, TAU); c.stroke(); }
    c.fillStyle = "rgba(255,236,220," + (0.6 + 0.4 * pulse) + ")"; c.font = "700 " + Math.round(ry * 1.3) + "px 'Idle CJK', 'Noto Serif CJK SC', serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("危", 0, 0);
    c.restore();
  }

  function drawFx(st, c, t, L) {
    var keep = [];
    for (var i = 0; i < st.fx.length; i++) {
      var o = st.fx[i], p = (t - o.t0) / o.dur;
      if (p < 0) { keep.push(o); continue; } if (p >= 1) continue; keep.push(o);
      var C = o.c || EL.none;
      if (o.k === "slash") {
        var R = L.er * 1.3, cx = L.ex - L.er * 0.15, cy = L.ey, head = o.a0 + o.sw * ease(Math.min(1, p * 1.7)), tail = o.a0 + o.sw * ease(Math.max(0, p * 1.7 - 0.55)), wd = L.er * (o.big ? 0.32 : 0.22);
        c.save(); c.globalAlpha = 1 - p * p; c.shadowColor = C[1]; c.shadowBlur = o.big ? 18 : 10; c.beginPath();
        var N = 18, j, u, a;
        for (j = 0; j <= N; j++) { u = j / N; a = tail + (head - tail) * u; c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
        for (j = N; j >= 0; j--) { u = j / N; a = tail + (head - tail) * u; var rr = R - wd * Math.sin(u * PI) * (0.3 + 0.7 * u); c.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
        c.closePath(); var sg = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R); sg.addColorStop(0, C[0]); sg.addColorStop(1, C[1]); c.fillStyle = sg; c.fill();
        c.shadowBlur = 0; c.strokeStyle = C[2]; c.lineWidth = 1.4; c.beginPath(); for (j = 0; j <= N; j++) { a = tail + (head - tail) * j / N; c.lineTo(cx + Math.cos(a) * (R - 1), cy + Math.sin(a) * (R - 1)); } c.stroke();
        c.restore();
      } else if (o.k === "impact") {
        if (!o.sp) { o.sp = 1; spark(st, o.x, o.y, st.s.fast ? 5 : 12, hexRgb(C[1]), L.er * 1.6, 520); }
        c.save(); c.globalAlpha = 1 - p; c.strokeStyle = C[2]; c.lineWidth = 3 * (1 - p) + 0.5; c.beginPath(); c.arc(o.x, o.y, o.r * ease(p), 0, TAU); c.stroke();
        var ig = c.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r * 0.7); ig.addColorStop(0, hexA(C[2], 0.9 * (1 - p))); ig.addColorStop(1, hexA(C[1], 0)); c.fillStyle = ig; c.beginPath(); c.arc(o.x, o.y, o.r * 0.7, 0, TAU); c.fill();
        c.restore();
      } else if (o.k === "proj") {
        var e = ease(p), x = o.x0 + (o.x1 - o.x0) * e, y = o.y0 + (o.y1 - o.y0) * e - Math.sin(p * PI) * L.h * 0.08, rad = L.er * (o.big ? 0.16 : 0.11);
        c.save(); for (var k = 5; k >= 0; k--) { var pe = ease(Math.max(0, p - k * 0.035)), tx = o.x0 + (o.x1 - o.x0) * pe, ty = o.y0 + (o.y1 - o.y0) * pe - Math.sin(Math.max(0, p - k * 0.035) * PI) * L.h * 0.08; c.fillStyle = hexA(C[1], 0.12 * (6 - k)); c.beginPath(); c.arc(tx, ty, rad * (1 - k * 0.12), 0, TAU); c.fill(); }
        c.shadowColor = C[1]; c.shadowBlur = 14; c.fillStyle = C[2]; c.beginPath(); c.arc(x, y, rad * 0.6, 0, TAU); c.fill(); c.restore();
      } else if (o.k === "dome") {
        var H = L.ph, dr = H * 0.42 * ease(Math.min(1, p * 3)), al = p < 0.75 ? 1 : (1 - p) / 0.25;
        c.save(); c.globalAlpha = al; var dg = c.createRadialGradient(L.px, L.gy, dr * 0.3, L.px, L.gy, dr); dg.addColorStop(0, hexA(C[1], 0.05)); dg.addColorStop(1, hexA(C[1], 0.4));
        c.fillStyle = dg; c.beginPath(); c.ellipse(L.px, L.gy, dr, dr * 1.25, 0, PI, TAU); c.closePath(); c.fill();
        c.strokeStyle = hexA(C[2], 0.9); c.lineWidth = 1.6; c.setLineDash([6, 4]); c.lineDashOffset = t / 30; c.beginPath(); c.ellipse(L.px, L.gy, dr, dr * 1.25, 0, PI, TAU); c.stroke(); c.setLineDash([]);
        c.strokeStyle = hexA(C[1], 0.5); c.beginPath(); c.ellipse(L.px, L.gy, dr, dr * 0.18, 0, 0, TAU); c.stroke(); c.restore();
      } else if (o.k === "lotus") {
        var lr = L.ph * (0.18 + 0.2 * ease(p)), la = 1 - p;
        c.save(); c.translate(L.px, L.gy - L.ph * 0.05 - p * L.ph * 0.12); c.globalAlpha = la;
        for (var m = 0; m < 8; m++) { c.save(); c.rotate(m / 8 * TAU + p * 0.8); c.scale(1, 0.38); c.fillStyle = m % 2 ? "rgba(140,220,170,0.75)" : "rgba(240,200,215,0.75)"; c.beginPath(); c.ellipse(lr * 0.75, 0, lr * 0.34, lr * 0.14, 0, 0, TAU); c.fill(); c.restore(); }
        c.strokeStyle = "rgba(160,240,190,0.9)"; c.lineWidth = 1.5; c.beginPath(); c.ellipse(0, 0, lr, lr * 0.38, 0, 0, TAU); c.stroke(); c.restore();
        if (!o.sp) { o.sp = 1; for (var q = 0; q < 10; q++) st.parts.push({ x: L.px + rnd(-0.2, 0.2) * L.ph, y: L.gy - rnd(0, 0.3) * L.ph, vx: rnd(-8, 8), vy: -rnd(30, 70), g: 0, t0: t, life: rnd(700, 1100), r: rnd(1.5, 3), col: "160,240,190", kind: "spark" }); }
      } else if (o.k === "buff") {
        c.save(); c.globalAlpha = 1 - p; c.strokeStyle = hexA(C[1], 0.9); c.lineWidth = 2;
        for (var b = 0; b < 3; b++) { var by = L.gy - L.ph * (0.2 + ((p * 1.4 + b * 0.33) % 1) * 0.8); c.beginPath(); c.moveTo(L.px - L.ph * 0.14, by + L.ph * 0.06); c.lineTo(L.px, by); c.lineTo(L.px + L.ph * 0.14, by + L.ph * 0.06); c.stroke(); }
        var pg = c.createLinearGradient(0, L.gy, 0, L.gy - L.ph); pg.addColorStop(0, hexA(C[1], 0.35)); pg.addColorStop(1, hexA(C[1], 0)); c.fillStyle = pg; c.fillRect(L.px - L.ph * 0.2, L.gy - L.ph, L.ph * 0.4, L.ph); c.restore();
      } else if (o.k === "sigil") {
        var sr = L.ph * 0.7 * ease(Math.min(1, p * 2)), sa = p < 0.7 ? 1 : (1 - p) / 0.3, gl = "天地玄黃宇宙洪荒";
        c.save(); c.globalAlpha = sa * 0.9; c.translate(L.px, L.gy - L.ph * 0.5); c.rotate(t / 900);
        c.strokeStyle = "rgba(255,226,140,0.95)"; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, sr, 0, TAU); c.stroke(); c.lineWidth = 1; c.beginPath(); c.arc(0, 0, sr * 0.78, 0, TAU); c.stroke();
        c.fillStyle = "rgba(255,236,170,0.95)"; c.font = "700 " + Math.max(8, Math.round(sr * 0.16)) + "px 'Idle CJK', 'Noto Serif CJK SC', serif"; c.textAlign = "center"; c.textBaseline = "middle";
        for (var g2 = 0; g2 < 8; g2++) { c.save(); c.rotate(g2 / 8 * TAU); c.fillText(gl.charAt(g2), 0, -sr * 0.89); c.restore(); }
        c.restore();
      } else if (o.k === "shock") {
        var cxs = o.side ? (o.side === "R" ? L.w * 0.36 : L.w * 0.2) : L.px, srx = (o.wide ? L.w * 0.32 : L.w * 0.18) * ease(p);
        c.save(); c.globalAlpha = 1 - p; c.strokeStyle = "rgba(230,50,30,0.95)"; c.lineWidth = 4 * (1 - p) + 1; c.beginPath(); c.ellipse(cxs, L.gy, srx, srx * 0.22, 0, 0, TAU); c.stroke();
        c.fillStyle = "rgba(30,10,6," + 0.35 * (1 - p) + ")"; c.beginPath(); c.ellipse(cxs, L.gy, srx * 0.8, srx * 0.16, 0, 0, TAU); c.fill(); c.restore();
        if (!o.sp) { o.sp = 1; spark(st, cxs, L.gy, 16, "28,20,14", L.h * 0.5, 800, "drop"); st.flash = t; st.flashC = "179,38,30"; }
      }
    }
    st.fx = keep;
  }
  function hexRgb(hex) { var n = parseInt(String(hex).slice(1), 16); return (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255); }

  function drawParts(st, c, t, dt) {
    var keep = [];
    for (var i = 0; i < st.parts.length; i++) {
      var q = st.parts[i], k = (t - q.t0) / q.life; if (k >= 1) continue; keep.push(q);
      q.vy += q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt;
      c.fillStyle = "rgba(" + q.col + "," + (q.kind === "drop" ? 0.85 : 1) * (1 - k) + ")"; c.beginPath();
      if (q.kind === "drop") c.ellipse(q.x, q.y, q.r * (1 - k * 0.4), q.r * 0.75, Math.atan2(q.vy, q.vx), 0, TAU); else c.arc(q.x, q.y, q.r * (1 - k * 0.5), 0, TAU);
      c.fill();
    }
    st.parts = keep;
  }
  function drawAmbient(st, c, t, dt, L) {
    var md = st.s.mode, M = MOTE[md] || MOTE.main;
    if (st.motes.length === 0) for (var i = 0; i < 26; i++) st.motes.push({ x: Math.random() * L.w, y: Math.random() * L.h, vx: rnd(-6, 10), vy: md === "raid" ? -rnd(6, 18) : rnd(-6, 6), r: rnd(0.8, 2.4), ph: rnd(0, TAU) });
    for (var j = 0; j < st.motes.length; j++) {
      var m = st.motes[j]; m.x += (m.vx + Math.sin(t / 900 + m.ph) * 6) * dt; m.y += (m.vy + Math.cos(t / 1100 + m.ph) * 4) * dt;
      if (m.x < -5) m.x = L.w + 5; if (m.x > L.w + 5) m.x = -5; if (m.y < -5) m.y = L.h + 5; if (m.y > L.h + 5) m.y = -5;
      c.fillStyle = M[0] + (M[1] * (0.5 + 0.5 * Math.sin(t / 500 + m.ph))) + ")"; c.beginPath(); c.arc(m.x, m.y, m.r, 0, TAU); c.fill();
    }
    // drifting cloud-mist band
    var mx = ((t / 60) % (L.w * 2)) - L.w * 0.5, mg = c.createRadialGradient(mx, L.h * 0.8, 0, mx, L.h * 0.8, L.w * 0.35);
    mg.addColorStop(0, DARK[md] ? "rgba(120,110,140,0.16)" : "rgba(255,250,236,0.3)"); mg.addColorStop(1, "rgba(255,250,236,0)"); c.fillStyle = mg; c.fillRect(0, L.h * 0.55, L.w, L.h * 0.45);
    if (md === "trib") {
      if (t > st.nextBolt) { var pts = [], bx = rnd(0.3, 0.95) * L.w, by = 0; while (by < L.h * 0.62) { pts.push([bx, by]); bx += rnd(-0.04, 0.04) * L.w; by += rnd(0.05, 0.1) * L.h; } st.bolt = { pts: pts, t0: t }; st.nextBolt = t + rnd(2600, 5600); }
      var B = st.bolt; if (B && t - B.t0 < 260) {
        var k = (t - B.t0) / 260; c.fillStyle = "rgba(200,210,255," + 0.22 * (1 - k) + ")"; c.fillRect(0, 0, L.w, L.h);
        c.save(); c.shadowColor = "#b8c4ff"; c.shadowBlur = 16; c.strokeStyle = "rgba(240,244,255," + (1 - k) + ")"; c.lineWidth = 2.2; c.beginPath(); B.pts.forEach(function (p, n) { if (n) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }); c.stroke(); c.restore();
      }
    }
  }

  function draw(st, t, dt) {
    var cv = st.cv, cw = cv.clientWidth, ch = cv.clientHeight; if (!cw || !ch) return;
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    if (cw !== st.w || ch !== st.h || dpr !== st.dpr) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); st.w = cw; st.h = ch; st.dpr = dpr; st.bgKey = ""; st.motes = []; }
    var c = st.ctx, s = st.s, L = layout(st);
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.globalAlpha = 1;
    var bk = s.mode + "|" + (s.mode === "main" ? Math.floor((s.tier || 0) / 100) : (s.tier || 0)) + "|" + cw + "x" + ch + "|" + dpr;
    if (st.bgKey !== bk) { st.bg = makeBg(s.mode, s.mode === "main" ? Math.floor((s.tier || 0) / 100) * 100 : (s.tier || 0), cw, ch, dpr); st.bgKey = bk; }
    c.drawImage(st.bg, 0, 0, cw, ch);
    drawAmbient(st, c, t, dt, L);
    drawTele(st, c, t, L);
    // allies (behind) → player → enemy → effects
    var P = partyOf(s), au = auraOf(s.realmF), M = st.M;
    for (var i = P.length - 1; i >= 0; i--) {
      var a = P[i], ap = allyPos(st, i, P.length), ka = (t - (st.act[a.n] || -1e9)) / 650, step = ka >= 0 && ka < 1 ? Math.sin(ka * PI) : 0, C = elc(a.el || "cycle");
      if (a.down) { c.globalAlpha = 0.35; }
      figure(c, ap.x + step * L.w * 0.06, ap.gy, L.ph * ap.s, { t: t, ph: i * 1.3, pose: step > 0.2 ? "cast" : "idle", p: ka, aura: C[1], auraA: 0.18 + 0.4 * step, sash: C[1], sashHex: C[1], weapon: weaponFor(a.role), ink: "rgba(36,26,18,0.86)" });
      c.globalAlpha = 1;
      if (a.g) { c.fillStyle = "rgba(226,194,117," + (0.7 + 0.3 * step) + ")"; c.font = "700 " + Math.round(L.ph * ap.s * 0.12) + "px 'Idle CJK', 'Noto Serif CJK SC', serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(a.g).slice(0, 1), ap.x + step * L.w * 0.06, ap.gy - L.ph * ap.s * 1.0); }
    }
    var pp = (t - M.t0) / M.dur; if (pp >= 1 && M.pose !== "idle") { M.pose = "idle"; pp = 0; }
    var kh = (t - M.hit) / 300;
    figure(c, L.px, L.gy, L.ph, { t: t, pose: M.pose, p: pp, aura: au, auraA: 0.32, sash: "#b3261e", sashHex: "#c8a253", weapon: "sword", hit: kh >= 0 && kh < 1 ? 1 - kh : 0, glow: M.pose === "ult" || M.pose === "lunge" ? au : "" });
    drawEnemy(st, c, t, L);
    drawFx(st, c, t, L);
    drawParts(st, c, t, dt);
    var kf = (t - st.flash) / 220; if (kf >= 0 && kf < 1) { c.fillStyle = "rgba(" + st.flashC + "," + 0.28 * (1 - kf) + ")"; c.fillRect(0, 0, cw, ch); }
  }

  /* ---------- loop: only while a stage is on screen, visible and enabled ---------- */
  function loop() {
    raf = 0;
    if (!doc || doc.hidden || !on()) return;
    var t = now(); if (t - lastTap > 900) return;
    var dt = clamp((t - (lastFrame || t)) / 1000, 0, 0.05); lastFrame = t;
    var drew = false;
    for (var k in ST) { var st = ST[k]; if (st.s && st.s.shown && t - st.lastSeen < 500 && st.cv.isConnected) { try { draw(st, t, dt); } catch (e) {} drew = true; } }
    if (drew) raf = root.requestAnimationFrame(loop);
  }
  function startLoop() { if (!raf && doc && !doc.hidden && root.requestAnimationFrame) { lastFrame = 0; raf = root.requestAnimationFrame(loop); } }
  function stopLoop() { if (raf && root.cancelAnimationFrame) root.cancelAnimationFrame(raf); raf = 0; }

  /* ---------- cinematics (DOM overlay, never blocks input) ---------- */
  var cineEl = null, cineTimer = 0, lastCine = -1e9, cineWired = false;
  function reducedMotion() { try { return !!(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches) && fxLevel() !== "full"; } catch (e) { return false; } }
  function endCine() { if (cineTimer) clearTimeout(cineTimer); cineTimer = 0; if (cineEl && cineEl.parentNode) cineEl.parentNode.removeChild(cineEl); cineEl = null; }
  function cine(kind, glyph, title, sub) {
    if (!doc || !doc.body || fxLevel() !== "full" || reducedMotion() || doc.hidden) return false;
    var t = now(); if (cineEl || t - lastCine < 1200) return false; lastCine = t;
    if (!cineWired) { cineWired = true; doc.addEventListener("click", function () { if (cineEl) endCine(); }, true); doc.addEventListener("keydown", function (e) { if (cineEl && (e.key === "Escape" || e.key === "Esc")) endCine(); }, true); }
    var d = doc.createElement("div"); d.className = "ink-cine ink-cine-" + kind; d.setAttribute("aria-hidden", "true");
    d.innerHTML = "<div class='ic-wash'></div><div class='ic-wave'></div><div class='ic-wave ic-wave2'></div><div class='ic-seal'><span>" + esc(glyph) + "</span></div><div class='ic-title'>" + esc(title) + "</div>" + (sub ? "<div class='ic-sub'>" + esc(sub) + "</div>" : "") + "<div class='ic-skip'>click or Esc to skip</div>";
    doc.body.appendChild(d); cineEl = d; API.cines++;
    if (kind === "win" && root.InkAudio && root.InkAudio.play) root.InkAudio.play("win"); // the seal lands with its chime (gated: never doubles)
    cineTimer = setTimeout(endCine, kind === "break" ? 2400 : 1900);
    return true;
  }
  var gWho = null, gRealm = -1;

  /* ---------- public API ---------- */
  var API = { version: 2, cines: 0 };
  API.mode = function () { return mode; };
  API.setMode = function (m) { mode = m === "classic" ? "classic" : "animated"; try { if (LS) LS.setItem(KEY, mode); } catch (e) {} applyClass(); };
  API.active = function () { return on(); };
  API.refresh = function () { applyClass(); };
  API.running = function () { return !!raf; };
  API.counts = function () { var n = 0, f = 0, p = 0; for (var k in ST) { n++; f += ST[k].fx.length; p += ST[k].parts.length; } return { stages: n, fx: f, parts: p, raf: !!raf, on: on() }; };
  API.skip = endCine;
  API.cine = cine;
  /* the engine events + surfaces InkFX receives each frame (read-only) */
  API.tap = function (ev, surfaces) {
    if (!doc || !surfaces) return;
    applyClass();
    var en = on(), t = now(), any = false, byMode = {}, seen = {};
    lastTap = t;
    for (var i = 0; i < (ev || []).length; i++) { var e = ev[i]; (byMode[e.m] = byMode[e.m] || []).push(e); }
    for (var j = 0; j < surfaces.length; j++) {
      var s = surfaces[j]; if (!s || !s.key) continue;
      var prev = SNAP[s.key], same = !!(prev && prev.f === s.f);
      var cur = { f: s.f, foeR: typeof s.foeR === "number" ? s.foeR : 1, meR: typeof s.meR === "number" ? s.meR : 1, kills: s.kills || 0, dead: !!s.dead };
      if (same && cur.dead && !prev.dead && s.major && s.shown && !(s.winKey && WON[s.winKey])) { if (s.winKey) WON[s.winKey] = 1; cine("win", "勝", s.winTitle || "Victory", s.winSub || ""); } // once per boss/raid/lord clear per session
      SNAP[s.key] = cur;
      s.foeR = cur.foeR; s.meR = cur.meR;
      if (!en || !s.shown || !s.foe) continue;
      any = true; seen[s.key] = 1;
      var st = stageFor(s); st.s = s; st.lastSeen = t; if (s.el) st.M.el = s.el;
      react(st, s, same ? prev : null, byMode[s.mode] || [], t);
    }
    for (var k in ST) { var on1 = en && !!seen[k]; if (ST[k].host.classList.contains("has-stage") !== on1) ST[k].host.classList.toggle("has-stage", on1); } // no live fight → classic card, no stale frame
    if (any) startLoop();
  };
  /* realm breakthrough cinematic (baseline on first call and whenever the save object changes) */
  API.global = function (o) {
    if (!o) return;
    if (o.who !== gWho || gRealm < 0) { gWho = o.who; gRealm = o.realm; return; }
    if (o.realm > gRealm) cine("break", "破境", o.name || "Breakthrough", "Realm Breakthrough");
    gRealm = o.realm;
  };
  if (root && root.InkFX) root.InkFX.tap = API.tap;
  if (doc && doc.addEventListener) {
    doc.addEventListener("visibilitychange", function () { if (doc.hidden) stopLoop(); });
    try { if (doc.documentElement) applyClass(); } catch (e) {}
  }
  if (root) root.InkStage = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
