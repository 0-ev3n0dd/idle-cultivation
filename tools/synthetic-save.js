/* Builds a synthetic past-10,000-stage save from the stage-4031 fixture (test-fixtures/user-save-4031.txt):
   best stage raised, gear re-forged at the new level (nominal rolls, same rarity), stone arts / Killing Intent
   scaled up (capped where their price would pass 1e300), kills, bosses, stones earned and trials scaled.
   Used by smoke-test.js, browser-check.js and tools/nh-pacing.js. */
var fs = require("fs"), path = require("path");
function synthetic(G, stage, opts) {
  opts = opts || {};
  var raw = fs.readFileSync(path.join(__dirname, "..", "test-fixtures", "user-save-4031.txt"), "utf8").trim();
  var d = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  var r = stage / d.combat.maxStage;
  d.combat.maxStage = stage; d.combat.stage = stage;
  d.combat.kills = Math.round(d.combat.kills * r);
  if (d.stats) { d.stats.bosses = Math.floor((stage - 1) / 10); d.stats.stonesEarned = Math.min(1e300, (d.stats.stonesEarned || 0) * 10); d.stats.itemsFound = Math.round((d.stats.itemsFound || 0) * r); }
  ["sword", "skin", "meridian"].forEach(function (k) { d.stoneUpgrades[k] = Math.min(4900, Math.round(d.stoneUpgrades[k] * r)); });
  d.stoneUpgrades.intent = Math.min(2250, Math.round(d.stoneUpgrades.intent * Math.min(r, 1.25)));
  ["weapon", "armor", "talisman"].forEach(function (sl) { var it = d.equipped[sl]; if (it) { it.level = stage - 1; delete it.atk; delete it.def; delete it.hp; } });
  if (d.trib) { d.trib.stats = d.trib.stats || {}; d.trib.stats.clears = Math.round((d.trib.stats.clears || 0) * 2); }
  if (opts.version) d.version = opts.version;
  return G.deserialize(JSON.stringify(d), opts.now || Date.now());
}
module.exports = synthetic;
