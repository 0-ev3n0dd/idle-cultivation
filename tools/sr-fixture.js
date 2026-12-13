/* Secret Realm test save loader shared by tools/sr-rewards-sim.js and smoke-test.js (v9.1).
   build(G, n): the real test-fixtures/user-save-<n>.txt when present; for 24993 without the file, a SYNTHETIC stand-in
   (see tools/sr-rewards-sim.js). Returns { s, synthetic, forge }. */
"use strict";
var fs = require("fs"), path = require("path");
function fixturePath(n) { return path.join(__dirname, "..", "test-fixtures", "user-save-" + n + ".txt"); }
function build(G, n) {
  if (fs.existsSync(fixturePath(n))) return { s: G.importSave(fs.readFileSync(fixturePath(n), "utf8").trim()), synthetic: false };
  if (String(n) !== "24993") throw new Error("no fixture " + n);
  var d = JSON.parse(G.serialize(G.importSave(fs.readFileSync(fixturePath(10258), "utf8").trim())));
  d.realm = 10; d.combat.maxStage = 24993; d.combat.stage = 19553; d.trib.ladder = 1198;
  d.sr = d.sr || {}; d.sr.unlocked = true; d.sr.keys = 5; d.sr.best = { misty: 561, void: 205 }; d.sr.mastery = { misty: 129 }; d.sr.qiPills = 3000; d.sr.enhPills = 1500;
  var names = { weapon: "Hollow-Moon Blade", armor: "Void-Silk Gown", talisman: "Empty Mirror Pendant" }, gr = { weapon: 6, armor: 5, talisman: 6 };
  G.SLOTS.forEach(function (sl) { d.equipped[sl] = { id: 900000 + gr[sl] + sl.length, slot: sl, rarityIdx: gr[sl], level: 25032, name: names[sl], set: "void" }; });
  d.power = d.power || {}; d.power.forge = 0;
  var lo = 0, hi = 100000;
  for (var i = 0; i < 20; i++) { var mid = (lo + hi) / 2 | 0; d.power.forge = mid; var s = G.deserialize(JSON.stringify(d)); G.checkSrUnlock(s); if (G.srRecommended(s, G.SR_BY_ID.misty) < 561) lo = mid + 1; else hi = mid; }
  d.power.forge = lo;
  var out = G.deserialize(JSON.stringify(d)); G.checkSrUnlock(out);
  return { s: out, synthetic: true, forge: lo };
}
module.exports = { build: build, fixturePath: fixturePath };
