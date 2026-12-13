#!/usr/bin/env node
/* Court Raids v2 pacing sim: good vs poor loadout at equal power, downtime, skill share, clear times,
   pathway spread per boss, max level per build, Merit per minute and the Heavenly Mandate table.
   Usage: node tools/raid-sim.js [--quick] */
var G = require("../game.js");
var quick = process.argv.indexOf("--quick") >= 0;
function base(best) {
  var s = G.devNhState(G.createState(), 10001); s.nh.best = best || 10; G.updateDaoPower(s);
  G.raid2(s); return s;
}
var BUILDS = {
  poor: { loadout: G.RAID_START_KIT.slice(), ult: null, slots: 4 },
  mid: { loadout: ["slash", "thousand", "courtBreak", "needle", "guard", "pureHeart"], ult: null, slots: 6 },
  good: { loadout: ["slash", "thousand", "flameLotus", "courtBreak", "needle", "guard", "pureHeart", "gaze"], ult: "heavenSplit", slots: 8 },
  metal: { loadout: ["slash", "thousand", "sweep", "needle", "courtBreak", "guard", "springRain", "starPluck"], ult: "heavenSplit", slots: 8 }
};
function opts(s, b, extra) {
  var B = BUILDS[b], o = { loadout: B.loadout, ult: B.ult, slots: B.slots, anySkill: true, skillLv: 1 };
  o.rules = G.raidSuggest(s, B.loadout, B.ult, 30, 3); o.ruleCap = 30; o.condCap = 3;
  Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
function pad(x, n) { x = String(x); while (x.length < n) x = " " + x; return x; }
var s = base(10);
console.log("== Clear at power parity (atkLog = hpLog = foe log), level 5 ==");
console.log(pad("build", 7) + " " + G.RAIDS.map(function (R) { return pad(R.id, 22); }).join(""));
Object.keys(BUILDS).forEach(function (b) {
  var row = pad(b, 7) + " ";
  G.RAIDS.forEach(function (R) {
    var L = 5, e = G.raidFoeLog(L), ts = [], dt = [], sh = [], won = 0, n = R.paths.length;
    for (var p = 0; p < n; p++) { var x = G.simulateRaid(s, R.id, L, opts(s, b, { atkLog: e, hpLog: e, path: p })); if (x.won) won++; ts.push(x.won ? x.time : 999); dt.push(x.downtime); sh.push(x.skillShare); }
    var mx = Math.max.apply(null, ts), mn = Math.min.apply(null, ts);
    row += pad((won === n ? Math.round(mn) + "-" + Math.round(mx) + "s" : won + "/" + n + " won") + " dt" + Math.round(100 * dt[0]) + " sk" + Math.round(100 * sh[0]), 22);
  });
  console.log(row);
});
console.log("\n== Log advantage needed to clear (per build, erlang L5) ==");
Object.keys(BUILDS).forEach(function (b) {
  var e = G.raidFoeLog(5), need = null;
  for (var d = -1; d <= 3.001; d += 0.05) { var ok = G.RAIDS.every(function (R) { return G.simulateRaid(s, R.id, 5, opts(s, b, { atkLog: e + d, hpLog: e + d })).won; }); if (ok) { need = d; break; } }
  console.log(pad(b, 7) + "  all six bosses clear at Δlog ≥ " + (need === null ? ">3" : need.toFixed(2)));
});
console.log("\n== Real dev save (NH best 10, starter kit, default scroll) ==");
G.RAIDS.forEach(function (R) { var x = G.simulateRaid(s, R.id, 1); console.log(pad(R.id, 9), x.won ? "WON " + x.time.toFixed(1) + "s" : "lost " + Math.round(100 * x.progress) + "% (" + x.reason + ")", "downtime " + Math.round(100 * x.downtime) + "%"); });
if (!quick) {
  console.log("\n== Max level vs power (good build, erlang) ==");
  [0.5, 1, 2, 4, 8].forEach(function (lg) { console.log("  atkLog " + lg + ": poor L" + G.raidMaxLevel(s, "erlang", opts(s, "poor", { atkLog: lg, hpLog: lg })) + ", good L" + G.raidMaxLevel(s, "erlang", opts(s, "good", { atkLog: lg, hpLog: lg }))); });
}
console.log("\n== Rewards and Mandate ==");
[1, 10, 30, 60, 100, 200].forEach(function (L) { var pv = G.raidRewardPreview(s, "erlang", L); console.log("  L" + pad(L, 3) + ": merit " + G.formatNumber(pv.merit) + " (first ×3: " + G.formatNumber(pv.meritFirst || pv.merit * 3) + "), seals " + pv.seals); });
[6, 60, 180, 600, 1200].forEach(function (M) { var fx = G.raidMandateFx(s, M); console.log("  Mandate " + pad(M, 4) + ": " + "ATK·HP ×" + G.formatNumber(Math.pow(10, fx.log)) + ", " + ["qi", "stones", "essence", "srLoot", "merit"].map(function (k) { return k + " +" + Math.round(fx[k] * 100) + "%"; }).join(", ") + ", DP +" + Math.round(fx.dp)); });
console.log("\n== Pathway spread and Merit/min (good build, Δlog +0.3) ==");
G.RAIDS.forEach(function (R) {
  var L = 12, e = G.raidFoeLog(L) + 0.3, ts = [];
  for (var p = 0; p < R.paths.length; p++) { var x = G.simulateRaid(s, R.id, L, opts(s, "good", { atkLog: e, hpLog: e, path: p })); ts.push(x.won ? x.time : NaN); }
  var ok = ts.filter(function (t) { return t === t; }), mx = Math.max.apply(null, ok), mn = Math.min.apply(null, ok), pv = G.raidRewardPreview(s, R.id, L, 1, false);
  console.log("  " + pad(R.id, 9) + " " + ts.map(function (t) { return t === t ? t.toFixed(0) + "s" : "lost"; }).join(" / ") + (ok.length > 1 ? "  spread " + Math.round(100 * (mx - mn) / mx) + "%" : "") + "  repeat Merit/min " + G.formatNumber(pv.merit * 60 / (mn + 5)));
});
