#!/usr/bin/env node
/* Secret Realms pacing sim. Usage: node tools/sr-pacing.js [ns|4031|10258] [runs per cell=30]
   ns    = a synthetic "just reached Nascent Soul" save matching the balance sim at ~27 min (stage 397, arts ~390,
           Heaven-grade gear, power log ≈ 63.8)
   4031 / 10258 = the real fixtures in test-fixtures/.
   For every open realm: win rate, run time (4 s of thinking per room decision) and spoils, at the recommended tier and a few
   tiers above it, for the default auto policy ("auto": Guard/Strike on cooldown, signature on its cue, auto room picks)
   and a competent manual player ("smart": timed Guard / Strike / signature). Then a first-clear walk-through and what
   ten clears give. */
"use strict";
var G = require("../game.js"), fs = require("fs"), path = require("path");
function nsSave() {
  var s = G.createState(), half = function () { return 0.5; };
  s.realm = 4; s.combat.maxStage = 397;
  s.stoneUpgrades.sword = 393; s.stoneUpgrades.skin = 391; s.stoneUpgrades.meridian = 393; s.stoneUpgrades.intent = 174; s.stoneUpgrades.fortune = 201;
  G.SLOTS.forEach(function (sl) { s.equipped[sl] = G.srMakeItem(s, 3, sl, null, 0, half); });
  return s;
}
function load(which) {
  if (which === "ns") return nsSave();
  return G.importSave(fs.readFileSync(path.join(__dirname, "..", "test-fixtures", "user-save-" + which + ".txt"), "utf8").trim());
}
var which = process.argv[2] || "ns", N = +process.argv[3] || 30;
var base = load(which); G.checkSrUnlock(base);
var js = G.serialize(base);
function fresh(seed) { var s = G.deserialize(js); s.sr.seed = seed; return s; }
console.log("save " + which + ": realm " + G.REALMS[base.realm].name + ", best stage " + base.combat.maxStage + ", power log10(ATK·HP) " + G.srPowerLog(base).toFixed(1));
G.SR_REALMS.forEach(function (R) {
  if (!G.srRealmOpen(base, R)) { console.log("  " + R.name + ": opens at " + G.REALMS[R.realm].name); return; }
  var at = Math.max(1, G.srAttuned(base, R));
  console.log("  " + R.name + " — recommended tier " + at);
  [0, 2, 4, 7].forEach(function (d) {
    var tier = at + d, line = "    tier " + tier + " (+" + d + ")";
    ["auto", "smart"].forEach(function (mode) {
      var w = 0, t = 0, sp = 0;
      for (var i = 0; i < N; i++) {
        var s = fresh(1000 + i * 7919); s.sr.best[R.id] = tier;
        var c = G.simulateSrRun(s, R.id, tier, { smart: mode === "smart", think: 4 });
        if (c.outcome === "clear") w++; t += c.time; sp += c.spoils;
      }
      line += "  " + mode + ": win " + Math.round(100 * w / N) + "%, " + (t / N / 60).toFixed(1) + " min, " + (sp / N).toFixed(0) + " spoils";
    });
    console.log(line);
  });
});
// first clear + ten clears at the recommended tier of the first realm (smart play, 4 s per decision)
var s = fresh(4242), R0 = G.SR_REALMS[0], tier0 = Math.max(1, G.srAttuned(s, R0)), q0 = G.getQiMultiplier(s), a0 = G.getPlayerStats(s).atk, p0 = G.srPowerLog(s);
var clears = 0, runs = 0, time = 0, first = null;
while (clears < 10 && runs < 40) {
  runs++;
  var c = G.simulateSrRun(s, R0.id, tier0, { smart: true, think: 4 });
  time += c.time;
  if (c.outcome === "clear") { clears++; if (!first) first = { runs: runs, time: time, c: c }; }
  G.srClaim(s);
}
if (first) console.log("first " + R0.name + " clear (tier " + tier0 + "): run " + first.runs + ", " + (first.time / 60).toFixed(1) + " min of delving; spoils " + first.c.qiPills + " qi pills, " + first.c.enhPills + " enhancement pills, " + first.c.scrolls + " scrolls, " +
  first.c.items.map(function (it) { return G.RARITIES[it.rarityIdx].name + " " + it.name; }).join(", "));
console.log("10 clears in " + runs + " runs (" + (time / 60).toFixed(0) + " min of delving, " + runs + " keys ≈ " + (runs * G.SR_KEY_SEC / 3600).toFixed(1) + " h of key regeneration): qi ×" + (G.getQiMultiplier(s) / q0).toFixed(2) +
  ", ATK ×" + (G.getPlayerStats(s).atk / a0).toFixed(2) + " (power log +" + (G.srPowerLog(s) - p0).toFixed(2) + "; capped stats only move in log space), scrolls " + s.sr.scrolls + ", mastery rank " + G.srMasteryRank(s, R0.id) + ", set pieces worn " + G.setMaxCount(s));
