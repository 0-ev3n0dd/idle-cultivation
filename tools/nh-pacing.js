/* Nine Heavens pacing sim: starts from the user's real stage-10258 save (test-fixtures/user-save-10258.txt; pass
   "syn" as the 5th argument for the synthetic stage-10001 save built from the 4031 fixture), plays idle with
   auto-push, auto-climb, greedy Domain buying on one path ("none" = never buy), raid attempts when the forecast says
   they win (3 per simulated day) and the best relic equipped. Prints when each milestone first happens.
   node tools/nh-pacing.js [hours] [path|none] [autoPush 0/1] [raids 0/1] [real|syn] */
var G = require("../game.js"), synthetic = require("./synthetic-save.js"), fs = require("fs"), P = require("path");
var hours = +process.argv[2] || 24, path = process.argv[3] || "sword", push = process.argv[4] !== "0", doRaids = process.argv[5] !== "0", src = process.argv[6] || "real";
var t0 = Date.UTC(2026, 8, 26, 14, 0, 0);
var s = src === "syn" ? synthetic(G, 10001, { now: t0 }) : G.importSave(fs.readFileSync(P.join(__dirname, "..", "test-fixtures", "user-save-10258.txt"), "utf8"), t0);
s.combat.autoPush = push;
G.checkNhUnlock(s);
var seed = 7; function rng() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
var marks = {}, T = 0;
function mark(k, extra) { if (marks[k] === undefined) { marks[k] = T; console.log(pad(G.formatDuration(T)) + "  " + k + (extra ? "  " + extra : "")); } }
function pad(x) { return (x + "          ").slice(0, 10); }
console.log("start: stage " + s.combat.maxStage + ", DP " + s.nh.dp.toFixed(1) + ", path " + path + ", autoPush " + push);
for (T = 1; T <= hours * 3600; T++) {
  var now = t0 + T * 1000;
  G.tick(s, 1, rng);
  if (T % 10 === 0) {
    if (path !== "none") while (!G.domainNodeBlock(s, path)) G.buyDomainNode(s, path);
    if (path !== "none" && G.dualUnlocked(s)) { var p2 = path === "thunder" ? "sword" : "thunder"; if (s.nh.path2 !== p2) G.setDomainPath(s, p2, true); if (G.domainNodes(s, path) >= 10) while (!G.domainNodeBlock(s, p2)) G.buyDomainNode(s, p2); }
    if (G.raidsUnlocked(s) && !(s.nh.raid && !s.nh.raid.done) && G.raidAttemptsLeft(s, now) > 0 && doRaids && T % 300 === 0 && G.simulateRaid(s, G.todaysRaid(s, now).id).won) G.startRaid(s, now);
    if (s.nh.relics.length) { var best = s.nh.relics.slice().sort(function (a, b) { return b.affixes.length + b.grade - a.affixes.length - a.grade; })[0]; G.equipRelic(s, best.id); }
  }
  var h = G.heavensCleared(s);
  for (var k = 1; k <= h; k++) mark("Heaven " + G.heavenNumeral(k) + " conquered", "DP " + s.nh.dp.toFixed(1) + ", C " + Math.round(G.getComprehension(s)) + ", Merit " + G.formatNumber(s.nh.merit) + ", stage " + s.combat.maxStage);
  if (path !== "none" && G.domainNodes(s, path) >= 1) mark("first Domain node (" + path + ")");
  if (path !== "none" && G.domainNodes(s, path) >= 5) mark("5 Domain nodes");
  if (G.capstonesOwned(s) >= 1) mark("first Domain capstone (" + path + ")");
  if (s.nh.stats.raidClears >= 1) mark("first raid clear", s.nh.raidLast ? G.findRaid(s.nh.raidLast.id).name + " in " + Math.round(s.nh.raidLast.time) + "s" : "");
  if (s.nh.stats.raidClears >= 4) mark("4 raid clears");
  if (G.dualUnlocked(s)) mark("dual path unlocked");
  if (s.realm >= 10) mark("Heavenly Sovereign");
}
var raids = s.nh.stats.raidClears;
console.log("after " + hours + "h: best floor " + s.nh.best + " (Heaven " + G.heavenNumeral(Math.ceil((s.nh.best + 1) / 10)) + " floor " + ((s.nh.best % 10) + 1) + "), DP " + s.nh.dp.toFixed(1) +
  ", C " + Math.round(G.getComprehension(s)) + ", nodes " + G.domainNodes(s, path) + ", raids won " + raids + ", merit " + G.formatNumber(s.nh.merit) + ", stage " + s.combat.maxStage +
  ", clears " + s.nh.stats.clears + ", crystals " + G.matCount(s, "heavenCrystal") + ", seals " + G.matCount(s, "courtSeal"));
module.exports = marks;
