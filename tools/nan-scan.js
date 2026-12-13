// Unified Combat U7: NaN / Infinity scan on the fixture saves — load (migration), save/load round-trips, and 10 minutes of
// ticks in every mode (stage stream, Tribulation, Nine Heavens ascent, Secret Realm, raid) plus 1000 h offline.
var path = require("path"), fs = require("fs"), P = path.resolve(__dirname, ".."), G = require(process.env.GAME_JS || P + "/game.js");
function load(f) { return G.importSave(fs.readFileSync(P + "/test-fixtures/" + f, "utf8").trim()); }
function run(file) {
  var res = { file: file, problems: [] }, s = load(file);
  function chk(lbl) { var ser = G.serialize(s); if (/NaN|Infinity/.test(ser)) res.problems.push(lbl + ": serialized contains NaN/Infinity"); }
  chk("load");
  s = G.deserialize(G.serialize(s), Date.now()); chk("round-trip");
  for (var i = 0; i < 6000; i++) G.tick(s, 0.1); chk("stage 600 s");
  if (s.trib.unlocked) { s.trib.fight = null; G.startTribFight(s, Math.max(1, s.trib.ladder)); for (i = 0; i < 1200 && s.trib.fight && !s.trib.fight.done; i++) G.tick(s, 0.1); chk("trib"); }
  if (s.nh.unlocked) { G.startAscent(s, 10); for (i = 0; i < 3000; i++) G.tick(s, 0.1); chk("ascent"); }
  if (s.sr && s.sr.unlocked) { s.sr.keys = Math.max(s.sr.keys, 3); G.startSrRun(s, "misty"); for (i = 0; i < 3000; i++) G.tick(s, 0.1); chk("sr"); }
  if (G.raidsUnlocked(s)) { var R = G.RAIDS ? G.RAIDS[0].id : null; if (R) { try { G.startRaid(s, R); } catch (e) { res.problems.push("raid start " + e.message); } for (i = 0; i < 3000; i++) G.tick(s, 0.1); chk("raid"); } }
  s = G.deserialize(G.serialize(s), Date.now() + 3.6e9); chk("1000 h offline");
  ["main", "trib", "nh", "sr", "def"].forEach(function (m) { var M = G.cbModeSummary(s, m); if (!isFinite(M.F) || !isFinite(M.lam) || !isFinite(M.phi)) res.problems.push("summary " + m); });
  var e = G.findEfficientStage(s); if (!isFinite(e.stage)) res.problems.push("findEfficientStage");
  return res;
}
if (require.main === module) {
  var all = ["user-save-10258.txt", "user-save-4031.txt"].map(run);
  all.forEach(function (r) { console.log(r.file, r.problems.length ? r.problems.join("; ") : "clean"); });
  process.exit(all.some(function (r) { return r.problems.length; }) ? 1 : 0);
}
module.exports = { run: run };
