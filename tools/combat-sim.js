// Unified Combat balance harness (UNIFIED-COMBAT-PLAN.md U6): clear times per mode on fixed saves.
// `GAME_JS=/path/game.js node tools/combat-sim.js [out.json]` — run once on the pre-overhaul engine and once on the
// current one; `node tools/combat-sim.js --compare before.json after.json` prints the before/after table.
var path = require("path"), fs = require("fs");
var P = path.resolve(__dirname, ".."), G = require(process.env.GAME_JS || P + "/game.js");
function load(f) { return G.importSave(fs.readFileSync(P + "/test-fixtures/" + f, "utf8").trim()); }
function clone(s) { return G.deserialize(G.serialize(s), Date.now()); }
function seeded(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* Variants (current engine only): "save" = the migrated save as it is; "std" = the standard loadout (only the skills your
   progress grants, Lv 1 Jade, automatic loadouts / Scrolls everywhere); "good" = the same skills at Lv 40 Star rarity plus
   four drops (a strong build). The pre-overhaul engine has no Combat Book, so the variant is ignored there. */
var VARIANT = process.env.CB_VARIANT || "save";
function applyVariant(s, keepTrib) {
  if (!G.cbState || VARIANT === "save") return s;
  var cb = G.cbState(s), sk = G.cbSkills(s), keep = {};
  // the Tribulation techniques keep their converted levels (that is the save's Tribulation progress, not the build)
  if (keepTrib) Object.keys(G.CB_TRIB_BOOK).forEach(function (t) { var b = G.CB_TRIB_BOOK[t]; if (sk[b]) keep[b] = sk[b].lv; });
  Object.keys(sk).forEach(function (id) { delete sk[id]; });
  G.cbProgressSet(s).forEach(function (id) { sk[id] = { lv: keep[id] || 1, rar: 0, xp: 0, m: 0 }; });
  if (s.trib.unlocked && s.trib.ladder >= 7) sk.cycle = { lv: keep.cycle || 1, rar: 0, xp: 0, m: 0 };
  if (VARIANT === "good") {
    ["charge", "gaze", "starPluck", "echo"].forEach(function (id) { if (!sk[id] && (s.realm | 0) >= 3) sk[id] = { lv: 1, rar: 0, xp: 0, m: 0 }; });
    Object.keys(sk).forEach(function (id) { sk[id].lv = keep[id] || 40; sk[id].rar = 2; });
  }
  G.CB_MODES.forEach(function (m) { cb.loadouts[m] = null; cb.scrolls[m] = null; });
  cb.grants.h = 1e9; // no first-clear drops while simulating
  cb.rev++;
  return s;
}
function saves() {
  var out = { s10258: load("user-save-10258.txt"), s4031: load("user-save-4031.txt") };
  // a mid-game save: Qi Condensation, stage 160 (the Scroll just opened)
  var m = G.createState(); m.realm = 1; m.combat.maxStage = 160; m.combat.stage = 160; out.mid = clone(m);
  var T = {};
  Object.keys(out).forEach(function (k) { T[k] = applyVariant(clone(out[k]), true); out[k] = applyVariant(out[k]); });
  return { S: out, T: T };
}
/* Live stage farming: seconds per kill on stage S over T seconds (after a warm-up kill). */
function liveMain(s0, S, T) {
  var s = clone(s0), c = s.combat;
  c.maxStage = Math.max(c.maxStage, S); // (raised after loading: a reload would count the extra hundreds as first clears)
  var rng = function () { return 0.99999; }; // no gear drops (non-boss stages) so power stays fixed
  c.autoPush = false; if (G.setStage) G.setStage(s, S); else c.stage = S;
  var k0 = null, t0 = 0, t = 0, deaths = 0, rec = false, fts = [], lastK = c.kills, lastFt = 0;
  var DT = +process.env.CB_DT || 0.1; // CB_DT=0.02 removes the one-frame (float accumulation) kill lag of the 0.1 s tick
  for (; t < T + 60; t += DT) {
    lastFt = c.fightT;
    G.combatStep(s, DT, rng);
    if (c.kills > lastK) { if (k0 !== null) fts.push(lastFt + DT); lastK = c.kills; }
    if (c.recovering > 0 && !rec) deaths++;
    rec = c.recovering > 0;
    if (k0 === null && c.kills > 0 && t > 5) { k0 = c.kills; t0 = t; }
    if (k0 !== null && t - t0 >= T) break;
  }
  var kills = k0 === null ? 0 : c.kills - k0;
  var ft = fts.length ? fts.reduce(function (a, b) { return a + b; }, 0) / fts.length : Infinity;
  return { stage: S, kills: kills, secPerKill: kills ? (t - t0) / kills : Infinity, deaths: deaths, fight: ft };
}
var REF = process.env.CB_KEYS ? JSON.parse(fs.readFileSync(process.env.CB_KEYS, "utf8")) : null;
function refKeys(save, mode) { return REF ? REF.filter(function (r) { return r.save === save && r.mode === mode; }).map(function (r) { return +r.key.split(" ").pop().replace("t", ""); }) : null; }
function mainRows(name, s) {
  var rows = [], ef = G.findEfficientStage(s), max = s.combat.maxStage;
  var stages = [ef.stage];
  var fixed = refKeys(name, "main");
  // stages that take several strikes (where skills matter): scanned from the estimate, past the frontier if needed
  var s1 = clone(s); s1.combat.maxStage = max * 3; var s0 = s; s = s1;
  var e0 = null;
  if (fixed) stages = fixed;
  for (var S = ef.stage + 1; !fixed && S <= max * 3 && stages.length < 6; S++) {
    var e = G.mainStageEstimate(s, S);
    if (!e.win) break;
    if (!e.boss && e.hits >= 3 && (!e0 || e.hits >= e0.hits * 1.8)) { stages.push(S); e0 = e; }
  }
  stages.forEach(function (S) { var e = G.mainStageEstimate(s, S), l = liveMain(s0, S, 240); rows.push({ save: name, mode: "main", key: "stage " + S, est: e.cycle, estKill: e.kill, fight: l.fight, live: l.secPerKill, win: e.win, deaths: l.deaths }); });
  return rows;
}
function tribRows(name, s) {
  if (!s.trib.unlocked) return [];
  var rows = [], L = s.trib.ladder | 0, picked = 0, fixed = refKeys(name, "trib");
  if (fixed) { fixed.forEach(function (n) { var x = clone(s); x.trib.ladder = Math.max(x.trib.ladder, n); var f = G.simulateTribFight(x, n); rows.push({ save: name, mode: "trib", key: "trial " + n, won: !!f.won, time: +f.t.toFixed(2), hp: f.won ? 0 : +(f.bossHp / f.bossMax).toFixed(4) }); }); return rows; }
  // the trials where fights last: from the ladder upward until 3 long fights / losses
  for (var n = L; n < L + 400 && picked < 4; n++) {
    var x = clone(s); x.trib.ladder = Math.max(x.trib.ladder, n);
    var f = G.simulateTribFight(x, n);
    if (f.t >= 8 || !f.won) { rows.push({ save: name, mode: "trib", key: "trial " + n, won: !!f.won, time: +f.t.toFixed(2), hp: f.won ? 0 : +(f.bossHp / f.bossMax).toFixed(4) }); picked++; n += 2; }
  }
  return rows;
}
function nhRows(name, s0) {
  var s = clone(s0); G.checkNhUnlock(s); s.nh.unlocked = true;
  var rows = [];
  [1, 5, 10, 20, 30].forEach(function (F) { var r = G.simulateAscent(clone(s), F); rows.push({ save: name, mode: "nh", key: "floor " + F, won: !!r.won, time: +r.time.toFixed(2) }); });
  return rows;
}
function srRows(name, s0) {
  var rows = [];
  if ((s0.realm | 0) < 4) return rows;
  var s = clone(s0); G.checkSrUnlock(s);
  G.SR_REALMS.forEach(function (R) {
    // tiers where the realm pushes back: the first tier whose relative power drops to +1.0 / +0.5 / 0 (log10)
    var tiers = [];
    [1.0, 0.5, 0].forEach(function (target) { var lo = 1, hi = 5000; if (G.srRel(s, R, hi) > target) return; while (lo < hi) { var mid = (lo + hi) >> 1; if (G.srRel(s, R, mid) <= target) hi = mid; else lo = mid + 1; } if (tiers.indexOf(lo) < 0) tiers.push(lo); });
    tiers.forEach(function (tier) {
      var x = clone(s); x.sr.unlocked = true; x.sr.seed = 12345;
      var c = G.simulateSrRun(x, R.id, tier);
      rows.push({ save: name, mode: "sr", key: R.id + " t" + tier, won: !!c && c.outcome === "clear", time: c ? +c.time.toFixed(1) : null, outcome: c && c.outcome });
    });
  });
  return rows;
}
function run() {
  var SS = saves(), S = SS.S, rows = [];
  // Tribulation rows keep the converted technique levels (your Tribulation progress); the other modes use Lv 1
  var only = process.env.CB_ONLY; // e.g. CB_ONLY=main
  Object.keys(S).forEach(function (k) { rows = rows.concat(!only || only === "main" ? mainRows(k, S[k]) : [], !only || only === "trib" ? tribRows(k, SS.T[k]) : [], !only || only === "nh" ? nhRows(k, S[k]) : [], !only || only === "sr" ? srRows(k, S[k]) : []); });
  return rows;
}
if (require.main === module) {
  if (process.argv[2] === "--compare") {
    var A = JSON.parse(fs.readFileSync(process.argv[3], "utf8")), B = JSON.parse(fs.readFileSync(process.argv[4], "utf8"));
    var by = {}; B.forEach(function (r) { by[r.save + "|" + r.mode + "|" + r.key] = r; });
    A.forEach(function (a) {
      var b = by[a.save + "|" + a.mode + "|" + a.key]; if (!b) return;
      var ta = a.mode === "main" ? a.live : a.time, tb = b.mode === "main" ? b.live : b.time;
      console.log([a.save, a.mode, a.key, (ta || 0).toFixed(2), (tb || 0).toFixed(2), ta && tb ? ((tb / ta - 1) * 100).toFixed(1) + "%" : "-", a.won === undefined ? "" : a.won + "→" + b.won].join("\t"));
    });
  } else {
    var t0 = Date.now(), rows = run();
    if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(rows, null, 1));
    rows.forEach(function (r) { console.log(JSON.stringify(r)); });
    console.log("rows " + rows.length + " in " + (Date.now() - t0) + " ms");
  }
}
module.exports = { run: run, liveMain: liveMain };
