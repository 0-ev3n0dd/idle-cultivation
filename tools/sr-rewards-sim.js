#!/usr/bin/env node
/* Secret Realm reward / treasure sim (v9.1 rework).
   Usage: node tools/sr-rewards-sim.js [24993|10258] [runs per tier=8] [old game.js for a before/after column]
   24993 uses test-fixtures/user-save-24993.txt when present, otherwise a SYNTHETIC stand-in built from the 10258 save
   with the 24993 save's key facts (realm 10, stage 19553 / best 24993, ladder 1198, SR best misty 561 / void 205,
   misty mastery 129, a legacy Void set Chaos/Primordial Lv 25032) and the Celestial Forge tuned so that misty's
   recommended tier lands near 561. The header says which one ran. */
"use strict";
var fs = require("fs"), path = require("path");
var which = process.argv[2] || "24993", N = +process.argv[3] || 8, oldPath = process.argv[4] || null;
var build = require("./sr-fixture.js").build;
function run(G, label) {
  var b = build(G, which), base = G.serialize(b.s), R = G.SR_BY_ID.misty;
  function st(seed) { var s = G.deserialize(base); G.checkSrUnlock(s); s.sr.seed = seed; s.perkToggles = s.perkToggles || {}; return s; }
  var s0 = st(1), rec = G.srRecommended(s0, R);
  console.log("\n### " + label + " — save " + which + (b.synthetic ? " (SYNTHETIC stand-in, forge " + b.forge + ")" : " (real fixture)") + ": stage " + s0.combat.maxStage + ", misty recommended " + rec + ", best " + JSON.stringify(s0.sr.best));
  var tiers = [1, 50, 100, 200, 251, 300, 400, rec - 60, rec - 30, rec - 15, rec - 8, rec - 4, rec, rec + 1].filter(function (t, i, a) { return t >= 1 && a.indexOf(t) === i; }).sort(function (x, y) { return x - y; });
  var rows = [], by = {};
  tiers.forEach(function (t) {
    var tt = 0, w = 0, q = 0, e = 0, sc = 0, m = 0, mat = 0, qv = 0, ev = 0, n = 0;
    for (var i = 0; i < N; i++) {
      var s = st(7 + i * 7919); s.sr.best.misty = Math.max(s.sr.best.misty || 0, t);
      var c = G.simulateSrRun(s, "misty", t, { smart: true, think: 1.5 }); if (!c) continue;
      n++; tt += c.time; if (c.outcome === "clear") w++; q += c.qiPills; e += c.enhPills; sc += c.scrolls; m += c.mastery; mat += c.mats.mistcap || 0;
      var pot = c.pot || 1; qv += c.qiPills * pot; ev += c.enhPills * pot;
    }
    var rel = G.srRel(s0, R, t), per = function (x) { return x / tt * 60; };
    var r = { t: t, rel: rel, time: tt / n, win: w + "/" + n, qi: q / n, enh: e / n, sc: sc / n, m: m / n, mat: mat / n, qiMin: per(q), enhMin: per(e), scMin: per(sc), mMin: per(m), matMin: per(mat), enhValMin: per(ev), enhVal: ev / n,
      chal: G.srChallenge ? G.srChallenge(rel) : 1, pot: G.srPotency ? G.srPotency(t) : 1 };
    rows.push(r); by[t] = r;
  });
  console.log("| tier | rel | verdict | run | wins | qi pills | enh pills | scrolls | mastery | mistcap | qi/min | enh/min | enh value/min (×potency) | scrolls/min | mastery/min |");
  console.log("|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  rows.forEach(function (r) {
    console.log("| " + r.t + " | " + r.rel.toFixed(1) + " | " + G.srVerdict(r.rel).name + " | " + r.time.toFixed(0) + "s | " + r.win + " | " + r.qi.toFixed(0) + " | " + r.enh.toFixed(0) + " | " + r.sc.toFixed(0) + " | " + r.m.toFixed(0) + " | " + r.mat.toFixed(0) +
      " | " + r.qiMin.toFixed(1) + " | " + r.enhMin.toFixed(1) + " | " + r.enhValMin.toFixed(1) + " | " + r.scMin.toFixed(1) + " | " + r.mMin.toFixed(1) + " |");
  });
  return { rows: rows, by: by, rec: rec, base: base, synthetic: b.synthetic };
}
var G = require("../game.js"), after = run(G, "AFTER (current game.js)"), before = null;
if (oldPath) { var G0 = require(path.resolve(oldPath)); before = run(G0, "BEFORE (" + oldPath + ")"); }
// 251 vs 561 per run (same state: tier 561 is the frontier, 251 trivial) — table rows if present, else simulate
function one(G, base, t) {
  var tot = { qi: 0, enh: 0, sc: 0, m: 0, mat: 0, time: 0, enhV: 0 }, n = 12;
  for (var i = 0; i < n; i++) { var s = G.deserialize(base); G.checkSrUnlock(s); s.sr.seed = 99 + i * 31; s.sr.best.misty = Math.max(s.sr.best.misty || 0, t); var c = G.simulateSrRun(s, "misty", t, { smart: true, think: 1.5 });
    tot.qi += c.qiPills; tot.enh += c.enhPills; tot.sc += c.scrolls; tot.m += c.mastery; tot.mat += c.mats.mistcap || 0; tot.time += c.time; tot.enhV += c.enhPills * (c.pot || 1); }
  Object.keys(tot).forEach(function (k) { tot[k] /= n; });
  return tot;
}
function cmp(G, res, label) {
  var hiT = Math.min(561, res.rec), a = one(G, res.base, 251), b = one(G, res.base, hiT), f = function (x) { return x.toFixed(0); };
  console.log("\n" + label + " per run: Tier 251 → qi " + f(a.qi) + ", enh " + f(a.enh) + " (value " + f(a.enhV) + "), scrolls " + f(a.sc) + ", mastery " + f(a.m) + ", mistcap " + f(a.mat) + ", " + f(a.time) + " s");
  console.log(label + " per run: Tier " + hiT + " → qi " + f(b.qi) + ", enh " + f(b.enh) + " (value " + f(b.enhV) + "), scrolls " + f(b.sc) + ", mastery " + f(b.m) + ", mistcap " + f(b.mat) + ", " + f(b.time) + " s");
  console.log(label + " ratio " + hiT + "/251 per run: qi ×" + (b.qi / a.qi).toFixed(2) + ", scrolls ×" + (b.sc / a.sc).toFixed(2) + ", enh value ×" + (b.enhV / a.enhV).toFixed(2) + " · per minute: qi ×" + ((b.qi / b.time) / (a.qi / a.time)).toFixed(2) + ", scrolls ×" + ((b.sc / b.time) / (a.sc / a.time)).toFixed(2));
}
cmp(G, after, "AFTER"); if (before) cmp(G0, before, "BEFORE");
// gear: a frontier realm treasure vs stage drops
(function () {
  var s = G.deserialize(after.base); G.checkSrUnlock(s);
  var ms = s.combat.maxStage, rng = function () { return 0.5; };
  console.log("\nGear (save " + which + ", best stage " + ms + "): equipped " + G.SLOTS.map(function (sl) { var it = s.equipped[sl]; return it ? sl + " " + G.RARITIES[it.rarityIdx].name + " Lv " + it.level + (it.tier ? " T" + it.tier + (it.tierEst ? "~" : "") : "") : sl + " -"; }).join(", "));
  [100, 251, 561, 1000].forEach(function (t) {
    ["weapon", "armor"].forEach(function (sl) {
      var it = G.srMakeItem(s, 6, sl, "misty", t, rng, "misty"), st = G.generateItem(s, ms, rng, true); st.slot = sl; st.rarityIdx = 4; st.rarity = "legendary";
      var p = G.RARITIES[4].mult * Math.pow(1.15, G.stageExp ? G.stageExp(ms - 1) : 0);
      var cmpS = G.itemScoreLog(it) - G.itemScoreLog(st), stages = 0;
      // how many stages until an Immortal stage drop out-scores this Chaos treasure (stats only, before effects)
      var lo = ms, hi = ms + 2e6; while (lo < hi) { var mid = Math.floor((lo + hi) / 2); var x = JSON.parse(JSON.stringify(st)); x.level = mid; if (G.itemScoreLog(x) > G.itemScoreLog(it)) hi = mid; else lo = mid + 1; }
      console.log("  Tier " + t + " Chaos " + sl + ": temper ×10^" + G.itemTemperLog(it).toFixed(2) + ", effect " + (G.itemFx(it) ? G.itemFx(it).text : "-") + " · score vs Immortal stage drop at " + ms + ": +" + cmpS.toFixed(2) + " log10 · an Immortal stage drop needs stage ≥ " + lo + " (+" + (lo - ms) + ") to out-score it on stats alone");
    });
  });
})();
// realm effects: per piece and full 3-piece set (resonance) with combat worth (ATK×HP) at tiers 100 / 251 / 561 / 1000
(function () {
  var s = G.createState(), half = function () { return 0.5; };
  console.log("\n| Realm | Tier | Per piece | Full 3-piece set | Set combat worth (ATK×HP) |\n|---|---:|---|---|---:|");
  G.SR_REALMS.forEach(function (R) {
    [100, 251, 561, 1000].forEach(function (t) {
      var eq = {}; G.SLOTS.forEach(function (sl) { eq[sl] = G.srMakeItem(s, 6, sl, R.id, t, half, R.id); });
      var tot = G.srFxTotals(eq), L = G.srFxLogs(tot);
      console.log("| " + R.id + " | " + t + " | " + G.itemFx(eq.armor).text + " | " + tot.fx[R.id].text + " | ×" + Math.pow(10, L.atk + L.hp).toFixed(2) + " |");
    });
  });
})();
