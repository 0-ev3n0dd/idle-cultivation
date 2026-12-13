/* Idle Cultivation — AAA Phase 5: per-fight combat telemetry (pure, in memory, never saved).
   Fed by the engine's render-only telemetry callback (G.telOn), the InkFX event stream and the UI frame snapshot.
   summary() turns it into the Combat Breakdown: damage, duration, DPS, top skills by damage and casts, crits,
   blocked / healed / taken, element mix and companion / ally contribution. Loads cleanly in Node. */
(function (root) {
  "use strict";
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function create(meta) {
    return { meta: meta || {}, units: {}, hpBy: {}, frac: {}, casts: {}, crits: 0, els: {}, allyEv: {}, blocked: 0, healed: 0, taken: 0,
      dealt: 0, prev: null, time: 0, foeMax: 0, opener: null, frames: 0 };
  }
  /* engine callback: src = skill id | "basic" | "dot" | "ally:<name>" | "block"; unit = u | hp | frac | block */
  function hit(T, src, amt, unit) {
    amt = num(amt); if (!T || !(amt > 0)) return;
    if (unit === "block" || src === "block") { T.blocked += amt; return; }
    var b = unit === "hp" ? T.hpBy : unit === "frac" ? T.frac : T.units;
    b[src] = (b[src] || 0) + amt;
  }
  /* InkFX engine events for the fight on screen */
  function event(T, e) {
    if (!T || !e) return;
    if (e.type === "cast" || e.k === "cast") { if (e.id) T.casts[e.id] = (T.casts[e.id] || 0) + 1; if (e.crit) T.crits++; if (e.el && e.el !== "none") T.els[e.el] = (T.els[e.el] || 0) + 1; }
    else if (e.type === "crit" || e.k === "crit") T.crits++;
    else if (e.type === "ally" || e.k === "ally") { var n = e.n || "Companion"; T.allyEv[n] = (T.allyEv[n] || 0) + 1; }
  }
  /* UI frame snapshot: { foe, shield, foeMax, me, meMax, time } — HP diffs give exact damage dealt / healed / taken */
  function frame(T, s) {
    if (!T || !s) return;
    var foe = num(s.foe) + num(s.shield), me = num(s.me);
    if (s.foeMax > 0) T.foeMax = num(s.foeMax);
    if (s.time >= 0) T.time = Math.max(T.time, num(s.time));
    if (T.prev) {
      var d = T.prev.foe - foe; if (d > 0) T.dealt += d; // a phase that restores HP is not "negative damage"
      var m = me - T.prev.me; if (m > 0) T.healed += m; else if (m < 0) T.taken -= m;
    }
    T.prev = { foe: foe, me: me }; T.frames++;
  }
  function opener(T, name, frac) { if (T && frac > 0 && !T.opener) T.opener = { n: name || "Companion", frac: num(frac) }; }
  function sum(o) { var t = 0; for (var k in o) t += o[k]; return t; }
  /* the breakdown; names(id) → display name (optional) */
  function summary(T, names) {
    if (!T) return null;
    names = names || function (id) { return id; };
    var rows = {}, allies = {}, total, exact = sum(T.hpBy) > 0;
    function row(src) { return rows[src] || (rows[src] = { src: src, n: src === "basic" ? "Basic strikes" : src === "dot" ? "Damage over time" : src === "adds" ? "Splash on adds" : src === "skill" || src === "other" ? "Other" : names(src), dmg: 0, casts: T.casts[src] || 0 }); }
    function ally(n) { return allies[n] || (allies[n] = { n: n, dmg: 0, acts: T.allyEv[n] || 0 }); }
    if (exact) { // raids: HP landed per source
      for (var k in T.hpBy) { if (k.indexOf("ally:") === 0) ally(k.slice(5)).dmg += T.hpBy[k]; else row(k).dmg += T.hpBy[k]; }
      total = sum(T.hpBy);
    } else { // kernel modes: exact HP total from the frame diffs, split by strike units; companion chunks in HP
      total = T.dealt;
      var comp = 0;
      for (var f in T.frac) { var hp = T.frac[f] * T.foeMax; if (f.indexOf("ally:") === 0) { ally(f.slice(5)).dmg += hp; comp += hp; } }
      if (T.opener && T.foeMax > 0) { var ho = T.opener.frac * T.foeMax; ally(T.opener.n).dmg += ho; comp += ho; total += ho; }
      comp = Math.min(comp, total);
      var u = sum(T.units), rest = Math.max(0, total - comp);
      for (var id in T.units) row(id).dmg = u > 0 ? T.units[id] / u * rest : 0;
      if (!(u > 0) && rest > 0) row("other").dmg = rest;
    }
    for (var c in T.casts) if (!rows[c] && c !== "basic") row(c); // utility skills that dealt no damage still show their casts
    for (var a in T.allyEv) ally(a);
    var list = Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) { return b.dmg - a.dmg || b.casts - a.casts; });
    var al = Object.keys(allies).map(function (k) { return allies[k]; }).sort(function (a, b) { return b.dmg - a.dmg || b.acts - a.acts; });
    list.forEach(function (r) { r.pct = total > 0 ? r.dmg / total : 0; });
    al.forEach(function (r) { r.pct = total > 0 ? r.dmg / total : 0; });
    var dur = T.time > 0 ? T.time : 0;
    return { total: total, dur: dur, dps: dur > 0 ? total / dur : 0, crits: T.crits, casts: sum(T.casts), healed: T.healed, blocked: T.blocked, taken: T.taken,
      rows: list, allies: al, allyPct: al.reduce(function (t, r) { return t + r.pct; }, 0), els: T.els, exact: exact };
  }
  var API = { create: create, hit: hit, event: event, frame: frame, opener: opener, summary: summary };
  if (root) root.InkTel = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
