#!/usr/bin/env node
/* v9 overhaul pacing sims. Usage:
     node tools/overhaul-pacing.js fresh [hours=6] [game.js path]   fresh save, simple bot: realms, stages, Secret Realms
     node tools/overhaul-pacing.js main [minutes=240]              10258 save pushing main stages (Heavenly Depth wall)
     node tools/overhaul-pacing.js trib                            tribulation frontier on the fixtures, then after growth
     node tools/overhaul-pacing.js sr                              Secret Realm suppression readout on the fixtures
     node tools/overhaul-pacing.js nh                              Nine Heavens: Dao Power & floors on the 10258 save
   The bot: 3 meditations / s, buys the cheapest qi technique / stone art, refines the next breakthrough pill as soon as
   it can, breaks through when ready, auto-push on, equips upgrades (handleDrop), spends a Secret Realm key at the
   recommended tier whenever one is banked (smart play, 4 s per decision) and claims the spoils. */
"use strict";
var path = require("path"), fs = require("fs");
var mode = process.argv[2] || "fresh";
var GP = process.argv[4] || path.join(__dirname, "..", "game.js");
var G = require(GP);
function seeded(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function fixture(w) { return G.importSave(fs.readFileSync(path.join(__dirname, "..", "test-fixtures", "user-save-" + w + ".txt"), "utf8").trim(), Date.now()); }
function hm(sec) { var m = Math.round(sec / 60); return Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0"); }
function f1(x) { return (Math.round(x * 10) / 10).toFixed(1); }

if (mode === "fresh") {
  var hours = +process.argv[3] || 6, s = G.createState(0), rng = seeded(11), t = 0, events = [], lastRealm = 0, srRuns = 0, srClears = 0, marks = [100, 500, 1000, 2000, 4001], mi = 0;
  var hasSr = typeof G.srRecommended === "function";
  for (; t < hours * 3600; t += 1) {
    for (var k = 0; k < 10; k++) G.tick(s, 0.1, rng);
    for (var c = 0; c < 3; c++) G.meditate(s);
    for (var b = 0; b < 20; b++) { var q = G.cheapest ? null : null; if (!buyCheapest()) break; }
    var r = G.nextReq(s);
    if (r && !s.alch.furnace && G.pillCount(s, r.id) < 1 && !G.refineBlock(s, r.id)) G.startRefine(s, r.id);
    if (G.canBreakthrough(s)) { G.breakthrough(s); }
    if (s.realm !== lastRealm) { events.push(hm(t) + " realm " + G.REALMS[s.realm].name + " (best stage " + s.combat.maxStage + ")"); lastRealm = s.realm; }
    while (mi < marks.length && s.combat.maxStage >= marks[mi]) { events.push(hm(t) + " stage " + marks[mi]); mi++; }
    if (G.srUnlocked(s) && G.checkSrUnlock) G.checkSrUnlock(s);
    if (s.sr && s.sr.unlocked && s.sr.keys > 0 && !s.sr.run && t % 60 === 0) {
      if (s.sr.claim) G.srClaim(s);
      var open = G.SR_REALMS.filter(function (R) { return G.srRealmOpen(s, R); }), R = open[open.length - 1];
      var tier = hasSr ? Math.max(1, G.srRecommended(s, R)) : Math.max(1, G.srAttuned(s, R));
      var res = G.simulateSrRun(s, R.id, tier, { smart: true, think: 4 });
      srRuns++; if (res && res.outcome === "clear") srClears++;
      if (srRuns <= 3 || srRuns % 10 === 0) events.push(hm(t) + " SR run #" + srRuns + " " + R.name + " T" + tier + " → " + (res && res.outcome) + (hasSr ? " (rel " + f1(G.srRel(s, R, tier)) + ")" : ""));
      G.srClaim(s);
    }
  }
  events.forEach(function (e) { console.log("  " + e); });
  console.log("after " + hours + " h: realm " + G.REALMS[s.realm].name + ", best stage " + s.combat.maxStage + ", ladder " + s.trib.ladder + ", SR runs " + srRuns + " (" + srClears + " clears)");
  function buyCheapest() {
    var best = null, bc = Infinity, cur = null;
    G.QI_UPGRADES.forEach(function (u) { var c = G.upgradeCost(u, s.qiUpgrades[u.id] || 0); if (c < bc && c <= s.qi) { bc = c; best = u; cur = "qi"; } });
    G.STONE_UPGRADES.forEach(function (u) { var c = G.upgradeCost(u, s.stoneUpgrades[u.id] || 0); if (c <= s.stones && (cur !== "stone" || c < bc)) { if (cur !== "stone" || c < bc) { best = u; bc = c; cur = "stone"; } } });
    if (!best) return false;
    return cur === "qi" ? G.buyUpgrade(s, best.id) : G.buyStoneUpgrade(s, best.id);
  }
}

if (mode === "main") {
  var mins = +process.argv[3] || 240, u = fixture(10258); u.combat.autoPush = true;
  var rngm = seeded(3), hit12 = null;
  console.log("10258 save — main stages with Heavenly Depth (auto-push on, gear auto-equips, forge via auto-buy)");
  for (var m = 0; m < mins; m++) {
    for (var i = 0; i < 600; i++) G.tick(u, 0.1, rngm);
    if (hit12 === null && u.combat.maxStage >= 12000) hit12 = m + 1;
    if ((m + 1) % 30 === 0 || m === 0) { var v = G.getMainView(u), p = G.getPowerProfile(u);
      console.log("  " + hm((m + 1) * 60) + "  best " + u.combat.maxStage + "  your ATK 10^" + f1(v.pAtkLog) + " vs foe HP 10^" + f1(v.eMaxLog) + "  (raw " + f1(p.raw.atk) + " + foundation " + f1(p.found.atk) + ", forge Lv " + G.forgeLevel(u) + ", weapon Lv " + u.equipped.weapon.level + ")"); }
  }
  console.log("  stage 12,000 (Dao Origin gate) reached after " + (hit12 === null ? "—" : hit12 + " min"));
  // total power moves the wall: add foundation from other modes (+2 orders ATK & HP, e.g. trees / forge / Qi Condensation)
  var w = fixture(10258); w.combat.autoPush = true; w.trib.levels.fist += 25; w.trib.levels.marrow += 25;
  for (var m2 = 0; m2 < mins; m2++) for (var i2 = 0; i2 < 600; i2++) G.tick(w, 0.1, rngm);
  console.log("  same run with +25 Fist and +25 Marrow tree levels (tribulation growth): best " + w.combat.maxStage + " after " + hm(mins * 60));
}

if (mode === "trib") {
  function wall(s0, from) {
    var js = G.serialize(s0), first = null, times = [];
    for (var n = from; n < 800; n += 2) {
      var s = G.deserialize(js, Date.now()); s.trib.selected = n; var f = G.simulateTribFight(s);
      if (!f.won && first === null) first = n;
      if (f.won) times.push(n + ":" + Math.round(f.t) + "s");
      if (first !== null && n - first > 8) break;
    }
    return { first: first, near: times.slice(-4).join(" ") };
  }
  ["4031", "10258"].forEach(function (w) {
    var s = fixture(w), st = G.getTribStats(s), W = wall(s, Math.max(0, s.trib.ladder - 40));
    console.log(w + " save: trib ATK " + st.atk.toExponential(2) + ", main-power factor 10^" + f1(Math.log10(st.stageFactor)) + " — first loss at trial " + (W.first + 1) + " (Tier " + (Math.floor(W.first / 8) + 1) + "); last wins " + W.near);
    // growth from other modes: +2,000 best stages & regeared, forge, Qi Condensation
    var g = fixture(w); g.combat.maxStage += 2000; G.SLOTS.forEach(function (sl) { if (g.equipped[sl]) g.equipped[sl].level += 2000; });
    if (G.forgeLevel) { g.power.forge = G.forgeMax(g); g.power.qiLog = 30; }
    var W2 = wall(g, W.first - 10), st2 = G.getTribStats(g);
    console.log("   after main growth (+2,000 stages & gear, forge full, 1e30 qi condensed): factor 10^" + f1(Math.log10(st2.stageFactor)) + ", first loss at trial " + (W2.first + 1) + " (Tier " + (Math.floor(W2.first / 8) + 1) + ")");
    var h = fixture(w); h.trib.levels.fist += 10; h.trib.levels.marrow += 10;
    var W3 = wall(h, W.first - 10);
    console.log("   after tribulation growth (+10 Fist, +10 Marrow): first loss at trial " + (W3.first + 1) + " (Tier " + (Math.floor(W3.first / 8) + 1) + ")");
  });
}

if (mode === "sr") {
  ["4031", "10258"].forEach(function (w) {
    var s = fixture(w); G.checkSrUnlock(s);
    console.log(w + " save (" + G.REALMS[s.realm].name + "): raw power 10^" + f1(G.srPowerLog(s)) + ", foundation 10^" + f1(G.getPowerProfile(s).found.atk + G.getPowerProfile(s).found.hp));
    G.SR_REALMS.forEach(function (R) {
      if (!G.srRealmOpen(s, R)) { console.log("  " + R.name + ": opens at " + G.REALMS[R.realm].name); return; }
      var rec = G.srRecommended(s, R), line = "  " + R.name + " — recommended tier " + rec + ":";
      [1, Math.max(1, Math.round(rec / 2)), rec, rec + 2, rec + 5].forEach(function (T) {
        var S = G.srSuppression(s, R, T), js = G.serialize(s), wins = 0, N = 6;
        for (var i = 0; i < N; i++) { var x = G.deserialize(js); x.sr.seed = 100 + i * 7919; x.sr.best[R.id] = Math.max(x.sr.best[R.id] || 0, T - 1); var c = G.simulateSrRun(x, R.id, T, { smart: true, think: 4 }); if (c.outcome === "clear") wins++; }
        line += "\n     T" + T + ": ceiling " + G.REALMS[S.ceilRealm].name + ", gap " + S.gap + ", " + Math.round(S.pass * 100) + "% gets through, rel " + f1(S.rel) + " (" + G.srVerdict(S.rel).name + "), clears " + wins + "/" + N;
      });
      console.log(line);
    });
  });
}

if (mode === "nh") {
  var raw = fs.readFileSync(path.join(__dirname, "..", "test-fixtures", "user-save-10258.txt"), "utf8");
  function play(pathId, sec) { var x = G.importSave(raw, Date.now()); G.checkNhUnlock(x); x.combat.autoPush = false; for (var t2 = 0; t2 < sec; t2++) { G.tick(x, 1); if (pathId && t2 % 10 === 0) while (G.buyDomainNode(x, pathId)) { } } return x; }
  var a = play("sword", 300), b = play(null, 300), n0 = G.getNhStats(G.importSave(raw, Date.now()));
  console.log("10258 save: DP " + f1(n0.dp) + ", Heavens power log " + n0.atkLog.toFixed(3) + (n0.foreign ? " (of which foundation from other modes " + n0.foreign.atk.toFixed(3) + ")" : ""));
  console.log("  5 min live: no Domain → floor " + b.nh.best + ", Sword Domain → floor " + a.nh.best);
  var c2 = play(null, 1); c2.trib.levels.fist += 30; c2.trib.levels.marrow += 30; var n2 = G.getNhStats(c2);
  console.log("  +30 Fist / +30 Marrow tree levels add " + (n2.atkLog - G.getNhStats(play(null, 1)).atkLog).toFixed(3) + " to the Heavens power log (3% of foundation)");
}
