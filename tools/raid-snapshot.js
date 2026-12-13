// Raid regression snapshot (U0): `node tools/raid-snapshot.js write` records simulateRaid results for fixed configs;
// `node tools/raid-snapshot.js` (or the smoke test) compares the current engine against test-fixtures/raid-snapshot.json.
var path = require("path"), fs = require("fs");
var P = path.resolve(__dirname, ".."), G = require(process.env.GAME_JS || P + "/game.js");
function configs() {
  var out = [], s = G.importSave(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim());
  G.checkNhUnlock(s); s.nh.unlocked = true; s.nh.best = Math.max(10, s.nh.best);
  // pin the skill store so the snapshot tests the engine, not progression (the Combat Book may level shared skills)
  var r2 = s.nh.r2 || {}; r2.skills = { guard: { lv: 3, rar: 1, xp: 3, m: 0 }, courtBreak: { lv: 5, rar: 0, xp: 0, m: 0 }, pureHeart: { lv: 2, rar: 0, xp: 0, m: 0 }, slash: { lv: 7, rar: 2, xp: 8, m: 0 } };
  if (s.nh.r2) { s.nh.r2.loadout = ["guard", "courtBreak", "pureHeart", "slash"]; s.nh.r2.ult = null; }
  var all = G.RAID_SKILLS.filter(function (d) { return !d.ult; }).map(function (d) { return d.id; });
  var kits = [null, ["slash", "thousand", "courtBreak", "needle", "flameLotus", "guard", "pureHeart", "sweep"], ["palm", "thunderSeal", "springRain", "frostLotus", "bell", "rootbind", "drum", "gaze"]];
  G.RAIDS.forEach(function (R) {
    [1, 5, 12, 25, 60, 120].forEach(function (L, li) {
      kits.forEach(function (k, ki) {
        var o = k ? { anySkill: true, loadout: k, slots: 8, ult: ki === 1 ? "heavenSplit" : "chaos", skillLv: 1 + li, atkLog: 0.1 * L - 0.5, hpLog: 0.1 * L - 0.5 } : {};
        if (k) o.rules = G.raidSuggest(s, k, o.ult, 12, 3);
        out.push({ key: R.id + "/" + L + "/" + ki, s: s, id: R.id, L: L, o: o });
      });
    });
  });
  return out;
}
function run() {
  var res = {};
  configs().forEach(function (c) { var r = G.simulateRaid(c.s, c.id, c.L, c.o); res[c.key] = [r.won, +r.time.toFixed(6), +r.progress.toFixed(9), +r.downtime.toFixed(9), r.beats, r.staggers, r.interrupts, +r.hpLeft.toFixed(9)]; });
  return res;
}
if (require.main === module) {
  var cur = run(), f = P + "/test-fixtures/raid-snapshot.json";
  if (process.argv[2] === "write") { fs.writeFileSync(f, JSON.stringify(cur)); console.log("wrote " + Object.keys(cur).length + " configs"); }
  else { var old = JSON.parse(fs.readFileSync(f, "utf8")), bad = Object.keys(old).filter(function (k) { return JSON.stringify(old[k]) !== JSON.stringify(cur[k]); }); console.log(bad.length ? "DIFF " + bad.length + ": " + bad.slice(0, 5).join(", ") : "identical (" + Object.keys(old).length + ")"); process.exit(bad.length ? 1 : 0); }
}
module.exports = { run: run };
