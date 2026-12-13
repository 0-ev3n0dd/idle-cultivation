/* Idle Cultivation — InkFX (v9.5 visual polish): one render-only effects layer for every combat mode.
   - Procedural ink-brush SVG icons (element-coloured brush ring + the skill's glyph + a role motif) for every skill, ultimate,
     native technique, companion signature and status effect. Cached per key; no image assets.
   - Floating numbers by type (normal / crit / heal / shield / dodge / taken / element / label), big-number formatting through
     the game's formatter, merged per anchor + type inside a short window and capped per layer, so long idle sessions stay light.
   - Skill VFX families by element (metal slash, fire blossom, water ripple, wood vine, earth crack, void ensō) and by role
     (heal motes, guard arc, buff chevrons, interrupt cross, break shards, control spiral, ultimate ink wash + seal).
   - Hit flash, light shake + a short hit-stop on crits / heavy blows (setting), enemy dissolve, boss phase banner, telegraph ring.
   Driven by the engine's FX events (IdleGame.vfxOn / vfxDrain: casts, crits, reactions, staggers, interrupts, companion) plus
   per-frame HP / shield / phase diffs. It never writes game state; with the tab hidden or effects Off it does nothing.
   Settings (Full / Reduced / Off, shake on/off) live in localStorage, not in the save; prefers-reduced-motion defaults to Reduced. */
(function (root) {
  "use strict";
  var KEY = "idleCultivation.fx.v1";
  var EL_C = { metal: "#4f5963", wood: "#2f6b3a", water: "#2e5b8a", fire: "#b3261e", earth: "#8a5a2b", cycle: "#6b4a8a", all: "#6b4a8a", none: "#1c140e" };
  var EL_N = { metal: "Metal", wood: "Wood", water: "Water", fire: "Fire", earth: "Earth", cycle: "Cycle", all: "All elements" };
  var ROLE_N = { burst: "Burst", break: "Break", interrupt: "Interrupt", defense: "Defense", heal: "Heal", buff: "Buff", debuff: "Debuff", utility: "Utility", finisher: "Finisher", control: "Control", ally: "Companion", step: "Movement" };
  /* status effects: glyph, name, colour, good (you) / bad (hurts you) / foe (a debuff on the foe) */
  var STATUS = {
    guard: { g: "護", n: "Heavenly Guard — damage taken cut", c: "#8a6a1e", s: "good" }, bell: { g: "鐘", n: "Golden Bell — shield", c: "#8a6a1e", s: "good" },
    evade: { g: "雲", n: "Cloud-Step — blows evaded", c: "#2e5b8a", s: "good" }, drum: { g: "鼓", n: "War Drum — +40% damage", c: "#b3261e", s: "good" },
    void: { g: "虛", n: "Void Step — reflection / half damage", c: "#6b4a8a", s: "good" }, refuse: { g: "蓮", n: "Undying Lotus — a killing blow is refused", c: "#2f6b3a", s: "good" },
    steam: { g: "霧", n: "Steam — hits on you −30%", c: "#2e5b8a", s: "good" }, hot: { g: "春", n: "Healing over time", c: "#2f6b3a", s: "good" },
    free: { g: "免", n: "Next skill is free", c: "#8a6a1e", s: "good" }, chain: { g: "連", n: "Chain — next Burst is free", c: "#8a6a1e", s: "good" },
    temper: { g: "淬", n: "Temper — next Burst ×1.6", c: "#b3261e", s: "good" }, revive: { g: "生", n: "Revive ready", c: "#2f6b3a", s: "good" },
    curse: { g: "咒", n: "Curses", c: "#7a2e5c", s: "bad" }, burn: { g: "焚", n: "Burning", c: "#b3261e", s: "bad" }, silence: { g: "默", n: "Silenced", c: "#7a2e5c", s: "bad" },
    venom: { g: "毒", n: "Miasma / venom", c: "#4d6b2f", s: "bad" },
    stagger: { g: "崩", n: "Staggered — takes more damage", c: "#8a5a2b", s: "foe" }, stun: { g: "暈", n: "Stunned", c: "#8a5a2b", s: "foe" },
    frost: { g: "霜", n: "Frost — slowed, hits −20%", c: "#2e5b8a", s: "foe" }, root: { g: "縛", n: "Rooted", c: "#2f6b3a", s: "foe" },
    gaze: { g: "瞳", n: "Exposed — skills hit harder", c: "#6b4a8a", s: "foe" }, splinter: { g: "裂", n: "Splinter — +30% damage taken", c: "#4f5963", s: "foe" },
    wild: { g: "燎", n: "Wildfire — burns ×2", c: "#b3261e", s: "foe" }, mire: { g: "泥", n: "Mire", c: "#8a5a2b", s: "foe" }, melt: { g: "熔", n: "Meltdown — shields take ×3", c: "#b3261e", s: "foe" },
    dot: { g: "炎", n: "Burning (your damage over time)", c: "#b3261e", s: "foe" }, mark: { g: "印", n: "Marks", c: "#4f5963", s: "foe" },
    aura: { g: "氣", n: "Elemental aura on the foe", c: "#1c140e", s: "foe" },
    shield: { g: "盾", n: "Shield up", c: "#2e5b8a", s: "bad" }, mirror: { g: "鏡", n: "Mirror — reflects damage", c: "#7a2e5c", s: "bad" }, enrage: { g: "怒", n: "Enraged", c: "#b3261e", s: "bad" }
  };
  var S = { level: "full", shake: true, chosen: false };
  try { var sv = JSON.parse(localStorage.getItem(KEY) || "null"); if (sv && typeof sv === "object") { if (/^(full|reduced|off)$/.test(sv.level)) { S.level = sv.level; S.chosen = true; } if (typeof sv.shake === "boolean") S.shake = sv.shake; } } catch (e) { /* private mode */ }
  var reduceMq = null; try { reduceMq = root.matchMedia ? root.matchMedia("(prefers-reduced-motion: reduce)") : null; } catch (e) { reduceMq = null; }
  if (!S.chosen && reduceMq && reduceMq.matches) S.level = "reduced";
  function level() { return S.level; }
  function motionOk() { return S.level === "full" && !(reduceMq && reduceMq.matches && !S.chosen); }
  function applyClass() { var d = root.document && root.document.documentElement; if (!d) return; d.classList.remove("fx-full", "fx-reduced", "fx-off"); d.classList.add("fx-" + S.level); d.classList.toggle("fx-noshake", !S.shake || S.level !== "full"); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ level: S.level, shake: S.shake })); } catch (e) { /* ignore */ } }
  function setLevel(l) { if (!/^(full|reduced|off)$/.test(l)) return S.level; S.level = l; S.chosen = true; save(); applyClass(); if (l === "off") clearAll(); return l; }
  function setShake(on) { S.shake = !!on; save(); applyClass(); return S.shake; }

  // ------------------------------------------------------------------ icons
  function hash(s) { var h = 2166136261; s = String(s); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var x = seed || 1; return function () { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 10000) / 10000; }; }
  function f1(v) { return Math.round(v * 10) / 10; }
  /* an open brush ring: jittered radius, ~320°, drawn as a smooth cubic path */
  function ringPath(r, cx, cy, seed, open) {
    var R = rng(seed), n = 12, a0 = R() * Math.PI * 2, span = Math.PI * 2 * (open ? 0.9 : 1), pts = [];
    for (var i = 0; i <= n; i++) { var a = a0 + span * i / n, rr = r * (0.93 + R() * 0.12); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    var d = "M" + f1(pts[0][0]) + " " + f1(pts[0][1]);
    for (i = 1; i < pts.length; i++) { var p0 = pts[i - 1], p1 = pts[i], p_1 = pts[i - 2] || p0, p2 = pts[i + 1] || p1;
      d += " C" + f1(p0[0] + (p1[0] - p_1[0]) / 6) + " " + f1(p0[1] + (p1[1] - p_1[1]) / 6) + " " + f1(p1[0] - (p2[0] - p0[0]) / 6) + " " + f1(p1[1] - (p2[1] - p0[1]) / 6) + " " + f1(p1[0]) + " " + f1(p1[1]); }
    return d;
  }
  function squarePath(seed) { var R = rng(seed), j = function () { return f1((R() - 0.5) * 2.4); }; return "M" + (6 + j()) + " " + (7 + j()) + " Q20 " + (4 + j()) + " " + (34 + j()) + " " + (6 + j()) + " Q" + (36 + j()) + " 20 " + (34 + j()) + " " + (34 + j()) + " Q20 " + (36 + j()) + " " + (6 + j()) + " " + (33 + j()) + " Q" + (4 + j()) + " 20 " + (6 + j()) + " " + (7 + j()); }
  var MOTIF = { // small role badge paths in a 10×10 box (white on the element colour)
    burst: "M5 1 C6.5 4 8.5 5 7 8.5 C6 9.5 4 9.5 3 8.5 C1.8 7 3 5.5 5 1 Z", break: "M2 2 L5 5 L3 6 L8 9 M8 2 L6 4", interrupt: "M2 2 L8 8 M8 2 L2 8",
    defense: "M5 1 L9 2.5 C9 6 7.5 8 5 9.5 C2.5 8 1 6 1 2.5 Z", heal: "M5 1 C7 4 8.5 5.5 8.5 7 A3.5 3.5 0 0 1 1.5 7 C1.5 5.5 3 4 5 1 Z", buff: "M2 6 L5 3 L8 6 M2 9 L5 6 L8 9",
    debuff: "M2 2 L5 5 L8 2 M2 5 L5 8 L8 5", utility: "M5 2 A3 3 0 1 1 4.99 2 M5 5 L5 5.1", finisher: "M5 1 L6.2 3.8 L9 4 L6.8 6 L7.6 9 L5 7.4 L2.4 9 L3.2 6 L1 4 L3.8 3.8 Z",
    control: "M5 5 m-1 0 a1 1 0 1 1 2 0 a2 2 0 1 1 -4 0 a3 3 0 1 1 6 0", ally: "M5 1 L6 4 L9 4 L6.5 6 L7.5 9 L5 7 L2.5 9 L3.5 6 L1 4 L4 4 Z", step: "M1 5 L7 5 M5 2 L8 5 L5 8"
  };
  var FILLED = { burst: 1, defense: 1, heal: 1, finisher: 1, ally: 1 };
  var iconCache = {};
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  /* o: { id, g (glyph), el, role, ult, kind: "skill" | "status" | "ally", title, size } → an inline SVG string */
  function icon(o) {
    o = o || {};
    var kind = o.kind || "skill", el = EL_C[o.el] ? o.el : "none", key = kind + "|" + (o.id || o.g) + "|" + el + "|" + (o.role || "") + "|" + (o.ult ? 1 : 0) + "|" + (o.c || "") + "|" + (o.size || 0);
    var cached = iconCache[key]; if (cached) return o.title ? cached.replace("<svg ", "<svg aria-label=\"" + esc(o.title) + "\" ") : cached;
    var c = o.c || EL_C[el], seed = hash(o.id || o.g || "x"), sz = o.size || 30, g = esc(o.g || "武"), parts = [];
    parts.push("<svg class='ink-icon ink-" + kind + (o.ult ? " ink-ult" : "") + "' viewBox='0 0 40 40' width='" + sz + "' height='" + sz + "' role='img' focusable='false' xmlns='http://www.w3.org/2000/svg'>");
    if (kind === "status") {
      var sp = squarePath(seed);
      parts.push("<path d='" + sp + "' fill='" + c + "' fill-opacity='0.14' stroke='" + c + "' stroke-width='2.4' stroke-linejoin='round'/>");
      parts.push("<path d='" + sp + "' fill='none' stroke='" + c + "' stroke-width='0.8' stroke-opacity='0.5' transform='translate(0.8 0.6)'/>");
    } else {
      parts.push("<circle cx='20' cy='20' r='15.5' fill='" + (o.ult ? "#c9a24a" : c) + "' fill-opacity='" + (o.ult ? 0.28 : 0.13) + "'/>");
      parts.push("<path d='" + ringPath(16, 20, 20, seed, true) + "' fill='none' stroke='" + c + "' stroke-width='2.8' stroke-linecap='round'/>");
      parts.push("<path d='" + ringPath(16.8, 20, 20, seed ^ 0x9e37, true) + "' fill='none' stroke='" + c + "' stroke-width='0.9' stroke-opacity='0.45' stroke-linecap='round'/>");
      if (o.ult) parts.push("<path d='" + ringPath(19, 20, 20, seed ^ 0x51f1, false) + "' fill='none' stroke='#a07a1e' stroke-width='1.2' stroke-dasharray='2.2 1.6'/>");
      if (kind === "ally") parts.push("<path d='M9 31 Q20 36 31 31' fill='none' stroke='" + c + "' stroke-width='1.4' stroke-linecap='round'/>");
    }
    parts.push("<text x='20' y='21.5' text-anchor='middle' dominant-baseline='central' font-size='" + (g.length > 1 ? 13 : 18.5) + "' font-weight='700' fill='" + (kind === "status" ? c : "#1c140e") + "' font-family='\"Idle CJK\",\"Noto Serif CJK SC\",\"Noto Serif CJK\",\"Songti SC\",\"SimSun\",serif'>" + g + "</text>");
    var m = MOTIF[o.role];
    if (m && kind !== "status") parts.push("<g transform='translate(27 27)'><circle cx='5' cy='5' r='6' fill='" + c + "' stroke='#fbf5e6' stroke-width='1'/><g transform='translate(1 1) scale(0.8)'><path d='" + m + "' fill='" + (FILLED[o.role] ? "#fbf5e6" : "none") + "' stroke='#fbf5e6' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/></g></g>");
    parts.push("</svg>");
    var out = parts.join("");
    iconCache[key] = out;
    return o.title ? out.replace("<svg ", "<svg aria-label=\"" + esc(o.title) + "\" ") : out;
  }
  function statusIcon(k, extra) {
    var d = STATUS[k] || { g: "?", n: k, c: "#1c140e", s: "good" };
    return icon({ kind: "status", id: "st-" + k + (extra && extra.el ? "-" + extra.el : ""), g: extra && extra.g || d.g, c: extra && extra.el ? EL_C[extra.el] : d.c, size: extra && extra.size || 22 });
  }

  // ------------------------------------------------------------------ layers
  var doc = root.document, live = [], layers = [], MAX_NODES = 40, now = function () { return root.performance && performance.now ? performance.now() : Date.now(); };
  function layerOf(anchor) {
    if (!anchor) return null;
    var L = anchor.__fxLayer;
    if (L && L.parentNode === anchor) return L;
    anchor.classList.add("fx-anchor");
    L = doc.createElement("div"); L.className = "fx-layer"; L.setAttribute("aria-hidden", "true");
    anchor.appendChild(L); anchor.__fxLayer = L; L.__nums = {}; L.__n = 0; layers.push(L);
    return L;
  }
  function add(L, node, ms) {
    if (live.length >= MAX_NODES) { var old = live.shift(); if (old.n.parentNode) old.n.parentNode.removeChild(old.n); }
    L.appendChild(node); live.push({ n: node, until: now() + ms, L: L });
    return node;
  }
  function sweep() {
    var t = now(), keep = [];
    for (var i = 0; i < live.length; i++) { var x = live[i]; if (x.until <= t) { if (x.n.parentNode) x.n.parentNode.removeChild(x.n); } else keep.push(x); }
    live = keep;
  }
  function clearAll() {
    live.forEach(function (x) { if (x.n.parentNode) x.n.parentNode.removeChild(x.n); }); live = [];
    layers.forEach(function (L) { L.__nums = {}; if (L.__tele && L.__tele.parentNode) L.__tele.parentNode.removeChild(L.__tele); L.__tele = null; });
    TRACK = {};
  }
  // ------------------------------------------------------------------ numbers
  var OFFS = [0, -18, 16, -8, 24, 8, -24, 12];
  function number(anchor, v, type, o) {
    if (S.level === "off") return null;
    o = o || {};
    var L = layerOf(anchor); if (!L) return null;
    var fmt = API.fmt || function (x) { return String(Math.round(x)); };
    var win = S.level === "reduced" ? 900 : (o.merge || 350), key = type + "|" + (o.el || "") + "|" + (o.side || ""), t = now(), cur = L.__nums[key];
    if (typeof v === "number" && cur && t - cur.t0 < win && cur.node.parentNode) { // merge into the live number
      cur.v += v; cur.hits++; cur.node.querySelector("b").textContent = (type === "heal" ? "+" : type === "taken" ? "−" : "") + fmt(cur.v);
      if (cur.hits > 1 && !cur.x) { cur.x = doc.createElement("i"); cur.x.className = "fx-x"; cur.node.appendChild(cur.x); }
      if (cur.x) cur.x.textContent = "×" + cur.hits;
      cur.node.classList.remove("pop"); void cur.node.offsetWidth; cur.node.classList.add("pop");
      return cur.node;
    }
    var n = doc.createElement("div"), txt = typeof v === "number" ? (type === "heal" ? "+" : type === "taken" ? "−" : "") + fmt(v) : String(v);
    n.className = "fx-num t-" + type + (o.el ? " e-" + o.el : "") + (o.big ? " big" : "");
    if (o.el && EL_C[o.el]) n.style.setProperty("--c", EL_C[o.el]);
    var off = OFFS[(L.__n++) % OFFS.length];
    n.style.left = "calc(" + (o.x !== undefined ? o.x : 50) + "% + " + off + "px)"; n.style.top = (o.y !== undefined ? o.y : 38) + "%";
    n.innerHTML = (o.pre ? "<em>" + esc(o.pre) + "</em>" : "") + "<b>" + esc(txt) + "</b>";
    add(L, n, type === "crit" || o.big ? 1300 : 1000);
    L.__nums[key] = { node: n, v: typeof v === "number" ? v : 0, t0: t, hits: 1 };
    return n;
  }
  function label(anchor, text, cls, o) { return number(anchor, text, "label", Object.assign({ y: 20 }, o || {}, { pre: null })) && (function () { var L = layerOf(anchor), last = live[live.length - 1]; if (last && cls) last.n.classList.add(cls); return last && last.n; })(); }
  // ------------------------------------------------------------------ VFX
  function pl(d, extra) { return "<path pathLength='1' d='" + d + "' " + (extra || "") + "/>"; }
  var FAM = {
    metal: function () { return pl("M18 78 L82 22", "class='s1'") + pl("M26 86 L88 34", "class='s2'") + pl("M12 64 L70 14", "class='s3'"); },
    fire: function () { var s = ""; for (var i = 0; i < 6; i++) { var a = i / 6 * Math.PI * 2; s += "<circle class='b' cx='" + f1(50 + Math.cos(a) * 14) + "' cy='" + f1(50 + Math.sin(a) * 14) + "' r='" + (9 + (i % 3) * 3) + "' style='animation-delay:" + (i * 25) + "ms'/>"; } return s + "<circle class='core' cx='50' cy='50' r='12'/>"; },
    water: function () { return "<ellipse class='r r1' cx='50' cy='55' rx='14' ry='7'/><ellipse class='r r2' cx='50' cy='55' rx='14' ry='7'/><ellipse class='r r3' cx='50' cy='55' rx='14' ry='7'/>" + pl("M20 40 Q35 28 50 40 T80 40", "class='s1'"); },
    wood: function () { return pl("M20 85 C30 55 55 70 50 45 C45 25 70 20 78 12", "class='s1'") + "<ellipse class='lf' cx='38' cy='60' rx='7' ry='3.2' transform='rotate(-35 38 60)'/><ellipse class='lf' cx='58' cy='36' rx='7' ry='3.2' transform='rotate(25 58 36)' style='animation-delay:80ms'/><ellipse class='lf' cx='72' cy='18' rx='6' ry='2.8' transform='rotate(-20 72 18)' style='animation-delay:140ms'/>"; },
    earth: function () { return pl("M10 70 L28 62 L36 72 L52 58 L62 68 L76 54 L90 60", "class='s1'") + "<polygon class='rk' points='30,78 36,64 42,78'/><polygon class='rk' points='56,80 64,60 71,80' style='animation-delay:70ms'/><polygon class='rk' points='74,78 79,68 84,78' style='animation-delay:120ms'/>"; },
    none: function () { return pl("M72 30 A26 26 0 1 0 76 56", "class='s1 enso'"); },
    heal: function () { var s = ""; for (var i = 0; i < 5; i++) s += "<circle class='mote' cx='" + (26 + i * 12) + "' cy='70' r='3.2' style='animation-delay:" + (i * 70) + "ms'/>"; return s + pl("M50 38 L50 62 M38 50 L62 50", "class='s1 plus'"); },
    defense: function () { return pl("M22 70 A30 30 0 0 1 78 70", "class='s1 arc'") + pl("M28 74 A24 24 0 0 1 72 74", "class='s2 arc'"); },
    buff: function () { return pl("M32 58 L50 42 L68 58", "class='s1'") + pl("M32 72 L50 56 L68 72", "class='s2'"); },
    interrupt: function () { return pl("M26 26 L74 74", "class='s1 x'") + pl("M74 26 L26 74", "class='s2 x'"); },
    break: function () { return "<polygon class='sh' style='--dx:-6px;--dy:-22px' points='50,50 44,30 56,32'/><polygon class='sh' style='--dx:22px;--dy:-4px' points='50,50 70,44 68,58'/><polygon class='sh' style='--dx:-22px;--dy:10px' points='50,50 38,66 30,54'/><polygon class='sh' style='--dx:6px;--dy:22px' points='50,50 58,72 46,70'/>" + pl("M36 36 L64 64 M64 36 L36 64", "class='s1'"); },
    control: function () { return pl("M50 50 m-4 0 a4 4 0 1 1 8 0 a8 8 0 1 1 -16 0 a12 12 0 1 1 24 0 a16 16 0 1 1 -32 0", "class='s1'"); }
  };
  var SELF_ROLE = { heal: 1, defense: 1, buff: 1, utility: 1 };
  function vfx(anchor, fam, o) {
    if (S.level === "off" || !anchor) return null;
    o = o || {};
    var L = layerOf(anchor); if (!L) return null;
    var n = doc.createElement("div"), c = EL_C[o.el] || EL_C.none;
    if (S.level === "reduced") { n.className = "fx-vfx fx-soft"; n.style.setProperty("--c", c); return add(L, n, 450); }
    var f = FAM[fam] || FAM.none;
    n.className = "fx-vfx f-" + fam + (o.big ? " big" : ""); n.style.setProperty("--c", c);
    n.innerHTML = "<svg viewBox='0 0 100 100' preserveAspectRatio='xMidYMid meet'>" + f() + "</svg>";
    return add(L, n, 750);
  }
  function ultWash(anchor, g, el) {
    if (S.level === "off" || !anchor) return;
    var L = layerOf(anchor), n = doc.createElement("div");
    n.className = "fx-ult" + (S.level === "reduced" ? " fx-soft" : ""); n.style.setProperty("--c", EL_C[el] || EL_C.none);
    n.innerHTML = "<span class='fx-seal'>" + esc(g || "絕") + "</span>";
    add(L, n, 1200);
  }
  function retrigger(el, cls, ms) { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); clearTimeout(el["__t" + cls]); el["__t" + cls] = setTimeout(function () { el.classList.remove(cls); }, ms); }
  function flash(el, kind) { if (S.level === "off") return; retrigger(el, kind === "crit" ? "fx-flash-crit" : kind === "heal" ? "fx-flash-heal" : "fx-flash", 260); }
  function shake(el, lv) { if (S.level !== "full" || !S.shake || !motionOk()) return; retrigger(el, lv >= 2 ? "fx-shake2" : "fx-shake", lv >= 2 ? 360 : 220); }
  function hitstop(el) { if (S.level !== "full" || !motionOk()) return; retrigger(el, "fx-stop", 110); }
  function dissolve(el) { if (S.level === "off" || !el) return; retrigger(el, "fx-dissolve", 700); }
  function phase(anchor, text) {
    if (S.level === "off" || !anchor) return;
    var L = layerOf(anchor), n = doc.createElement("div"); n.className = "fx-phase"; n.innerHTML = "<span>" + esc(text) + "</span>";
    add(L, n, 1600);
  }
  function telegraph(anchor, T) { // a wind-up ring on the target (you): conic progress; double ring when unstoppable
    var L = anchor && layerOf(anchor); if (!L) return;
    if (!T || S.level === "off") { if (L.__tele) { L.__tele.parentNode && L.__tele.parentNode.removeChild(L.__tele); L.__tele = null; } return; }
    var n = L.__tele;
    if (!n || !n.parentNode) { n = doc.createElement("div"); n.className = "fx-tele"; n.innerHTML = "<i></i><span></span>"; L.appendChild(n); L.__tele = n; }
    var p = Math.max(0, Math.min(1, 1 - T.left / Math.max(T.dur || 1, T.left, 0.1)));
    n.style.setProperty("--p", (p * 360).toFixed(0) + "deg");
    n.classList.toggle("unstop", !!T.unstop); n.classList.toggle("soon", T.left < 0.6);
    var s = n.querySelector("span"), txt = (T.unstop ? "Guard! " : "") + T.left.toFixed(1) + "s"; if (s.textContent !== txt) s.textContent = txt;
  }

  // ------------------------------------------------------------------ per-frame driver
  var TRACK = {}, lastT = 0, EVQ = [];
  function isShown(el) { return !!(el && el.offsetParent !== null && el.getClientRects().length); }
  function buttonFor(host, id) { if (!host || !id) return null; return host.querySelector("button[data-cbq='" + id + "'], button[data-skill='" + id + "']"); }
  /* surfaces: [{ key, mode, f (identity), shown, foe: el, me: el, bar: host, foeHp, foeMax, shield, meHp, meMax, evade, phase, dead, kills, tele: {left, dur, unstop}, fast }] */
  function frame(surfaces, G) {
    var t = now(), dt = t - lastT; lastT = t;
    var hidden = doc.hidden;
    var ev = G && G.vfxDrain ? G.vfxDrain() : [];
    if (API.tap) { try { API.tap(ev, surfaces, G); } catch (e) {} } // AAA Phase 2: the canvas stage reads the same events (render-only)
    if (API.telTap) { try { API.telTap(ev, surfaces, G); } catch (e) {} } // AAA Phase 5: per-fight combat telemetry (render-only)
    if (API.audioTap) { try { API.audioTap(ev, surfaces, G); } catch (e) {} } // AAA Phase 4: the soundscape hears them too (render-only)
    if (hidden || S.level === "off") { if (live.length || Object.keys(TRACK).length) clearAll(); return; }
    sweep();
    var gap = dt > 1500; // after a stall (background catch-up) only re-baseline
    var byMode = {}; ev.forEach(function (e) { (byMode[e.m] = byMode[e.m] || []).push(e); });
    surfaces.forEach(function (s) {
      var P = TRACK[s.key], same = P && P.f === s.f;
      if (!s.shown) { if (P) { telegraph(P.me, null); delete TRACK[s.key]; } return; }
      var E = byMode[s.mode] || [];
      if (!same || gap) {
        if (P && P.me) telegraph(P.me, null);
        if (P && !same && P.foeHp > 0 && s.f && P.foe && s.dead === undefined) { /* a new fight: nothing to diff */ }
        TRACK[s.key] = { f: s.f, foe: s.foe, me: s.me, foeHp: s.foeHp, shield: s.shield, meHp: s.meHp, evade: s.evade, phase: s.phase, kills: s.kills, dead: s.dead };
        return;
      }
      var crit = false, el = null, big = false;
      E.forEach(function (e) {
        if (e.k === "cast") {
          if (e.crit) crit = true;
          if (e.dmg !== false && e.el && EL_C[e.el]) el = e.el;
          var btn = buttonFor(s.bar, e.id); if (btn) retrigger(btn, "fx-fired", 380);
          var self = SELF_ROLE[e.role] && !e.dmg;
          if (e.ult) { ultWash(s.foe, e.g || (G.RAID_SK && G.RAID_SK[e.id] ? G.RAID_SK[e.id].g : ""), e.el); hitstop(s.foe); shake(s.foe, 2); big = true; }
          else if (!s.fast || e.role !== "burst") vfx(self ? s.me : s.foe, self ? e.role : (e.role === "interrupt" || e.role === "break" || e.role === "control") && !e.el ? e.role : (EL_C[e.el] ? e.el : e.role in FAM ? e.role : "none"), { el: e.el });
          if (e.nat && !self) vfx(s.foe, EL_C[e.el] ? e.el : "none", { el: e.el });
        } else if (e.k === "crit") crit = true;
        else if (e.k === "react") label(s.foe, e.n + "!", "t-react", { el: (e.key || "").split("|")[1], y: 14 });
        else if (e.k === "stagger") { label(s.foe, "Staggered!", "t-stagger", { y: 10 }); shake(s.foe, 2); }
        else if (e.k === "int") label(s.foe, e.perfect ? "Perfect interrupt!" : "Interrupted!", "t-int", { y: 12 });
        else if (e.k === "ally") { label(s.me, (e.n || "Companion") + " — " + (e.sn || "signature"), "t-ally", { y: 8 }); vfx(s.me, e.r === "healer" ? "heal" : e.r === "vanguard" || e.r === "sage" ? "defense" : "buff", {}); }
      });
      // damage dealt (shield first, then HP)
      var dS = (P.shield || 0) - (s.shield || 0), dH = P.foeHp - s.foeHp;
      if (dS > 0 && isFinite(dS)) number(s.foe, dS, "shield", { pre: "◈ " });
      if (dH > 0 && isFinite(dH)) {
        var type = crit ? "crit" : el ? "el" : "normal";
        number(s.foe, dH, type, { el: type === "el" ? el : null, big: big || crit, pre: crit ? "暴 " : null, merge: s.fast ? 900 : 350 });
        flash(s.foe, crit ? "crit" : "hit");
        if (crit) { hitstop(s.foe); shake(s.foe, 1); }
      }
      // your HP: heals and blows
      if (s.meMax > 0) {
        var dM = s.meHp - P.meHp;
        if (dM > s.meMax * 0.004 && isFinite(dM)) { number(s.me, dM, "heal", { merge: 800, y: 30 }); }
        else if (-dM > s.meMax * 0.004 && isFinite(dM)) { number(s.me, -dM, "taken", { merge: 500, y: 30 }); if (-dM > s.meMax * 0.12) { flash(s.me, "hit"); shake(s.me, 1); } }
      }
      if (s.evade !== undefined && P.evade !== undefined && s.evade < P.evade) label(s.me, "Evaded", "t-dodge", { y: 26 });
      // death / phase
      var died = (s.kills !== undefined && P.kills !== undefined && s.kills > P.kills) || (s.dead && !P.dead);
      if (died) { if (s.fast) flash(s.foe, "hit"); else dissolve(s.foe); }
      if (s.phase !== undefined && P.phase !== undefined && s.phase > P.phase && !s.dead) { phase(s.foe, "Phase " + ["I", "II", "III", "IV", "V", "VI"][Math.min(5, s.phase - (s.phase0 || 0))]); shake(s.foe, 2); }
      telegraph(s.me, s.tele && !s.dead ? s.tele : null);
      if (s.foe) s.foe.classList.toggle("fx-winding", !!(s.tele && !s.dead && S.level !== "off"));
      TRACK[s.key] = { f: s.f, foe: s.foe, me: s.me, foeHp: s.foeHp, shield: s.shield, meHp: s.meHp, evade: s.evade, phase: s.phase, kills: s.kills, dead: s.dead };
    });
  }
  function counts() { return { live: live.length, layers: layers.length, cached: Object.keys(iconCache).length }; }
  if (doc && doc.addEventListener) doc.addEventListener("visibilitychange", function () { if (doc.hidden) clearAll(); });
  applyClass();
  var API = { icon: icon, statusIcon: statusIcon, STATUS: STATUS, EL_C: EL_C, EL_N: EL_N, ROLE_N: ROLE_N, number: number, label: label, vfx: vfx, ultWash: ultWash, flash: flash, shake: shake,
    hitstop: hitstop, dissolve: dissolve, phase: phase, telegraph: telegraph, frame: frame, clearAll: clearAll, level: level, setLevel: setLevel, setShake: setShake,
    shakeOn: function () { return S.shake; }, counts: counts, fmt: null, FAMILIES: Object.keys(FAM) };
  root.InkFX = API;
})(typeof window !== "undefined" ? window : this);
