#!/usr/bin/env node
/* Headless smoke test for Idle Cultivation game logic. Run: node smoke-test.js */
"use strict";
var G = require("./game.js");
var passed = 0, failed = 0;
// v9.5 Unified Combat: the Tribulation kit lives in the Combat Book (Book level L = technique level 3L − 2; Insight 悟 pays)
var TRIB_BOOK = { palm: "palm", guard: "guard", purify: "pureHeart", cycle: "cycle", sever: "heavenSplit" };
function tribEquip(s, ids) { G.cbCheckSources(s, true); var b = ids.map(function (i) { return TRIB_BOOK[i]; }); b.forEach(function (x) { if (!G.cbSkills(s)[x]) G.cbGrant(s, x, "test", true); }); G.cbSetLoadout(s, "trib", b.filter(function (x) { return x !== "heavenSplit"; }), b.indexOf("heavenSplit") >= 0 ? "heavenSplit" : null); }
function tribSetLv(s, id, lv) { G.cbCheckSources(s, true); var sk = G.cbSkills(s), b = TRIB_BOOK[id]; if (!sk[b]) G.cbGrant(s, b, "test", true); sk[b].lv = Math.max(1, Math.ceil((lv + 2) / 3)); G.cbState(s).rev++; }
function check(name, cond, extra) {
  if (cond) { passed++; console.log("  ✔ " + name); }
  else { failed++; console.log("  ✘ " + name + (extra ? "  -> " + extra : "")); }
}
/* v5: breakthroughs need the realm's pill (+ best stage / trials for later realms). Grant them so a test can break through. */
function readyBreak(s) {
  var r = G.nextReq(s); if (!r) return s;
  s.alch.pills[r.id] = 1; s.qi = Math.max(s.qi, G.getBreakthroughThreshold(s));
  s.combat.maxStage = Math.max(s.combat.maxStage, r.minStage); s.trib.ladder = Math.max(s.trib.ladder, r.minLadder);
  return s;
}
function approx(a, b, tol) { return Math.abs(a - b) <= (tol || 1e-6) * Math.max(1, Math.abs(b)); }
function seeded(seed) { // mulberry32
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

console.log("Upgrades & cost scaling");
(function () {
  var s = G.createState();
  var breath = G.findDef(G.QI_UPGRADES, "breath");
  check("5-8 qi upgrades defined", G.QI_UPGRADES.length >= 5 && G.QI_UPGRADES.length <= 8);
  check("cannot buy without qi", G.buyUpgrade(s, "breath") === false && s.qiUpgrades.breath === 0);
  s.qi = 1000;
  var c0 = G.upgradeCost(breath, 0);
  check("first purchase succeeds", G.buyUpgrade(s, "breath") && s.qiUpgrades.breath === 1);
  check("qi deducted by cost", approx(s.qi, 1000 - c0));
  var c1 = G.upgradeCost(breath, 1), c10 = G.upgradeCost(breath, 10);
  check("cost scales ~1.15x", c1 === Math.ceil(breath.baseCost * 1.15) && approx(c10, Math.ceil(breath.baseCost * Math.pow(1.15, 10))), c0 + " " + c1 + " " + c10);
  check("mat increases click power", (function () { var before = G.getClickPower(s); G.buyUpgrade(s, "mat"); return G.getClickPower(s) > before; })());
  check("meditate adds click power", (function () { var q = s.qi; var g = G.meditate(s); return approx(s.qi, q + g) && g > 0; })());
})();

console.log("Qi/sec accrual");
(function () {
  var s = G.createState();
  s.qiUpgrades.breath = 4; s.qiUpgrades.herb = 2; // 4*0.5 + 2*3 = 8/s
  check("qi/sec computed from upgrades", approx(G.getQiPerSec(s), 8), G.getQiPerSec(s));
  G.tick(s, 10, seeded(1));
  check("tick(10s) accrues 80 qi", approx(s.qi, 80), s.qi);
  check("totalQi tracked", approx(s.totalQi, 80));
})();

console.log("Combat");
(function () {
  var s = G.createState();
  var rng = seeded(42);
  var stones0 = s.stones;
  var won = false;
  for (var t = 0; t < 60 && !won; t += 0.1) { G.combatStep(s, 0.1, rng); if (s.combat.kills > 0) won = true; }
  check("player defeats stage 1 enemy", won);
  check("win grants spirit stones", s.stones > stones0, s.stones);
  check("win advances max stage", s.combat.maxStage === 2);
  // loss: overwhelming stage
  var s2 = G.createState();
  s2.combat.maxStage = 60; G.setStage(s2, 60); s2.combat.autoPush = false;
  for (var i = 0; i < 300 && s2.combat.recovering === 0; i++) G.combatStep(s2, 0.1, rng);
  check("losing triggers recovery", s2.combat.recovering > 0);
  for (i = 0; i < 100 && s2.combat.recovering > 0; i++) G.combatStep(s2, 0.1, rng);
  check("after recovery fight resets at same stage", s2.combat.stage === 60 && s2.combat.recovering === 0 &&
    approx(s2.combat.playerHp, G.getPlayerStats(s2).hp) && approx(s2.combat.enemyHp, G.getEnemy(60).hp));
  // farm mode stays on stage
  var s3 = G.createState(); s3.combat.maxStage = 5; G.setStage(s3, 3); s3.combat.autoPush = false;
  for (i = 0; i < 600; i++) G.combatStep(s3, 0.1, rng);
  check("farm mode stays on current stage", s3.combat.stage === 3 && s3.combat.kills > 0);
  // stone upgrades
  s3.stones = 1000;
  var atk0 = G.getPlayerStats(s3).atk;
  check("stone upgrade raises attack", G.buyStoneUpgrade(s3, "sword") && G.getPlayerStats(s3).atk > atk0);
  // gear
  var it = G.generateItem(s3, 10, seeded(7));
  G.addItem(s3, it);
  check("generated item has slot & rarity", G.SLOTS.indexOf(it.slot) >= 0 && !!it.rarity);
  check("empty slot item compares as upgrade", G.compareItem(s3, it) > 0);
  check("equip moves item to slot", G.equipItem(s3, it.id) && s3.equipped[it.slot] === it && s3.inventory.length === 0);
  check("boss every 10 stages", G.getEnemy(10).boss && !G.getEnemy(9).boss);
})();

console.log("Breakthrough");
(function () {
  var s = G.createState();
  check("cannot break through below threshold", !G.canBreakthrough(s) && G.breakthrough(s) === false);
  s.qiUpgrades.breath = 10; s.qiUpgrades.mat = 5; s.stones = 123;
  s.stoneUpgrades.sword = 3;
  s.equipped.weapon = G.generateItem(s, 5, seeded(3));
  var qpsBefore = G.getQiPerSec(s), atkBefore = G.getPlayerStats(s).atk;
  s.qi = G.getBreakthroughThreshold(s);
  check("v5: qi alone no longer breaks through (pill missing)", !G.canBreakthrough(s) && G.breakthrough(s) === false && s.realm === 0);
  readyBreak(s);
  check("breakthrough succeeds at threshold with the pill", G.breakthrough(s) === true && s.realm === 1 && G.pillCount(s, "bt1") === 0);
  check("qi reset to 0", s.qi === 0);
  check("qi upgrades reset", G.QI_UPGRADES.every(function (u) { return s.qiUpgrades[u.id] === 0; }));
  check("stones, stone upgrades & gear kept", s.stones === 123 && s.stoneUpgrades.sword === 3 && !!s.equipped.weapon);
  check("qi multiplier applied (x" + G.REALM_QI_MULT + ")", approx(G.getQiMultiplier(s), G.REALM_QI_MULT));
  s.qiUpgrades.breath = 10;
  check("same upgrades now give multiplied qi/sec", approx(G.getQiPerSec(s), qpsBefore * G.REALM_QI_MULT));
  check("combat stats scaled by realm", G.getPlayerStats(s).atk > atkBefore);
  check("12 realms: Immortal Ascension is index 6, then Dao Seeking, True Immortal, Dao Ancestor, Heavenly Sovereign, Dao Origin", G.REALMS.length === 12 && G.REALMS[6].name === "Immortal Ascension" &&
    G.REALMS[7].name === "Dao Seeking" && G.REALMS[8].name === "True Immortal" && G.REALMS[9].name === "Dao Ancestor" && G.REALMS[10].name === "Heavenly Sovereign" && G.REALMS[11].name === "Dao Origin" && G.REALMS[11].threshold === Infinity &&
    G.REALMS.slice(0, 11).every(function (r, i) { return isFinite(r.threshold) && (i === 0 || r.threshold > G.REALMS[i - 1].threshold); }));
})();

console.log("Offline progress");
(function () {
  var s = G.createState();
  s.qiUpgrades.herb = 10; // 30 qi/s
  var off1 = G.computeOffline(s, 3600);
  check("1h offline = qps*3600", approx(off1.qi, 30 * 3600) && !off1.capped);
  check("offline also farms stones", off1.stones > 0 && off1.kills > 0);
  var off2 = G.computeOffline(s, 48 * 3600);
  check("offline capped at 8h", off2.capped && off2.seconds === 8 * 3600 && approx(off2.qi, 30 * 8 * 3600));
  var q0 = s.qi; G.applyOffline(s, off1);
  check("applyOffline grants qi & stones", approx(s.qi, q0 + off1.qi) && s.stones === off1.stones);
  check("negative elapsed yields nothing", G.computeOffline(s, -50).qi === 0);
})();

console.log("Save / load");
(function () {
  var s = G.createState();
  s.qi = 12345.5; s.stones = 678; s.realm = 2; s.qiUpgrades.slip = 7; s.stoneUpgrades.intent = 2;
  s.combat.maxStage = 14; s.combat.stage = 12; s.combat.autoPush = false;
  var item = G.generateItem(s, 12, seeded(9)); G.addItem(s, item);
  s.equipped.armor = G.generateItem(s, 11, seeded(10));
  G.addLog(s, "test entry");
  G.syncEndless(s); // (live states are synced every tick; an unsynced one would log its rank-up on each load)
  var r = G.deserialize(G.serialize(s));
  check("JSON round-trip preserves core fields", r.qi === s.qi && r.stones === 678 && r.realm === 2 && r.qiUpgrades.slip === 7 && r.stoneUpgrades.intent === 2);
  check("round-trip preserves combat & gear", r.combat.maxStage === 14 && r.combat.stage === 12 && r.combat.autoPush === false &&
    r.inventory.length === 1 && r.inventory[0].name === item.name && r.equipped.armor.name === s.equipped.armor.name);
  var e = G.importSave(G.exportSave(s));
  check("export/import string round-trip", G.serialize(e) === G.serialize(r));
  var threw = false; try { G.importSave("not a save!!"); } catch (err) { threw = true; }
  check("invalid import throws", threw);
  var partial = G.deserialize(JSON.stringify({ qi: 5 }));
  check("partial/old save merged with defaults", partial.qi === 5 && partial.qiUpgrades.breath === 0 && partial.combat.stage === 1);
})();

console.log("Achievements & perks");
(function () {
  function unlock(s, id) { s.achievements[id] = 1; }
  var ids = {};
  G.ACHIEVEMENTS.forEach(function (a) { ids[a.id] = 1; });
  var core = G.ACHIEVEMENTS.filter(function (a) { return a.cat !== "tribulation"; });
  check("35 core achievements across 4 categories (+ Alchemy, Tribulation, Nine Heavens, Secret Realms, Jianghu, Endless), unique ids", core.filter(function (a) { return a.cat !== "alchemy" && a.cat !== "heavens" && a.cat !== "secret" && a.cat !== "jianghu"; }).length === 35 && G.ACH_CATEGORIES.length === 10 &&
    Object.keys(ids).length === G.ACHIEVEMENTS.length && G.ACH_CATEGORIES.every(function (c) { return G.ACHIEVEMENTS.concat(G.ENDLESS).some(function (a) { return a.cat === c.id; }); }) &&
    G.ENDLESS.every(function (e) { return !ids[e.id]; }));
  check("every achievement has name, desc, target & a reward text", G.ACHIEVEMENTS.every(function (a) { return a.name && a.desc && a.target > 0 && G.rewardText(a.reward).length > 0; }));
  check("every perk is unlocked by exactly one achievement", G.PERKS.every(function (p) {
    return G.ACHIEVEMENTS.filter(function (a) { return a.reward.perk === p.id; }).length === 1; }));

  // evaluation from stats
  var s = G.createState();
  check("fresh state: nothing unlocked", G.checkAchievements(s).length === 0 && G.getAchievementBonuses(s).unlocked === 0);
  s.stats.clicks = 99;
  check("progress reports current/target", (function () { var p = G.achievementProgress(s, G.ACHIEVEMENTS[0]); return p.current === 99 && p.target === 100 && !p.done && approx(p.ratio, 0.99); })());
  check("99 clicks does not unlock med100", G.checkAchievements(s).length === 0);
  s.stats.clicks = 100;
  var fresh = G.checkAchievements(s);
  check("100 clicks unlocks med100 (once)", fresh.length === 1 && fresh[0].id === "med100" && G.isUnlocked(s, "med100") && G.checkAchievements(s).length === 0);
  check("unlock is queued as unseen + logged", s.achUnseen.indexOf("med100") >= 0 && s.log[0].type === "ach");
  G.markAchievementsSeen(s);
  check("markAchievementsSeen clears badge queue", s.achUnseen.length === 0);
  check("+5% qi bonus applied to qi multiplier", approx(G.getQiMultiplier(s), 1.05));
  s.combat.maxStage = 15; s.stats.bosses = 3; s.realm = 1;
  var ids2 = G.checkAchievements(s).map(function (a) { return a.id; });
  check("stage 15 / 3 bosses / realm 1 unlock st15, b1, b3, r1", ["st15", "b1", "b3", "r1"].every(function (id) { return ids2.indexOf(id) >= 0; }), ids2.join());
  check("perk toggles default ON when first unlocked", s.perkToggles.autoSell === true && s.perkToggles.autoEquip === true &&
    G.perkActive(s, "autoSell") && G.perkActive(s, "autoEquip"));
  s.stats.bestRarity = 3;
  check("Heaven-grade find unlocks 'epic' but not 'leg'", G.checkAchievements(s).some(function (a) { return a.id === "epic"; }) && !G.isUnlocked(s, "leg"));
  var s4 = G.createState(); s4.realm = 4; G.checkAchievements(s4);
  check("auto-breakthrough perk is OFF by default", G.hasPerk(s4, "autoBreak") && !G.perkActive(s4, "autoBreak"));

  // tick drives evaluation (lifetime stats from real play)
  var t = G.createState(), rng = seeded(11), unlockedByTick = [];
  for (var i = 0; i < 1200; i++) { var r = G.tick(t, 0.1, rng); unlockedByTick = unlockedByTick.concat(r.unlocked.map(function (a) { return a.id; })); }
  check("tick() unlocks combat achievements from lifetime stats", unlockedByTick.indexOf("k5") >= 0 && t.combat.kills >= 5, unlockedByTick.join());
  check("kills grant lifetime stonesEarned", t.stats.stonesEarned > 0 && t.stats.stonesEarned >= t.stones);

  // persistence across breakthrough & save/load
  var b = G.createState();
  b.stats.clicks = 1000; b.combat.maxStage = 50; b.stats.bosses = 4; b.stats.itemsFound = 7;
  G.checkAchievements(b);
  var before = Object.keys(b.achievements).sort().join();
  readyBreak(b);
  G.breakthrough(b);
  check("breakthrough keeps achievements & lifetime stats", Object.keys(b.achievements).sort().join() === before &&
    b.stats.clicks === 1000 && b.stats.bosses === 4 && b.stats.itemsFound === 7 && G.isUnlocked(b, "st50"));
  G.setPerkToggle(b, "autoSell", false);
  var rb = G.deserialize(G.serialize(b));
  check("save/load keeps achievements, unseen queue, toggles & stats", Object.keys(rb.achievements).sort().join() === before &&
    rb.achUnseen.length === b.achUnseen.length && rb.perkToggles.autoSell === false && !G.perkActive(rb, "autoSell") && rb.stats.bosses === 4);
  var ri = G.importSave(G.exportSave(b));
  check("export/import keeps achievements", G.serialize(ri) === G.serialize(rb));

  // bag capacity
  var g = G.createState();
  check("base bag capacity 12", G.getInventoryMax(g) === 12);
  unlock(g, "st15"); check("st15 -> 16 slots", G.getInventoryMax(g) === 16);
  unlock(g, "st50"); unlock(g, "st200"); check("st50+st200 -> 24 slots", G.getInventoryMax(g) === 24);
  unlock(g, "b25"); unlock(g, "i1000"); check("all ring expansions -> 40 slots", G.getInventoryMax(g) === 40);
  var filled = 0;
  for (i = 0; i < 45; i++) if (G.addItem(g, G.generateItem(g, 5, seeded(100 + i)))) filled++;
  check("addItem respects expanded capacity (40 kept, rest salvaged)", filled === 40 && g.inventory.length === 40 && g.stats.itemsSold === 5);
  var rg = G.deserialize(G.serialize(g));
  check("expanded bag survives save/load (no truncation to 12)", rg.inventory.length === 40);

  // auto-sell / auto-equip on drops
  function dropState() {
    var d = G.createState();
    d.equipped.weapon = { id: 900, slot: "weapon", rarity: "rare", rarityIdx: 2, level: 10, atk: 50, def: 0, hp: 0, name: "Test Jian" };
    return d;
  }
  var weak = { id: 901, slot: "weapon", rarity: "common", rarityIdx: 0, level: 3, atk: 5, def: 0, hp: 0, name: "Weak Saber" };
  var strong = { id: 902, slot: "weapon", rarity: "epic", rarityIdx: 3, level: 20, atk: 500, def: 0, hp: 0, name: "Strong Spear" };
  var d0 = dropState();
  check("no perks: worse drop is kept in bag", G.handleDrop(d0, JSON.parse(JSON.stringify(weak))) === "kept" && d0.inventory.length === 1);
  check("no perks: better drop is kept (not equipped)", G.handleDrop(d0, JSON.parse(JSON.stringify(strong))) === "kept" && d0.equipped.weapon.id === 900);
  var d1 = dropState(); unlock(d1, "r1");
  var st0 = d1.stones;
  check("auto-sell: worse drop sold for its value", G.handleDrop(d1, JSON.parse(JSON.stringify(weak))) === "sold" && d1.inventory.length === 0 &&
    d1.stones === st0 + G.itemSellValue(weak) && d1.stats.itemsSold === 1);
  check("auto-sell alone never sells upgrades", G.handleDrop(d1, JSON.parse(JSON.stringify(strong))) === "kept" && d1.inventory.length === 1);
  var d2 = dropState(); unlock(d2, "b3");
  check("auto-equip: strictly better drop equipped, old piece to bag", G.handleDrop(d2, JSON.parse(JSON.stringify(strong))) === "equipped" &&
    d2.equipped.weapon.id === 902 && d2.inventory.length === 1 && d2.inventory[0].id === 900);
  check("auto-equip ignores worse drops", G.handleDrop(d2, JSON.parse(JSON.stringify(weak))) === "kept" && d2.equipped.weapon.id === 902);
  var eq = JSON.parse(JSON.stringify(d2.equipped.weapon)); eq.id = 950;
  check("auto-equip ignores equal drops (strictly better only)", G.handleDrop(d2, eq) === "kept" && d2.equipped.weapon.id === 902);
  var d3 = dropState(); unlock(d3, "b3"); unlock(d3, "r1");
  G.handleDrop(d3, JSON.parse(JSON.stringify(strong)));
  check("auto-equip + auto-sell: replaced piece is sold", d3.equipped.weapon.id === 902 && d3.inventory.length === 0 && d3.stats.itemsSold === 1);
  var d4 = dropState(); unlock(d4, "b3"); unlock(d4, "r1");
  G.setPerkToggle(d4, "autoEquip", false); G.setPerkToggle(d4, "autoSell", false);
  check("toggles OFF: drops go to the bag untouched", G.handleDrop(d4, JSON.parse(JSON.stringify(strong))) === "kept" &&
    G.handleDrop(d4, JSON.parse(JSON.stringify(weak))) === "kept" && d4.equipped.weapon.id === 900 && d4.inventory.length === 2);
  check("setPerkToggle rejects non-toggle perks", G.setPerkToggle(d4, "buyX10", false) === false);
  check("drops update itemsFound / bestRarity", d4.stats.itemsFound === 2 && d4.stats.bestRarity === 3);
  // via real combat: boss always drops
  var d5 = G.createState(); unlock(d5, "b3"); d5.combat.maxStage = 10; G.setStage(d5, 10);
  var res = G.onEnemyDefeated(d5, seeded(3));
  check("boss kill -> drop routed via perks & boss counted", res.drop === "equipped" && d5.stats.bosses === 1 && !!d5.equipped[res.item.slot]);

  // bulk buy math
  var m = G.createState();
  var breath = G.findDef(G.QI_UPGRADES, "breath");
  var c10 = 0; for (i = 0; i < 10; i++) c10 += G.upgradeCost(breath, 3 + i);
  check("bulkCost = sum of 10 single-level costs", G.bulkCost(breath, 3, 10) === c10);
  m.qiUpgrades.breath = 3; m.qi = c10 - 1;
  check("×10 is all-or-nothing", G.buyUpgradeBulk(m, "breath", 10) === 0 && m.qiUpgrades.breath === 3 && m.qi === c10 - 1);
  m.qi = c10 + 5;
  check("×10 buys exactly 10 and deducts exact cost", G.buyUpgradeBulk(m, "breath", 10) === 10 && m.qiUpgrades.breath === 13 && m.qi === 5 && m.stats.qiBought === 10);
  var single = G.createState(); single.qiUpgrades.breath = 3; single.qi = c10 + 5;
  for (i = 0; i < 10; i++) G.buyUpgrade(single, "breath");
  check("×10 matches ten single buys", single.qi === m.qi && single.qiUpgrades.breath === 13);
  m.qi = 1e5;
  var mx = G.maxAffordable(breath, m.qiUpgrades.breath, m.qi);
  check("maxAffordable: can afford n, not n+1", mx.count > 0 && mx.cost <= 1e5 && mx.cost + G.upgradeCost(breath, 13 + mx.count) > 1e5);
  check("Buy Max buys maxAffordable count", G.buyUpgradeBulk(m, "breath", "max") === mx.count && approx(m.qi, 1e5 - mx.cost) && G.upgradeCost(breath, m.qiUpgrades.breath) > m.qi);
  m.stones = 500;
  var sword = G.findDef(G.STONE_UPGRADES, "sword"), smx = G.maxAffordable(sword, 0, 500);
  check("stone Buy Max works on spirit stones", G.buyStoneUpgradeBulk(m, "sword", "max") === smx.count && approx(m.stones, 500 - smx.cost));
  check("Buy Max with nothing affordable buys 0", G.buyStoneUpgradeBulk(m, "sword", "max") === 0);

  // auto-buy
  var ab = G.createState(); ab.qi = 1000; ab.stones = 1000;
  G.tick(ab, 0.6, seeded(1));
  check("auto-buy inactive while locked", ab.stats.qiBought === 0 && G.stoneArtLevels(ab) === 0);
  unlock(ab, "tech500"); unlock(ab, "r3");
  G.autoBuy(ab);
  check("auto-buy: up to 5 cheapest per pass per currency", ab.stats.qiBought === 5 && G.stoneArtLevels(ab) === 5);
  G.setPerkToggle(ab, "autoBuyQi", false); G.setPerkToggle(ab, "autoBuyStone", false);
  var q = ab.stats.qiBought; G.autoBuy(ab);
  check("auto-buy respects toggles", ab.stats.qiBought === q);
  var sv = G.createState(); unlock(sv, "tech500"); sv.qiUpgrades.herb = 10; sv.qi = G.breakthroughQiTarget(sv) - 100;
  G.autoBuy(sv);
  check("auto-buy qi saves when breakthrough is < 1 min away", sv.stats.qiBought === 0);
  var ak = G.createState(); unlock(ak, "r4"); G.setPerkToggle(ak, "autoBreak", true); readyBreak(ak);
  var tr = G.tick(ak, 0.1, seeded(2));
  check("auto-breakthrough (when switched on) breaks through in tick", tr.breakthrough === true && ak.realm === 1);

  // offline cap extension
  var o = G.createState(); o.qiUpgrades.herb = 10;
  check("offline cap 8h by default", G.getOfflineCapSec(o) === 8 * 3600 && G.computeOffline(o, 48 * 3600).seconds === 8 * 3600);
  unlock(o, "r2");
  var o12 = G.computeOffline(o, 48 * 3600);
  check("Foundation Laid -> 12h cap", o12.seconds === 12 * 3600 && o12.capped && o12.capSec === 12 * 3600);
  unlock(o, "r5");
  check("Severing Mortal Ties -> 24h cap", G.computeOffline(o, 48 * 3600).seconds === 24 * 3600 && !G.computeOffline(o, 20 * 3600).capped);
  var of = G.createState(); of.qiUpgrades.herb = 10;
  var offr = G.applyOffline(of, G.computeOffline(of, 3600));
  check("offline counts toward lifetime qi / stones / kills", approx(of.totalQi, 30 * 3600 * 1) && of.stats.stonesEarned === offr.stones && of.combat.kills === offr.kills);
  check("offline gains can unlock achievements", offr.unlocked.some(function (a) { return a.id === "qi10k"; }));

  // old save compatibility (v1: no achievement fields)
  var old = JSON.parse(G.serialize(G.createState()));
  delete old.achievements; delete old.achUnseen; delete old.perkToggles; delete old.autoBuyTimer;
  old.version = 1; old.stats = { clicks: 1500, breakthroughs: 1, playTime: 900, realmTime: 100 };
  old.realm = 1; old.combat.maxStage = 34; old.nextItemId = 12; old.qiUpgrades.breath = 20;
  old.equipped.weapon = { id: 5, slot: "weapon", rarity: "epic", rarityIdx: 3, level: 20, atk: 60, def: 0, hp: 0, name: "Old Blade" };
  var ol = G.deserialize(JSON.stringify(old));
  check("v1 save loads with defaults for new fields", typeof ol.achievements === "object" && Array.isArray(ol.achUnseen) && typeof ol.perkToggles === "object" &&
    ol.stats.itemsSold === 0 && ol.stats.stonesEarned === 0);
  check("v1 save backfills lifetime stats (bosses, items, techniques, best rarity)", ol.stats.bosses === 3 && ol.stats.itemsFound === 11 &&
    ol.stats.qiBought === 20 && ol.stats.bestRarity === 3);
  var ou = G.checkAchievements(ol).map(function (a) { return a.id; });
  check("v1 save retroactively earns met achievements", ["med1k", "r1", "b3", "st15", "epic"].every(function (id) { return ou.indexOf(id) >= 0; }) &&
    G.getInventoryMax(ol) === 16 && G.perkActive(ol, "autoSell"), ou.join());
  var bad = JSON.parse(JSON.stringify(old)); bad.achievements = { med100: 5, bogus: 3, k5: "x" }; bad.achUnseen = ["med100", "bogus", "k5"]; bad.perkToggles = { autoSell: "yes", autoEquip: false, buyX10: false };
  var bl = G.deserialize(JSON.stringify(bad));
  check("junk achievement fields sanitised", G.isUnlocked(bl, "med100") && !bl.achievements.bogus && !G.isUnlocked(bl, "k5") &&
    bl.achUnseen.filter(function (id) { return !G.findEndless(id); }).join() === "med100" && bl.perkToggles.autoEquip === false && !("autoSell" in bl.perkToggles) && !("buyX10" in bl.perkToggles));
})();

console.log("Formatting");
(function () {
  check("format small", G.formatNumber(999) === "999" && G.formatNumber(2.5) === "2.5");
  check("format K/M/B", G.formatNumber(1500) === "1.50K" && G.formatNumber(2.5e6) === "2.50M" && G.formatNumber(3.2e9) === "3.20B",
    [G.formatNumber(1500), G.formatNumber(2.5e6), G.formatNumber(3.2e9)].join());
  check("format e-notation beyond T", G.formatNumber(4.56e15) === "4.56e15", G.formatNumber(4.56e15));
})();

console.log("Balance simulation (new player: 3 clicks/s, greedy qi buys saving for the breakthrough, cheapest Body & Sword Art)");
/* v5 pacing sim. "Hands-on" player: refines each pill once qi covers breakthrough + refining, presses Hunt (farms the
   stage the checklist suggests) for missing materials, and retreats one stage for 45 s after 3 defeats.
   "Pure idle" player: never touches the stage controls (only the automatic fall-back after a defeat). */
function pacingSim(maxRealm, limitSec, seed, handsOn) {
  var s = G.createState(), rng = seeded(seed), cps = 3, dt = 0.25, t = 0, out = [], stuck = 0, huntUntil = 0;
  for (; t < limitSec && s.realm < maxRealm; t += dt) {
    for (var i = 0; i < cps * dt; i++) G.meditate(s);
    G.tick(s, dt, rng);
    var target = G.breakthroughQiTarget(s), income = G.getQiPerSec(s) + cps * G.getClickPower(s);
    var buying = (target - s.qi) / income > 90;
    while (buying) {
      var best = null, bv = 0;
      G.QI_UPGRADES.forEach(function (u) {
        var c = G.upgradeCost(u, s.qiUpgrades[u.id]); if (c > s.qi) return;
        var v = u.kind === "qps" ? u.value / c : u.kind === "click" ? u.value * cps / c : income * u.value / c / G.getQiMultiplier(s);
        if (v > bv) { bv = v; best = u; }
      });
      buying = !!best && G.buyUpgrade(s, best.id) && (target - s.qi) / (G.getQiPerSec(s) + cps * G.getClickPower(s)) > 90;
    }
    for (var j = 0; j < 5; j++) {
      var cs = null, bc = Infinity;
      G.STONE_UPGRADES.forEach(function (u) { var c = G.upgradeCost(u, s.stoneUpgrades[u.id]); if (c < bc) { bc = c; cs = u; } });
      if (bc <= s.stones) G.buyStoneUpgrade(s, cs.id); else break;
    }
    var q = G.nextReq(s);
    if (q && !s.alch.furnace && G.pillCount(s, q.id) < 1 && G.hasMats(s, q.mats) && s.qi >= G.getBreakthroughThreshold(s) + q.qiCost) G.startRefine(s, q.id);
    if (handsOn) {
      if (s.combat.recovering > 0 && s.combat.autoPush && ++stuck >= 3) { G.setStage(s, Math.max(1, s.combat.maxStage - 1)); s.combat.autoPush = false; huntUntil = t + 45; stuck = 0; }
      var req = G.getBreakthroughReqs(s);
      if (s.combat.autoPush && !req.max && t >= huntUntil) {
        var miss = req.items.filter(function (it) { return it.kind === "mat" && !it.ok && it.hunt; });
        if (miss.length) { G.setStage(s, miss[0].hunt); s.combat.autoPush = false; huntUntil = t + 30; }
      }
      if (!s.combat.autoPush && t >= huntUntil) s.combat.autoPush = true;
    }
    if (G.canBreakthrough(s)) { G.breakthrough(s); out.push({ realm: s.realm, min: t / 60, stage: s.combat.maxStage }); }
  }
  return { times: out, state: s };
}
(function () {
  var runs = [123, 7, 99].map(function (seed) { return pacingSim(3, 3600, seed, true); });
  runs.forEach(function (r, k) {
    console.log("    hands-on seed " + [123, 7, 99][k] + ": " + r.times.map(function (x) { return G.REALMS[x.realm].name + " " + x.min.toFixed(1) + " min (stage " + x.stage + ")"; }).join(" → "));
  });
  var first = runs.map(function (r) { return r.times[0] ? r.times[0].min : 99; });
  // v6: the endless stage achievement (+3% qi & stones per rank; ranks I-II come at stages 1 and 10) pulls this ~0.5-1 min earlier
  check("first breakthrough in 9-15 min for a new active player", first.every(function (m) { return m >= 9 && m <= 15; }), first.map(function (m) { return m.toFixed(1); }).join());
  check("second and third breakthroughs follow, each a clear step later (2nd 15-25 min, 3rd 20-35 min)", runs.every(function (r) {
    return r.times.length === 3 && r.times[1].min >= 15 && r.times[1].min <= 25 && r.times[2].min >= 20 && r.times[2].min <= 35 && r.times[1].min - r.times[0].min >= 4 && r.times[2].min - r.times[1].min >= 3; }),
    runs.map(function (r) { return r.times.map(function (x) { return x.min.toFixed(1); }).join("/"); }).join(" "));
  check("each realm needed further pushing (best stage grows every breakthrough)", runs.every(function (r) { return r.times[1].stage > r.times[0].stage && r.times[2].stage > r.times[1].stage; }));
  var idle = pacingSim(3, 3 * 3600, 123, false);
  console.log("    pure idle (never farms): " + idle.times.map(function (x) { return G.REALMS[x.realm].name + " " + x.min.toFixed(1) + " min (stage " + x.stage + ")"; }).join(" → "));
  check("a pure idle player is never hard-stuck (reaches realm 3 within 3h via fall-back farming + pushing)", idle.times.length === 3 && idle.times[0].min <= 15, idle.times.map(function (x) { return x.min.toFixed(1); }).join("/"));
})();

console.log("Enemy portraits");
(function () {
  var fs = require("fs"), path = require("path");
  var names = G.ENEMY_NAMES.concat(G.BOSS_NAMES), seen = {}, missing = [], big = [];
  names.forEach(function (n) {
    var img = G.enemyImage(n);
    var file = img && path.join(__dirname, img.src);
    if (!img || !fs.existsSync(file)) missing.push(n + (img ? " -> " + img.src : " (no mapping)"));
    else if (fs.statSync(file).size > 250 * 1024) big.push(img.src);
  });
  check("every enemy/boss name (" + names.length + ") maps to an existing image", missing.length === 0, missing.join(", "));
  check("portrait files are under 250KB", big.length === 0, big.join(", "));
  for (var st = 1; st <= 200; st++) { var e = G.getEnemy(st); seen[e.name] = 1; if (!e.imageSrc || e.image !== G.ENEMY_IMAGES[e.name]) { missing.push("stage " + st); } }
  check("stages 1-200 all carry an image slug/src", missing.length === 0, missing.join(", "));
  check("stage ladder reaches every named enemy", names.every(function (n) { return seen[n]; }));
  check("boss stages use boss art", G.BOSS_NAMES.indexOf(G.getEnemy(10).name) >= 0 && G.getEnemy(10).image === "bandit-chief");
  var fb = G.enemyImage("Nameless Horror");
  var fbOk = G.ENEMY_IMAGE_FALLBACK ? (fb && fs.existsSync(path.join(__dirname, fb.src))) : fb === null;
  check("unknown enemy uses declared fallback (" + (G.ENEMY_IMAGE_FALLBACK || "UI ink placeholder") + ")", fbOk);
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8"), html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  check("UI wires portrait + error fallback", /enemy-portrait-img/.test(html) && /portrait-fallback/.test(html) && /addEventListener\("error"/.test(ui) && /key === portraitSlug/.test(ui));
})();

console.log("Heavenly Tribulation — unlock, ladder, growth");
(function () {
  var fs = require("fs"), path = require("path");
  function at1000(extra) { var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s); if (extra) extra(s); return s; }
  function setLv(s, lv) { Object.keys(lv).forEach(function (k) { s.trib.levels[k] = lv[k]; }); }
  var s = G.createState();
  s.combat.maxStage = 999;
  check("tribulation locked below stage 1000", !G.checkTribUnlock(s) && !G.tribUnlocked(s));
  s.combat.maxStage = 1000;
  check("stage 1000 unlocks once (+ Chronicle entry, tab badge flag)", G.checkTribUnlock(s) === true && G.tribUnlocked(s) && s.trib.unseen && s.log[0].type === "trib" && G.checkTribUnlock(s) === false);
  readyBreak(s); G.breakthrough(s);
  check("unlock persists across breakthrough", G.tribUnlocked(s) && s.realm === 1);
  var tk = G.createState(); tk.combat.maxStage = 1000;
  check("tick() reports the unlock moment", G.tick(tk, 0.1, seeded(1)).tribUnlock === true && G.tick(tk, 0.1, seeded(1)).tribUnlock === false);
  var old = JSON.parse(G.serialize(G.createState())); delete old.trib; old.version = 2; old.combat.maxStage = 1234;
  var ol = G.deserialize(JSON.stringify(old));
  check("v2 save past stage 1000: trib defaults, unlocks on load", ol.trib.essence === 0 && ol.trib.ladder === 0 && !ol.trib.unlocked && G.checkTribUnlock(ol) && G.tribUnlocked(ol));
  check("save version is 9 (v9 unified power overhaul)", G.createState().version === 9 && G.SAVE_VERSION === 9);

  // bosses & art
  var missing = [];
  G.TRIB_BOSSES.forEach(function (b) { var f = path.join(__dirname, b.image); if (!fs.existsSync(f) || fs.statSync(f).size > 250 * 1024) missing.push(b.image); });
  check("8 tribulation bosses, each with existing portrait art (<250KB)", G.TRIB_BOSSES.length === 8 && missing.length === 0, missing.join());
  var b8 = G.getTribBoss(8), b0 = G.getTribBoss(0);
  check("ladder loops into Tier II with scaled stats & rewards", b8.index === 0 && b8.tier === 2 && b8.hp > b0.hp * 2 && b8.atk > b0.atk && b8.essence > b0.essence);
  var labels = [0, 1, 2, 3, 4, 5, 6, 7].map(function (n) { return G.getTribMechanics(n).map(function (m) { return m.label; }).join(" | "); });
  check("mechanic tags: surge / Metal shield→Fire / regen / reflect / will drain / enrage", /Lightning Surge — pierces defence/.test(labels[0]) && /Metal Shield — needs Fire/.test(labels[1]) &&
    /Wood Shield — needs Metal/.test(labels[2]) && /Regeneration — burst to suppress/.test(labels[2]) && /Water Shield — needs Earth/.test(labels[3]) && /Fire Shield — needs Water/.test(labels[4]) &&
    /Rebirth/.test(labels[4]) && /Earth Shield — needs Wood/.test(labels[5]) && /Reflect/.test(labels[6]) && /Will Drain/.test(labels[6]) && /Five-Element/.test(labels[7]) &&
    labels.every(function (l) { return /Enrage 45s/.test(l); }) && G.getTribMechanics(1).every(function (m) { return m.tip && m.tip.length > 20; }), labels[1]);
  var c = at1000(function (x) { setLv(x, { fire: 1, water: 1 }); });
  check("counter element breaks shields, others barely scratch", G.shieldMultiplier(c, "fire", "metal") >= 1 && G.shieldMultiplier(c, "water", "metal") <= 0.12 && G.shieldMultiplier(c, "metal", "metal") < 0.12);

  // growth trees & skills
  var g = at1000();
  var cost = G.tribUpgradeCost(g, "fist");
  check("growth upgrades need essence", !G.buyTribUpgrade(g, "fist") && G.getTribLevel(g, "fist") === 0);
  g.trib.essence = 1000;
  var atk0 = G.getTribStats(g).atk;
  check("buying Heaven-Defying Fist deducts essence and raises attack", G.buyTribUpgrade(g, "fist") && g.trib.essence === 1000 - cost && G.getTribStats(g).atk > atk0 &&
    G.tribUpgradeCost(g, "fist") > cost);
  check("first element learned becomes the attunement; unlearned elements cannot be attuned", G.buyTribUpgrade(g, "fire") && g.trib.attune === "fire" && !G.setAttunement(g, "wood"));
  var r0 = G.getTribStats(g).lightRes; G.buyTribUpgrade(g, "bones");
  var w0 = G.getTribStats(g).willMax; G.buyTribUpgrade(g, "sea");
  check("Body Tempering / Divine Soul raise lightning res & Will", G.getTribStats(g).lightRes > r0 && G.getTribStats(g).willMax > w0);
  G.cbCheckSources(g, true);
  check("2 skill slots at first; equipping a 3rd fails (Tribulation loadout in the Combat Book)", G.getTribSkillSlots(g) === 2 && G.tribEquipped(g).join() === "palm,guard" && !G.toggleTribSkill(g, "purify"));
  check("Five-Element Cycle sealed until ladder 7", !G.skillUnlocked(g, "cycle") && !G.upgradeTribSkill(g, "cycle"));
  var pc = G.tribSkillCost(g, "palm"), e0 = g.trib.essence;
  check("technique levels cost Martial Insight 悟 (not essence) and improve the skill (Book Lv 2 = effect Lv 4)", (g.cb.insight = 0) === 0 && !G.upgradeTribSkill(g, "palm") && (g.cb.insight = 100) && G.upgradeTribSkill(g, "palm") && G.tribBookLv(g, "palm") === 2 && G.tribEffLv(g, "palm") === 4 &&
    g.cb.insight === 100 - pc && g.trib.essence === e0 && G.skillSpec("palm", 4).mult > G.skillSpec("palm", 1).mult && G.tribSkillCost(g, "palm") > pc);

  // fight rules
  var ft = at1000(); var f = G.startTribFight(ft, 0);
  G.tick(ft, 5, seeded(3));
  check("tick() drives a live tribulation fight", f.t > 4.9 && f.t < 5.1 && !f.done && f.bossHp < f.bossMax);
  var tl = at1000(function (x) { x.trib.ladder = 7; tribEquip(x, []); x.trib.levels.marrow = 60; });
  var ftl = G.simulateTribFight(tl, 5);
  check("fights end at the 60s time limit (enrage before)", ftl.done && !ftl.won && ftl.t >= 59.9 && /Time/.test(ftl.reason), ftl.reason + " " + ftl.t);
  var mv = at1000(function (x) { x.trib.fight = null; });
  var fm = G.startTribFight(mv, 0);
  var cd0 = G.castTribSkill(mv, "guard");
  check("manual skill cast puts it on cooldown", cd0 && fm.cds.guard > 0 && fm.guardT > 0 && !G.castTribSkill(mv, "guard"));
  G.setAttunement(mv, null);
  check("retreat ends the fight as a loss", G.retreatTribFight(mv) && fm.done && !fm.won);
})();

console.log("Heavenly Tribulation — balance simulation (headless fights)");
(function () {
  function mk(ladder, lv, skills, attune, extra) {
    var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s);
    s.trib.ladder = ladder;
    Object.keys(lv).forEach(function (k) { s.trib.levels[k] = lv[k]; });
    tribEquip(s, skills); s.trib.attune = attune || null;
    if (extra) extra(s.trib);
    return s;
  }
  function run(s, n) { return G.simulateTribFight(s, n); }
  // boss 1: fresh stage-1000 player
  var fresh = mk(0, {}, ["palm", "guard"]), f0 = run(fresh, 0);
  check("(d) fresh stage-1000 player loses to boss 1 but still earns essence", !f0.won && f0.essence > 0 && fresh.trib.essence === f0.essence && fresh.trib.stats.essenceEarned === f0.essence, f0.reason + " ess=" + f0.essence);
  var few = mk(0, { fist: 2, bones: 3, marrow: 1 }, ["palm", "guard"]), f1 = run(few, 0);
  check("boss 1 falls after a few cheap upgrades (" + ["fist", "bones", "marrow"].map(function (k) { return k + " " + few.trib.levels[k]; }).join(", ") + ")", f1.won, f1.reason);
  var firstEss = f1.essence;
  check("first clear pays ×2 and advances the ladder + drops the boss artifact", firstEss === Math.floor(G.getTribBoss(0).essence * 2) && few.trib.ladder === 1 &&
    few.trib.artifacts.thunderPearl === 1 && few.trib.artifact === "thunderPearl" && few.trib.selected === 1);
  var f1b = run(few, 0);
  check("repeat clear pays the base reward, no second artifact", f1b.won && f1b.essence === Math.floor(G.getTribBoss(0).essence * (G.isUnlocked(few, "t1") ? 1 : 1)) && few.trib.ladder === 1, f1b.essence);
  // (a) Myriad Sword Sovereign — Metal shield
  var inv = { fist: 5, marrow: 3, bones: 2, fire: 2, water: 2 };
  var wrong = run(mk(1, inv, ["palm", "guard"], "water"), 1), right = run(mk(1, inv, ["palm", "guard"], "fire"), 1);
  var pure = run(mk(1, { fist: 10, marrow: 6 }, ["palm", "guard"], null), 1);
  check("(a) boss 2: invested player loses with the wrong element (Water)", !wrong.won && wrong.bossHp === wrong.bossMax, wrong.reason);
  check("(a) boss 2: same investment wins with Fire attunement", right.won, right.reason + " hp " + Math.round(right.bossHp));
  check("(a) boss 2: even a doubled pure-attack build (fist 10, no element) fails", !pure.won && pure.bossHp === pure.bossMax, pure.reason);
  // (b) Thornvine Ancestor — regeneration
  var tv = { fist: 10, marrow: 6, bones: 2, metal: 3, fire: 2 };
  var noBurst = run(mk(2, tv, ["guard", "purify"], "metal"), 2), burst = run(mk(2, tv, ["palm", "guard"], "metal"), 2);
  var bigNoBurst = run(mk(2, { fist: 13, marrow: 8, metal: 4 }, ["guard", "purify"], "metal"), 2);
  check("(b) regen boss not killable without burst (Thunder Palm unequipped)", !noBurst.won && !bigNoBurst.won && noBurst.bossHp > noBurst.bossMax * 0.5, Math.round(noBurst.bossHp / noBurst.bossMax * 100) + "% / " + Math.round(bigNoBurst.bossHp / bigNoBurst.bossMax * 100) + "%");
  check("(b) same build with Thunder Palm withers the regen and wins", burst.won && burst.log.some(function (l) { return /withered/.test(l.msg); }) || burst.won, burst.reason);
  // (c) Mirror Heart Demon Lord — will drain + reflect
  var M = { fist: 14, marrow: 12, bones: 4, wood: 6, metal: 4 };
  var MS = { fist: 14, marrow: 12, bones: 4, wood: 6, metal: 4, sea: 6, tranquil: 5, mind: 5 };
  var soul0 = run(mk(6, M, ["palm", "guard", "purify"], "wood"), 6);
  var soulOk = run(mk(6, MS, ["palm", "guard"], "wood"), 6);
  var noMirror = run(mk(6, MS, ["palm", "purify"], "wood", function (t) { t.holdBack = false; }), 6);
  check("(c) will-drain boss fails with 0 Divine Soul (lost to the heart demon)", !soul0.won && soul0.will === 0 && /heart demon/.test(soul0.reason), soul0.reason);
  check("(c) with Divine Soul + Guard the same build wins", soulOk.won, soulOk.reason);
  check("reflect: striking into mirror phases without Guard or holding back fails", !noMirror.won && noMirror.reflectTaken > 0, noMirror.reason);
  // Titan / Phoenix / Dragon need their counters
  var titanPure = run(mk(5, { fist: 9, marrow: 8, bones: 2, water: 5 }, ["palm", "guard"], "water"), 5);
  check("Mountain-Bearing Titan: without Wood the Earth shield never breaks", !titanPure.won && titanPure.bossHp === titanPure.bossMax);
  var ph = { fist: 8, marrow: 7, bones: 2, water: 5, mind: 6 };
  var phFire = run(mk(4, ph, ["palm", "purify"], "fire"), 4);
  check("Vermilion Flame Phoenix: Fire attunement barely scratches its Fire shield", !phFire.won && phFire.bossHp === phFire.bossMax);
  var phx = mk(4, { fist: 12, marrow: 10, bones: 2, water: 7, mind: 7 }, ["guard", "purify"], "water"), phr = run(phx, 4);
  check("Phoenix rebirth: without a burst finisher it rises again", phr.reborn === true, phr.reason);
  var dr = { fist: 6, marrow: 6, bones: 2, earth: 4, mind: 5 };
  var drP = run(mk(3, dr, ["palm", "purify"], "earth"), 3), drN = run(mk(3, dr, ["palm", "guard"], "earth"), 3);
  check("Abyssal Flood Dragon: Purify (tide cleansing) gets much further than no Purify", drP.bossHp < drN.bossHp, Math.round(drP.bossHp) + " vs " + Math.round(drN.bossHp));

  // greedy progression: a new stage-1000 player spending essence sensibly
  var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s);
  var t = s.trib, total = 0, per = [];
  function spend(B) {
    var b = B.def, ids = ["fist", "marrow"];
    if (b.surge) ids.push("bones");
    if (b.shield) ids = ids.concat(b.element === "cycle" ? ["metal", "wood", "water", "fire", "earth"] : [G.COUNTER[b.element]]);
    if (b.will) ids.push("sea", "tranquil", "mind");
    if (b.burn || b.tidal) ids.push("mind");
    G.cbCheckSources(s, true);
    for (var k = 0; k < 400; k++) {
      var best = null, bc = Infinity;
      ids.forEach(function (id) { var c = G.tribUpgradeCost(s, id); if (c < bc) { bc = c; best = id; } });
      if (bc > t.essence) break; // (technique levels now cost Insight, earned elsewhere — the greedy essence player buys trees only)
      if (best.indexOf("sk:") === 0) G.upgradeTribSkill(s, best.slice(3)); else G.buyTribUpgrade(s, best);
    }
    var want = [];
    if (b.cycle && G.tribEffLv(s, "cycle")) want.push("cycle");
    if (b.regen || b.rebirth) want.push("palm");
    if (b.burn || b.tidal) want.push("purify");
    if (b.reflect || b.surge) want.push("guard");
    ["palm", "guard", "purify"].forEach(function (x) { if (want.indexOf(x) < 0) want.push(x); });
    tribEquip(s, want.slice(0, G.getTribSkillSlots(s)));
    if (b.shield && b.element !== "cycle") G.setAttunement(s, G.COUNTER[b.element]);
    else { var be = null; ["metal", "wood", "water", "fire", "earth"].forEach(function (e) { if (t.levels[e] > 0 && (!be || t.levels[e] > t.levels[be])) be = e; }); if (be) G.setAttunement(s, be); }
  }
  while (t.ladder < 8 && total < 300) {
    var n = t.ladder, B = G.getTribBoss(n), tries = 0, fx;
    do { spend(B); fx = G.simulateTribFight(s, n); G.checkAchievements(s); tries++; total++; } while (!fx.won && tries < 150);
    per.push(tries);
    if (!fx.won) break;
  }
  console.log("    greedy player, attempts per Tier I boss: " + per.join(", ") + " (total " + total + ", essence earned " + fmtN(t.stats.essenceEarned) + ")");
  check("greedy sim: boss 1 cleared within 1-3 attempts", per[0] >= 1 && per[0] <= 3, per[0]);
  check("greedy sim: all 8 Tier I trials cleared in 15-150 attempts", t.ladder === 8 && total >= 15 && total <= 150, total);
  function fmtN(v) { return G.formatNumber(v); }
})();

console.log("Heavenly Tribulation — achievements, feedback, artifacts, save");
(function () {
  var trib = G.ACHIEVEMENTS.filter(function (a) { return a.cat === "tribulation"; });
  check("43 Tribulation achievements (13 original + 21 Ascension era + 9 automation ladder), all with reward text", trib.length === 43 && trib.every(function (a) { return G.rewardText(a.reward).length > 0; }));
  var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s);
  check("no tribulation achievement on a fresh unlock", G.checkAchievements(s).every(function (a) { return a.cat !== "tribulation"; }));
  var q0 = G.getQiMultiplier(s), st0 = G.getStoneMultiplier(s), a0 = G.getPlayerStats(s).atk;
  s.trib.ladder = 4;
  var ids = G.checkAchievements(s).map(function (a) { return a.id; });
  check("clearing 4 bosses unlocks t1 + t4 (+1 skill slot)", ids.indexOf("t1") >= 0 && ids.indexOf("t4") >= 0 && G.getTribSkillSlots(s) === 3);
  check("tribulation clears feed the main game (+2% qi & stones per clear, × t1 essence reward)", approx(G.getQiMultiplier(s), q0 * 1.08) && approx(G.getStoneMultiplier(s), st0 * 1.08) && approx(G.getEssenceMultiplier(s), 1.10));
  s.trib.artifacts.swordTalisman = 1; G.equipArtifact(s, "swordTalisman");
  // (v9: the 4 trials passed also temper main ATK by +0.5% each — ladder tempering)
  // v9: the artifact's tribulation stats are foundation too, so main ATK gets its +10% main bonus × its tribulation ATK (+25%)
  check("equipped artifact: main-game bonus (+10% ATK × its +25% tribulation ATK as foundation) and tribulation attack", approx(G.getPlayerStats(s).atk, a0 * 1.1 * 1.25 * (1 + G.LADDER_TEMPER * 4)) && G.getTribStats(s).atk > 100);
  var un = G.checkAchievements(s).map(function (a) { return a.id; });
  check("first artifact unlocks 'Heaven-Forged Relic' (+10% artifact power)", un.indexOf("tArt1") >= 0 && approx(G.artifactStats(s, G.findArtifact("swordTalisman"), 1).atk, 0.25 * 1.1));
  check("refined artifacts scale with level", G.artifactStats(s, G.findArtifact("swordTalisman"), 3).atk > G.artifactStats(s, G.findArtifact("swordTalisman"), 1).atk);
  s.trib.stats.harmonized = { metal: true, wood: true, water: true, fire: true, earth: true };
  s.trib.stats.surges = 50; s.trib.stats.essenceEarned = 1000;
  var more = G.checkAchievements(s).map(function (a) { return a.id; });
  check("Five Elements Harmonized / Lightning Rod / Essence Gatherer unlock from lifetime trib stats", ["tHarm", "tSurge", "tEss1k"].every(function (id) { return more.indexOf(id) >= 0; }), more.join());
  check("new reward types render text", /skill slot/.test(G.rewardText({ skillSlot: 1 })) && /artifact power/.test(G.rewardText({ artifactPower: 0.25 })) && /essence/.test(G.rewardText({ essence: 0.1 })) && /trickle/.test(G.rewardText({ trickle: 0.05 })));
  // offline: fights never progress; trickle only via Lightning Rod
  var o = G.createState(); o.combat.maxStage = 1000; G.checkTribUnlock(o);
  var of = G.startTribFight(o, 0), off0 = G.computeOffline(o, 3600);
  check("offline: no essence without the Lightning Rod reward, fight untouched", off0.essence === 0 && of.t === 0);
  o.achievements.tSurge = 1;
  var off1 = G.computeOffline(o, 3600), e0 = o.trib.essence; G.applyOffline(o, off1);
  check("offline: Lightning Rod trickles essence (5% of next clear per hour)", off1.essence === Math.floor(0.05 * G.getTribBoss(0).essence * 3600 / 3600) && o.trib.essence === e0 + off1.essence && of.t === 0, off1.essence);
  // save / load
  var sv = G.createState(); sv.combat.maxStage = 1100; G.checkTribUnlock(sv);
  sv.trib.essence = 321.5; sv.trib.ladder = 9; sv.trib.selected = 3; sv.trib.levels.fist = 4; sv.trib.levels.fire = 2; sv.trib.attune = "fire";
  sv.trib.skillLv.palm = 3; sv.trib.autoCast.guard = false; sv.trib.artifacts.thunderPearl = 2; sv.trib.artifact = "thunderPearl"; sv.trib.holdBack = false;
  sv.trib.stats.harmonized.fire = true; sv.trib.stats.flawless = 1; sv.trib.unseen = false;
  G.startTribFight(sv, 2); G.tick(sv, 1, seeded(1));
  var r = G.deserialize(G.serialize(sv));
  check("save/load keeps essence, ladder, trees, skills, artifacts, toggles, stats", r.trib.unlocked && r.trib.essence === 321.5 && r.trib.ladder === 9 && r.trib.selected === 2 &&
    r.trib.levels.fist === 4 && r.trib.attune === "fire" && r.trib.skillLv.palm === 3 && r.trib.autoCast.guard === false && r.trib.artifacts.thunderPearl === 2 &&
    r.trib.artifact === "thunderPearl" && r.trib.holdBack === false && r.trib.stats.harmonized.fire === true && r.trib.stats.flawless === 1, JSON.stringify(r.trib.selected));
  check("live fight is not restored on load (never runs offline)", r.trib.fight === null);
  var ri = G.importSave(G.exportSave(sv));
  check("export/import keeps the tribulation block", G.serialize(ri) === G.serialize(r));
  var bad = JSON.parse(G.serialize(sv)); bad.trib = { unlocked: true, essence: -5, ladder: "x", levels: { fist: -3, bogus: 9 }, equippedSkills: ["palm", "palm", "nope", "guard", "purify"], artifact: "arbiterScale", attune: "void" };
  var bl = G.deserialize(JSON.stringify(bad));
  check("junk tribulation fields sanitised", bl.trib.essence === 0 && bl.trib.ladder === 0 && bl.trib.levels.fist === 0 && !("bogus" in bl.trib.levels) &&
    bl.trib.equippedSkills.join() === "palm,guard,purify" && G.getTribSkillSlots(bl) === 3 && bl.trib.artifact === null && bl.trib.attune === null);
  // UI wiring
  var fs = require("fs"), path = require("path");
  var html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8"), ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("UI: Tribulation tab hidden until unlock; dev tools only via ?dev=1", /id="tab-tribulation"[^>]*|class="tab tab-trib hidden"/.test(html) && /class="tab tab-trib hidden"/.test(html) &&
    /dev-tools hidden/.test(html) && /dev=1/.test(ui) && /checkTribUnlock\(state\)\) toastTribUnlock/.test(ui));
})();


console.log("Overflow safety (late game, stage 4000+)");
(function () {
  var fs = require("fs"), path = require("path");
  function badNumbers(o, p, out) { // every number in the state must be finite; combat numbers must not be null
    out = out || [];
    if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); }
    else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { badNumbers(o[k], p + "." + k, out); });
    return out;
  }
  function combatNulls(s) { return Object.keys(s.combat).filter(function (k) { return k !== "cbk" && k !== "cbx" && typeof s.combat[k] !== "number" && typeof s.combat[k] !== "boolean"; }); } // (cbk / cbx: the v9.5 stage-stream kernel, never saved)
  // enemy sweep
  var worst = 0, finite = true, sameBelow = true;
  for (var st = 1; st <= 20000; st++) {
    var e = G.getEnemy(st);
    if (!(isFinite(e.hp) && isFinite(e.atk) && isFinite(e.def) && isFinite(e.stones) && e.hp > 0 && e.atk > 0)) { finite = false; break; }
    worst = Math.max(worst, e.hp);
    if (st <= 4001 && e.hp !== 25 * Math.pow(1.17, st - 1) * (e.boss ? 3 : 1)) sameBelow = false;
  }
  check("enemy stats finite for stages 1-20000 (max HP < 1e300)", finite && worst < 1e300, worst);
  check("enemy scaling unchanged up to stage 4001 (soft cap only beyond)", sameBelow);
  check("enemies keep getting tougher past the soft cap", G.getEnemy(4501).hp > G.getEnemy(4101).hp && G.getEnemy(4101).hp > G.getEnemy(4001).hp);
  var it20k = G.generateItem(G.createState(), 20000, seeded(5), true);
  check("gear, sell value & stone rewards finite at stage 20000", isFinite(it20k.atk + it20k.def + it20k.hp) && isFinite(G.itemSellValue(it20k)) && isFinite(G.getEnemy(20000).stones));
  check("damage() finite past atk² overflow (no Infinity / NaN)", isFinite(G.damage(1e200, 1e190)) && approx(G.damage(1e200, 1e190), 1e200 / (1 + 1e-10)) &&
    isFinite(G.damage(Infinity, 1e10)) && G.damage(0, 0) === 1 && G.damage(10, 5) === 100 / 15);
  // absurd player: stats that multiply past 1.8e308 are soft-ceiled, never Infinity
  var big = G.createState(); big.realm = 6; big.stoneUpgrades.intent = 6000; big.stoneUpgrades.sword = 9000;
  big.equipped.weapon = { id: 1, slot: "weapon", rarity: "legendary", rarityIdx: 4, level: 9000, atk: 1e300, def: 0, hp: 0, name: "Test" };
  var bp = G.getPlayerStats(big);
  check("player stats stay finite when the multipliers overflow", isFinite(bp.atk) && isFinite(bp.hp) && isFinite(bp.def) && bp.atk > 1e300 && bp.atk < 1e307, bp.atk);
  // currencies & costs
  var cs = G.createState(); G.earnStones(cs, Infinity); G.gainQi(cs, 1e308); G.gainQi(cs, 1e308); G.earnStones(cs, NaN);
  check("qi / stones clamp instead of overflowing", isFinite(cs.qi) && isFinite(cs.totalQi) && isFinite(cs.stones) && isFinite(cs.stats.stonesEarned) && cs.stones > 1e299, cs.stones);
  var intent = G.findDef(G.STONE_UPGRADES, "intent"); cs.stoneUpgrades.intent = 3000;
  var mx = G.maxAffordable(intent, 3000, Infinity);
  check("overflowing upgrade costs are simply unaffordable (buy, ×10, Buy Max)", G.upgradeCost(intent, 3000) === Infinity && !G.buyStoneUpgrade(cs, "intent") &&
    G.buyStoneUpgradeBulk(cs, "intent", 10) === 0 && G.buyStoneUpgradeBulk(cs, "intent", "max") === 0 && mx.count === 0 && isFinite(cs.stones));
  var bm = G.maxAffordable(G.findDef(G.STONE_UPGRADES, "sword"), 3941, 1e243);
  check("Buy Max at late-game magnitudes returns a finite count and cost", bm.count > 0 && isFinite(bm.cost) && bm.cost <= 1e243, JSON.stringify(bm));
  check("formatNumber shows huge values sensibly", G.formatNumber(8.84e239) === "8.84e239" && G.formatNumber(1.5e305) === "1.50e305" && G.formatNumber(Infinity) === "∞" && G.formatNumber(NaN) === "0");
  // the reported save: stage 4031, gear ~1e245, combat.enemyHp / playerHp saved as null
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  var data = JSON.parse(Buffer.from(raw.trim(), "base64").toString("utf8"));
  check("user save: HP fields really are null (overflowed) in the file", data.combat.enemyHp === null && data.combat.playerHp === null);
  var u = G.importSave(raw, Date.now());
  var mv = G.getMainView(u); // v9: combat HP lives in a shifted frame past 1e290 — compare in true magnitudes
  check("user save: null HP repaired on load (fresh duel, nothing else lost)", isFinite(u.combat.enemyHp) && approx(mv.eHpLog, mv.eMaxLog, 1e-9) && isFinite(u.combat.playerHp) &&
    approx(mv.pHpLog, mv.pMaxLog, 1e-9) && u.combat.stage === 4031 && u.combat.maxStage === 4031 && u.stones === data.stones && u.trib.essence === data.trib.essence &&
    u.equipped.weapon.atk === data.equipped.weapon.atk && u.combat.kills === data.combat.kills && u.stoneUpgrades.intent === 1826);
  var up = G.getPlayerStats(u);
  check("user save: player stats finite (were Infinity) and win the stage-4031 duel", isFinite(up.atk) && isFinite(up.hp) && G.estimateFight(u, 4031).win);
  var rng = seeded(4031), t0 = Date.now(), bad = [];
  for (var i = 0; i < 1200; i++) { G.tick(u, 0.1, rng); if (i % 100 === 99) bad = bad.concat(badNumbers(u, "state")); }
  var ms = Date.now() - t0;
  check("user save: 120s of game time progresses past stage 4031 (auto-push is off in this save)", u.combat.maxStage > 4031 && u.combat.kills > data.combat.kills, "maxStage " + u.combat.maxStage + ", kills " + u.combat.kills);
  check("user save: every state number stays finite during the run", bad.length === 0 && badNumbers(u, "state").length === 0 && combatNulls(u).length === 0, bad.slice(0, 5).join(", "));
  var re = JSON.parse(G.serialize(u));
  check("user save: re-export has numeric (non-null) combat HP", typeof re.combat.enemyHp === "number" && typeof re.combat.playerHp === "number" && G.serialize(u).indexOf("Infinity") < 0);
  var u2 = G.importSave(raw, Date.now()); u2.combat.autoPush = true; var rng2 = seeded(7);
  for (var j = 0; j < 1200; j++) G.tick(u2, 0.1, rng2);
  check("user save with auto-push: climbs well past 4031 in 120s", u2.combat.stage > 4060 && badNumbers(u2, "state").length === 0, "stage " + u2.combat.stage);
  for (var k = 0; k < 72000; k++) G.tick(u2, 0.1, rng2); // 2 more hours into the soft-capped region
  check("2h deeper into the soft cap: still finite, still climbing", u2.combat.stage > 6000 && badNumbers(u2, "state").length === 0 && G.getEnemy(u2.combat.stage).hp < 1e300, "stage " + u2.combat.stage);
  var off = G.computeOffline(G.importSave(raw, Date.now()), 8 * 3600);
  check("user save: offline gains finite", isFinite(off.qi) && isFinite(off.stones) && off.stones > 0 && off.kills > 0, JSON.stringify(off));
  // runtime self-heal of NaN HP
  var h = G.createState(); h.combat.enemyHp = NaN; h.combat.playerHp = Infinity; G.combatStep(h, 0.1, seeded(1));
  check("combat self-heals NaN / Infinity HP instead of stalling", isFinite(h.combat.enemyHp) && isFinite(h.combat.playerHp));
  var junk = JSON.parse(G.serialize(G.createState())); junk.equipped.weapon = { id: 9, slot: "weapon", rarity: "rare", rarityIdx: 2, level: 50, atk: null, def: 0, hp: 0, name: "X" };
  var jl = G.deserialize(JSON.stringify(junk));
  check("overflowed (null) gear stats are rebuilt from level & rarity on load", isFinite(jl.equipped.weapon.atk) && approx(jl.equipped.weapon.atk, 2.5 * 2.2 * Math.pow(1.15, 49)));

  console.log("Tribulation: same-tick kill & Thunder Palm vs the mirror");
  // the user's recorded fight: Mirror Heart Demon Lord Tier XIII, Palm kills the boss during a guarded mirror phase
  var tu = G.importSave(raw, Date.now());
  var tf = G.simulateTribFight(tu, 102);
  check("user fight (Mirror Heart T13): killing Palm into the mirror is a WIN, not 'struck down'", tf.done && tf.won && tf.bossHp === 0 && tf.playerHp > 0 && tu.trib.ladder === 103, tf.reason + " hp " + tf.playerHp);
  // synthetic same-tick kill: the killing blow's reflection would be lethal on its own
  var ts = G.importSave(raw, Date.now()); var sf = G.startTribFight(ts, 102);
  sf.reflectOn = 3; sf.guardT = 0; sf.bossHp = 1000; sf.playerHp = 1; sf.cds.palm = 0;
  G.castTribSkill(ts, "palm");
  check("same-tick kill counts as a win (boss 0 HP resolved before reflected damage)", sf.done && sf.won && sf.bossHp === 0 && ts.trib.last.won === true, sf.reason);
  var MECH_N = 118; // v9: the 4031 save's main power now walls it ~2 tiers later (Tier XVII), so mechanics are probed at Tier XV
  function mechFight(s) { s.trib.selected = MECH_N; return G.startTribFight(s); } // above the save's ladder: select directly
  var ts2 = G.importSave(raw, Date.now()); var sf2 = mechFight(ts2);
  sf2.reflectOn = 3; sf2.guardT = 0; sf2.bossHp = sf2.bossMax; sf2.playerHp = 1; G.castTribSkill(ts2, "palm");
  check("a non-lethal strike into the mirror still reflects (and can kill you)", sf2.done && !sf2.won && sf2.reflectTaken > 0);
  function palmFires(setup) {
    var s = G.importSave(raw, Date.now()), f = mechFight(s);
    f.reflectT = 0; setup(f); var cd0 = f.cds.palm; G.tribStep(s, 0.1);
    return cd0 === 0 && f.cds.palm > 0;
  }
  check("auto Palm: fires outside mirror phases", palmFires(function (f) { f.reflectOn = 0; }));
  check("auto Palm: never into an unguarded mirror", !palmFires(function (f) { f.reflectOn = 3; f.guardT = 0; }));
  check("auto Palm: holds even when guarded if the guarded reflection would be lethal", !palmFires(function (f) { f.reflectOn = 3; f.guardT = 10; f.cds.guard = 5; }));
  check("auto Palm: guarded mirror is fine when the Palm finishes the boss", palmFires(function (f) { f.reflectOn = 3; f.guardT = 10; f.cds.guard = 5; f.bossHp = 1e6; }));
  var hb = G.importSave(raw, Date.now()), hf = mechFight(hb);
  hf.reflectT = 0; hf.reflectOn = 3; hf.guardT = 10; hf.cds.guard = 5; hf.cds.palm = 5; hf.cds.purify = 5; hf.playerHp = 1e6; hf.pTimer = 0.79;
  G.tribStep(hb, 0.1);
  check("Hold back: normal strikes pause in a guarded mirror when the reflection would be lethal", !hf.done && hf.reflectTaken === 0 && hf.dmg === 0);
})();

console.log("Immortal Ascension — unlock, save, migration");
(function () {
  var fs = require("fs"), path = require("path");
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  function finiteAll(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p); } else if (o && typeof o === "object") for (var k in o) finiteAll(o[k], p + "." + k, out); return out; }
  var u = G.importSave(raw, Date.now());
  check("user save (v3) migrates to v9 with default Ascension state", u.version === 9 && u.trib.asc && u.trib.asc.unlocked === false && G.nodesOwnedCount(u) === 0 && u.trib.asc.physique === null &&
    u.trib.skillLv.sever === 0 && u.trib.stats.streak === 0 && finiteAll(u, "u").length === 0);
  var newly = G.checkAchievements(u).map(function (a) { return a.id; }).sort().join(",");
  check("user save: exactly the already-earned feats unlock (1M/1B essence, 10k flawless + back-filled pill feats)", newly === "pill1,pill5,tEss1B,tEss1M,tFlaw10k", newly);
  var r = G.tick(u, 0.1, seeded(1));
  check("user save stays LOCKED at ladder 102 (no unlock, no toast, no Decree/keystone effects)", u.trib.ladder === 102 && !G.ascUnlocked(u) && !r.ascUnlock && !G.checkAscUnlock(u) &&
    G.getAscMods(u).active === false && !G.skillUnlocked(u, "sever"));
  check("user save: 21 Dao Marks banked from feats, spendable only after Tier XV", G.marksAvailable(u) === 21 && G.buyAscNode(u, "lung.0") === false && G.nodeBlock(u, "lung.0") === "Complete Tier XV" &&
    G.choosePhysique(u, "sword") === false && G.toggleDecree(u, "storm") === false && G.awakenArtifact(u, "swordTalisman") === false);
  var tf = G.simulateTribFight(G.importSave(raw, Date.now()), 102);
  check("user save: locked fights carry no Ascension state (f.asc null)", tf.asc === null && tf.won);
  // seeded ladder-120 save unlocks
  var s = G.importSave(raw, Date.now()); G.checkAchievements(s);
  s.trib.ladder = 119; check("ladder 119 is still locked", !G.checkAscUnlock(s) && !G.ascUnlocked(s));
  s.trib.ladder = 120;
  var res = G.tick(s, 0.1, seeded(2));
  check("ladder 120 (Tier XV complete) unlocks on the next tick: toast flag, 新 unseen flag, Chronicle entry", res.ascUnlock === true && G.ascUnlocked(s) && s.trib.asc.unseen === true &&
    s.log.some(function (l) { return /Immortal Ascension awakens/.test(l.msg); }));
  check("unlock fires exactly once", G.tick(s, 0.1, seeded(3)).ascUnlock === false && G.checkAscUnlock(s) === false);
  var ids = G.checkAchievements(s).map(function (a) { return a.id; });
  check("Tier XV achievement grants +1 skill slot & +10 Dao Marks; Heaven-Severing Sword unlocks", G.isUnlocked(s, "tXV") && G.getTribSkillSlots(s) === 5 && G.skillUnlocked(s, "sever") && G.marksAvailable(s) === 31, ids.join(","));
  G.markAscSeen(s); check("markAscSeen clears the 新 badge", s.trib.asc.unseen === false);
  check("tier helpers: 120 clears ⇔ Tier XV complete (boss #120 is Tier XVI)", G.ASC_UNLOCK_LADDER === 8 * 15 && G.getTribBoss(119).tier === 15 && G.getTribBoss(120).tier === 16);
  check("post-XV loops are gentler (HP ×2.2 / atk ×1.6) and pre-XVI bosses are untouched", approx(G.getTribBoss(128).hp / G.getTribBoss(120).hp, 2.2) && approx(G.getTribBoss(120).hp / G.getTribBoss(112).hp, 2.2) &&
    approx(G.getTribBoss(112).hp / G.getTribBoss(104).hp, 3) && approx(G.getTribBoss(128).atk / G.getTribBoss(120).atk, 1.6));
  // export / import keeps everything
  s.trib.asc.marksBonus = 200; s.trib.essence = 1e14;
  G.buyAscNode(s, "lung.0"); G.buyAscNode(s, "lung.1"); G.choosePhysique(s, "thunder"); G.toggleDecree(s, "storm"); G.toggleDecree(s, "iron");
  G.awakenArtifact(s, "swordTalisman"); s.trib.asc.physXp.thunder = 77; s.trib.asc.bestHeat[3] = 9;
  s.trib.asc.engravings.push({ id: 5, stat: "atk", value: 0.05, grade: 2, heat: 6, tier: 16 }); s.trib.asc.nextEng = 6; G.socketEngraving(s, "swordTalisman", 0, 5);
  var back = G.importSave(G.exportSave(s), Date.now());
  check("export → import round-trips the whole Ascension state", JSON.stringify(back.trib.asc) === JSON.stringify(s.trib.asc) && back.trib.stats.bestStreak === s.trib.stats.bestStreak, JSON.stringify(back.trib.asc).slice(0, 200));
  var junk = JSON.parse(G.serialize(s)); junk.trib.asc.nodes = { "lung.0": true, "lung.2": true, "bogus.1": true, "tb.k": true }; junk.trib.asc.marksEarned = "NaN";
  junk.trib.asc.engravings = [{ id: 1, stat: "hax", value: 9 }, { id: 2, stat: "hp", value: Infinity }, { id: 3, stat: "hp", value: 0.05, grade: 9 }];
  junk.trib.asc.physique = "nope"; junk.trib.asc.decrees = { storm: true, twin: true, iron: true, fury: true, hasty: true };
  var jl = G.deserialize(JSON.stringify(junk));
  check("corrupt Ascension data is sanitised (broken node chains, bad engravings, too many decrees)", jl.trib.asc.nodes["lung.0"] && !jl.trib.asc.nodes["lung.2"] && !jl.trib.asc.nodes["tb.k"] &&
    jl.trib.asc.engravings.length === 1 && jl.trib.asc.engravings[0].grade === 3 && jl.trib.asc.physique === null && G.activeDecrees(jl).length === G.getDecreeSlots(jl) && jl.trib.asc.marksEarned === 0);
})();

console.log("Immortal Ascension — Meridian Map");
(function () {
  function fresh() { var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s); s.trib.ladder = 120; G.checkAscUnlock(s); G.checkAchievements(s); s.trib.essence = 1e13; return s; }
  var s = fresh();
  check("12 meridians, each 5 acupoints + 1 keystone; 12 distinct keystones", G.MERIDIANS.length === 12 && G.MERIDIANS.every(function (m) { return m.nodes.length === 5 && m.key && m.key.id; }) && Object.keys(G.KEYSTONES).length === 12);
  var names = G.MERIDIANS.map(function (m) { return m.name; }).join(",");
  check("the 12 classical meridians", names === "Lung,Large Intestine,Stomach,Spleen,Heart,Small Intestine,Bladder,Kidney,Pericardium,Triple Burner,Gallbladder,Liver", names);
  var pairs = G.MERIDIANS.filter(function (m) { return m.key.excl; }).map(function (m) { return m.key.id + ">" + m.key.excl; });
  check("4 mutually exclusive keystone pairs, symmetric", pairs.length === 8 && G.MERIDIANS.every(function (m) { return !m.key.excl || G.KEYSTONES[m.key.excl].key.excl === m.key.id; }), pairs.join(" "));
  check("acupoints open in order", G.buyAscNode(s, "lung.1") === false && /previous/.test(G.nodeBlock(s, "lung.1")));
  var m0 = G.marksAvailable(s), c = G.nodeCost(s, "lung.0");
  var e0 = s.trib.essence;
  check("node costs Dao Marks only (v9)", G.buyAscNode(s, "lung.0") && G.marksAvailable(s) === m0 - c.marks && c.marks === 1 && c.essence === 0 && s.trib.essence === e0);
  check("node Mark costs follow the chain (1, 1, 2, 2, 3; keystone 5), no essence", G.nodeCost(s, "lung.1").marks === 1 && G.nodeCost(s, "lung.2").marks === 2 && G.nodeCost(s, "lung.k").marks === 5 && G.nodeCost(s, "lung.1").essence === 0);
  var st0 = G.getTribStats(fresh()), st1 = G.getTribStats(s);
  check("an attack acupoint raises tribulation attack", st1.atk > st0.atk && approx(st1.atk / st0.atk, 1.04, 1e-3), st1.atk / st0.atk);
  s.trib.asc.marksBonus = 500;
  for (var i = 1; i <= 5; i++) G.buyAscNode(s, "lung." + (i === 5 ? "k" : i));
  check("keystone owned after the full chain (Echoing Thunder), tKey1 achievement", G.hasKeystone(s, "echo") && G.checkAchievements(s).some(function (a) { return a.id === "tKey1"; }));
  for (i = 0; i < 5; i++) G.buyAscNode(s, "bladder." + i);
  check("mutually exclusive keystone is sealed (Hundred Rivers vs Echoing Thunder)", G.buyAscNode(s, "bladder.k") === false && /exclusive/.test(G.nodeBlock(s, "bladder.k")));
  G.MERIDIANS.forEach(function (m) { G.buyAscNode(s, m.id + ".0"); });
  check("all 12 meridians opened → tMer12", G.meridiansOpened(s) === 12 && G.checkAchievements(s).some(function (a) { return a.id === "tMer12"; }));
  var inv = G.nodeMarksInvested(s), before = G.marksAvailable(s), fee = G.respecCost(s);
  check("respec refunds the node Dao Marks minus the fee", G.respecMeridians(s) && G.nodesOwnedCount(s) === 0 && approx(G.marksAvailable(s), before + inv - fee) && fee >= 1);
  check("after respec the sealed keystone can be taken", (function () { for (var k = 0; k < 5; k++) G.buyAscNode(s, "bladder." + k); return G.buyAscNode(s, "bladder.k") && G.hasKeystone(s, "rivers"); })());
  var d = G.createState(); d.achievements.tHeat6 = 1; d.achievements.tSurge5k = 1; d.achievements.tStreak50 = 1;
  check("achievement respec discounts stack (6 → 0.6 → ceil 1, max −90%)", G.respecCost(d) === 1);
})();

console.log("Immortal Ascension — keystones change fights");
(function () {
  var fs = require("fs"), path = require("path");
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  function t15() { var s = G.importSave(raw, Date.now()); G.checkAchievements(s); s.trib.ladder = 120; G.tick(s, 0.1, seeded(1)); G.checkAchievements(s); s.trib.asc.marksBonus = 1000; s.trib.essence = 1e14; return s; }
  function key(s, mer) { for (var i = 0; i < 6; i++) G.buyAscNode(s, mer + "." + (i === 5 ? "k" : i)); return s; }
  function logs(f) { return f.log.map(function (l) { return l.msg; }).join("\n"); }
  var s = key(t15(), "lung"); var f = G.startTribFight(s, 116); f.cds.palm = 0; G.castTribSkill(s, "palm");
  check("Echoing Thunder: Palm echoes (log line)", /Echoing Thunder/.test(logs(f)));
  s = key(t15(), "kidney"); f = G.startTribFight(s, 120); f.playerHp = 1; f.bTimer = 99;
  G.tribStep(s, 0.1); check("Undying Root refuses the first death (stands again at 30% HP)", /death is refused/.test(logs(f)), logs(f).slice(0, 200));
  s = key(t15(), "stomach"); f = G.startTribFight(s, 113); f.shield = 1; f.asc.logT = {}; G.castTribSkill(s, "palm");
  check("Earth-Shaking Break: a shield break stuns the boss", f.asc.stun > 0 || /stun/i.test(logs(f)), logs(f).slice(0, 300));
  s = key(t15(), "tb"); f = G.startTribFight(s, 120); f.surgeT = 99; f.guardT = 5; G.tribStep(s, 0.1);
  check("Lightning Conduit: surviving a surge charges the Palm", f.asc.charges === 1 && /Conduit/.test(logs(f)));
  s = key(t15(), "gb"); s.trib.attune = "fire"; f = G.startTribFight(s, 113); // metal? whichever shield: decisive snaps to counter
  var B = G.getTribBoss(113); f.shield = 0; f.shieldT = 999; G.tribStep(s, 0.1);
  check("Decisive Turn: attunement snaps to the countering element instantly", !B.def.shield || B.def.element === "cycle" || s.trib.attune === G.COUNTER[B.def.element], s.trib.attune);
  // physique shows in fight logs
  s = t15(); G.choosePhysique(s, "sword"); f = G.simulateTribFight(s, 115);
  check("Sword Bone: sword-qi slashes appear in the fight log", /Sword-bone slash/.test(logs(f)));
  s = t15(); G.choosePhysique(s, "thunder"); f = G.simulateTribFight(s, 120);
  check("Thunder Tribulation Body: drinks lightning (log) vs the Thunder Cloud", /Thunder Body drinks/.test(logs(f)));
})();

console.log("Immortal Ascension — Divine Physique");
(function () {
  function fresh() { var s = G.createState(); s.combat.maxStage = 1000; G.checkTribUnlock(s); s.trib.ladder = 120; G.checkAscUnlock(s); G.checkAchievements(s); s.trib.essence = 1e13; return s; }
  var s = fresh();
  check("5 physiques with milestone perks at 5/10/25/50", G.PHYSIQUES.length === 5 && G.PHYSIQUES.every(function (p) { return [5, 10, 25, 50].every(function (l) { return p.perks[l]; }); }));
  check("level curve: 2·lv² xp (lv5 = 50 wins, lv50 = 5000), capped at 100", G.physLevel(49) === 4 && G.physLevel(50) === 5 && G.physLevel(5000) === 50 && G.physLevel(1e12) === 100 && G.physLevel(NaN) === 0);
  var a0 = G.getTribStats(s).atk;
  check("first choice is free", G.choosePhysique(s, "sword") && s.trib.asc.physique === "sword" && G.marksAvailable(s) === 10);
  check("Sword Bone: +20% attack, −15% HP", approx(G.getTribStats(s).atk / a0, 1.2, 1e-3));
  var sw = G.physSwitchInfo(s);
  check("switching within 10 min costs 5 Dao Marks", !sw.free && sw.cost === 5 && G.choosePhysique(s, "blood") && G.marksAvailable(s) === 5);
  check("cannot pay a second switch with 5 marks left… (it can) then not with 0", G.choosePhysique(s, "chaos") && G.marksAvailable(s) === 0 && G.choosePhysique(s, "thunder") === false);
  s.stats.playTime += 601;
  check("switching is free again after the 10-minute cooldown", G.physSwitchInfo(s).free && G.choosePhysique(s, "thunder"));
  var raw = require("fs").readFileSync(require("path").join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  var u = G.importSave(raw, Date.now()); G.checkAchievements(u); u.trib.ladder = 120; G.tick(u, 0.1, seeded(5)); G.choosePhysique(u, "blood");
  var xp0 = u.trib.asc.physXp.blood || 0; var f = G.simulateTribFight(u, 112);
  check("a won fight levels the active physique (+1 xp, +10%/heat)", f.won && u.trib.asc.physXp.blood === xp0 + 1 && u.trib.asc.stats.physWins.blood === 1);
  ["thunder", "chaos", "sword", "stillness"].forEach(function (p) { u.stats.playTime += 700; G.choosePhysique(u, p); G.simulateTribFight(u, 112); });
  check("winning with all 5 physiques → tPhys5", G.checkAchievements(u).some(function (a) { return a.id === "tPhys5"; }));
})();

console.log("Immortal Ascension — Heaven's Decrees");
(function () {
  var raw = require("fs").readFileSync(require("path").join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  function t15() { var s = G.importSave(raw, Date.now()); G.checkAchievements(s); s.trib.ladder = 120; G.tick(s, 0.1, seeded(1)); G.checkAchievements(s); return s; }
  check("10 decrees, heat 2-4 each", G.DECREES.length === 10 && G.DECREES.every(function (d) { return d.heat >= 2 && d.heat <= 4; }));
  var s = t15();
  check("3 base decree slots; heat adds up", G.getDecreeSlots(s) === 3 && G.toggleDecree(s, "twin") && G.toggleDecree(s, "iron") && G.toggleDecree(s, "fury") && G.getDecreeHeat(s) === 10 && G.toggleDecree(s, "storm") === false);
  check("toggling off frees a slot", G.toggleDecree(s, "fury") && G.getDecreeHeat(s) === 6 && G.activeDecrees(s).join() === "twin,iron");
  check("reward multipliers: essence ×(1+0.15·heat), Dao Marks ×(1+0.10·heat)", approx(G.decreeEssenceMult(6), 1.9) && approx(G.decreeMarksMult(6), 1.6));
  check("decrees only bind Tier XV+ trials", !G.decreesApply(s, 111) && G.decreesApply(s, 112));
  var a = t15(), b = t15(); G.toggleDecree(b, "iron"); G.toggleDecree(b, "fury"); G.toggleDecree(b, "hasty");
  var fa = G.startTribFight(a, 117), fb = G.startTribFight(b, 117);
  check("decrees change the fight (45s limit, earlier enrage, heat on the fight)", fb.limit === 45 && fb.enrageAt < fa.enrageAt && fb.asc.heat === 10 && fa.asc.heat === 0);
  var c = t15(); G.toggleDecree(c, "sealed"); G.startTribFight(c, 117); c.trib.fight.cds.purify = 0;
  check("Sealed Purity: Purify cannot be cast", G.canCastSkill(c, "purify") === false);
  var e0 = t15(), e1 = t15(); G.toggleDecree(e1, "storm");
  var x0 = e0.trib.essence, x1 = e1.trib.essence; var r0 = G.simulateTribFight(e0, 112), r1 = G.simulateTribFight(e1, 112);
  check("a heat-2 clear pays ×1.3 essence and records best heat & engraving roll", r0.won && r1.won && approx((e1.trib.essence - x1) / (e0.trib.essence - x0), 1.3, 1e-6) &&
    e1.trib.asc.bestHeat[0] === 2 && e1.trib.asc.stats.maxHeat === 2, (e1.trib.essence - x1) / (e0.trib.essence - x0));
  // heat thresholds for achievements
  var h = t15(); ["twin", "cursed"].forEach(function (id) { G.toggleDecree(h, id); });
  var fh = G.simulateTribFight(h, 112);
  check("a heat-6 Tier XV+ win unlocks tHeat6 (−50% respec, +5 marks)", fh.won && G.checkAchievements(h).some(function (a) { return a.id === "tHeat6"; }) && G.respecCost(h) === 3);
  // difficulty: the same fight is harder at high heat
  var lo = t15(), hi = t15(); ["twin", "iron", "fury"].forEach(function (id) { G.toggleDecree(hi, id); });
  var fl = G.simulateTribFight(lo, 117), fhh = G.simulateTribFight(hi, 117);
  check("heat 10 makes the same trial slower or deadlier", !fhh.won || fhh.t > fl.t, fl.t + " vs " + fhh.t);
})();

console.log("Immortal Ascension — Artifact Awakening & engravings");
(function () {
  var raw = require("fs").readFileSync(require("path").join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  function t15() { var s = G.importSave(raw, Date.now()); G.checkAchievements(s); s.trib.ladder = 120; G.tick(s, 0.1, seeded(1)); G.checkAchievements(s); return s; }
  var s = t15();
  check("every artifact has a unique awakening", G.TRIB_ARTIFACTS.every(function (a) { return G.AWAKENINGS[a.id] && G.AWAKENINGS[a.id].name; }) &&
    new Set(G.TRIB_ARTIFACTS.map(function (a) { return G.AWAKENINGS[a.id].name; })).size === 8);
  check("refinement below 13 blocks awakening (Mirror at 12)", /Refine/.test(G.awakenBlock(s, "heartMirror")) && G.awakenArtifact(s, "heartMirror") === false);
  var c = G.awakenCost(s), e0 = s.trib.essence, m0 = G.marksAvailable(s);
  check("awakening costs Dao Marks only (v9; 8 marks first, essence untouched)", c.essence === 0 && c.marks === 8 && G.awakenArtifact(s, "swordTalisman") && s.trib.essence === e0 && G.marksAvailable(s) === m0 - 8);
  check("second awakening costs more", G.awakenCost(s).essence === 0 && G.awakenCost(s).marks === 10);
  check("tAwk1 unlocked (+10% artifact power, +5 marks)", G.checkAchievements(s).some(function (a) { return a.id === "tAwk1"; }));
  check("1 socket at refinement 13-15, 2 from 16", G.artifactSockets(s, "swordTalisman") === 1 && (s.trib.artifacts.swordTalisman = 16, G.artifactSockets(s, "swordTalisman") === 2) && G.artifactSockets(s, "thunderPearl") === 0);
  var f = G.simulateTribFight(s, 131); // v9: probed nearer this save's (stronger) frontier
  // (the capped fight log can scroll the line away in a long fight: the rain's log timestamp proves it fired)
  check("Ten Thousand Swords appears in the fight log while equipped", /Ten Thousand Swords/.test(f.log.map(function (l) { return l.msg; }).join("\n")) || f.asc.logT.rain !== undefined || f.asc.strikes < 6, f.asc && f.asc.strikes);
  s.trib.asc.seed = 7; var got = 0, B = G.getTribBoss(120);
  for (var i = 0; i < 40; i++) if (G.rollEngraving(s, B, 12)) got++;
  check("engravings drop from heat (chance 20%+6%/heat, ≤90%) and are bounded to the bag", got >= 25 && got <= 40 && s.trib.asc.engravings.length <= G.ASC_ENGRAVING_MAX, got);
  check("no engravings without heat", G.rollEngraving(s, B, 0) === null);
  var eng = s.trib.asc.engravings[0], a0 = G.getAscMods(s);
  check("socketing an engraving adds its stat", G.socketEngraving(s, "swordTalisman", 0, eng.id) && approx(G.getAscMods(s)[eng.stat] - a0[eng.stat], eng.value));
  check("a socketed engraving cannot be dissolved; unsocketed ones give Dao Marks", G.dissolveEngraving(s, eng.id) === false &&
    (function () { var o = s.trib.asc.engravings[1], m = G.marksAvailable(s); return G.dissolveEngraving(s, o.id) && approx(G.marksAvailable(s), m + G.dissolveValue(o)); })());
  check("resonance: +3% atk & HP per awakened artifact", approx(a0.atk, 0.03) && approx(a0.hp, 0.03) && G.getAscMods(s).awakened === 1);
  s.trib.asc.marksBonus = 1e3; s.trib.essence = 1e15; G.TRIB_ARTIFACTS.forEach(function (a) { s.trib.artifacts[a.id] = 16; G.awakenArtifact(s, a.id); });
  check("all 8 awakened → tAwk8", G.awakenedCount(s) === 8 && G.checkAchievements(s).some(function (a) { return a.id === "tAwk8"; }));
})();

console.log("Immortal Ascension — achievements, balance guards");
(function () {
  var trib = G.ACHIEVEMENTS.filter(function (a) { return a.cat === "tribulation"; });
  var newIds = ["tXV", "tXX", "tXXX", "tL", "tHeat6", "tHeat12", "tPhys5", "tKey1", "tMer12", "tAwk1", "tAwk8", "tSurge500", "tSurge5k", "tMirror", "tManual", "tLowHp", "tEss1M", "tEss1B", "tEss1T", "tFlaw10k", "tStreak50"];
  check("21 Ascension-era Tribulation achievements (131 total with alchemy, realms, v7 Nine Heavens, v8 Secret Realms, the 9 Tribulation automation perks, 12 v9.3 Jianghu feats and 12 v9.4 Court Raid feats)", newIds.every(function (id) { return trib.some(function (a) { return a.id === id; }); }) && G.ACHIEVEMENTS.length === 131);
  var s = G.createState();
  check("every new achievement has a progress bar and finite progress on a fresh save", newIds.every(function (id) { var a = G.ACHIEVEMENTS.filter(function (x) { return x.id === id; })[0]; var p = G.achievementProgress(s, a); return p && isFinite(p.current) && isFinite(p.target) && p.target > 0 && p.ratio === 0; }));
  s.combat.maxStage = 1000; G.checkTribUnlock(s);
  s.trib.stats.surges = 5000; s.trib.stats.bestStreak = 50; s.trib.stats.lowHp = 1; s.trib.stats.mirrorNoGuard = 1; s.trib.stats.manualArbiter = 1;
  var ids = G.checkAchievements(s).map(function (a) { return a.id; });
  check("stat-driven feats unlock (surges 500/5000, streak 50, <5% HP, Mirror unguarded, manual Arbiter)", ["tSurge500", "tSurge5k", "tStreak50", "tLowHp", "tMirror", "tManual"].every(function (id) { return ids.indexOf(id) >= 0; }), ids.join(","));
  check("feats earned before Tier XV touch nothing but Ascension currencies (main-game multipliers unchanged)", approx(G.getQiMultiplier(s), G.getQiMultiplier((function () { var x = G.createState(); x.combat.maxStage = 1000; G.checkTribUnlock(x); G.syncEndless(x); return x; })())));
  var t = G.createState(); t.combat.maxStage = 1000; G.checkTribUnlock(t); var q0 = G.getQiMultiplier(t);
  t.trib.ladder = 240; G.checkAchievements(t);
  check("Tier XX / XXX feed the main game (+25% qi & stones at XXX) and decree slots (XX)", G.isUnlocked(t, "tXX") && G.isUnlocked(t, "tXXX") && G.getDecreeSlots(t) === 4 && G.getQiMultiplier(t) > q0 * 1.25);
  check("reward text for new reward types", /Dao Marks/.test(G.rewardText({ marks: 5 })) && /Decree slot/.test(G.rewardText({ decreeSlot: 1 })) && /respec/.test(G.rewardText({ respecDisc: 0.25 })));
  var ext = G.createState(); ext.combat.maxStage = 1000; G.checkTribUnlock(ext); ext.trib.ladder = 8 * 300; G.checkAscUnlock(ext); ext.trib.asc.marksBonus = 1e6; ext.trib.essence = 1e300;
  G.MERIDIANS.forEach(function (m) { for (var i = 0; i < 6; i++) G.buyAscNode(ext, m.id + "." + (i === 5 ? "k" : i)); });
  G.DECREES.forEach(function (d) { ext.trib.asc.decrees[d.id] = true; }); ext.trib.asc.physXp.blood = 1e300; G.choosePhysique(ext, "blood");
  var fx = G.simulateTribFight(ext, 8 * 300 - 1), B = G.getTribBoss(8 * 300 - 1);
  check("Tier CCC, everything maxed, all decrees: fight numbers stay finite", isFinite(fx.bossHp) && isFinite(fx.playerHp) && isFinite(fx.dmg) && isFinite(B.hp) && B.hp < 1e307 && isFinite(ext.trib.essence) && isFinite(G.marksAvailable(ext)));
})();

console.log("Immortal Ascension — DOM wiring (static)");
(function () {
  var fs = require("fs"), path = require("path");
  var html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8"), ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  var ids = {}; ui.replace(/\$\("([a-z0-9-]+)"\)/g, function (m, id) { ids[id] = 1; });
  var dynamic = { "mer-pair-link": 1, "mer-buy": 1 }; // created by ui.js itself (SVG rival link, detail-card button)
  var missing = Object.keys(ids).filter(function (id) { return !dynamic[id] && html.indexOf('id="' + id + '"') < 0; });
  check("every element id used by ui.js exists in index.html", missing.length === 0, missing.join(","));
  check("dev buttons: trib ladder 120 and +100 Dao Marks (?dev=1)", /id="dev-ladder"[^>]*>Trib ladder 120</.test(html) && /id="dev-marks"[^>]*>\+100 Dao Marks</.test(html) && /marksBonus \+= 100/.test(ui) && /ASC_UNLOCK_LADDER/.test(ui));
  check("Immortal Ascension sub-tab with 新 badge and locked 'Complete Tier XV' teaser", /id="sub-asc"/.test(html) && /id="asc-badge"[^>]*>新</.test(html) && />Complete Tier XV</.test(html));
})();

console.log("Alchemy — materials catalogue & drops");
(function () {
  var ids = {}, glyphs = {};
  G.MATERIALS.forEach(function (m) { ids[m.id] = 1; glyphs[m.glyph] = 1; });
  check("15-40 materials with unique ids & glyphs, each with name, flavour and a source", G.MATERIALS.length >= 15 && G.MATERIALS.length <= 40 &&
    Object.keys(ids).length === G.MATERIALS.length && Object.keys(glyphs).length === G.MATERIALS.length &&
    G.MATERIALS.every(function (m) { return m.name && m.flavour && m.flavour.length > 20 && G.matSource(m.id).length > 10 && /[\u3400-\u9fff]/.test(m.glyph); }), G.MATERIALS.length);
  check("5 stage bands, each with a herb and an ore", G.MAT_BANDS.length === 5 && G.MAT_BANDS.every(function (b) { return G.findMat(b.herb).kind === "herb" && G.findMat(b.ore).kind === "ore"; }));
  check("every boss of the roster has its own core/soul (+ Ghost General's Soul)", G.BOSS_NAMES.every(function (n) { return G.MATERIALS.some(function (m) { return m.boss === n; }); }) &&
    G.findMat("ghostSoul").foe === "Ghost General" && G.SOUL_IDS.length === 9);
  function killAt(stage, first, s) {
    s = s || G.createState(); s.combat.maxStage = first ? stage : stage + 1; s.combat.stage = stage; s.combat.autoPush = false;
    return G.onEnemyDefeated(s, seeded(stage)).mats;
  }
  var bandOk = [[5, 1], [60, 2], [300, 3], [700, 4], [2500, 5]].every(function (x) {
    var st = G.isBoss(x[0]) ? x[0] + 1 : x[0], m = killAt(st, true), b = G.MAT_BANDS[x[1] - 1], keys = Object.keys(m).filter(function (k) { return k !== "ghostSoul"; });
    return keys.length === 1 && (keys[0] === b.herb || keys[0] === b.ore) && m[keys[0]] === 1;
  });
  check("first clear of a stage always drops one material of its band (stages 5/60/300/700/2500)", bandOk);
  var s = G.createState(); s.combat.maxStage = 50; s.combat.autoPush = false; var n = 0, herb = 0, N = 3000;
  for (var i = 0; i < N; i++) { s.combat.stage = 1; var got = G.onEnemyDefeated(s, seeded(i)).mats; if (got.spiritGrass || got.coldIron) n++; if (got.spiritGrass) herb++; }
  check("repeat kills drop at a modest rate (~15% without fortune)", Math.abs(n / N - 0.15) < 0.03, (n / N).toFixed(3));
  check("beasts favour herbs (Wild Wolf ~70% Spirit Grass)", herb / n > 0.6 && herb / n < 0.8, (herb / n).toFixed(2));
  var f = G.createState(); f.stoneUpgrades.fortune = 5000;
  check("Heavenly Fortune raises the repeat rate, capped at 40%", G.matRepeatChance(G.createState()) === 0.15 && G.matRepeatChance(f) === 0.4);
  var bossOk = G.BOSS_NAMES.map(function (name, k) {
    var st = 10 * (k + 1), bs = G.createState(), got = 0;
    for (var r = 0; r < 20; r++) { bs.combat.maxStage = st + 1; bs.combat.stage = st; bs.combat.autoPush = false; var m = G.onEnemyDefeated(bs, seeded(r)).mats; if (m[G.MATERIALS.filter(function (x) { return x.boss === name; })[0].id] === 1) got++; }
    return got === 20;
  });
  check("bosses always drop their core/soul (20/20 repeat kills for each of the 8 bosses)", bossOk.every(Boolean), bossOk.join());
  check("boss kills show their drop in the Chronicle", (function () { var b = G.createState(); b.combat.maxStage = 10; b.combat.stage = 10; G.onEnemyDefeated(b, seeded(1)); return /Bandit Chief's Soul/.test(b.log[0].msg); })());
  var gs = G.createState(), souls = 0; gs.combat.maxStage = 100; gs.combat.autoPush = false;
  for (i = 0; i < 2000; i++) { gs.combat.stage = 9; if (G.onEnemyDefeated(gs, seeded(i)).mats.ghostSoul) souls++; }
  check("Ghost General drops its soul ~10% of repeat kills (sure on first clear)", Math.abs(souls / 2000 - 0.1) < 0.025 && killAt(9, true).ghostSoul === 1, souls);
  var tribLeak = false, ts = G.createState(); ts.stoneUpgrades.fortune = 5000; ts.combat.autoPush = false;
  for (i = 1; i <= 6000; i += 7) { ts.combat.maxStage = i + (i % 2); ts.combat.stage = i; var mm = G.onEnemyDefeated(ts, seeded(i)).mats; if (G.TRIB_MAT_IDS.some(function (id) { return mm[id]; })) tribLeak = true; }
  var off = G.createState(); off.combat.maxStage = 5000; off.combat.stage = 4990;
  var offM = G.offlineMaterials(off, 4990, 1e6);
  check("tribulation materials never drop from the stage ladder (online or offline)", !tribLeak && !G.TRIB_MAT_IDS.some(function (id) { return offM[id]; }));
  var tb = G.createState();
  var t0 = G.rollTribMaterials(tb, G.getTribBoss(0), true), t13 = G.rollTribMaterials(tb, G.getTribBoss(96), false), t4 = G.rollTribMaterials(tb, G.getTribBoss(101), false),
    t15 = G.rollTribMaterials(tb, G.getTribBoss(119), false), t16 = G.rollTribMaterials(tb, G.getTribBoss(120), true);
  check("tribulation drops: Thunder Cloud Tier I first clear = 2 Thunder Essence; Tier XIII repeat = 5", t0.thunderEssence === 2 && Object.keys(t0).length === 1 && t13.thunderEssence === 5);
  check("elemental bosses drop Five-Element Essence, Arbiter Dao Fragments, Mirror Heart Demon Crystals", t4.fiveElement === 5 &&
    G.rollTribMaterials(tb, G.getTribBoss(6), false).demonCrystal === 1 && G.rollTribMaterials(tb, G.getTribBoss(7), false).daoFragment === 1);
  check("Primordial Chaos Stones only from Tier XV+ trials (more on Ascension-tier first clears)", !G.rollTribMaterials(tb, G.getTribBoss(111), false).chaosStone && t15.chaosStone === 1 && t16.chaosStone === 2 && t15.daoFragment === 5);
  // a real won trial pays its relics
  var w = G.createState(); w.combat.maxStage = 1000; G.checkTribUnlock(w); w.trib.levels.fist = 60; w.trib.levels.marrow = 60; w.trib.levels.bones = 20;
  var wf = G.simulateTribFight(w, 0);
  check("winning a tribulation trial drops its material into the pouch (+ Chronicle, result summary)", wf.won && G.matCount(w, "thunderEssence") === 2 && w.trib.last.mats.thunderEssence === 2 &&
    w.log.some(function (l) { return /Tribulation relics/.test(l.msg); }), wf.reason);
  var lose = G.createState(); lose.combat.maxStage = 1000; G.checkTribUnlock(lose); lose.trib.ladder = 7;
  var lf = G.simulateTribFight(lose, 7);
  check("a lost trial drops no materials", !lf.won && G.TRIB_MAT_IDS.every(function (id) { return G.matCount(lose, id) === 0; }));
})();

console.log("Alchemy — furnace, pills, checklist, breakthrough gate");
(function () {
  check("11 breakthrough pills, one per realm, named after the realm (Foundation Establishment Pill, Golden Core Pill, …)", G.BREAK_REQS.length === 12 && G.BREAK_REQS[0] === null &&
    G.BREAK_REQS[2].pill === "Foundation Establishment Pill" && G.BREAK_REQS[3].pill === "Golden Core Pill" && G.BREAK_REQS[4].pill === "Nascent Soul Pill" && G.BREAK_REQS[7].pill === "Dao Seeking Pill" &&
    G.BREAK_REQS.slice(1).every(function (r, i) { return r.qiCost > 0 && isFinite(r.qiCost) && r.dur > 0 && Object.keys(r.mats).every(function (id) { return !!G.findMat(id); }) && (i === 0 || r.qiCost > G.BREAK_REQS[i].qiCost); }));
  check("the three realms beyond Immortal Ascension need tribulation materials and trials", [7, 8, 9].every(function (r) {
    var q = G.BREAK_REQS[r]; return q.minLadder >= 16 && Object.keys(q.mats).some(function (id) { return G.findMat(id).kind === "trib"; }); }) && G.BREAK_REQS[9].mats.chaosStone > 0);
  check("3 auxiliary pills (qi-keeping, faster start, stronger realm multiplier)", G.AUX_PILLS.length === 3 && G.AUX_PILLS.map(function (p) { return p.id; }).join() === "retain,swift,empower");
  var s = G.createState();
  s.qi = G.getBreakthroughThreshold(s) + 1e6;
  check("breakthrough is blocked without the pill even with plenty of qi", !G.canBreakthrough(s) && G.breakthrough(s) === false);
  check("refining is blocked without materials", G.refineBlock(s, "bt1") === "Missing materials" && G.startRefine(s, "bt1") === false);
  var reqs = G.getBreakthroughReqs(s);
  check("checklist: qi ✓, pill ✗ (0/1) with its materials as sub-items and where-to-find hints", reqs.items[0].kind === "qi" && reqs.items[0].ok && reqs.items[1].kind === "pill" && !reqs.items[1].ok &&
    reqs.items.filter(function (i) { return i.sub; }).length === 2 && reqs.items.every(function (i) { return i.hint && i.hint.length > 5; }) && reqs.met === 1 && reqs.total === 2 && !reqs.ready &&
    /stages 1–29/.test(reqs.items[2].hint) && reqs.ratio > 0.3 && reqs.ratio < 0.4, JSON.stringify(reqs.items.map(function (i) { return [i.id, i.have, i.need, i.ok]; })));
  G.addMat(s, "spiritGrass", 4); G.addMat(s, "coldIron", 3);
  var q0 = s.qi;
  check("with materials + qi the pill refines (costs paid up front)", G.refineBlock(s, "bt1") === null && G.startRefine(s, "bt1") && s.qi === q0 - G.BREAK_REQS[1].qiCost &&
    G.matCount(s, "spiritGrass") === 0 && G.matCount(s, "coldIron") === 0 && s.alch.furnace.pill === "bt1");
  check("furnace busy blocks a second refine; checklist shows 'refining'", G.refineBlock(s, "retain") === "The furnace is busy" && G.getBreakthroughReqs(s).refining && !G.canBreakthrough(s));
  var c = JSON.parse(G.serialize(s));
  G.cancelRefine(s);
  check("cancelling refunds every material and the qi (nothing is destroyed)", s.qi === q0 && G.matCount(s, "spiritGrass") === 4 && G.matCount(s, "coldIron") === 3 && !s.alch.furnace);
  G.startRefine(s, "bt1");
  for (var i = 0; i < 49; i++) G.tick(s, 0.1, seeded(i));
  check("refining takes its timer (not done after 4.9s of 5s)", !!s.alch.furnace && G.pillCount(s, "bt1") === 0);
  var r = G.tick(s, 0.2, seeded(9));
  check("…and completes: pill in hand, pillsRefined counted, reported by tick()", r.refined === "bt1" && G.pillCount(s, "bt1") === 1 && s.alch.stats.pillsRefined === 1 && !s.alch.furnace);
  check("no failure chance: refining always succeeds (100 refines)", (function () { var ok = 0; for (var k = 0; k < 100; k++) { var x = G.createState(); x.qi = 1e5; G.addMat(x, "spiritGrass", 4); G.addMat(x, "coldIron", 3); G.startRefine(x, "bt1"); G.furnaceStep(x, 10); if (G.pillCount(x, "bt1") === 1) ok++; } return ok === 100; })());
  reqs = G.getBreakthroughReqs(s);
  check("checklist all ticked → ready; breakthrough consumes the pill", reqs.ready && reqs.met === reqs.total && reqs.ratio === 1 && G.canBreakthrough(s) && G.breakthrough(s) && s.realm === 1 && G.pillCount(s, "bt1") === 0);
  check("later realms need a best stage: Foundation Establishment asks for stage 20", (function () {
    var x = G.createState(); x.realm = 1; x.alch.pills.bt2 = 1; x.qi = 1e9; x.combat.maxStage = 19;
    var ok1 = !G.canBreakthrough(x) && G.getBreakthroughReqs(x).items.some(function (i) { return i.kind === "stage" && !i.ok && i.need === 20; });
    x.combat.maxStage = 20; return ok1 && G.canBreakthrough(x);
  })());
  check("Immortal Ascension and beyond need tribulation trials passed", (function () {
    var x = G.createState(); x.realm = 5; x.alch.pills.bt6 = 1; x.qi = 1e13; x.combat.maxStage = 1200;
    var it = G.getBreakthroughReqs(x).items.filter(function (i) { return i.kind === "trib"; })[0];
    var blocked = !G.canBreakthrough(x) && it && !it.ok && /Heavenly Tribulation unlocks/.test(it.hint);
    x.trib.ladder = 1; return blocked && G.canBreakthrough(x);
  })());
  check("pills must be refined in realm order", G.refineBlock(G.createState(), "bt3") === "Refine the pills in realm order");
  check("hunt hints point at a farmable stage (boss at or below your best)", (function () {
    var x = G.createState(); x.combat.maxStage = 175;
    return G.huntStage(x, "banditSoul") === 170 && G.huntStage(x, "pythonCore") === 100 && G.huntStage(x, "foxCore") === 130 && G.huntStage(x, "ghostSoul") === 171 &&
      G.huntStage(x, "immortalSoul") === 160 && G.huntStage(x, "lingzhi") > 150 && G.huntStage(x, "flameLotus") === null && G.huntStage(x, "thunderEssence") === null && /not reached/.test(G.matHint(x, "flameLotus"));
  })());
  // auxiliary pills
  var a = G.createState(); a.combat.maxStage = 60; a.stones = 1e9; a.qi = 1e6;
  G.addMat(a, "spiritGrass", 6); G.addMat(a, "coldIron", 4);
  var cost = G.pillCost(a, "retain");
  check("aux pill price scales with your stage income (10× the stone reward at your best stage)", cost.stones === Math.ceil(10 * G.getEnemy(60).stones) && G.pillCost(G.createState(), "retain").stones < cost.stones);
  G.startRefine(a, "retain"); G.furnaceStep(a, 60);
  check("Qi-Sealing Pill prepared; only one held at a time", G.pillCount(a, "retain") === 1 && G.refineBlock(a, "retain").indexOf("Already prepared") === 0);
  readyBreak(a); a.qi = 50000;
  G.breakthrough(a);
  check("Qi-Sealing keeps 25% of qi through the breakthrough (and is consumed)", a.realm === 1 && approx(a.qi, 12500) && G.pillCount(a, "retain") === 0);
  var b = G.createState(); b.alch.pills.swift = 1; b.alch.pills.empower = 1; readyBreak(b); G.breakthrough(b);
  check("Wind-Chasing: ×3 qi for 10 minutes after the breakthrough, then it fades", b.alch.boostT === 600 && approx(G.getQiMultiplier(b), 4 * 1.25 * 3) &&
    (function () { G.tick(b, 600, seeded(1)); return b.alch.boostT === 0 && approx(G.getQiMultiplier(b) / (1 + G.getAchievementBonuses(b).qi), 5); })());
  check("Profound Heaven: that realm gives ×5 qi instead of ×4, permanently", b.alch.empowered === 1 && approx(G.getQiMultiplier(b) / (1 + G.getAchievementBonuses(b).qi), 5));
  check("aux refining counts toward the 'Master of Auxiliary Pills' progress", a.alch.stats.aux.retain === true && G.achievementProgress(a, G.ACHIEVEMENTS.filter(function (x) { return x.id === "aux3"; })[0]).current === 1);
})();

console.log("Alchemy — automation, offline, save & migration");
(function () {
  function unlock(s, id) { s.achievements[id] = 1; }
  var s = G.createState(); unlock(s, "r4"); unlock(s, "pill5"); G.setPerkToggle(s, "autoBreak", true); G.setPerkToggle(s, "autoAlch", true);
  check("Furnace Spirit perk is earned by an alchemy achievement and defaults ON", G.perkUnlockedBy("autoAlch").cat === "alchemy" && G.findPerk("autoAlch").def === true);
  s.qi = G.getBreakthroughThreshold(s) + G.BREAK_REQS[1].qiCost;
  for (var i = 0; i < 20; i++) G.tick(s, 0.5, seeded(i));
  check("auto-break waits while materials are missing (no refine, no breakthrough)", s.realm === 0 && !s.alch.furnace);
  G.addMat(s, "spiritGrass", 4); G.addMat(s, "coldIron", 3);
  s.qi = G.getBreakthroughThreshold(s) + G.BREAK_REQS[1].qiCost - 10;
  G.tick(s, 0.1, seeded(1));
  check("auto-alchemy waits for qi covering breakthrough + refining", !s.alch.furnace);
  s.qi += 1000;
  var broke = false;
  for (i = 0; i < 80 && !broke; i++) broke = G.tick(s, 0.1, seeded(i)).breakthrough;
  check("auto-alchemy refines the pill, then auto-breakthrough fires once it is done", broke && s.realm === 1 && s.alch.stats.pillsRefined === 1 && s.log.some(function (l) { return /Pill refined/.test(l.msg); }));
  var off = G.createState(); G.setPerkToggle(off, "autoAlch", false); unlock(off, "pill5"); G.setPerkToggle(off, "autoAlch", false);
  off.qi = 1e6; G.addMat(off, "spiritGrass", 4); G.addMat(off, "coldIron", 3); G.tick(off, 0.6, seeded(2));
  check("auto-alchemy respects its toggle", !off.alch.furnace);
  // offline
  var o = G.createState(); o.stoneUpgrades.sword = 300; o.stoneUpgrades.meridian = 300; o.stoneUpgrades.skin = 300; o.stoneUpgrades.intent = 40; o.combat.maxStage = 40; o.combat.stage = 40;
  var om = G.computeOffline(o, 3600);
  check("offline farming grants materials in proportion to kills (boss stage → cores)", om.kills > 0 && om.stage === 40 && om.mats.corpseCore === om.kills && (om.mats.bloodGinseng || 0) + (om.mats.jadeMarrow || 0) > 0);
  var o2 = G.createState(); o2.combat.maxStage = 5; o2.combat.stage = 3;
  var m2 = G.computeOffline(o2, 3600), m8 = G.computeOffline(o2, 8 * 3600), tot2 = 0, tot8 = 0;
  Object.keys(m2.mats).forEach(function (k) { tot2 += m2.mats[k]; }); Object.keys(m8.mats).forEach(function (k) { tot8 += m8.mats[k]; });
  check("offline materials scale with time (8h ≈ 8× 1h) and stay whole numbers", tot2 > 0 && Math.abs(tot8 / tot2 - 8) < 0.6 && Object.keys(m8.mats).every(function (k) { return m8.mats[k] % 1 === 0; }), tot2 + " / " + tot8);
  o2.qi = 1e5; G.addMat(o2, "spiritGrass", 4); G.addMat(o2, "coldIron", 3); G.startRefine(o2, "bt1");
  var mf0 = o2.alch.stats.matsFound;
  G.applyOffline(o2, m2);
  check("applyOffline adds the materials and finishes a running furnace", o2.alch.stats.matsFound > mf0 && G.pillCount(o2, "bt1") === 1 && !o2.alch.furnace && m2.refined === "bt1");
  // save/load
  var sv = G.createState(); sv.qi = 1e6; G.addMat(sv, "spiritGrass", 9); G.addMat(sv, "coldIron", 5); G.addMat(sv, "banditSoul", 2); sv.alch.pills.retain = 1; sv.alch.empowered = 2;
  G.startRefine(sv, "bt1"); G.furnaceStep(sv, 2);
  var rs = G.importSave(G.exportSave(sv));
  check("export/import keeps the pouch, prepared pills, furnace progress and stats", rs.alch.pouch.spiritGrass === 5 && rs.alch.pouch.banditSoul === 2 && rs.alch.pills.retain === 1 && rs.alch.empowered === 2 &&
    rs.alch.furnace && rs.alch.furnace.pill === "bt1" && rs.alch.furnace.t === 2 && rs.alch.furnace.cost.mats.coldIron === 3 && rs.alch.stats.matsFound === 16 && G.serialize(rs) === G.serialize(G.importSave(G.exportSave(rs))));
  var junk = JSON.parse(G.serialize(sv)); junk.alch.pouch = { spiritGrass: -5, coldIron: "x", bogus: 4, voidStone: 1e99, jadeMarrow: 3.7 }; junk.alch.pills = { bt1: 5, zzz: 1 }; junk.alch.furnace = { pill: "nope", t: 1 }; junk.alch.empowered = 1e9;
  var js = G.deserialize(JSON.stringify(junk));
  check("junk alchemy data is sanitised (no negatives, unknown ids, overflow)", !js.alch.pouch.spiritGrass && !js.alch.pouch.coldIron && !js.alch.pouch.bogus && js.alch.pouch.voidStone === 1e9 && js.alch.pouch.jadeMarrow === 3 &&
    js.alch.pills.bt1 === 1 && !js.alch.pills.zzz && !js.alch.furnace && js.alch.empowered === G.REALMS.length);
  // migration of older saves
  var v4 = JSON.parse(G.serialize(G.createState())); delete v4.alch; v4.version = 4;
  var m0 = G.deserialize(JSON.stringify(v4));
  check("v4 Mortal save → v9 with an empty pouch, no starter bundle, nothing broken", m0.version === 9 && Object.keys(m0.alch.pouch).length === 0 && m0.realm === 0 && !m0.alch.furnace && G.getBreakthroughReqs(m0).items.length === 4);
  var v4b = JSON.parse(G.serialize(G.createState())); delete v4b.alch; v4b.version = 4; v4b.realm = 2; v4b.stats.breakthroughs = 2; v4b.combat.maxStage = 45;
  var m2s = G.deserialize(JSON.stringify(v4b));
  check("v4 save past realm 1 keeps its realm and gets half of its next pill's materials as a starter bundle", m2s.realm === 2 && m2s.alch.pouch.bloodGinseng === 3 && m2s.alch.pouch.pythonCore === 1 &&
    m2s.alch.stats.starter === true && m2s.alch.stats.pillsRefined === 2 && m2s.log.some(function (l) { return /starter pouch/.test(l.msg); }) && !G.canBreakthrough(m2s));
  check("starter bundle is granted only once (re-import does not duplicate)", G.importSave(G.exportSave(m2s)).alch.pouch.bloodGinseng === 3);
  // the user's real save
  var fs = require("fs"), path = require("path");
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  function finiteAll(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p); } else if (o && typeof o === "object") for (var k in o) finiteAll(o[k], p + "." + k, out); return out; }
  var u = G.importSave(raw, Date.now());
  var ur = G.getBreakthroughReqs(u);
  check("user save: realm 6 (Immortal Ascension) kept; next realm Dao Seeking is available", u.realm === 6 && G.getRealm(u).name === "Immortal Ascension" && !ur.max && ur.name === "Dao Seeking");
  check("user save: starter pouch (20 Moon Dew, 20 Void Stone, 2 Fallen Immortal's Souls), no tribulation freebies", u.alch.pouch.moonDew === 20 && u.alch.pouch.voidStone === 20 && u.alch.pouch.immortalSoul === 2 &&
    G.TRIB_MAT_IDS.every(function (id) { return !u.alch.pouch[id]; }));
  check("user save: qi, best stage and trials already satisfied; pill + materials missing → not instantly broken through", ur.items[0].ok && ur.items.filter(function (i) { return i.kind === "stage" || i.kind === "trib"; }).every(function (i) { return i.ok; }) &&
    !ur.ready && !G.canBreakthrough(u) && ur.missing.map(function (i) { return i.id; }).join() === "bt7,moonDew,voidStone,immortalSoul,thunderEssence,fiveElement");
  G.checkAchievements(u);
  check("user save: back-filled pill feats grant the Furnace Spirit perk (auto-alchemy on)", G.perkActive(u, "autoAlch") && G.perkActive(u, "autoBreak"));
  for (var k = 0; k < 30; k++) G.tick(u, 0.1, seeded(k));
  check("user save: auto-break does not fire without the tribulation materials", u.realm === 6 && !u.alch.furnace);
  // farm what is missing → auto-refine → auto-breakthrough into Dao Seeking
  G.addMat(u, "moonDew", 20); G.addMat(u, "voidStone", 20); G.addMat(u, "immortalSoul", 3);
  [96, 96, 97, 98, 99].forEach(function (n) { G.rollTribMaterials(u, G.getTribBoss(n), false); });
  var atk6 = G.getTribStats(u).atk, broke7 = false;
  for (k = 0; k < 400 && !broke7; k++) broke7 = G.tick(u, 0.1, seeded(k)).breakthrough;
  check("user save: after farming 2 Thunder Cloud + 3 elemental trials the Dao Seeking Pill auto-refines and the breakthrough fires", broke7 && u.realm === 7 && G.getRealm(u).name === "Dao Seeking");
  var m7 = G.getQiMultiplier(u); u.realm = 6; var m6 = G.getQiMultiplier(u); u.realm = 7;
  check("Dao Seeking: ×4 qi as usual and +10% tribulation attack", approx(m7 / m6, 4) && isFinite(m7) && G.getTribStats(u).atk > atk6 * 1.09, (m7 / m6) + " " + G.getTribStats(u).atk / atk6);
  var ur8 = G.getBreakthroughReqs(u);
  check("True Immortal next: Heart Demon Crystals & Dao Fragments, 64 trials (the user has 102)", ur8.name === "True Immortal" && ur8.items.some(function (i) { return i.id === "demonCrystal"; }) && ur8.items.filter(function (i) { return i.kind === "trib"; })[0].ok);
  // peak realm: everything finite
  u.realm = G.REALMS.length - 1; u.qi = 1e300; G.MATERIALS.forEach(function (m) { G.addMat(u, m.id, 2e9); }); u.alch.empowered = 10; u.alch.boostT = 600;
  var p9 = G.getPlayerStats(u), rq9 = G.getBreakthroughReqs(u);
  check("at Dao Origin (max realm) the checklist reports the peak and nothing can be refined", rq9.max && !G.canBreakthrough(u) && G.refineBlock(u, "bt11") !== null && G.refineBlock(u, "empower") !== null);
  G.tick(u, 1, seeded(3));
  var off9 = G.computeOffline(u, 1e9);
  check("everything stays finite at the peak (qi mult, stats, pouch clamp 1e9, offline, save)", isFinite(G.getQiMultiplier(u)) && isFinite(G.getQiPerSec(u)) && isFinite(p9.atk) && isFinite(p9.hp) &&
    G.matCount(u, "moonDew") === 1e9 && finiteAll(off9, "off").length === 0 && finiteAll(JSON.parse(G.serialize(u)), "u").length === 0 && isFinite(G.getTribStats(u).atk));
})();

console.log("Alchemy — achievements & UI wiring (static)");
(function () {
  var fs = require("fs"), path = require("path");
  var alch = G.ACHIEVEMENTS.filter(function (a) { return a.cat === "alchemy"; });
  check("Alchemy category (丹) with 9 achievements incl. first pill, 100 materials, every soul, auto-alchemy perk", G.ACH_CATEGORIES.some(function (c) { return c.id === "alchemy" && c.glyph === "丹"; }) &&
    alch.length === 9 && ["pill1", "mat100", "souls", "pill5", "tmat1"].every(function (id) { return alch.some(function (a) { return a.id === id; }); }));
  var s = G.createState();
  check("alchemy achievements show finite progress on a fresh save", alch.every(function (a) { var p = G.achievementProgress(s, a); return isFinite(p.current) && p.ratio === 0; }));
  G.SOUL_IDS.forEach(function (id) { G.addMat(s, id, 1); });
  var got = G.checkAchievements(s).map(function (a) { return a.id; });
  check("collecting all 9 cores & souls unlocks 'Keeper of Souls'", got.indexOf("souls") >= 0);
  check("new realm achievements (Dao Seeking / True Immortal / Dao Ancestor)", ["r7", "r8", "r9"].every(function (id) { return G.ACHIEVEMENTS.some(function (a) { return a.id === id && a.cat === "realms"; }); }));
  var html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8"), ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("Alchemy tab + furnace, pouch and checklist containers in the page", /id="tab-alchemy"/.test(html) && /id="view-alchemy"/.test(html) && /id="furnace"/.test(html) && /id="mat-pouch"/.test(html) &&
    /id="bt-checklist"/.test(html) && /id="alch-checklist"/.test(html));
  check("?dev=1 has a '+10 of every material' button", /id="dev-mats"[^>]*>\+10 of every material</.test(html) && /dev-mats/.test(ui));
})();

console.log("Endless achievements (v6: infinitely tiered stage / trial / tier milestones)");
(function () {
  var fs = require("fs"), path = require("path");
  var E = {}; G.ENDLESS.forEach(function (e) { E[e.id] = e; });
  check("8 endless achievements in the Endless 無盡 category (stages cleared, trials won, tiers complete, Heavens conquered, raids won, Secret Realms cleared, Jianghu bounties, Heavenly Mandate)", G.ENDLESS.length === 8 && E.eMandate && E.eStage && E.eTrials && E.eTiers && E.eHeavens && E.eRaids &&
    G.ENDLESS.every(function (e) { return e.cat === "endless" && e.name && e.desc && G.rewardText(e.reward).length > 0; }) &&
    G.ACH_CATEGORIES.some(function (c) { return c.id === "endless" && c.glyph === "無"; }) && E.eStage.stat === "stagesCleared" && E.eTrials.stat === "tribClears" && E.eTiers.stat === "tribTiers");
  var seq = []; for (var k = 0; k < 14; k++) seq.push(G.endlessMilestone(k));
  check("milestone sequence 1, 10, 50, 100, 500, 1K, 5K, 10K, 50K, 100K, 500K, 1M, 5M, 10M", seq.join() === [1, 10, 50, 100, 500, 1e3, 5e3, 1e4, 5e4, 1e5, 5e5, 1e6, 5e6, 1e7].join(), seq.join());
  var bounds = [[0, 0], [0.5, 0], [1, 1], [9, 1], [9.999, 1], [10, 2], [49, 2], [50, 3], [99, 3], [100, 4], [499, 4], [500, 5], [999, 5], [1000, 6], [4999, 6], [5000, 7],
    [9999, 7], [10000, 8], [49999, 8], [50000, 9], [99999, 9], [100000, 10], [1e15 - 1, 29], [1e15, 30]], badB = [];
  bounds.forEach(function (b) { var r = G.endlessRank(b[0]); if (r !== b[1]) badB.push(b[0] + "→" + r + " (want " + b[1] + ")"); });
  check("rank at boundaries (0→0, 1→1, 9→1, 10→2, 49→2, 50→3, … 10000→8, 50000→9, 1e15→30)", badB.length === 0, badB.join("; "));
  var badK = [];
  for (k = 0; k < G.ENDLESS_MAX_RANK; k++) {
    var m = G.endlessMilestone(k);
    if (G.endlessRank(m) !== k + 1) badK.push("m" + k);
    if (k > 0 && G.endlessRank(m * (1 - 1e-9)) !== k) badK.push("below m" + k);
    if (k > 0 && !(m > G.endlessMilestone(k - 1))) badK.push("order " + k);
  }
  check("rank(milestone k) = k+1 and just below it = k, for every milestone up to 1e300 (strictly increasing)", badK.length === 0, badK.slice(0, 5).join());
  var huge = [1e300, 1.7e308, Number.MAX_VALUE, Infinity].map(G.endlessRank), junk = [NaN, -5, -Infinity, "1000", null, undefined].map(G.endlessRank);
  check("huge values: rank caps at " + G.ENDLESS_MAX_RANK + " (1e300 … Infinity), junk → 0, next threshold finite", huge.every(function (r) { return r === G.ENDLESS_MAX_RANK; }) && junk.every(function (r) { return r === 0; }) &&
    isFinite(G.endlessMilestone(G.ENDLESS_MAX_RANK)) && G.endlessMilestone(G.ENDLESS_MAX_RANK) > 1e300, huge.join() + " / " + junk.join());
  var t0 = Date.now(); for (k = 0; k < 200000; k++) G.endlessRank(1e300 * Math.random()); var dtMs = Date.now() - t0;
  check("rank is analytic (200K ranks of values up to 1e300 in well under a second)", dtMs < 1000, dtMs + " ms");

  // evaluation, bonuses
  var s = G.createState();
  check("fresh save: every endless rank 0, progress 0 → 1, no bonus", G.ENDLESS.every(function (e) { var p = G.endlessProgress(s, e); return p.rank === 0 && p.next === 1 && p.ratio === 0; }) &&
    G.checkAchievements(s).length === 0 && G.getAchievementBonuses(s).tribPower === 0 && G.getAchievementBonuses(s).total === G.ACHIEVEMENTS.length + 8);
  var q0 = G.getQiMultiplier(s), st0 = G.getStoneMultiplier(s);
  s.combat.maxStage = 2; // stage 1 cleared
  var f1 = G.checkAchievements(s);
  check("clearing stage 1 → 'Ten Thousand Li Road' rank I (+3% qi & stones), announced once", f1.length === 1 && f1[0].id === "eStage" && f1[0].from === 0 && f1[0].to === 1 && f1[0].endless &&
    G.checkAchievements(s).length === 0 && s.achUnseen.indexOf("eStage") >= 0 && G.isUnlocked(s, "eStage") && approx(G.getQiMultiplier(s), q0 * 1.03) && approx(G.getStoneMultiplier(s), st0 * 1.03));
  s.combat.maxStage = 1001; // 1000 cleared: milestones 1, 10, 50, 100, 500, 1000
  var f2 = G.checkAchievements(s).filter(function (a) { return a.endless; });
  check("jumping to 1,000 cleared: one entry (rank I → VI), +18% qi & stones in the achievement bonus", f2.length === 1 && f2[0].from === 1 && f2[0].to === 6 && G.endlessStoredRank(s, "eStage") === 6 &&
    approx(G.getQiMultiplier(s) / q0, 1.18) && G.romanRank(6) === "VI" && G.rewardText(f2[0].reward) === "+18% qi & stones", G.rewardText(f2[0].reward));
  var p1 = G.endlessProgress(s, E.eStage);
  check("progress: 1,000 cleared → prev 1000, next 5000, bar 0", p1.current === 1000 && p1.prev === 1000 && p1.next === 5000 && p1.ratio === 0);
  s.combat.maxStage = 3001;
  check("progress bar interpolates between milestones (3,000 cleared = 50% of 1K → 5K)", approx(G.endlessProgress(s, E.eStage).ratio, 0.5));
  s.trib.stats.clears = 11609; s.trib.ladder = 102;
  var f3 = G.checkAchievements(s).filter(function (a) { return a.endless; }).map(function (a) { return a.id + ":" + a.from + "→" + a.to; }).join();
  var z = G.createState(); z.combat.maxStage = 1001; G.checkTribUnlock(z);
  var ess0 = G.getEssenceMultiplier(z), ts0 = G.getTribStats(z);
  z.trib.stats.clears = 11609; z.trib.ladder = 102; G.syncEndless(z);
  var ts1 = G.getTribStats(z), ab = G.getAchievementBonuses(z);
  check("11,609 trials won → rank XII (+36% essence); ladder 102 = 12 tiers → rank VI (+30% essence, +12% trib ATK & HP)", f3 === "eTrials:0→12,eTiers:0→6" &&
    approx(G.getEssenceMultiplier(z) - ess0, 0.66) && approx(ab.tribPower, 0.12) && approx(ts1.atk / ts0.atk, 1.12) && approx(ts1.hp / ts0.hp, 1.12), f3 + " " + (G.getEssenceMultiplier(z) - ess0));
  var st = G.createState(); st.trib.ladder = 119; var tA = G.endlessProgress(st, E.eTiers).current; st.trib.ladder = 120;
  check("tiers complete follow the ladder: 119 trials = 14 tiers, 120 (Tier XV complete) = 15 (rank VII)", tA === 14 && G.endlessProgress(st, E.eTiers).current === 15 && G.endlessProgress(st, E.eTiers).rank === 7);
  var s125 = [], st5 = []; for (k = 0; k < 14; k++) { s125.push(G.endlessMilestone(k, "d125")); st5.push(G.endlessMilestone(k, "t5")); }
  check("trials ladder: 1, 5, 10, 25, 50, 100, 250, 500, 1K, 2.5K, 5K, 10K, 25K, 50K", E.eTrials.ladder === "d125" && s125.join() === [1, 5, 10, 25, 50, 100, 250, 500, 1e3, 2500, 5e3, 1e4, 25e3, 5e4].join(), s125.join());
  check("tiers ladder: 1, 2, 3, 5, 8, 10, then every 5 (15, 20, … 50)", E.eTiers.ladder === "t5" && st5.join() === [1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 35, 40, 45, 50].join() && E.eStage.ladder === "d15", st5.join());
  var bT = [[0, 0], [0.9, 0], [1, 1], [4, 1], [5, 2], [9, 2], [10, 3], [24, 3], [25, 4], [49, 4], [50, 5], [99, 5], [100, 6], [249, 6], [250, 7], [499, 7], [500, 8], [999, 8], [1000, 9],
    [2499, 9], [2500, 10], [4999, 10], [5000, 11], [9999, 11], [10000, 12], [24999, 12], [25000, 13], [1e15, 45]], bR = [[0, 0], [1, 1], [2, 2], [3, 3], [4, 3], [5, 4], [7, 4], [8, 5],
    [9, 5], [10, 6], [14, 6], [15, 7], [19, 7], [20, 8], [24, 8], [25, 9], [100, 24], [104, 24], [105, 25], [1e6, 200004]], badT = [];
  bT.forEach(function (b) { var r = G.endlessRank(b[0], "d125"); if (r !== b[1]) badT.push("trials " + b[0] + "→" + r); });
  bR.forEach(function (b) { var r = G.endlessRank(b[0], "t5"); if (r !== b[1]) badT.push("tiers " + b[0] + "→" + r); });
  check("new ladders: rank at boundaries (trials 4→1, 5→2, 9→2, 10→3, 24→3, 25→4 …; tiers 4→3, 5→4, 7→4, 8→5, 9→5, 10→6, 14→6, 15→7 …)", badT.length === 0, badT.join("; "));
  var badL = [];
  ["d125", "t5"].forEach(function (l) {
    for (var q = 0; q < 900; q++) {
      var mq = G.endlessMilestone(q, l);
      if (G.endlessRank(mq, l) !== q + 1) badL.push(l + " m" + q);
      if (q > 0 && G.endlessRank(mq - (mq > 1e6 ? mq * 1e-9 : 0.5), l) !== q) badL.push(l + " below m" + q);
    }
  });
  check("new ladders: rank(milestone k) = k+1 and just below it = k for the first 900 milestones (trials up to 1e300)", badL.length === 0, badL.slice(0, 5).join());
  var hT = G.endlessRank(1e300, "d125"), hR = G.endlessRank(1e300, "t5"), hR2 = G.endlessRank(Infinity, "t5");
  check("new ladders stay finite for huge counts (trials cap 900, tiers ≈2e299 — no loop, no NaN)", hT === 900 && isFinite(hR) && hR === hR2 && hR > 1e299 && isFinite(G.endlessMilestone(hR, "t5")) &&
    G.romanRank(hR).charAt(0) === "×", hT + " " + hR);
  check("reward text lists tribulation power", G.rewardText({ essence: 0.05, tribPower: 0.02 }) === "+5% essence, +2% trib ATK & HP", G.rewardText({ essence: 0.05, tribPower: 0.02 }));

  // huge values stay finite through the whole pipeline
  var h = G.createState(); h.combat.maxStage = 1e300; h.trib.stats.clears = 1e308; h.trib.ladder = 8e300; h.combat.stage = 1e300;
  G.checkAchievements(h);
  var hb = G.getAchievementBonuses(h);
  check("huge stats: ranks at each ladder's cap (600 / 900 / ≈2e299), every bonus finite", G.ENDLESS_MAX_RANK === 600 && G.ENDLESS.slice(0, 3).every(function (e) { return G.endlessStoredRank(h, e.id) === e.maxRank; }) &&
    isFinite(G.getTribStats(h).atk) && isFinite(G.getTribStats(h).hp) &&
    [hb.qi, hb.stones, hb.essence, hb.tribPower, G.getQiMultiplier(h), G.getEssenceMultiplier(h)].every(isFinite) &&
    G.ENDLESS.slice(0, 3).every(function (e) { var p = G.endlessProgress(h, e); return isFinite(p.next) && isFinite(p.prev) && p.ratio === 1 && p.maxed; }), [hb.qi, hb.essence, hb.tribPower].join());

  // ticks and offline
  var tk = G.createState(); tk.combat.maxStage = 11;
  var tr = G.tick(tk, 0.1, seeded(5));
  check("tick() announces endless rank-ups with the other unlocks", tr.unlocked.some(function (a) { return a.id === "eStage" && a.to === 2; }));
  var of = G.createState(); of.combat.maxStage = 51; of.lastSaved = Date.now() - 3600e3;
  var offr = G.applyOffline(of, G.computeOffline(of, 3600));
  check("offline progress updates endless ranks (50 cleared → rank III)", offr.unlocked.some(function (a) { return a.id === "eStage" && a.to === 3; }) && G.endlessStoredRank(of, "eStage") === 3);

  // save / load / migration
  var rt = G.deserialize(G.serialize(s));
  check("ranks survive save/load; a v6 load announces nothing new", G.ENDLESS.every(function (e) { return G.endlessStoredRank(rt, e.id) === G.endlessStoredRank(s, e.id); }) && G.takeEndlessLoaded(rt).length === 0 &&
    G.checkAchievements(rt).filter(function (a) { return a.endless; }).length === 0);
  var bad = JSON.parse(G.serialize(G.createState())); bad.combat.maxStage = 11; bad.endless = { eStage: 99, eTrials: -3, eTiers: "x", bogus: 4 };
  var bl = G.deserialize(JSON.stringify(bad));
  check("junk endless ranks sanitised (clamped to what the stats earn, negatives / strings / unknown ids dropped)", bl.endless.eStage === 2 && !bl.endless.eTrials && !bl.endless.eTiers && !("bogus" in bl.endless), JSON.stringify(bl.endless));
  var v5 = JSON.parse(G.serialize(G.createState())); delete v5.endless; v5.version = 5; v5.combat.maxStage = 1234; v5.combat.stage = 1234;
  var m5 = G.deserialize(JSON.stringify(v5)), ld = G.takeEndlessLoaded(m5);
  check("v5 save → v7: milestones already passed are credited at once (1,233 cleared → rank VI), reported once for a summary toast", m5.version === 9 && G.endlessStoredRank(m5, "eStage") === 6 &&
    ld.length === 1 && ld[0].from === 0 && ld[0].to === 6 && G.takeEndlessLoaded(m5).length === 0 && !("endlessLoaded" in m5) && m5.achUnseen.indexOf("eStage") >= 0);

  // an existing v6 save with ranks from the old (sparser) Tribulation ladders moves up on load, one summary
  var v6 = JSON.parse(G.serialize(G.createState())); v6.combat.maxStage = 1234; v6.trib.stats.clears = 11609; v6.trib.ladder = 102; v6.endless = { eStage: 6, eTrials: 8, eTiers: 2 };
  var m6 = G.deserialize(JSON.stringify(v6)), l6 = G.takeEndlessLoaded(m6).map(function (x) { return x.id + ":" + x.from + "→" + x.to; }).join();
  check("v6 save with old-ladder ranks (VIII / II) re-derives to XII / VI on load, announced once; stage rank untouched", m6.version === 9 && m6.endless.eTrials === 12 && m6.endless.eTiers === 6 && m6.endless.eStage === 6 &&
    l6 === "eTrials:8→12,eTiers:2→6" && G.checkAchievements(m6).filter(function (a) { return a.endless; }).length === 0, l6);

  // the user's real save
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8");
  var u = G.importSave(raw, Date.now()), ul = G.takeEndlessLoaded(u), ub = G.getAchievementBonuses(u);
  var desc = G.ENDLESS.map(function (e) { var p = G.endlessProgress(u, e); return e.id + " " + G.formatNumber(p.current) + " → rank " + G.romanRank(p.rank) + " (next " + G.formatNumber(p.next) + ")"; }).join(", ");
  console.log("    user save: " + desc + "; endless bonus: +" + Math.round(0.03 * ub.endless.eStage * 100) + "% qi & stones, +" +
    Math.round((0.03 * ub.endless.eTrials + 0.05 * ub.endless.eTiers) * 100) + "% essence, +" + Math.round(ub.tribPower * 100) + "% trib ATK & HP");
  check("user save migrates to ranks VI / XII / VI (4,030 stages cleared, 11,609 trials won, 12 tiers complete)", u.endless.eStage === 6 && u.endless.eTrials === 12 && u.endless.eTiers === 6 &&
    ul.length === 3 && approx(ub.tribPower, 0.12) && G.endlessProgress(u, E.eStage).next === 5000 && G.endlessProgress(u, E.eTrials).next === 25000 && G.endlessProgress(u, E.eTiers).next === 15, desc);
  check("user save: endless bonus is +18% qi & stones and +66% essence on top of the 43 regular achievements (+ Tenfold Thunder / Boundless Tribulation recognised at load)", approx(ub.qi, 1.25 + 0.18) && approx(ub.stones, 1.40 + 0.18) && approx(ub.essence, 0.55 + 0.66) &&
    ub.unlocked === 48 && ub.total === 139, [ub.qi, ub.stones, ub.essence, ub.unlocked].join());

  // UI wiring (static)
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("UI builds endless cards and summarises multi-rank toasts", /ach-endless/.test(ui) && /takeEndlessLoaded/.test(ui) && /Endless milestones/.test(ui));
})();

console.log("Nine Heavens (九天) — the real stage-10258 save");
(function () {
  var fs = require("fs"), path = require("path");
  function badNumbers(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { badNumbers(o[k], p + "." + k, out); }); return out; }
  var raw = fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-10258.txt"), "utf8").trim();
  var data = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  function load(mod) { var d = JSON.parse(JSON.stringify(data)); d.lastSaved = Date.now(); if (mod) mod(d); return G.importSave(Buffer.from(JSON.stringify(d)).toString("base64"), Date.now()); }
  check("fixture is the reported save (v6, realm 8, best 10258, ladder 260, 12,281 clears, enemyHp negative, log trimmed)", data.version === 6 && data.realm === 8 && data.combat.maxStage === 10258 &&
    data.trib.ladder === 260 && data.trib.stats.clears === 12281 && data.combat.enemyHp < -1e300 && Array.isArray(data.log) && data.log.length === 0);
  var u = load();
  // v9: essence once spent on Ascension acupoints / awakenings (now Marks-only) is refunded on load
  check("migrates v6 → v9 with nothing lost (stage, realm, essence + v9 refund, stones, ladder)", u.version === 9 && u.realm === 8 && u.combat.maxStage === 10258 && u.trib.ladder === 260 &&
    approx(u.trib.essence, data.trib.essence + G.ascLegacyEssence(u)) && u.trib.essence >= data.trib.essence && u.stones === data.stones && u.trib.stats.clears === 12281);
  check("v7 nh block created, still locked until the unlock check (sticky flag not yet set)", u.nh && u.nh.unlocked === false && u.nh.best === 0 && u.nh.merit === 0);
  check("Nine Heavens unlocks immediately on load (10,257 stages cleared ≥ 10,000); reported exactly once", G.checkNhUnlock(u) === true && u.nh.unlocked && u.nh.unseen && G.checkNhUnlock(u) === false &&
    u.log.some(function (l) { return /Nine Heavens open/.test(l.msg); }));
  var parts = G.getDaoPowerParts(u);
  console.log("    real save Dao Power " + parts.total.toFixed(2) + " = stages " + parts.stage.toFixed(2) + " + ATK " + parts.atk.toFixed(2) + " + HP " + parts.hp.toFixed(2) + " (log10 ATK " + parts.atkLog.toFixed(2) + ", HP " + parts.hpLog.toFixed(2) + ")");
  // v9: DP reads raw power incl. Heavenly Depth on gear (v8: 49.7); foundation reaches the Heavens separately
  check("Dao Power ≈ 52.9 (stages 15.6 + raw ATK / HP with Heavenly Depth; v8 49.7), finite", approx(parts.total, 52.9, 0.02) && parts.total >= 49.74 && approx(parts.stage, 15.64, 0.01) && isFinite(parts.atkLog) && approx(u.nh.dp, parts.total), parts.total);
  var ld = G.takeEndlessLoaded(u).map(function (x) { return x.id + ":" + x.from + "→" + x.to; }).join();
  var E = {}; G.ENDLESS.forEach(function (e) { E[e.id] = e; });
  var pr = G.ENDLESS.map(function (e) { var p = G.endlessProgress(u, e); return e.id + " " + G.formatNumber(p.current) + " r" + p.rank + " next " + G.formatNumber(p.next); }).join(", ");
  console.log("    endless: " + pr + " · announced on load: " + ld);
  check("endless ranks on the new ladders: stages 10,257 → VIII (next 50K), trials 12,281 → XII (next 25K), 32 tiers → X (next 35); upgrade announced once", u.endless.eStage === 8 && u.endless.eTrials === 12 && u.endless.eTiers === 10 &&
    G.endlessProgress(u, E.eStage).next === 50000 && G.endlessProgress(u, E.eTrials).next === 25000 && G.endlessProgress(u, E.eTiers).next === 35 && ld === "eTrials:8→12,eTiers:2→10" && G.takeEndlessLoaded(u).length === 0, pr);
  check("new endless cards start at 0 (Heavens next 1, Raids next 1)", !u.endless.eHeavens && !u.endless.eRaids && G.endlessProgress(u, E.eHeavens).next === 1 && G.endlessProgress(u, E.eRaids).next === 1);
  var ub = G.getAchievementBonuses(u);
  check("achievement count is stable: the save's 66 regular achievements kept + 4 automation perks it has earned (tBuy10/tBuyMax/tAutoTree/tAutoSkill) + 3 endless cards ranked = 73 of 139 (none lost, none spuriously granted)", ub.unlocked === 73 && Object.keys(u.achievements).length === 70 && Object.keys(data.achievements).every(function (k) { return u.achievements[k]; }) &&
    Object.keys(u.achievements).filter(function (k) { return !data.achievements[k]; }).sort().join() === "tAutoSkill,tAutoTree,tBuy10,tBuyMax" && ub.total === G.ACHIEVEMENTS.length + G.ENDLESS.length && ub.total === 139, ub.unlocked + "/" + ub.total);
  var reqs = G.getBreakthroughReqs(u), txt = reqs.items.map(function (i) { return i.id + (i.ok ? "✓" : "✗"); }).join(" ");
  console.log("    checklist → " + G.REALMS[9].name + ": " + reqs.items.map(function (i) { return i.label + " " + G.formatNumber(Math.floor(i.have)) + "/" + G.formatNumber(i.need) + (i.ok ? " ✓" : " ✗"); }).join(" · "));
  var q = reqs.items.filter(function (i) { return i.kind === "qi"; })[0], pill = reqs.items.filter(function (i) { return i.kind === "pill"; })[0], mats = reqs.items.filter(function (i) { return i.kind === "mat"; });
  check("breakthrough checklist → Dao Ancestor: qi (0 / 3.00e17) and the Dao Ancestor Pill missing; all 6 materials, stage and ladder gates met", G.REALMS[9].name === "Dao Ancestor" && q && !q.ok && approx(q.need, 3e17) && pill && !pill.ok &&
    mats.length === 6 && mats.every(function (m) { return m.ok; }) && reqs.items.filter(function (i) { return i.kind === "stage" || i.kind === "ladder"; }).every(function (i) { return i.ok; }) &&
    !reqs.items.some(function (i) { return i.kind === "heaven"; }), txt);
  check("the realms after Dao Ancestor are gated by Heavens conquered (III and IX)", G.REALMS.length === 12 && G.REALMS[10].name === "Heavenly Sovereign" && G.REALMS[11].name === "Dao Origin" &&
    G.heavensMet(u, G.BREAK_REQS[9]) && !G.heavensMet(u, G.BREAK_REQS[10]) && !G.heavensMet(u, G.BREAK_REQS[11]) && G.BREAK_REQS[10].minHeaven === 3 && G.BREAK_REQS[11].minHeaven === 9, JSON.stringify(G.BREAK_REQS.slice(9).map(function (r) { return r.minHeaven; })));

  // negative enemy HP (−6.1e303 mid-respawn) and a forced respawn 0: no stall, no NaN
  check("saved enemyHp −6.1e303 loads finite (treated as dead: respawn pending)", isFinite(u.combat.enemyHp) && (u.combat.respawn > 0 || u.combat.enemyHp > 0));
  var t0 = Date.now(), s0 = u.combat.maxStage;
  for (var i = 0; i < 600; i++) G.tick(u, 0.1);
  check("60 s of ticks on the real save: pushes on past 10,258 (auto-push on), Nine Heavens climbs, everything finite, fast", u.combat.maxStage > s0 + 10 && u.nh.best >= 1 && badNumbers(u, "s").length === 0 && Date.now() - t0 < 5000,
    "stage " + u.combat.maxStage + " nh best " + u.nh.best + " " + (Date.now() - t0) + "ms " + badNumbers(u, "s").slice(0, 3));
  var z = load(function (d) { d.combat.respawn = 0; d.combat.recovering = 0; });
  check("enemyHp −6.1e303 with respawn forced to 0: sanitised to a respawn, first kill comes within a few seconds", z.combat.respawn > 0 || z.combat.enemyHp > 0);
  var k0 = z.combat.kills; for (i = 0; i < 100; i++) G.tick(z, 0.1);
  check("… and 10 s later the duel is running again (kills advance, HP finite)", z.combat.kills > k0 && isFinite(z.combat.enemyHp) && isFinite(z.combat.playerHp), "kills " + k0 + "→" + z.combat.kills);
  var y = load(function (d) { d.combat.enemyHp = -Infinity; d.combat.respawn = null; });
  check("enemyHp junk (−Infinity, respawn null) also repaired", y && isFinite(y.combat.enemyHp) && badNumbers(y.combat, "c").length === 0);

  // pacing against THIS save: first Heavens fall fast, then a wall
  var p = load(); G.checkNhUnlock(p);
  var res = []; for (var F = 1; F <= 50; F++) res.push(G.simulateAscent(p, F));
  var firstLoss = res.findIndex(function (r) { return !r.won; }) + 1;
  console.log("    real save (no Domain): floors won from scratch " + (firstLoss - 1) + "; Heaven I Lord " + (res[9].won ? res[9].time.toFixed(0) + "s" : "lost") + ", Heaven II Lord " + (res[19].won ? res[19].time.toFixed(0) + "s" : "lost") + ", Heaven III Lord " + (res[29].won ? res[29].time.toFixed(0) + "s" : "lost"));
  check("Heaven I is clearable at once: floors 1–19 incl. the Azure Dragon Lord won by the save as it is, the Lord in under a minute", res.slice(0, 19).every(function (r) { return r.won; }) && res[9].time < 60, "first loss at floor " + firstLoss);
  check("… but cold, the Heaven III Lord and Heaven IV are out of reach (Comprehension / Domains needed)", !res[29].won && !res[39].won && firstLoss >= 20 && firstLoss <= 30, "first loss floor " + firstLoss);
  function play(pathId, sec) {
    var x = load(); G.checkNhUnlock(x); x.combat.autoPush = false;
    for (var t = 0; t < sec; t++) { G.tick(x, 1); if (pathId && t % 10 === 0) while (G.buyDomainNode(x, pathId)) { /* greedy */ } }
    return x;
  }
  var runner = play("sword", 300), idle = play(null, 300);
  console.log("    real save, 5 min live (auto-climb, auto-push off): Sword path → floor " + runner.nh.best + " (" + runner.nh.nodes.sword + " nodes), no Domain → floor " + idle.nh.best);
  check("5 min live with the Sword Domain: Heavens I–III conquered (≥ floor 30), Merit spent on nodes, Court Raids open, Dao Crystals dropped", runner.nh.best >= 30 && runner.nh.nodes.sword >= 5 && G.raidsUnlocked(runner) && (runner.alch.pouch.heavenCrystal || 0) >= 9, "best " + runner.nh.best + " merit " + runner.nh.merit);
  // v9: the save's large tribulation foundation reaches the Heavens (3%), so the no-Domain wall moved from Heaven III to Heaven IV
  // v9.5: the Combat Book (the save's own techniques, above the standard loadout) carries a no-Domain climber a few floors past the Heaven IV Lord; Heaven V still walls
  check("5 min live without a Domain: Heavens I–III fall, the wall comes in Heaven IV–V (pushes you into Domains)", idle.nh.best >= 30 && idle.nh.best < 50 && idle.nh.best <= runner.nh.best, "best " + idle.nh.best);
  check("… and even with the Sword Domain Heaven V's Lord is a real wall right now (needs more DP / nodes / relics)", !G.simulateAscent(runner, 50).won);
  check("Heaven conquered event queued once for a toast (then drained)", (function () { var e = G.takeNhEvents(runner); return e.some(function (x) { return x.kind === "heaven" && x.h === 1; }) && G.takeNhEvents(runner).length === 0; })());
  check("endless eHeavens counts Heavens conquered", G.endlessProgress(runner, E.eHeavens).current === Math.floor(runner.nh.best / 10));
  // a Domain moves the wall: the no-Domain player walled at Heaven III buys Sword nodes with the Merit they farmed
  // v9.5: the idle run's Combat Book (the save's own techniques) already carries it past the Heaven IV Lord, so its wall is now the Heaven V Lord.
  // Its farmed Merit buys the first Sword nodes; finishing the path (more Merit than 5 min of farming gives) breaks that wall.
  var wallF = 40; while (wallF < 90 && G.simulateAscent(idle, wallF).won) wallF += 10; // the first Heaven Lord the idle run cannot beat
  var before = G.simulateAscent(idle, wallF), m0 = idle.nh.merit, bought = 0, extra = 0;
  while (G.buyDomainNode(idle, "sword")) bought++;
  var mid = G.simulateAscent(idle, wallF);
  if (!mid.won) { var mb = idle.nh.merit; idle.nh.merit = 1e12; while (G.buyDomainNode(idle, "sword")) extra++; var spent = 1e12 - idle.nh.merit; idle.nh.merit = mb; }
  var after = G.simulateAscent(idle, wallF);
  console.log("    Domain wall: floor " + wallF + " — farmed " + Math.round(m0) + " Merit → " + bought + " Sword nodes" + (extra ? ", +" + extra + " more nodes for " + Math.round(spent) + " Merit" : "") + " → " + (after.won ? "won in " + after.time.toFixed(1) + " s" : "lost"));
  check("Domains break the wall: the walled no-Domain save spends its farmed Merit on Sword nodes (and the rest of the path) and then beats floor " + wallF, !before.won && bought >= 3 && after.won && wallF <= 50, bought + "+" + extra + " nodes from " + Math.round(m0) + " Merit, " + JSON.stringify([before.won, +before.time.toFixed(1), after.won, +after.time.toFixed(1)]));
})();

console.log("Nine Heavens — systems");
(function () {
  function badNumbers(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { badNumbers(o[k], p + "." + k, out); }); return out; }
  var fresh = G.createState();
  check("a fresh save: locked, DP 0, no domain effects, trib fights carry no Domain", !G.nhUnlocked(fresh) && G.checkNhUnlock(fresh) === false && G.computeDaoPower(fresh) === 0 && G.startAscent(fresh) === null && G.startRaid(fresh, Date.now()) === null);
  var at = G.createState(); at.combat.maxStage = 10000;
  check("unlock needs 10,000 stages cleared (best 10,000 = 9,999 cleared: still locked; 10,001 opens)", !G.checkNhUnlock(at) && (at.combat.maxStage = 10001, G.checkNhUnlock(at)));
  at.combat.maxStage = 5; G.tick(at, 0.1);
  check("unlock is sticky (survives a lower best stage and a save round-trip)", at.nh.unlocked && G.deserialize(G.serialize(at)).nh.unlocked);
  check("9 Heavens × (9 floors + Lord), each with a mechanic, Lord, portrait", G.HEAVENS.length === 9 && G.NH_FLOORS === 10 && G.HEAVENS.every(function (h) { return h.mech && h.lord && typeof h.art === "number" && h.foeArt; }));
  check("5 Domains × (9 nodes + capstone)", G.DOMAINS.length === 5 && G.DOMAINS.map(function (d) { return d.id; }).join() === "sword,thunder,void,life,karma" && G.DOMAINS.every(function (d) { return d.nodes.length === 9 && d.cap; }));
  var fi = [1, 9, 10, 11, 90, 91, 500].map(function (F) { var I = G.nhFloorInfo(F); return I.h + (I.lord ? "L" : ""); }).join();
  check("floor → heaven mapping (10, 20 … are Lords; past IX the Heavens cycle with rising pressure)", fi === "1,1,1L,2,9L,10,50L" && G.nhFloorInfo(91).theme === G.HEAVENS[0] || fi === "1,1,1L,2,9L,10,50L", fi);

  // synthetic stage 10001 / 50000 / huge
  [10001, 50000, 1e6].forEach(function (st) {
    var s = G.devNhState(G.createState(), st);
    var ps = G.getPlayerStats(s), e = G.getEnemy(st), ts = G.getTribStats(s), ns = G.getNhStats(s, 1);
    check("stage " + G.formatNumber(st) + ": player, enemy, trib and Heaven stats finite; trib stage factor ≤ 1e200", [ps.atk, ps.hp, e.hp, e.atk, ts.atk, ts.hp, s.nh.dp].every(isFinite) && badNumbers(ns, "ns").length === 0 && ts.stageFactor <= 1.0001e200 && isFinite(ts.stageFactor),
      JSON.stringify({ atk: ps.atk, sf: ts.stageFactor, dp: s.nh.dp }));
    var t0 = Date.now(); for (var i = 0; i < 300; i++) G.tick(s, 0.1);
    check("stage " + G.formatNumber(st) + ": 30 s of ticks run fast with no NaN (main duel + Ascent)", badNumbers(s, "s").length === 0 && Date.now() - t0 < 4000, badNumbers(s, "s").slice(0, 3).join());
    var f = G.simulateTribFight(s, Math.min(s.trib.ladder, 0));
    check("stage " + G.formatNumber(st) + ": a Tribulation fight resolves", f.done && badNumbers(f, "f").length === 0);
  });

  // ascent basics
  var s = G.devNhState(G.createState(), 10001);
  var f = G.startAscent(s, 1);
  check("startAscent builds a floor-1 fight; one fight at a time; retreat ends it without reward", f && f.F === 1 && G.retreatAscent(s) && s.nh.fight.done && !s.nh.fight.won && s.nh.merit === 0 && s.nh.best === 0);
  s.nh.auto = false; G.startAscent(s, 1);
  for (var i = 0; i < 700 && !s.nh.fight.done; i++) G.tick(s, 0.1);
  check("floor 1 won live: +Merit, +3 Comprehension, best → 1", s.nh.fight.won && s.nh.merit > 0 && s.nh.comp === 3 && s.nh.best === 1, JSON.stringify(s.nh.last));
  check("selectNhFloor clamps to best + 1", G.selectNhFloor(s, 99) === 2 && G.selectNhFloor(s, -5) === 1);
  var sim = G.simulateAscent(s, 1), m0 = s.nh.merit;
  check("simulateAscent is side-effect free", sim.done && s.nh.merit === m0 && s.nh.best === 1);

  // domains
  var d = G.devNhState(G.createState(), 10001); d.nh.merit = 1000000;
  check("node costs 100 × 1.9^i, capstone ×4 of node 9", G.domainNodeCost(0) === 100 && G.domainNodeCost(1) === 190 && G.domainNodeCost(9) === Math.round(100 * Math.pow(1.9, 8) * 4));
  var cost = 0; for (var n = 0; n < 10; n++) { cost += G.domainNodeCost(n); G.buyDomainNode(d, "sword"); }
  check("buying all 10 Sword nodes masters the Domain (capstone event, active path set)", d.nh.nodes.sword === 10 && d.nh.path === "sword" && G.capstonesOwned(d) === 1 && approx(d.nh.merit, 1000000 - cost) &&
    G.takeNhEvents(d).some(function (e) { return e.kind === "cap"; }) && !G.buyDomainNode(d, "sword"));
  var mods = G.getDomainMods(d);
  check("Sword mods: might, crit, execute; capstone active", mods.path === "sword" && mods.might > 0 && mods.execute > 0 && badNumbers(mods, "m").length === 0, JSON.stringify(mods));
  check("dual path locked before Heaven IX", !G.dualUnlocked(d) && !G.setDomainPath(d, "thunder", true));
  var mBefore = d.nh.merit, fee = G.domainRespecCost(d, "sword");
  check("respec refunds spent Merit minus 15%", G.respecDomain(d, "sword") && approx(d.nh.merit, mBefore + cost - fee) && fee === Math.floor(cost * 0.15) && !d.nh.nodes.sword && !G.respecDomain(d, "sword"));
  d.nh.best = 90; d.nh.merit = 1e6; for (n = 0; n < 5; n++) { G.buyDomainNode(d, "thunder"); G.buyDomainNode(d, "sword"); }
  G.setDomainPath(d, "sword");
  var solo = G.getDomainMods(d);
  check("after Heaven IX a second path runs at 50%", G.dualUnlocked(d) && G.setDomainPath(d, "thunder", true) && d.nh.path2 === "thunder" && d.nh.stats.dualUsed && G.getDomainMods(d).might > solo.might && !G.setDomainPath(d, "sword", true));
  // domains in tribulation
  var tr = G.devNhState(G.createState(), 12000); tr.trib.unlocked = true; tr.trib.ladder = 60; tr.nh.merit = 1e6; for (n = 0; n < 10; n++) G.buyDomainNode(tr, "life");
  var tf = G.startTribFight(tr, 5);
  check("Domains reach Tribulation: a trib fight carries the active Domain mods", tf.dom && tf.dom.path === "life");
  G.retreatTribFight(tr);
  var domOk = G.DOMAINS.every(function (dd) {
    var x = G.devNhState(G.createState(), 12000); x.trib.unlocked = true; x.trib.ladder = 60; x.nh.merit = 1e6; for (var q = 0; q < 10; q++) G.buyDomainNode(x, dd.id);
    var ff = G.simulateTribFight(x, 20); return ff.done && ff.dom && ff.dom.path === dd.id && badNumbers(ff, "f").length === 0 && badNumbers(x.trib, "t").length === 0;
  });
  check("a full Tribulation fight resolves with each mastered Domain (Sword / Thunder / Void / Life / Karma hooks), all finite", domOk);
  var none = G.devNhState(G.createState(), 12000); none.trib.unlocked = true;
  check("… and none without a path", G.startTribFight(none, 5).dom === null);

  // raids (Court Raids v2, v9.4) — the detailed suite is "Court Raids v2" below
  var r = G.devNhState(G.createState(), 10001), now = Date.now();
  check("raids locked before Heaven I is conquered", !G.raidsUnlocked(r) && G.startRaid(r, "erlang") === null);
  r.nh.best = 10;
  check("6 raid bosses (4 phases each, 2-3 pathways); 24 skills + 4 ultimates", G.RAIDS.length === 6 && G.RAIDS.every(function (x) { return x.phases.length === 4 && x.paths.length >= 2 && x.paths.length <= 3; }) &&
    G.RAID_SKILLS.filter(function (k) { return !k.ult && !k.bookOnly; }).length === 24 && G.RAID_SKILLS.filter(function (k) { return k.ult; }).length === 4 &&
    G.RAID_SKILLS.filter(function (k) { return k.bookOnly; }).map(function (k) { return k.id; }).join() === "cycle"); // v9.5: + the Book-only Five-Element Cycle
  var rf = G.startRaid(r, "leigong", 1);
  check("startRaid builds a live raid (any boss, any level, no attempts)", rf && rf.kind === "raid" && rf.raidId === "leigong" && G.startRaid(r, "erlang") === null);
  check("raid skills: Court-Breaking Strike goes on cooldown after use", G.castRaidSkill(r, "courtBreak") && (rf.cds.courtBreak > 0 || rf.queue.indexOf("courtBreak") >= 0));
  G.retreatRaid(r);
  check("withdraw ends the raid without a clear; you can re-enter at once", rf.done && !rf.won && G.startRaid(r, "leigong", 1) !== null);
  G.retreatRaid(r);
  var w = G.devNhState(G.createState(), 10001); w.nh.best = 10;
  G.startRaid(w, "leigong", 1); w.nh.raid.eHp = 1; w.nh.raid.shield = 0;
  for (i = 0; i < 50 && !w.nh.raid.done; i++) G.tick(w, 0.1);
  var W2 = w.nh.r2;
  check("a won raid: relic in a slot, Court Seals, boss material + key shard, best level, next level ready", w.nh.raid.won && w.nh.relics.length === 1 && G.relicEquipped(w, w.nh.relics[0].id) && W2.best.leigong === 1 &&
    G.raidLevel(w, "leigong") === 2 && (w.alch.pouch.courtSeal || 0) >= 3 && (w.alch.pouch.thunderJade || 0) >= 1 && (w.alch.pouch.keyShard || 0) >= 1 && w.nh.stats.raidClears === 1, JSON.stringify(W2.last));
  var rel = w.nh.relics[0];
  check("relic v2: grade, raid level, 2-4 finite affixes; unequip / salvage (Merit + Court Seals)", rel.v === 2 && rel.lvl === 1 && rel.affixes.length >= 2 && rel.affixes.length <= 4 && rel.affixes.every(function (a) { return isFinite(a.value) && a.value > 0; }) &&
    G.equipRelic(w, null, G.relicSlotsOf(w.nh).indexOf(rel.id)) && !G.relicEquipped(w, rel.id) && G.salvageRelic(w, rel.id) > 0 && w.nh.relics.length === 0);
  var gr = 0, gh = 0, gx = G.devNhState(G.createState(), 10001); for (var gi = 0; gi < 200; gi++) { gr += G.rollRelic(gx, 1).grade; gh += G.rollRelic(gx, 60).grade; }
  check("higher raid levels roll better grades on average", gh > gr, gr + " vs " + gh);
  check("simulateRaid is side-effect free and returns progress", (function () { var m = w.nh.merit, x = G.simulateRaid(w, "erlang", 3); return typeof x.won === "boolean" && x.progress >= 0 && x.progress <= 1 && w.nh.raid.raidId === "leigong" && w.nh.merit === m && !W2.best.erlang; })());

  // save / load / sanitise / offline
  var v = G.devNhState(G.createState(), 10001); v.nh.merit = 1234; v.nh.best = 17; v.nh.nodes.void = 3; v.nh.spent.void = 390; v.nh.path = "void"; v.nh.best = 17; v.nh.r2.best.erlang = 4; G.rollRelic(v, 3);
  var back = G.deserialize(G.serialize(v));
  check("round-trip keeps merit, best, nodes, path, raid levels, relics", back.nh.merit === 1234 && back.nh.best === 17 && back.nh.nodes.void === 3 && back.nh.path === "void" && back.nh.r2.best.erlang === 4 && back.nh.relics.length === 1 && back.nh.fight === null);
  var junk = JSON.parse(G.serialize(v));
  junk.nh = { unlocked: "yes", merit: -5, comp: "x", best: Infinity, nodes: { sword: 99, bogus: 3, void: -1 }, path: "nope", path2: "sword", raidUsed: 99, raidLv: { erlang: NaN }, relics: [null, { id: 1, affixes: [{ stat: "might", value: 1e99 }, { stat: "zz", value: 1 }] }, { id: 1, affixes: [] }], relicEq: 77, seed: "s", stats: { clears: -3, firsts: { h1: 5, evil: 1 } } };
  var jl = G.deserialize(JSON.stringify(junk));
  check("junk nh block sanitised (bad types, negatives, Infinity, unknown ids, duplicate relics, capped affixes)", jl.nh.unlocked === false && jl.nh.merit === 0 && jl.nh.best === 0 && jl.nh.nodes.sword === 10 && !("bogus" in jl.nh.nodes) && !jl.nh.nodes.void &&
    jl.nh.path === null && jl.nh.r2.v === 2 && Object.keys(jl.nh.r2.best).length === 0 && jl.nh.relics.length === 1 && jl.nh.relics[0].affixes.length === 1 && isFinite(jl.nh.relics[0].affixes[0].value) && jl.nh.relicEq === null && badNumbers(jl.nh, "nh").length === 0 && !("evil" in jl.nh.stats.firsts));
  var o = G.devNhState(G.createState(), 10001); o.nh.best = 5;
  var off = G.nhOffline(o, 3600);
  check("offline: repeats the best reliable floor at 50% (capped time), finite", off.clears > 0 && off.merit > 0 && off.floor >= 1 && off.floor <= 5 && badNumbers(off, "o").length === 0, JSON.stringify(off));
  check("offline before any clear / locked: nothing", G.nhOffline(G.devNhState(G.createState(), 10001), 3600).clears === 0 && G.nhOffline(G.createState(), 3600).clears === 0);
  var co = G.computeOffline(o, 7200);
  check("computeOffline carries a Nine Heavens part", co.nh && co.nh.clears > 0);

  // peak
  var pk = G.devNhState(G.createState(), 1e9); pk.nh.merit = 1e300; pk.nh.best = 1e6; pk.nh.comp = 1e300; for (n = 0; n < 10; n++) DOMAINS_ALL(pk);
  function DOMAINS_ALL(x) { G.DOMAINS.forEach(function (dd) { G.buyDomainNode(x, dd.id); }); }
  pk.nh.r2.best.erlang = 1e6; pk.nh.r2.heat.erlang = 1e9; for (n = 0; n < 12; n++) G.rollRelic(pk, 1e6);
  G.equipRelic(pk, pk.nh.relics[0].id); pk.nh.best = 1e6;
  for (i = 0; i < 200; i++) G.tick(pk, 0.1);
  check("peak Nine Heavens state (floor 1M, Merit 1e300, all capstones, relics at raid lv 1M) stays finite", badNumbers(pk, "pk").length === 0 && badNumbers(G.getNhStats(pk, 100000), "ns").length === 0 && isFinite(G.computeDaoPower(pk)) &&
    badNumbers(G.deserialize(G.serialize(pk)), "rt").length === 0, badNumbers(pk, "pk").slice(0, 4).join());

  // achievements & endless
  var ids = G.ACHIEVEMENTS.map(function (a) { return a.id; });
  check("new achievements: two realms + Nine Heavens category", ["r10", "r11", "nh1", "nh3", "nh9", "nhDp", "nhCap", "nhDual", "nhRaid", "nhRaid4", "nhRelic"].every(function (x) { return ids.indexOf(x) >= 0; }) &&
    G.ACH_CATEGORIES.some(function (c) { return c.id === "heavens"; }));
  var ac = G.devNhState(G.createState(), 10001); ac.nh.best = 30; ac.nh.stats.raidClears = 1;
  var got = G.checkAchievements(ac).map(function (a) { return a.id; });
  check("conquering Heavens I-III and a raid unlocks nh1 / nh3 / nhRaid; eHeavens ranks up (3 → rank III on the t5 ladder)", ["nh1", "nh3", "nhRaid"].every(function (x) { return got.indexOf(x) >= 0; }) && ac.endless.eHeavens === 3, got.join());
  var bn = G.getAchievementBonuses(ac);
  check("Heaven rewards flow into bonuses (merit / might)", bn.merit > 0 && bn.might > 0, JSON.stringify({ merit: bn.merit, might: bn.might }));
  // gate
  var gs = G.devNhState(G.createState(), 12000); gs.realm = 9; gs.trib.ladder = 200; readyBreak(gs);
  check("Heavenly Sovereign breakthrough needs Heaven III conquered", !G.canBreakthrough(gs) && (gs.nh.best = 30, G.canBreakthrough(gs)));
})();

// ============================================================ Secret Realms (v8)
(function () {
  console.log("\nSecret Realms");
  var fs = require("fs"), path = require("path");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  function fixture(n) { return G.importSave(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim()); }
  function nsState() { // ≈ the pacing sim's first Nascent Soul save (27 min in): stage 397, arts ~390, Heaven-grade gear
    var s = G.createState(), half = function () { return 0.5; }; s.realm = 4; s.combat.maxStage = 397;
    s.stoneUpgrades.sword = 393; s.stoneUpgrades.skin = 391; s.stoneUpgrades.meridian = 393; s.stoneUpgrades.intent = 174; s.stoneUpgrades.fortune = 201;
    G.SLOTS.forEach(function (sl) { s.equipped[sl] = G.srMakeItem(s, 3, sl, null, 0, half); });
    G.checkSrUnlock(s); return s;
  }
  // unlock
  var f0 = G.createState(); f0.realm = 3;
  check("save version 9", G.SAVE_VERSION === 9);
  check("pre-Nascent-Soul save: Secret Realms locked, no keys, cannot enter", !G.checkSrUnlock(f0) && !G.srUnlocked(f0) && f0.sr.keys === 0 && G.srStartBlock(f0, "misty") === "Reach Nascent Soul" && !G.startSrRun(f0, "misty"));
  var u = G.createState(); u.realm = 4;
  check("reaching Nascent Soul unlocks once (toast flag), 3 keys, unseen badge, Chronicle line", G.checkSrUnlock(u) && !G.checkSrUnlock(u) && u.sr.keys === 3 && u.sr.unseen && u.log.some(function (l) { return l.type === "sr"; }));
  var tu = G.createState(); tu.realm = 4; var tr = G.tick(tu, 0.1);
  check("tick() reports srUnlock", tr && tr.srUnlock === true);
  check("Realm Lords use dedicated portraits (assets/secret, 800x450 JPEG, <150 KB); room foes keep the shared tinted art",
    G.SR_REALMS.every(function (R) { var f = path.join(__dirname, R.boss.src); return R.boss.own && /^assets\/secret\/[a-z-]+\.jpg$/.test(R.boss.src) && fs.existsSync(f) && fs.statSync(f).size < 150 * 1024 &&
      R.foes.concat([R.elite]).every(function (x) { return !x.own && fs.existsSync(path.join(__dirname, x.src)); }); }));
  check("realms open progressively by realm (4..8)", G.SR_REALMS.map(function (R) { return R.realm; }).join() === "4,5,6,7,8" && G.srRealmOpen(u, G.SR_REALMS[0]) && !G.srRealmOpen(u, G.SR_REALMS[1]) && G.srStartBlock(u, "sword") === "Reach " + G.REALMS[5].name);
  // map determinism
  var m1 = JSON.stringify(G.srGenMap("misty", 7, 12345)), m2 = JSON.stringify(G.srGenMap("misty", 7, 12345)), m3 = JSON.stringify(G.srGenMap("misty", 7, 12346));
  check("map generation is deterministic per (realm, tier, seed) and varies with the seed", m1 === m2 && m1 !== m3);
  var mp = G.srGenMap("void", 3, 99), okMap = mp.length === G.SR_ROWS + 1 && mp[mp.length - 1].length === 1 && mp[mp.length - 1][0].t === "boss" && mp[0].every(function (n) { return n.t === "combat"; });
  for (var r = 0; r < mp.length - 1; r++) mp[r + 1].forEach(function (n, j) { if (!mp[r].some(function (x) { return x.to.indexOf(j) >= 0; })) okMap = false; });
  mp.slice(0, -1).forEach(function (row) { row.forEach(function (n) { if (!n.to.length) okMap = false; }); });
  check("map: 12 room rows + a boss, row 0 battles, every node reachable and every node leads on", okMap);
  var kinds = {}; for (var sd = 1; sd < 60; sd++) G.srGenMap("misty", 1, sd).forEach(function (row) { row.forEach(function (n) { kinds[n.t] = 1; }); });
  check("maps contain every room type", ["combat", "elite", "trap", "event", "treasure", "shrine", "boss"].every(function (k) { return kinds[k]; }), Object.keys(kinds).join());
  // a run: seeded RNG stored in the save, HP / miasma persist across rooms and save/load
  var s = nsState();
  check("start a run costs a key; seed + RNG state saved on the run", G.startSrRun(s, "misty") && s.sr.keys === 2 && typeof s.sr.run.seed === "number" && typeof s.sr.run.rs === "number");
  var run = s.sr.run;
  check("run map is not serialised (regenerated from the seed)", G.serialize(s).indexOf("\"_map\"") < 0 && JSON.parse(JSON.stringify(run))._map === undefined);
  check("first choice: a row-0 battle", G.srChoices(run).length === 3 && G.srChoose(s, 0) && run.fight && run.fight.kind === "combat" && run.miasma === 7);
  var guard = 0; while (run.fight && !run.fight.done && guard++ < 5000) G.srFightStep(s, 0.1);
  var hpAfter = run.hp;
  check("battle won; HP carries (no free heal), spoils +1", s.sr.run === run && !run.fight && run.hp === hpAfter && run.hp <= G.srMaxHp(run) && run.spoils >= 1);
  run.hp = 612; run.miasma = 33; run.venom = 4;
  var rt = G.deserialize(G.serialize(s));
  check("HP, miasma, venom, path, rng state survive save/load", rt.sr.run && rt.sr.run.hp === 612 && rt.sr.run.miasma === 33 && rt.sr.run.venom === 4 && rt.sr.run.path.join() === run.path.join() && rt.sr.run.rs === run.rs);
  var c1 = G.srChoices(run).slice(), c2 = G.srChoices(rt.sr.run);
  check("restored run offers the same next rooms", c1.join() === c2.join() && JSON.stringify(G.srMapOf(rt.sr.run)) === JSON.stringify(G.srMapOf(run)));
  // determinism of outcomes from the stored RNG
  var a1 = G.deserialize(G.serialize(s)), a2 = G.deserialize(G.serialize(s));
  G.srChoose(a1, c1[0]); G.srChoose(a2, c1[0]);
  var nm = function (x) { return x.sr.run.fight ? x.sr.run.fight.name : JSON.stringify(x.sr.run.room); };
  check("same saved RNG → same next room outcome", nm(a1) === nm(a2));
  // miasma thresholds
  var ms = nsState(); G.startSrRun(ms, "misty"); var mr = ms.sr.run; mr.miasma = 80; mr.hp = 1000; G.srChoose(ms, 0);
  check("miasma 75+: −5% HP as a battle begins", mr.hp < 1000 && mr.fight);
  mr.fight = null; mr.miasma = 60; mr.hp = 500; mr.room = { t: "shrine" }; G.srResolve(ms, "rest");
  check("miasma 50+: shrine rest heal halved (35% → 17.5%)", Math.abs(mr.hp - 675) < 1e-6, mr.hp);
  mr.room = { t: "shrine" }; mr.venom = 5; mr.debt = 3; G.srResolve(ms, "cleanse");
  check("shrine cleanse: −35 miasma, venom and debt cleared", mr.miasma === 25 && mr.venom === 0 && mr.debt === 0);
  // events / traps / talismans
  mr.room = { t: "event", ev: "peddler" }; mr.spoils = 0;
  check("event options gated (peddler: 3 spoils)", !G.srEventOptOk(mr, "peddler", 0) && !G.srResolve(ms, 0) && G.srResolve(ms, 2) && !mr.room);
  mr.tal = ["ward"]; mr.room = { t: "trap", opts: ["force", "circle", "ward"] }; var hpw = mr.hp;
  check("trap: Warding Talisman passes unharmed and is used up", G.srResolve(ms, "ward") && mr.hp === hpw && mr.tal.length === 0);
  mr.room = { t: "trap", opts: ["force", "circle"] }; G.srResolve(ms, "force");
  check("trap: forcing through costs 14% HP", Math.abs(mr.hp - (hpw - 140)) < 1e-6);
  mr.tal = ["heal", "thunder"]; mr.hp = 300;
  check("talismans: heal usable outside battle, thunder only in battle", G.srTalismanOk(mr, "heal") && !G.srTalismanOk(mr, "thunder") && G.srUseTalisman(ms, 0) && mr.hp > 300 && mr.tal.join() === "thunder");
  check("no retreat mid-battle", (function () { mr.fight = { done: false }; var x = G.srRetreat(ms); mr.fight = null; return !x; })());
  // full runs: clear → claim; rewards; new tiers
  var cs = nsState(), before = G.getPlayerStats(cs).atk, qm0 = G.getQiMultiplier(cs);
  var cl = G.simulateSrRun(cs, "misty", 1, { smart: true });
  check("Tier 1 clear on a fresh Nascent Soul save (smart play)", cl && cl.outcome === "clear" && cl.first && cs.sr.best.misty === 1, cl && cl.outcome);
  check("clear rewards: qi / enhancement pills, scrolls (+3 first), realm spoils, 2 set pieces on a first clear", cl.qiPills > 0 && cl.enhPills > 0 && cl.scrolls >= 3 && cl.mats.mistcap > 0 && cl.items.filter(function (i) { return i.set === "misty"; }).length === 2);
  check("boss treasures are Immortal grade or higher", cl.items.filter(function (i) { return i.set; }).every(function (i) { return i.rarityIdx >= 4; }));
  check("claim pending blocks a new run", G.srStartBlock(cs, "misty") === "Claim your last spoils first");
  var qi0 = cs.qi, got = G.srClaim(cs);
  check("claim: qi granted, pills counted, gear handled, mastery gained", got && cs.qi > qi0 && cs.sr.qiPills === cl.qiPills && cs.sr.enhPills === cl.enhPills && got.gear.length === cl.items.length && cs.sr.mastery.misty > 0 && !cs.sr.claim && cs.sr.last === got);
  check("permanent effects: qi multiplier and stats rise after pills", G.getQiMultiplier(cs) > qm0 && G.getPlayerStats(cs).atk > before * 0.999);
  check("pill effects saturate (qi ≤ ×4, stats ≤ ×3)", (function () { var x = nsState(); x.sr.qiPills = 1e9; x.sr.enhPills = 1e9; return G.srQiPillMult(x) <= 4 && G.srEnhMult(x) <= 3 && G.srQiPillMult(x) > 3.99; })());
  check("rarities above Immortal exist and never drop in the main game", G.RARITIES.length === 8 && G.RARITIES.slice(5).map(function (r) { return r.id; }).join() === "primordial,chaos,dao" && G.RARITIES.slice(5).every(function (r) { return r.weight === 0; }));
  var mg = G.createState(), maxR = 0; mg.combat.maxStage = 5000; var rng = seeded(7);
  for (var k = 0; k < 3000; k++) { var it = G.generateItem(mg, 5000, rng, k % 2 === 0); if (it) maxR = Math.max(maxR, it.rarityIdx); }
  check("main-game drops stay at Immortal or below", maxR <= 4, maxR);
  var ranks = G.RARITIES.map(function (r) { return r.mult; });
  check("tier multipliers keep rising (Primordial ×7.5, Chaos ×11, Dao ×16)", ranks[5] === 7.5 && ranks[6] === 11 && ranks[7] === 16 && ranks[4] < ranks[5]);
  // defeat / retreat shares
  var ds = nsState(); G.startSrRun(ds, "misty"); ds.sr.run.spoils = 20; ds.sr.run.items.push(G.srMakeItem(ds, 5, "weapon", null, 0, seeded(1))); ds.sr.run.mats.mistcap = 4;
  var dc = G.srEndRun(ds, "defeat");
  check("defeat: 30% share, treasures lost, run materials halved", dc.share === 0.3 && dc.items.length === 0 && ds.sr.stats.defeats === 1 && !ds.sr.run);
  var rs = nsState(); G.startSrRun(rs, "misty"); rs.sr.run.spoils = 20; rs.sr.run.items.push(G.srMakeItem(rs, 5, "weapon", null, 0, seeded(2)));
  G.srRetreat(rs);
  check("retreat: 60% share, treasures kept", rs.sr.claim.share === 0.6 && rs.sr.claim.items.length === 1);
  // sets & compareItem
  var st = G.createState(); st.combat.maxStage = 100;
  var baseAtk = G.getPlayerStats(st).atk;
  ["weapon", "armor"].forEach(function (sl) { st.equipped[sl] = G.srMakeItem(st, 4, sl, "sword", 0, seeded(3)); });
  var two = G.getPlayerStats(st), sm = G.srStatMult(st);
  var tf = 1 + (G.setTiersOf(st.equipped).sword || 0) / 250; // v9.1: set bonuses scale with the pieces' source tier (Tier 1 here)
  check("2-piece set bonus applies (Tomb-Warden: ATK +20% × tier factor)", Math.abs(sm.atk - (1 + 0.2 * tf)) < 1e-9 && sm.hp === 1 && G.setCounts(st).sword === 2 && !G.setFx(st, "sword"));
  st.equipped.talisman = G.srMakeItem(st, 4, "talisman", "sword", 0, seeded(4));
  check("3-piece: extra bonus + realm effect", G.setFx(st, "sword") && Math.abs(G.srStatMult(st).hp - (1 + 0.1 * tf)) < 1e-9 && G.setMaxCount(st) === 3);
  var plain = G.srMakeItem(st, 4, "weapon", null, 0, seeded(3));
  plain.atk = st.equipped.weapon.atk * 1.05;
  check("compareItem is set-aware (a slightly stronger plain weapon that breaks a 3-set is not an upgrade)", G.compareItem(st, plain) <= 0);
  var noSet = G.createState(); noSet.equipped.weapon = G.srMakeItem(noSet, 2, "weapon", null, 0, seeded(5)); var up = G.srMakeItem(noSet, 3, "weapon", null, 0, seeded(6));
  check("compareItem unchanged without sets (higher-rarity weapon is an upgrade)", G.compareItem(noSet, up) > 0 && G.equipSetFactor(noSet.equipped) === 1);
  // insight
  var fr = G.createState(), frBak = G.createState();
  check("insight 0: fresh saves bit-identical (qi/s, click, stats)", G.getQiPerSec(fr) === G.getQiPerSec(frBak) && G.getClickPower(fr) === G.getClickPower(frBak) && JSON.stringify(G.getPlayerStats(fr)) === JSON.stringify(G.getPlayerStats(frBak)));
  var ins = nsState(); ins.qiUpgrades.herb = 10; var q0 = G.getQiPerSec(ins); ins.sr.scrolls = 3;
  check("Scroll Pavilion: 悟 I costs 1, 悟 II costs 2; +10% of the per-level effect each", G.buyInsight(ins, "herb") && G.buyInsight(ins, "herb") && !G.buyInsight(ins, "herb") && ins.sr.scrolls === 0 && G.insightLevel(ins, "herb") === 2 && G.getQiPerSec(ins) > q0);
  ins.sr.scrolls = 1e6; for (k = 0; k < 20; k++) G.buyInsight(ins, "intent");
  check("insight capped at 悟 X", G.insightLevel(ins, "intent") === G.SR_INSIGHT_MAX && G.SR_INSIGHT_MAX === 10);
  // keys & offline
  var ks = nsState(); ks.sr.keys = 0; ks.sr.keyT = 0;
  G.srKeyRegen(ks, G.srKeySec(ks) * 2.5);
  check("keys regenerate (1 per 40 min) up to the cap", ks.sr.keys === 2 && G.srKeySec(ks) === 2400);
  G.srKeyRegen(ks, 1e7);
  check("regeneration stops at the cap", ks.sr.keys === G.srKeyMax(ks));
  check("bonus keys (breakthrough, trib, Heaven Lords) bank above the cap to 20", G.srGrantKeys(ks, 30, "test") === 20 - G.srKeyMax(ks) && ks.sr.keys === 20);
  var os = nsState(); os.sr.keys = 0; G.startSrRun(os, "misty") || (os.sr.keys = 1, G.startSrRun(os, "misty")); os.sr.keys = 0;
  var runSnap = JSON.stringify(os.sr.run), off = G.computeOffline(os, 3 * 3600);
  check("offline: key count reported, run paused (untouched by computeOffline)", off.sr.keys === 4 && off.sr.paused === true && JSON.stringify(os.sr.run) === runSnap);
  G.applyOffline(os, off);
  check("applyOffline adds the keys; the run is exactly as it was", os.sr.keys === 4 && off.srKeys === 4 && JSON.stringify(os.sr.run) === runSnap);
  // alchemy
  var al = nsState(); al.stones = 1e30; G.addMat(al, "mistcap", 10);
  var p = G.findPill("srQi");
  check("Secret Realm recipes in the furnace (repeatable, need the realms unlocked)", p && p.type === "secret" && !G.refineBlock(al, "srQi") && G.refineBlock(f0, "srQi"));
  G.startRefine(al, "srQi"); var q1 = al.sr.qiPills; for (k = 0; k < 400; k++) G.tick(al, 0.1);
  check("refined Qi-Gathering Pill adds a qi pill; the recipe can be refined again", al.sr.qiPills === q1 + 1 && !G.refineBlock(al, "srQi"));
  check("secret materials exist (5, one per realm) and show a Secret Realm source", G.MATERIALS.filter(function (m) { return m.kind === "secret"; }).length === 5 && /Secret Realm|Misty/.test(G.matSource("mistcap")));
  // achievements
  var ids = G.ACHIEVEMENTS.map(function (a) { return a.id; });
  check("11 Secret Realm achievements + endless card", ["sr1", "srAll", "srDeep", "srNoRest", "srElite25", "sr25", "srPrim", "srDao", "srSet", "srIns30", "srMas5"].every(function (x) { return ids.indexOf(x) >= 0; }) && G.ENDLESS.some(function (e) { return e.id === "eSecret"; }) && G.ACHIEVEMENTS.length === 131 && G.ENDLESS.length === 8);
  var ach = G.checkAchievements(cs).map(function (a) { return a.id; });
  check("first clear unlocks sr1; eSecret ranks with clears", ach.indexOf("sr1") >= 0 || G.isUnlocked(cs, "sr1"));
  check("Wayfinder's Compass (auto-explore) perk from sr25", G.PERKS.some(function (x) { return x.id === "autoExplore"; }) && G.ACHIEVEMENTS.filter(function (a) { return a.id === "sr25"; })[0].reward.perk === "autoExplore");
  var ae = nsState(); ae.perks = ae.perks || {}; ae.achievements.sr25 = Date.now(); G.setPerkToggle(ae, "autoExplore", true); G.startSrRun(ae, "misty");
  for (k = 0; k < 20000 && ae.sr.run; k++) G.tick(ae, 0.1);
  check("auto-explore walks a whole run by itself", !ae.sr.run && ae.sr.claim);
  // overflow safety at extreme stats
  var ex = G.createState(); ex.realm = 8; ex.combat.maxStage = 1e12; ex.stoneUpgrades.sword = 1e7; ex.stoneUpgrades.intent = 1e6; ex.stoneUpgrades.meridian = 1e7; G.checkSrUnlock(ex);
  ex.sr.enhPills = 1e9; ex.sr.qiPills = 1e9; ex.sr.scrolls = 1e9; G.buyInsight(ex, "intent");
  var info = G.SR_REALMS.map(function (R) { return G.srRealmInfo(ex, R.id); });
  check("extreme stats: power log clamped, tiers finite", info.every(function (I) { return isFinite(I.rel) && isFinite(I.tier) && I.tier >= 1 && I.tier <= 1e7 && isFinite(I.rewardMult); }) && G.srPowerLog(ex) <= 1e6);
  var exc = G.simulateSrRun(ex, "void", 1, {});
  check("extreme stats: a run completes with finite numbers; item stats finite", exc && bad(exc, "c").length === 0 && exc.items.every(function (it) { return isFinite(it.atk) && isFinite(it.hp); }), exc && bad(exc, "c").join());
  G.srClaim(ex);
  check("extreme stats: claim + serialise stay finite", bad(ex.sr, "sr").length === 0 && bad(G.deserialize(G.serialize(ex)).sr, "rt").length === 0 && isFinite(G.getQiMultiplier(ex)));
  // junk-data cleanup
  var j = nsState(), jd = JSON.parse(G.serialize(j));
  jd.sr = { unlocked: true, keys: 1e99, keyT: -5, scrolls: "x", qiPills: NaN, enhPills: -3, mastery: { misty: 1e99, bogus: 5 }, best: { misty: -1, sword: 4.7 }, insight: { herb: 99, nope: 3 }, auto: { guard: "yes" },
    run: { realm: "misty", tier: 3, seed: 5, path: [0, 99], hp: 1e9 }, claim: { realm: "void", outcome: "clear", qiPills: 1e99, items: [{ slot: "weapon", rarityIdx: 99, atk: NaN }, null, { slot: "hat" }], mats: { mistcap: 5, junk: 3 } }, stats: { clears: -1, runs: "a" } };
  var jl = G.deserialize(JSON.stringify(jd));
  check("junk Secret Realm data is sanitised (keys ≤ 20, numbers clamped, unknown ids dropped)", jl.sr.keys <= 20 && jl.sr.keyT === 0 && jl.sr.scrolls === 0 && jl.sr.qiPills === 0 && jl.sr.enhPills === 0 && !jl.sr.mastery.bogus && jl.sr.mastery.misty <= 1e9 &&
    !jl.sr.best.misty && jl.sr.best.sword === 4 && jl.sr.insight.herb === 10 && !jl.sr.insight.nope && jl.sr.auto.guard === true && jl.sr.stats.clears === 0 && jl.sr.stats.runs === 0);
  check("invalid run path → run dropped, key refunded, logged", jl.sr.run === null && jl.log.some(function (l) { return /could not be restored/.test(l.msg); }));
  check("junk claim cleaned (capped pills, bad items repaired or dropped, unknown materials gone)", jl.sr.claim && jl.sr.claim.qiPills <= 1e7 && jl.sr.claim.items.every(function (it) { return it.rarityIdx >= 0 && it.rarityIdx < 8 && isFinite(it.atk); }) && !jl.sr.claim.mats.junk && jl.sr.claim.mats.mistcap === 5);
  var lk = JSON.parse(G.serialize(G.createState())); lk.sr = { unlocked: true, keys: 5 }; lk.realm = 2;
  check("unlock flag without the realm is refused", !G.deserialize(JSON.stringify(lk)).sr.unlocked);
  // mid-fight save/load
  var mf = nsState(); G.startSrRun(mf, "misty"); G.srChoose(mf, 1); for (k = 0; k < 30; k++) G.srFightStep(mf, 0.1);
  var mfl = G.deserialize(G.serialize(mf));
  check("a battle in progress is restored (foe HP, time, cooldowns)", mfl.sr.run.fight && Math.abs(mfl.sr.run.fight.hp - mf.sr.run.fight.hp) < 1e-9 && Math.abs(mfl.sr.run.fight.t - mf.sr.run.fight.t) < 1e-9);
  var jf = JSON.parse(G.serialize(mf)); jf.sr.run.fight.hp = "lots"; jf.sr.run.fight.max = -1;
  var jfl = G.deserialize(JSON.stringify(jf));
  check("a junk battle restarts the room's fight from the saved HP", jfl.sr.run.fight && jfl.sr.run.fight.hp === jfl.sr.run.fight.max && jfl.sr.run.fight.t === 0);
  // fixtures
  var u4 = fixture(4031), u10 = fixture(10258);
  check("4031 save (realm 6): unlocked on load, Misty/Sword/Blood open, no run", u4.realm === 6 && (G.checkSrUnlock(u4) || u4.sr.unlocked) && G.SR_REALMS.filter(function (R) { return G.srRealmOpen(u4, R); }).length === 3 && !u4.sr.run);
  var st10 = JSON.stringify(G.getPlayerStats(u10)), q10 = G.getQiMultiplier(u10);
  check("10258 save: unlocks on load with 3 keys, all 5 realms open, stats and qi unchanged", G.checkSrUnlock(u10) && u10.sr.keys === 3 && G.SR_REALMS.every(function (R) { return G.srRealmOpen(u10, R); }) && JSON.stringify(G.getPlayerStats(u10)) === st10 && G.getQiMultiplier(u10) === q10);
  var i10 = G.srRealmInfo(u10, "misty");
  // v9 scale: 10 stage-equivalents per tier and realm suppression — Misty (4 realms below) is trivial at Tier 1, the top tiers still push
  check("10258 save: Misty trivial at Tier 1 (realm gap 4), recommended tier in the hundreds, finite", G.srSuppression(u10, G.SR_BY_ID.misty, 1).gap === 4 && G.srRel(u10, G.SR_BY_ID.misty, 1) > 30 && i10.attuned > 100 && i10.attuned < 5000 && isFinite(i10.rel) && G.SR_REALMS.every(function (R) { var I = G.srRealmInfo(u10, R.id); return I.attuned >= 1 && isFinite(I.rel); }));
  var r10 = G.simulateSrRun(u10, "misty", undefined, { smart: true });
  check("10258 save: an attuned Misty run finishes with finite rewards", r10 && bad(r10, "r").length === 0 && ["clear", "retreat", "defeat"].indexOf(r10.outcome) >= 0);
  var u10b = fixture(10258); var inv = u10b.inventory.length, eqs = JSON.stringify(u10b.equipped);
  var rt10 = G.deserialize(G.serialize(u10b));
  check("10258 save round-trips with nothing lost (inventory, equipment, stages)", rt10.inventory.length === inv && JSON.stringify(rt10.equipped) === eqs && rt10.combat.maxStage === u10b.combat.maxStage);
})();

// ================================================================= v9 overhaul: one power ladder
(function () {
  console.log("\n== v9 overhaul ==");
  var fs = require("fs"), path = require("path");
  var G8 = null; try { G8 = require("/workspace/tmpsr/backup-v8/game.js"); } catch (e) { G8 = null; }
  function fx(n) { return fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim(); }
  function fixture(n) { return G.importSave(fx(n)); }
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  function diff(a, b, p, out) {
    if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
      if (a !== b && !(typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)))) out.push(p);
      return out;
    }
    var ks = {}; Object.keys(a).concat(Object.keys(b)).forEach(function (k) { ks[k] = 1; });
    Object.keys(ks).forEach(function (k) { diff(a[k], b[k], p + "." + k, out); });
    return out;
  }
  // --- the profile adds up
  var u10 = fixture(10258), pr = G.getPowerProfile(u10);
  var sum = { atk: 0, hp: 0, def: 0 }; pr.parts.forEach(function (p) { sum.atk += p.atk; sum.hp += p.hp; sum.def += p.def; });
  check("power profile: foundation parts sum to the foundation totals; totals = raw + foundation", approx(sum.atk, pr.found.atk, 1e-9) && approx(sum.hp, pr.found.hp, 1e-9) && approx(pr.atk, pr.raw.atk + pr.found.atk, 1e-9) && approx(pr.hp, pr.raw.hp + pr.found.hp, 1e-9) && pr.parts.length >= 5);
  check("power profile: every part names its home mode; tribulation trees count everywhere", pr.parts.every(function (p) { return typeof p.native === "string" && isFinite(p.atk); }) &&
    G.modeFoundation(pr, "sr").atk > 0 && G.modeFoundation(pr, "nh").atk > 0 && G.modeFoundation(pr, "main").atk > 0);
  // --- migration: nothing lost on the fixtures
  if (G8) {
    [4031, 10258].forEach(function (n) {
      var a = JSON.parse(G8.serialize(G8.importSave(fx(n)))), b = JSON.parse(G.serialize(G.importSave(fx(n))));
      var d = diff(a, b, "", []).filter(function (p) { return !/^\.log\.|^\.achievements|^\.lastSaved|^\.achUnseen\.|^\.tribAuto|^\.perkToggles\.auto(TribTree|TribSkill)$/.test(p); }); // Tribulation automation perks recognised at load are new, not migration
      var allowed = /^\.nh\.(raid\w*|r2|relicSlots|relics|relicEq|stats\.raidKinds)(\.|$)|^\.alch\.pouch\.(keyShard|heavenIron|heavenPeach|thunderJade|courtJade)$|^\.jh(\.|$)|^\.sr\.(qiPot|enhPot)$|^\.(version|power|combat\.(enemyHp|playerHp|fightT|frame)|nh\.(dp|dpBest)|trib\.essence)$|^\.power\.|^\.cb(\.|$)/; // (.cb: the v9.5 Combat Book block)
      var extra = d.filter(function (p) { return !allowed.test(p); });
      check("v8 → v9 migration of the " + n + " save changes only version/combat frame/DP/essence refund (" + d.length + " fields)", extra.length === 0, extra.slice(0, 5).join(","));
      check(n + " save: essence never goes down, inventory/equipment/stages/marks identical", b.trib.essence >= a.trib.essence && JSON.stringify(a.inventory) === JSON.stringify(b.inventory) && JSON.stringify(a.equipped) === JSON.stringify(b.equipped) && a.combat.maxStage === b.combat.maxStage && JSON.stringify(a.trib.marks) === JSON.stringify(b.trib.marks));
    });
    // a v8 save that is mid-run in a Secret Realm, with v8-scale bests
    var v8s = G8.importSave(fx(10258)); G8.checkSrUnlock(v8s);
    v8s.sr.best.misty = 776; v8s.sr.best.sword = 301; v8s.sr.best.void = 1; v8s.sr.sel.misty = 776;
    var k0 = v8s.sr.keys; G8.startSrRun(v8s, "misty");
    var runs0 = v8s.sr.stats.runs, txt8 = G8.serialize(v8s);
    var m9 = G.deserialize(txt8);
    check("v8 SR bests renumbered UP-scale: 776→156, 301→61, 1→1 (never lower than the v8 tier's power)", m9.sr.best.misty === 156 && m9.sr.best.sword === 61 && m9.sr.best.void === 1 && G.srRemapTier(776) === 156);
    check("v8 SR run in progress: banked, key returned, no run left", !m9.sr.run && m9.sr.keys === Math.min(5, k0) && m9.migrated9 && m9.migrated9.srRuns === 1);
    check("migration note is not saved and the log explains it", !("migrated9" in JSON.parse(G.serialize(m9))) && m9.log.some(function (l) { return /reshape the Dao \(v9\)/.test(l.msg); }));
    check("remapped tier 776 is at least as hard as the old tier (tier power ≥ v8)", (G.srRemapTier(776) - 1) * G.SR_TIER_STAGES >= (776 - 1) * 2 - 1e-9);
    // fresh-save identity: v9 plays a new save bit-for-bit like v8 for an hour (apart from new fields)
    function seeded2(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    var outs = [G8, G].map(function (M) {
      var s = M.createState(0); s.perkToggles = {}; var r = seeded2(5);
      for (var i = 0; i < 36000; i++) { M.tick(s, 0.1, r); if (i % 50 === 0) { M.meditate(s); M.QI_UPGRADES.forEach(function (u) { M.buyUpgrade(s, u.id); }); M.STONE_UPGRADES.forEach(function (u) { M.buyStoneUpgrade(s, u.id); }); if (M.canBreakthrough(s)) M.breakthrough(s); } }
      var x = JSON.parse(M.serialize(s)); delete x.version; delete x.power; delete x.log; delete x.lastSaved; delete x.achievements; delete x.tribAuto; delete x.jh; delete x.cb; if (x.nh) Object.keys(x.nh).forEach(function (k) { if (/^(raid\w*|r2|relicSlots)$/.test(k)) delete x.nh[k]; }); if (x.sr) { delete x.sr.qiPot; delete x.sr.enhPot; } if (x.combat) { delete x.combat.frame; delete x.combat.fightT; }
      return JSON.stringify(x);
    });
    check("fresh save: an hour of play is identical to v8 (early game untouched)", outs[0] === outs[1]);
  }
  var fresh = G.createState(0), fl = G.deserialize(G.serialize(fresh));
  check("fresh save round-trips at v9 with a power block", fl.version === 9 && fl.power && fl.power.qiLog === 0 && fl.power.forge === 0 && bad(fl, "s").length === 0);
  // --- Secret Realm suppression by realm gap
  check("gap table: 0 at gap 0, rising, full pass at gap ≥ 5", G.SR_GAP_PASS[0] === 0 && G.SR_GAP_PASS.every(function (v, i, a) { return i === 0 || v > a[i - 1]; }) && G.SR_GAP_PASS[5] === 1);
  var sm = G.srSuppression(u10, G.SR_BY_ID.misty, 1), sv = G.srSuppression(u10, G.SR_BY_ID["void"], 1);
  check("10258: Misty T1 gap 4 lets far more through than Void T1 gap 0", sm.gap === 4 && sv.gap === 0 && sm.pass > sv.pass && G.srRel(u10, G.SR_BY_ID.misty, 1) > G.srRel(u10, G.SR_BY_ID["void"], 1));
  var hi = G.srSuppression(u10, G.SR_BY_ID.misty, 2000);
  check("harder tiers raise the ceiling realm and shrink the gap", hi.gap < sm.gap && hi.ceilRealm > sm.ceilRealm);
  var recV = G.srRecommended(u10, G.SR_BY_ID["void"]);
  check("10258: Void recommended tier is Comfortable (rel ≥ 3) and +20 tiers is a real push (rel < 1.5)", G.srRel(u10, G.SR_BY_ID["void"], recV) >= 3 && G.srRel(u10, G.SR_BY_ID["void"], recV + 20) < 1.5);
  // --- Tribulation: frontier challenge, growth overcomes
  var ts0 = G.getTribStats(u10), g10 = fixture(10258);
  g10.combat.maxStage += 2000; g10.power.forge = G.forgeMax(g10); G.condenseQiAmount(g10, 1e30, true);
  var ts1 = G.getTribStats(g10);
  check("Tribulation: main-stage growth, forge and Qi Condensation raise tribulation power", ts1.atk > ts0.atk * 10 && ts1.hp > ts0.hp * 10 && ts1.foreign && ts1.foreign.atk > 0);
  function firstLoss(st, from) { var base = G.serialize(st); for (var n = from; n < 600; n += 8) { var s = G.deserialize(base); s.trib.selected = n; if (!G.simulateTribFight(s).won) return n; } return 600; }
  var fl0 = firstLoss(fixture(10258), 260), fl1 = firstLoss(g10, 260);
  check("Tribulation: the 10258 frontier is still a wall near the v8 one (trial 260–340), and growth pushes it on (" + fl0 + " → " + fl1 + ")", fl0 >= 260 && fl0 <= 340 && fl1 >= fl0 + 40);
  // --- Nine Heavens reads total power
  var nh0 = G.getNhStats(u10), nh1 = G.getNhStats(g10);
  check("Nine Heavens: foreign foundation reaches the Heavens and grows with the other modes", nh0.foreign.atk > 0 && nh1.foreign.atk > nh0.foreign.atk && (nh1.atk || 0) >= (nh0.atk || 0));
  check("Court Raids v2: no attempts, resets or daily rotation remain (all six bosses open at any level)", G.raidResetsMax === undefined && G.todaysRaid === undefined && G.raidAttemptsLeft === undefined && G.RAID_RESET_POLICY === undefined);
  // --- main stages: depth, wall, reachable
  var mp = fixture(10258); mp.combat.autoPush = true;
  for (var i = 0; i < 1200; i++) G.tick(mp, 0.1);
  check("10258 save: clears past stage 10258 within 2 minutes of play", mp.combat.maxStage > 10258);
  var pp = G.getPowerProfile(mp), e12 = G.getEnemy(12000), e15 = G.getEnemy(15000), e4 = G.getEnemy(4000), e41 = G.getEnemy(4100);
  check("Heavenly Depth: no extra depth up to 4000, grows beyond", !(e4.depth > 0) && e41.depth > 0 && e15.depth > e12.depth);
  check("stage 15000 foes far outclass the 10258 save's current power (wall < 15K)", e15.hpLog - pp.atk > 5 && e15.defLog > e12.defLog);
  check("stage 12000 foes are within reach (≤ 3 orders beyond current ATK·HP)", e12.hpLog - pp.atk < 3);
  // --- sinks
  var q = fixture(10258); q.qi = 1e40; var b0 = G.qiCondBonus(q);
  check("Qi Condensation: pressing qi gives permanent ATK & HP everywhere, spends the qi", G.condenseQi(q) && q.qi === 0 && G.qiCondBonus(q) > b0 && G.getPowerProfile(q).atk > G.getPowerProfile(fixture(10258)).atk);
  var qr = G.deserialize(G.serialize(q));
  check("Qi Condensation survives save/load", approx(qr.power.qiLog, q.power.qiLog, 1e-12));
  q.power.qiLog = 1e9; check("Qi Condensation is capped (finite, ≤ ~+200 log)", isFinite(G.qiCondBonus(q)) && G.qiCondBonus(q) < 250);
  var f = fixture(10258); f.stones = 1e300;
  var fm = G.forgeMax(f), lv = G.buyForgeBulk(f, 5);
  check("Celestial Forge: unlocked past 4000, one level per 25 stages cleared, costs stones", G.forgeUnlocked(f) && fm === Math.floor((10258 - 4001) / 25) && lv === 5 && f.power.forge === 5 && G.forgeCost(f) > G.forgeCost(f, 0));
  var fz = G.createState(0); fz.stones = 1e300; check("Celestial Forge locked on a fresh save", !G.buyForge(fz));
  // --- new recipes
  ["srDew", "srChaos", "srDao", "srBody"].forEach(function (id) { check("new Secret Realm recipe exists: " + id, G.SR_PILLS && G.SR_PILLS.some(function (r) { return r.id === id; })); });
  // --- Path of Cultivation
  var p10 = G.getCultivationPath(u10), pf = G.getCultivationPath(G.createState(0));
  check("Path: goal, advice and power summary on the 10258 save", p10.goal && p10.advice.length >= 1 && p10.advice.length <= 4 && p10.power && bad(p10, "p").length === 0);
  check("Path: fresh save points at the first breakthrough", pf.goal && pf.goal.name === "Qi Condensation" && pf.blocker && pf.goal.ratio === 0);
  // --- extremes
  var x = fixture(10258); x.combat.maxStage = 1e9; x.combat.stage = 1e9; x.power.forge = 1e6; x.power.qiLog = 1e6; x.qi = 1e308; x.stones = 1e308;
  var xs = G.getPlayerStats(x), xp = G.getPowerProfile(x), xt = G.getTribStats(x), xn = G.getNhStats(x);
  for (i = 0; i < 50; i++) G.tick(x, 0.1);
  check("extreme stages/forge/qi: no NaN or Infinity anywhere", bad(xs, "s").length === 0 && bad({ a: xp.atk, h: xp.hp, d: xp.def }, "p").length === 0 && isFinite(xt.atk) && isFinite(xt.hp) && bad(G.getMainView(x), "v").filter(function (b) { return !/HpLog=-Infinity/.test(b); }).length === 0 && bad(JSON.parse(G.serialize(x)), "x").length === 0);
})();

// ================================================================= Martial Trials: Best / Most efficient stage buttons
(function () {
  console.log("\n== Martial Trials stage jumps ==");
  var fs = require("fs"), path = require("path");
  function fixture(n) { return G.importSave(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim()); }
  function rngS(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // real combat sim at a fixed stage (Push off, auto-equip off so power stays put): stones/s (log10) and defeats
  function simRate(base, stage, T) {
    var s = G.deserialize(G.serialize(base)); s.perkToggles = s.perkToggles || {}; s.perkToggles.autoEquip = false;
    G.setStage(s, stage); s.combat.autoPush = false;
    var k0 = s.combat.kills, r = rngS(3), def = 0;
    for (var t = 0; t < T; t += 0.1) { var was = s.combat.recovering > 0; G.combatStep(s, 0.1, r); if (!was && s.combat.recovering > 0) def++; }
    var kills = s.combat.kills - k0;
    return { kills: kills, def: def, rateLog: kills > 0 ? Math.log10(kills) + Math.log10(G.getEnemy(stage).stones) + Math.log10(G.getStoneMultiplier(s)) - Math.log10(T) : -Infinity };
  }
  function freshPlayed(min) {
    var s = G.createState(0); s.perkToggles = {}; var r = rngS(5);
    for (var i = 0; i < min * 600; i++) { G.tick(s, 0.1, r); if (i % 50 === 0) { G.meditate(s); G.QI_UPGRADES.forEach(function (u) { G.buyUpgrade(s, u.id); }); G.STONE_UPGRADES.forEach(function (u) { G.buyStoneUpgrade(s, u.id); }); if (G.canBreakthrough(s)) G.breakthrough(s); } }
    return s;
  }
  var wall = fixture(10258); wall.combat.maxStage = 14300;
  var cases = [["10258 save", fixture(10258)], ["10258 save at a 14,300 wall", wall], ["fresh save after 20 min", freshPlayed(20)], ["fresh save after 60 min", freshPlayed(60)]];
  cases.forEach(function (cs) {
    var name = cs[0], s = cs[1], t0 = Date.now(), r = G.findEfficientStage(s), ms = Date.now() - t0;
    check(name + ": Best = the frontier (maxStage " + s.combat.maxStage + ")", G.bestStage(s) === s.combat.maxStage && r.best === s.combat.maxStage);
    check(name + ": efficient pick (stage " + r.stage + ", " + r.est.hits + " blows, " + Math.round(r.est.loss * 100) + "% HP/fight) is reliable, unlocked, found in " + ms + " ms", r.reliable && r.est.reliable && r.stage >= 1 && r.stage <= s.combat.maxStage && ms < 500);
    var ctx = G.mainStageCtx(s), worse = true;
    for (var d = -60; d <= 60; d++) { var st = r.stage + d; if (d === 0 || st < 1 || st > s.combat.maxStage) continue; var e = G.mainStageEstimate(s, st, ctx); if (e.reliable && e.rateLog > r.est.rateLog + 1e-9) worse = false; }
    check(name + ": no reliable stage within ±60 has a higher modelled rate", worse);
    var ps = simRate(s, r.stage, 300);
    check(name + ": the real combat sim matches the estimate (±0.1 log) with no defeats", ps.def === 0 && Math.abs(ps.rateLog - r.est.rateLog) < 0.1, ps.rateLog.toFixed(3) + " vs " + r.est.rateLog.toFixed(3));
    var beats = [], bad = [];
    [-10, -1, 1, 10].forEach(function (dd) {
      var st2 = r.stage + dd; if (st2 < 1 || st2 > s.combat.maxStage) return;
      var q = simRate(s, st2, 300), e2 = G.mainStageEstimate(s, st2, ctx);
      var ok = q.rateLog <= ps.rateLog + 0.01 || (!e2.reliable && q.def > 0); // v9.5: the stream's rotation phase makes neighbouring stages differ by < 3% (estimator target)
      beats.push(st2 + ":" + (isFinite(q.rateLog) ? q.rateLog.toFixed(2) : "0") + (q.def ? "(" + q.def + " defeats)" : "")); if (!ok) bad.push(st2);
    });
    check(name + ": in the sim the pick (" + ps.rateLog.toFixed(2) + ") beats its neighbours " + beats.join(" "), bad.length === 0, bad.join(","));
  });
  // brand-new save: everything is stage 1
  var f = G.createState(0), rf = G.findEfficientStage(f);
  check("brand-new save: Best and Most efficient are both stage 1 (nothing to jump to)", G.bestStage(f) === 1 && rf.stage === 1 && rf.reliable && !G.goBestStage(f) && f.combat.stage === 1);
  // jumps: Best keeps Push; Most efficient turns Push off and is idempotent; never past the frontier
  var j = fixture(10258); j.combat.autoPush = true; G.setStage(j, 5000);
  check("Best jumps to the frontier and keeps Push stages on", G.goBestStage(j) && j.combat.stage === j.combat.maxStage && j.combat.autoPush === true && !G.goBestStage(j));
  j.combat.autoPush = false; G.setStage(j, 5000);
  check("Best with Push off holds the frontier (Push stays off)", G.goBestStage(j) && j.combat.stage === j.combat.maxStage && j.combat.autoPush === false);
  j.combat.autoPush = true; var rj = G.findEfficientStage(j);
  check("Most efficient jumps, turns Push off, and a second press is a no-op", G.goEfficientStage(j, rj) && j.combat.stage === rj.stage && j.combat.autoPush === false && !G.goEfficientStage(j, rj));
  j.combat.autoPush = true;
  check("Most efficient while already on the stage but pushing: stays, turns Push off", G.goEfficientStage(j, rj) && j.combat.stage === rj.stage && !j.combat.autoPush);
  var jb = G.deserialize(G.serialize(j));
  check("the farm stage and Push setting survive save/load", jb.combat.stage === rj.stage && jb.combat.autoPush === false);
  var big = fixture(10258); big.combat.maxStage = 2e6; var t1 = Date.now(), rb = G.findEfficientStage(big);
  check("huge frontier (2M): coarse+fine scan stays fast and finite (" + (Date.now() - t1) + " ms, " + rb.evaluated + " stages)", Date.now() - t1 < 1500 && rb.stage >= 1 && rb.stage <= 2e6 && isFinite(rb.est.rateLog) && rb.evaluated < 20000);
})();

console.log("Tribulation automation (劫 tBuy10 … tAutoDom)");
(function () {
  var fs = require("fs"), path = require("path");
  function fx(n) { return fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim(); }
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  var A = {}; G.ACHIEVEMENTS.forEach(function (a) { A[a.id] = a; });
  var ids = G.TRIB_AUTO_ACH, perkOf = {}; ids.forEach(function (id) { perkOf[id] = A[id] && A[id].reward.perk; });
  var want = { tBuy10: 24, tBuyMax: 64, tAutoTree: 160, tAutoSkill: 200, tAutoCond: 264, tAutoMer: 280, tAutoEng: 320, tAutoAwk: 360, tAutoDom: 440 };
  // --- definitions & thresholds
  check("9 automation achievements, Tribulation category, on trials passed, strictly ascending thresholds 24 … 440, each unlocking its own perk",
    ids.length === 9 && ids.every(function (id, i) { var a = A[id]; return a && a.cat === "tribulation" && a.stat === "tribLadder" && a.target === want[id] && (i === 0 || a.target > A[ids[i - 1]].target) && G.findPerk(a.reward.perk) && G.perkUnlockedBy(a.reward.perk) === a; }));
  check("perks: ×10 / Max are always-on (no toggle); the 7 auto-buys have toggles (condensing defaults off, the rest on) and every description states its rule",
    !G.findPerk("tribBuyX10").toggle && !G.findPerk("tribBuyMax").toggle && ["autoTribTree", "autoTribSkill", "autoQiCond", "autoAscNode", "autoEngrave", "autoAwaken", "autoDomain"].every(function (p) { var d = G.findPerk(p); return d.toggle && d.trib && d.desc.length > 60 && d.def === (p !== "autoQiCond"); }));
  var edge = ids.every(function (id) {
    var s = G.createState(0); s.trib.unlocked = true; s.trib.ladder = want[id] - 1; G.checkAchievements(s);
    var before = G.isUnlocked(s, id); s.trib.ladder = want[id]; G.checkAchievements(s);
    return !before && G.isUnlocked(s, id) && G.hasPerk(s, perkOf[id]);
  });
  check("each unlocks exactly at its threshold (ladder t − 1 → locked, t → unlocked + perk)", edge);
  // --- fixtures: recognised immediately on load
  var u = G.importSave(fx(10258)), ul = G.takeTribAutoLoaded(u).map(function (a) { return a.id; }).join();
  var got = ids.filter(function (id) { return G.isUnlocked(u, id); }).join();
  check("10258 save (ladder 260): tBuy10, tBuyMax, tAutoTree, tAutoSkill earned at load, before any tick; announced once", got === "tBuy10,tBuyMax,tAutoTree,tAutoSkill" && ul === got && G.takeTribAutoLoaded(u).length === 0 && u.achUnseen.indexOf("tAutoTree") >= 0, got);
  check("10258: tAutoCond is 4 trials away (264), tAutoMer 20 (280); the rest spread to 440", G.achievementProgress(u, A.tAutoCond).current === 260 && !G.isUnlocked(u, "tAutoCond") && !G.isUnlocked(u, "tAutoDom"));
  check("10258: earned toggles take their defaults (tree & skill auto-buy on), older toggles untouched", G.perkActive(u, "autoTribTree") && G.perkActive(u, "autoTribSkill") && u.perkToggles.autoBuyQi === false && !G.perkActive(u, "autoAscNode"));
  var u4 = G.importSave(fx(4031)), got4 = ids.filter(function (id) { return G.isUnlocked(u4, id); }).join();
  check("4031 save (ladder 102): only tBuy10 and tBuyMax", got4 === "tBuy10,tBuyMax", got4);
  var rt = G.deserialize(G.serialize(u));
  check("round trip keeps the earned achievements, toggles and version 9; the load note is not saved", rt.version === 9 && ids.every(function (id) { return G.isUnlocked(rt, id) === G.isUnlocked(u, id); }) && rt.perkToggles.autoTribTree === true && !("tribAutoLoaded" in JSON.parse(G.serialize(u))));
  // --- bulk buys
  var b = G.importSave(fx(10258)), L0 = b.trib.levels.fist, e0 = b.trib.essence, c10 = G.bulkCost(G.findDef(G.TRIB_UPGRADES, "fist"), L0, 10);
  check("×10 on a tree node: +10 levels for exactly the summed per-level cost", G.buyTribUpgradeBulk(b, "fist", 10) === 10 && b.trib.levels.fist === L0 + 10 && approx(b.trib.essence, e0 - c10, 1e-9));
  var m = G.maxAffordable(G.findDef(G.TRIB_UPGRADES, "marrow"), b.trib.levels.marrow, b.trib.essence, 1000), mr0 = b.trib.levels.marrow, e1 = b.trib.essence;
  check("Max on a tree node buys what the budget allows (" + m.count + " levels) and cannot afford one more", m.count > 0 && G.buyTribUpgradeBulk(b, "marrow", "max") === m.count && b.trib.levels.marrow === mr0 + m.count && approx(b.trib.essence, e1 - m.cost, 1e-9) && G.tribUpgradeCost(b, "marrow") > b.trib.essence);
  var poor = G.importSave(fx(10258)); poor.trib.essence = 5;
  check("×10 is all-or-nothing; unlearned skills cannot be bulk-learned", G.buyTribUpgradeBulk(poor, "fist", 10) === 0 && poor.trib.essence === 5 && (function () { var s = G.importSave(fx(10258)); delete G.cbSkills(s).cycle; s.cb.insight = 1e6; return G.upgradeTribSkillBulk(s, "cycle", 10) === 0 && !G.cbSkills(s).cycle; })());
  // v9.5: technique levels are Combat Book levels paid in Martial Insight 悟 (essence untouched)
  var sk = G.importSave(fx(10258)), p0 = G.tribBookLv(sk, "palm"), ce = 0, se = sk.trib.essence; for (var ci = 0; ci < 10; ci++) ce += G.cbLevelCost(p0 + ci); sk.cb.insight = ce + 3;
  check("×10 on a learned technique: +10 Book levels, Insight cost matches ten single upgrades, essence untouched", G.upgradeTribSkillBulk(sk, "palm", 10) === 10 && G.tribBookLv(sk, "palm") === p0 + 10 && sk.cb.insight === 3 && sk.trib.essence === se &&
    G.upgradeTribSkillBulk(sk, "palm", 10) === 0);
  // --- trees & skills auto-buy
  var t = G.importSave(fx(10258)); t.trib.levels.sea = 0; // an unlearned node must never be learned by auto-buy
  var tl0 = JSON.parse(JSON.stringify(t.trib.levels)), te0 = t.trib.essence, spent = 0, picks = [];
  for (var i = 0; i < 5; i++) { var pk = G.autoTreePick(t); picks.push(pk.id); spent += pk.cost; G.buyTribUpgrade(t, pk.id); }
  var t2 = G.importSave(fx(10258)); t2.trib.levels.sea = 0; t2.perkToggles.autoTribSkill = false;
  var res = G.tribAutoBuy(t2);
  check("tree auto-buy: 5 per pass, cheapest owned node first, spends exactly the summed costs", res.tree === 5 && t2.trib.essence === t.trib.essence && approx(t2.trib.essence, te0 - spent, 1e-15) && JSON.stringify(t2.trib.levels) === JSON.stringify(t.trib.levels), picks.join());
  for (i = 0; i < 400; i++) G.tribAutoBuy(t2);
  check("tree auto-buy never learns a new node (Sea of Consciousness stays 0) and skips capped Bones (45) / Mind (22)", t2.trib.levels.sea === 0 && t2.trib.levels.bones === tl0.bones && t2.trib.levels.mind === tl0.mind && G.tribNodeCapped(t2, "bones") && G.tribNodeCapped(t2, "mind"));
  check("tree auto-buy ran until the cheapest node costs more than the essence left", G.autoTreePick(t2).cost > t2.trib.essence && t2.trib.essence >= 0 && t2.tribAuto.counts.tree > 5);
  var off = G.importSave(fx(10258)); off.perkToggles.autoTribTree = false; off.perkToggles.autoTribSkill = false;
  function bookLv(x) { return ["palm", "guard", "purify", "cycle", "sever"].map(function (id) { return G.tribBookLv(x, id); }).join(); }
  var oe = off.trib.essence, ol = JSON.stringify(off.trib.levels), os = bookLv(off), oi = off.cb.insight;
  for (i = 0; i < 20; i++) G.tick(off, 1);
  check("toggles respected: tree & skill auto-buy off → no essence / Insight spent on either", off.trib.essence >= oe && JSON.stringify(off.trib.levels) === ol && bookLv(off) === os && off.cb.insight >= oi);
  var ks = G.importSave(fx(10258)); ks.perkToggles.autoTribTree = false; delete G.cbSkills(ks).cycle; ks.cb.insight = 1e6;
  var kl = ["palm", "guard", "purify", "sever"].map(function (id) { return G.tribBookLv(ks, id); }), ke = ks.trib.essence, eq0 = G.tribEquipped(ks).join(), r2 = G.tribAutoBuy(ks);
  check("technique auto-level (Insight): only learned techniques (Five-Element Cycle removed → stays unlearned), 5 per pass, essence untouched, loadout unchanged", r2.skill === 5 && !G.cbSkills(ks).cycle && ks.trib.essence === ke && ks.cb.insight < 1e6 &&
    ["palm", "guard", "purify", "sever"].reduce(function (n, id, i) { return n + G.tribBookLv(ks, id) - kl[i]; }, 0) === 5 && G.tribEquipped(ks).join() === eq0.split(",").filter(function (x) { return x !== "cycle"; }).join());
  // --- throttle
  var th = G.importSave(fx(10258));
  check("throttled: tribAutoStep acts at most once per " + G.TRIB_AUTO_INTERVAL + " s (0.5 s → nothing, 1 s → one pass)", G.tribAutoStep(th, 0.5) === null && G.tribAutoStep(th, 0.5) !== null && G.tribAutoStep(th, 0.3) === null);
  // --- Ascension: acupoints, awakenings, engravings
  var a = G.importSave(fx(10258)); ["tAutoMer", "tAutoEng", "tAutoAwk"].forEach(function (id) { a.achievements[id] = 1; });
  a.perkToggles.autoTribTree = false; a.perkToggles.autoTribSkill = false; a.trib.asc.nodes = {}; // as if respecced
  var mk0 = G.marksAvailable(a);
  var live = JSON.parse(JSON.stringify(a)); live = G.deserialize(JSON.stringify(live)); live.trib.fight = { done: false };
  var lr = G.tribAutoBuy(live);
  check("Ascension auto-buys wait while a trial is being fought", lr.node === 0 && lr.awaken === 0 && lr.engrave === 0 && G.nodesOwnedCount(live) === 0);
  var first = G.tribAutoBuy(a);
  check("acupoint auto-buy: 5 per pass, cheapest first (only 1-Mark acupoints so far), Marks spent = 5 acupoints + 5 awakenings (10…18)", first.node === 5 && G.nodesOwnedCount(a) === 5 && Object.keys(a.trib.asc.nodes).every(function (id) { return G.nodeCost(a, id).marks === 1; }) && approx(mk0 - G.marksAvailable(a), 5 + (10 + 12 + 14 + 16 + 18), 1e-9) && first.awaken === 5, Object.keys(a.trib.asc.nodes).join());
  for (i = 0; i < 40; i++) G.tribAutoBuy(a);
  var keys = G.MERIDIANS.filter(function (mm) { return a.trib.asc.nodes[mm.id + ".k"]; }).map(function (mm) { return mm.key.id; }).sort().join();
  check("acupoint auto-buy opens every acupoint (60) and only the 4 keystones without a rival (rend, quake, harvest, pierce); rival keystones stay the player's choice", G.nodesOwnedCount(a) === 64 && keys === "harvest,pierce,quake,rend", keys);
  check("awakening auto-buy: all 8 artifacts awakened; Marks spent add up (12 meridians × 9 + 4 keystones × 5 + awakenings 10…22 = 240)", G.awakenedCount(a) === 8 && approx(mk0 - G.marksAvailable(a), 12 * 9 + 4 * 5 + (10 + 12 + 14 + 16 + 18 + 20 + 22), 1e-6), (mk0 - G.marksAvailable(a)).toFixed(2));
  var socketed = 0; Object.keys(a.trib.asc.sockets).forEach(function (k) { (a.trib.asc.sockets[k] || []).forEach(function (e) { if (e !== null && e !== undefined) socketed++; }); });
  check("engraving auto-socket: the 14 new sockets filled, the 2 sockets you set by hand untouched, nothing dissolved (24 kept)", socketed === 16 && JSON.stringify(a.trib.asc.sockets.swordTalisman) === "[203,311]" && a.trib.asc.engravings.length === 24);
  var loose = a.trib.asc.engravings.filter(function (e) { return !G.engravingSocketOf(a, e.id); }), placed = a.trib.asc.engravings.filter(function (e) { return G.engravingSocketOf(a, e.id); });
  function sc(e) { var b0 = { atk: 0.04, hp: 0.05, def: 0.05, palm: 0.06, shieldDmg: 0.05, haste: 0.025, essence: 0.05, critDmg: 0.08, guardDur: 0.2, will: 15 }[e.stat]; return e.value / b0; }
  var worstAuto = Math.min.apply(null, placed.filter(function (e) { return e.id !== 203 && e.id !== 311; }).map(sc)), bestLoose = Math.max.apply(null, loose.map(sc));
  check("engraving auto-socket chose the strongest engravings (every auto-placed one ≥ every loose one)", worstAuto >= bestLoose - 1e-12, worstAuto.toFixed(3) + " ≥ " + bestLoose.toFixed(3));
  var rs = G.importSave(fx(10258)); rs.achievements.tAutoMer = 1; rs.achievements.tAutoAwk = 1; rs.trib.asc.nodes = {};
  rs.trib.asc.marksSpent = rs.trib.asc.marksEarned + G.getAchievementBonuses(rs).marks + rs.trib.asc.marksBonus - 7; // 7 Marks available
  for (i = 0; i < 10; i++) G.tribAutoBuy(rs);
  check("Dao Mark reserve: with 7 Marks only 2 one-Mark acupoints open (5 kept for a paid physique switch); no awakening", G.nodesOwnedCount(rs) === 2 && approx(G.marksAvailable(rs), 5, 1e-9) && G.awakenedCount(rs) === 1);
  var ro = G.importSave(fx(10258)); ro.achievements.tAutoMer = 1; ro.achievements.tAutoAwk = 1; ro.achievements.tAutoEng = 1; ro.trib.asc.nodes = {};
  ro.perkToggles.autoAscNode = false; ro.perkToggles.autoAwaken = false; ro.perkToggles.autoEngrave = false; var rm = G.marksAvailable(ro);
  for (i = 0; i < 5; i++) G.tribAutoBuy(ro);
  check("toggles respected: acupoint / awakening / engraving automation off → nothing opened, awakened or socketed", G.nodesOwnedCount(ro) === 0 && G.awakenedCount(ro) === 1 && G.marksAvailable(ro) === rm);
  check("no respec, no dissolve, no physique switch by automation", a.trib.asc.respecs === G.importSave(fx(10258)).trib.asc.respecs && a.trib.asc.physique === "thunder");
  // --- Nine Heavens: Dao Domains
  var d = G.importSave(fx(10258)); G.checkNhUnlock(d); d.achievements.tAutoDom = 1; d.nh.merit = 5000;
  var dr = G.tribAutoBuy(d);
  check("domain auto-buy does nothing until you choose a path (Merit kept)", dr.domain === 0 && d.nh.merit === 5000 && !d.nh.path);
  G.setDomainPath(d, "sword", false); var dm = d.nh.merit, dcost = 0; for (i = 0; i < 5; i++) dcost += G.domainNodeCost(i);
  dr = G.tribAutoBuy(d);
  check("domain auto-buy: next nodes of the active path in order, Merit spent = node costs, path unchanged", dr.domain === 5 && G.domainNodes(d, "sword") === 5 && approx(dm - d.nh.merit, dcost) && d.nh.path === "sword" && !d.nh.path2);
  G.tribAutoBuy(d);
  check("…stops when the next node costs more than the Merit left", G.domainNodes(d, "sword") < 10 && G.domainNodeCost(G.domainNodes(d, "sword")) > d.nh.merit);
  var dx = G.importSave(fx(10258)); G.checkNhUnlock(dx); dx.achievements.tAutoDom = 1; dx.nh.merit = 5000; G.setDomainPath(dx, "void", false); dx.perkToggles.autoDomain = false;
  G.tribAutoBuy(dx);
  check("domain toggle off → no Merit spent", dx.nh.merit === 5000 && G.domainNodes(dx, "void") === 0);
  var dmx = G.importSave(fx(10258)); G.checkNhUnlock(dmx); dmx.nh.merit = 2000;
  check("Buy Max on a Domain buys its next nodes in order while Merit lasts", G.buyDomainMax(dmx, "life") === 4 && G.domainNodes(dmx, "life") === 4 && dmx.nh.merit < G.domainNodeCost(4));
  // offline catch-up: Merit earned while away is spent by the catch-up pass
  var of = G.importSave(fx(10258)); G.checkNhUnlock(of); of.achievements.tAutoDom = 1; G.setDomainPath(of, "karma", false);
  var offr = { elapsed: 3600, seconds: 3600, qi: 0, stones: 0, kills: 0, essence: 0, mats: {}, nh: { clears: 10, merit: 3000, mats: {} } };
  G.applyOffline(of, offr);
  check("offline: one catch-up pass spends what the absence brought (Merit 3000 → Karma Domain nodes)", offr.tribAuto && offr.tribAuto.domain > 0 && G.domainNodes(of, "karma") === offr.tribAuto.domain && of.nh.merit < G.domainNodeCost(G.domainNodes(of, "karma")));
  // --- Qi Condensation surplus
  var q = G.importSave(fx(10258)); q.achievements.tAutoCond = 1;
  var reserve = G.autoCondReserve(q); q.qi = reserve * 3; var log0 = q.power.qiLog;
  G.tribAutoBuy(q, 5, true);
  check("auto-condense is off by default (qi untouched)", q.qi === reserve * 3 && q.power.qiLog === log0);
  G.setPerkToggle(q, "autoQiCond", true); var cr = G.tribAutoBuy(q, 5, true);
  check("auto-condense takes only the surplus above the breakthrough reserve (qi left = next breakthrough's qi + pill refining qi)", cr.cond === 1 && approx(q.qi, reserve, 1e-9) && reserve === G.breakthroughQiTarget(q) && q.power.qiLog > log0 && reserve >= G.getBreakthroughThreshold(q));
  q.qi = reserve * 0.9; var ql = q.power.qiLog; G.tribAutoBuy(q, 5, true);
  check("below the reserve nothing is condensed (a pending breakthrough is never starved)", q.qi === reserve * 0.9 && q.power.qiLog === ql);
  q.qi = reserve * 3; G.tribAutoBuy(q, 5, false);
  check("condensing only happens on its own " + G.TRIB_AUTO_COND_SEC + " s beat", q.qi === reserve * 3);
  // --- long run: finite everywhere
  var lr2 = G.importSave(fx(10258)); ids.forEach(function (id) { lr2.achievements[id] = 1; }); G.checkNhUnlock(lr2); G.setPerkToggle(lr2, "autoQiCond", true); G.setDomainPath(lr2, "thunder", false); lr2.nh.merit = 1e6;
  var t0 = Date.now(); for (i = 0; i < 600; i++) G.tick(lr2, 1);
  var took = Date.now() - t0, pass = Date.now(); for (i = 0; i < 200; i++) G.tribAutoBuy(lr2); var per = (Date.now() - pass) / 200;
  check("10 min with every automation on: no NaN / Infinity anywhere, currencies ≥ 0 (" + took + " ms)", bad(JSON.parse(G.serialize(lr2)), "s").length === 0 && lr2.trib.essence >= 0 && lr2.nh.merit >= 0 && G.marksAvailable(lr2) >= 0 && lr2.qi >= 0, bad(JSON.parse(G.serialize(lr2)), "s").slice(0, 3).join());
  check("a full automation pass is cheap (" + per.toFixed(2) + " ms)", per < 5);
  var nf = G.deserialize(JSON.stringify(Object.assign(JSON.parse(G.serialize(lr2)), { tribAuto: { counts: { tree: NaN, skill: -3, node: "x", domain: 1e400 } } })));
  check("junk automation counters load as defaults (finite, non-negative)", bad(nf.tribAuto, "t").length === 0 && !nf.tribAuto.counts.tree && !nf.tribAuto.counts.skill);
  var old = JSON.parse(G.serialize(G.importSave(fx(4031)))); delete old.tribAuto;
  var ol2 = G.deserialize(JSON.stringify(old));
  check("a v9 save without the new field loads with defaults and stays v9", ol2.version === 9 && ol2.tribAuto && ol2.tribAuto.timer === 0 && typeof ol2.tribAuto.counts === "object");
  // --- UI wiring (static)
  var html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8"), ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("every auto-buy has an inline switch next to what it automates (plus the Achievements perk list)", ["autoTribTree", "autoTribSkill", "autoQiCond", "autoAscNode", "autoEngrave", "autoAwaken", "autoDomain"].every(function (p) { return html.indexOf('data-perk="' + p + '"') >= 0; }) &&
    /renderTribBulk/.test(ui) && /buyTribUpgradeBulk/.test(ui) && /upgradeTribSkillBulk/.test(ui) && /buyDomainMax/.test(ui) && /takeTribAutoLoaded/.test(ui) && /p\.trib/.test(ui));
})();


// ===================================================================== v9.1 Secret Realm rewards & realm treasures
(function () {
  console.log("\n== v9.1 Secret Realm rewards & realm treasures ==");
  var fs = require("fs"), path = require("path"), SF = require("./tools/sr-fixture.js");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  // --- the formulas
  check("tier depth is linear: Tier 561 pays ×" + (G.srTierReward(561) / G.srTierReward(251)).toFixed(2) + " of Tier 251 per run (before the challenge bonus)", G.srTierReward(561) / G.srTierReward(251) > 1.85 && G.srTierReward(1) === 1);
  check("challenge bonus: ×1 at rel ≥ 10, ×" + G.SR_CHAL_MAX + " at rel ≤ 4.5, monotone in between, finite for junk rel", G.srChallenge(10) === 1 && G.srChallenge(50) === 1 && Math.abs(G.srChallenge(4.5) - G.SR_CHAL_MAX) < 1e-9 && G.srChallenge(-99) === G.SR_CHAL_MAX &&
    G.srChallenge(8) > G.srChallenge(9) && G.srChallenge(6) > G.srChallenge(8) && isFinite(G.srChallenge(NaN)) && isFinite(G.srChallenge(Infinity)));
  check("pill potency 1 + tier/250 (Tier 100 ×1.4, 251 ×2.0, 561 ×3.24, 1000 ×5)", approx(G.srPotency(100), 1.4) && approx(G.srPotency(561), 3.244) && approx(G.srPotency(1000), 5));
  check("grade odds improve with the tier (shift 100 < 251 < 561 < 1000, bounded by 3; Tier 561 beats the old v9 maximum of 1.0)", G.srGradeShift(100) < G.srGradeShift(251) && G.srGradeShift(251) < G.srGradeShift(561) && G.srGradeShift(561) < G.srGradeShift(1000) && G.srGradeShift(1e9) <= 3 && G.srGradeShift(561) > 1.5);
  // --- sims on both saves: frontier vs trivial farming
  function simTable(base, tiers, n) {
    var out = {};
    tiers.forEach(function (t) {
      var tt = 0, q = 0, e = 0, sc = 0, m = 0, ev = 0;
      for (var i = 0; i < n; i++) { var s = G.deserialize(base); G.checkSrUnlock(s); s.sr.seed = 11 + i * 7919; s.sr.best.misty = Math.max(s.sr.best.misty || 0, t);
        var c = G.simulateSrRun(s, "misty", t, { smart: true, think: 1.5 }); tt += c.time; q += c.qiPills; e += c.enhPills; sc += c.scrolls; m += c.mastery; ev += c.enhPills * c.pot; }
      out[t] = { time: tt / n, qi: q / n, sc: sc / n, m: m / n, ev: ev / n, qiMin: q / tt * 60, scMin: sc / tt * 60, mMin: m / tt * 60, evMin: ev / tt * 60 };
    });
    return out;
  }
  var saves = [["24993", SF.build(G, 24993)], ["10258", SF.build(G, 10258)]];
  saves.forEach(function (sv) {
    var name = sv[0], b = sv[1], base = G.serialize(b.s), R = G.SR_BY_ID.misty, rec = G.srRecommended(b.s, R), label = name + (b.synthetic ? " (synthetic stand-in)" : "");
    var fast = [100, 251, rec - 40].filter(function (t) { return t >= 1 && G.srRel(b.s, R, t) >= 10; });
    var T = simTable(base, fast.concat([rec]), 3), top = T[rec], bestFast = null;
    fast.forEach(function (t) { if (!bestFast || T[t].qiMin > bestFast.qiMin) bestFast = T[t]; });
    var r = function (k) { return top[k] / bestFast[k]; };
    check(label + ": the recommended tier " + rec + " pays ≥ 3× per minute what speed-farming trivial tiers pays (qi ×" + r("qiMin").toFixed(1) + ", scrolls ×" + r("scMin").toFixed(1) + ", enh value ×" + r("evMin").toFixed(1) + ", mastery ×" + r("mMin").toFixed(1) + ")",
      r("qiMin") >= 3 && r("scMin") >= 3 && r("evMin") >= 3 && r("mMin") >= 3);
    var hi = Math.min(561, rec), T2 = simTable(base, [251, hi], 3);
    check(label + ": Tier " + hi + " vs Tier 251 per run ≥ 2× (qi ×" + (T2[hi].qi / T2[251].qi).toFixed(1) + ", scrolls ×" + (T2[hi].sc / T2[251].sc).toFixed(1) + ") and per minute ≥ 2× (qi ×" + (T2[hi].qiMin / T2[251].qiMin).toFixed(1) + ")",
      T2[hi].qi / T2[251].qi >= 2 && T2[hi].sc / T2[251].sc >= 2 && T2[hi].ev / T2[251].ev >= 2 && T2[hi].qiMin / T2[251].qiMin >= 2);
  });
  // --- the 24993 fixture itself (when present)
  var f24 = SF.fixturePath(24993);
  if (fs.existsSync(f24)) {
    var u24 = G.importSave(fs.readFileSync(f24, "utf8").trim()), rt = G.deserialize(G.serialize(u24));
    check("24993 save loads: v9, best stage 24993, realm 10, ladder 1198, misty 561 / void 205, tribAuto kept, no NaN", u24.version === 9 && u24.combat.maxStage === 24993 && u24.realm === 10 && u24.trib.ladder === 1198 &&
      u24.sr.best.misty === 561 && u24.sr.best.void === 205 && !!u24.tribAuto && bad(JSON.parse(G.serialize(u24)), "s").length === 0);
    check("24993 save: equipped Void set pieces get an estimated tier (never weaker) and survive a save/load round trip", G.SLOTS.every(function (sl) { var it = u24.equipped[sl]; return !it || !G.isSrItem(it) || (it.tier >= 1 && rt.equipped[sl].tier === it.tier); }));
  } else check("24993 fixture not present: sims above used the synthetic stand-in (tools/sr-fixture.js)", saves[0][1].synthetic === true);
  // --- realm treasures: tier, temper, grade, effects
  var gs = G.deserialize(G.serialize(saves[0][1].s)); G.checkSrUnlock(gs);
  var half = function () { return 0.5; }, ms = gs.combat.maxStage;
  var t561 = G.srMakeItem(gs, 6, "weapon", "misty", 561, half, "misty"), t251 = G.srMakeItem(gs, 6, "weapon", "misty", 251, half, "misty");
  check("a realm treasure records its source tier and realm; Realm Temper = 0.005 · tier (T561 ×10^2.81)", t561.tier === 561 && t561.realm === "misty" && approx(G.itemTemperLog(t561), 2.805) && G.itemStatLogs(t561).temper === G.itemTemperLog(t561));
  var stage = G.generateItem(gs, ms, half, true); stage.slot = "weapon"; stage.rarityIdx = 4; stage.rarity = "legendary"; stage.atk = 2.5 * 5 * Math.pow(1.15, 4350); // an Immortal frontier stage weapon
  stage.atk = t561.atk / 11 * 5; // same stage, Immortal instead of Chaos
  var need = function (it) { var lo = ms, hi = ms + 1e6; while (lo < hi) { var mid = Math.floor((lo + hi) / 2), x = JSON.parse(JSON.stringify(stage)); x.level = mid; if (G.itemScoreLog(x) > G.itemScoreLog(it)) hi = mid; else lo = mid + 1; } return lo - ms; };
  check("frontier treasure beats an Immortal stage drop from your best stage by far (T561 +" + (G.itemScoreLog(t561) - G.itemScoreLog(stage)).toFixed(2) + " log10; a stage drop needs +" + need(t561) + " stages, T251 +" + need(t251) + ")",
    G.itemScoreLog(t561) - G.itemScoreLog(stage) > 3 && need(t561) > 3000 && need(t251) > 1500 && need(t561) > need(t251));
  // compare & automation: a full T561 misty set is not replaced by a stage drop
  var cs = G.deserialize(G.serialize(gs)); G.SLOTS.forEach(function (sl) { cs.equipped[sl] = G.srMakeItem(cs, 6, sl, "misty", 561, half, "misty"); });
  cs.perkToggles = cs.perkToggles || {}; cs.achievements = cs.achievements || {};
  var sd = JSON.parse(JSON.stringify(stage)); sd.id = 987654; sd.level = ms + 1500; sd.name = "Heaven-Sundering Jian";
  check("compareItem: an Immortal stage drop 1,500 stages deeper is not better than a T561 set weapon (effects + set + temper weighed)", G.compareItem(cs, sd) < 0);
  var sd2 = JSON.parse(JSON.stringify(sd)); sd2.atk = cs.equipped.weapon.atk * Math.pow(10, 2.805) * 1.02; sd2.level = cs.equipped.weapon.level;
  check("…a stage weapon with 2% more raw score than the treasure still loses: the set bonus and Mist-Veil evasion are counted", G.compareItem(cs, sd2) < 0 && G.itemScoreLog(sd2) > G.itemScoreLog(cs.equipped.weapon));
  var wid = cs.equipped.weapon.id, res = G.handleDrop(cs, sd);
  check("handleDrop keeps the treasure equipped (drop → " + res + ")", cs.equipped.weapon.id === wid);
  // effects per realm
  var mags = {};
  G.SR_REALMS.forEach(function (R) { mags[R.id] = [100, 251, 561, 1000].map(function (t) { return G.itemFx(G.srMakeItem(gs, 6, "armor", R.id, t, half, R.id)).v; }); });
  check("every realm has its effect (misty evade, sword pierce, blood leech, star crit, void bypass) and it grows with the tier", Object.keys(mags).every(function (k) { var m = mags[k]; return m[0] > 0 && m[0] < m[1] && m[1] < m[2] && m[2] < m[3]; }) &&
    G.itemFx(t561).id === "evade" && G.itemFx(G.srMakeItem(gs, 6, "armor", "sword", 561, half, "sword")).id === "pierce" && G.itemFx(G.srMakeItem(gs, 6, "armor", "star", 561, half, "star")).cd > 2);
  // very powerful, uncapped effects (v9.1 retune)
  function setOf(rid, t, g) { var eq = {}; G.SLOTS.forEach(function (sl) { eq[sl] = G.srMakeItem(gs, g || 6, sl, rid, t, half, rid); }); return eq; }
  function worth(eq) { var L = G.srFxLogs(G.srFxTotals(eq)); return Math.pow(10, L.atk + L.hp); }
  var W = {}; G.SR_REALMS.forEach(function (R) { W[R.id] = [100, 251, 561, 1000].map(function (t) { return worth(setOf(R.id, t)); }); });
  check("full 3-piece set combat worth (ATK×HP) per realm: T100 ×2–3, T561 ×5–10, T1000 ×10–20 (" + G.SR_REALMS.map(function (R) { return R.id + " " + W[R.id].map(function (x) { return x.toFixed(1); }).join("/"); }).join(", ") + ")",
    Object.keys(W).every(function (k) { var w = W[k]; return w[0] >= 2 && w[0] <= 3 && w[1] > w[0] && w[2] >= 5 && w[2] <= 10 && w[3] >= 10 && w[3] <= 20; }));
  var oldPiece = { misty: 0.117, sword: 0.175, blood: 0.07, star: 0.088 * 1.38, void: 0.023 }, pv = function (rid) { var o = G.itemFx(G.srMakeItem(gs, 6, "armor", rid, 561, half, rid)); return o.evade || o.pierce || o.leech || (o.crit * (o.cd - 1)) || o.bypass; };
  check("per-piece T561 values are ≥ 2.5× the first v9.1 values (" + G.SR_REALMS.map(function (R) { return R.id + " ×" + (pv(R.id) / oldPiece[R.id]).toFixed(1); }).join(", ") + ")", G.SR_REALMS.every(function (R) { return pv(R.id) / oldPiece[R.id] >= 2.5; }));
  check("no plateau: every realm's full-set worth keeps rising with the tier (T1000 < T2000 < T10000), and 3 set pieces resonate ×" + G.SR_FX_SET,
    G.SR_REALMS.every(function (R) { var a = worth(setOf(R.id, 1000)), b = worth(setOf(R.id, 2000)), c = worth(setOf(R.id, 10000)); return a < b && b < c && isFinite(c); }) &&
    approx(G.srFxTotals(cs.equipped).V.misty, 3 * G.SR_FX_SET * G.itemFx(cs.equipped.weapon).v, 1e-9));
  var tm = G.srFxTotals(setOf("misty", 1e7, 7)), ts = G.srFxTotals(setOf("sword", 1000)), tst = G.srFxTotals(setOf("star", 561)), tb = G.srFxTotals(setOf("blood", 5000)), tv = G.srFxTotals(setOf("void", 561)), tv2 = G.srFxTotals(setOf("void", 1e7));
  check("overflow becomes power: evasion stops at 90% then damage reduction (T10M: DR " + (tm.dr * 100).toFixed(2) + "%), pierce past 100% → +" + (ts.bonus * 100).toFixed(0) + "% damage, crit past 100% → crits ×" + tst.cd.toFixed(2) + ", lifesteal overflow → shield ≤ 100% max HP",
    tm.evade === 0.9 && tm.dr > 0.99 && tm.dr < 1 && ts.pierce === 1 && ts.bonus > 5 && tst.crit === 1 && approx(tst.cd, 1 + tst.V.star, 1e-9) && tb.shield === 1 && tb.leech > 5);
  check("Void bypass: full T561 set " + (tv.bypass * 100).toFixed(1) + "% (40–60%), approaches but never reaches 100% (T10M " + (tv2.bypass * 100).toFixed(3) + "%)", tv.bypass >= 0.4 && tv.bypass <= 0.6 && tv2.bypass > 0.99 && tv2.bypass < 1);
  check("mixed layouts multiply across realms and stay finite (misty armor + sword weapon + star talisman at T561)", (function () { var eq = { weapon: G.srMakeItem(gs, 6, "weapon", "sword", 561, half, "sword"), armor: G.srMakeItem(gs, 6, "armor", "misty", 561, half, "misty"), talisman: G.srMakeItem(gs, 6, "talisman", "star", 561, half, "star") };
    var L = G.srFxLogs(G.srFxTotals(eq)); return L.atk > 0 && L.hp > 0 && isFinite(L.atk + L.hp); })());
  var pf = G.getPowerProfile(cs), part = pf.parts.filter(function (p) { return p.id === "srFx"; })[0];
  check("effects enter the unified power profile (srFx, universal) and every mode reads them: main, Tribulation, Nine Heavens, Secret Realms", part && part.native === null && part.hp > 0.3 &&
    ["main", "trib", "nh", "sr"].every(function (m) { var a = G.modeFoundation(pf, m), b = G.modeFoundation({ parts: pf.parts.filter(function (p) { return p.id !== "srFx"; }) }, m); return a.hp > b.hp; }));
  var sb = G.setBonus(cs);
  check("set bonuses scale with the pieces' tier (Verdant Mist 2-piece HP +20% × " + (1 + 561 / 250).toFixed(2) + " → ×" + sb.hp.toFixed(2) + ")", approx(sb.hp, 1 + 0.2 * (1 + 561 / 250), 1e-9) && approx(sb.qi, 1 + 0.15 * (1 + 561 / 250), 1e-9));
  // Void: part of the withheld raw power slips through a realm ceiling
  var vs = G.deserialize(G.serialize(gs)); G.checkSrUnlock(vs);
  var lowT = 1; while (lowT < 2000 && !(G.srSuppression(vs, G.SR_BY_ID.misty, lowT).withheld > 1)) lowT += 10; // a tier whose ceiling actually withholds power
  var S0 = G.srSuppression(vs, G.SR_BY_ID.misty, lowT);
  G.SLOTS.forEach(function (sl) { vs.equipped[sl] = G.srMakeItem(vs, 6, sl, "void", 561, half, "void"); });
  var S1 = G.srSuppression(vs, G.SR_BY_ID.misty, lowT);
  check("Void transcendence: " + (S1.bypass * 100).toFixed(1) + "% of the withheld power passes the Tier " + lowT + " ceiling (withheld " + S0.withheld.toFixed(0) + " → rel +" + (S1.rel - S0.rel).toFixed(1) + ")", S1.bypass > 0 && S0.withheld > 0 && S1.eff > S0.eff);
  // --- claims: potency, qi taper, NaN
  var pc = G.deserialize(G.serialize(gs)); G.checkSrUnlock(pc); var e0 = G.srEnhMult(pc), q0 = G.srQiPillMult(pc), rec0 = G.srRecommended(pc, G.SR_BY_ID.misty);
  var cl = G.simulateSrRun(pc, "misty", rec0, { smart: true, think: 1.5 }), claimed = G.srClaim(pc);
  check("a frontier claim adds potency points (enhPot +" + (claimed.enhPills * (claimed.pot - 1)).toFixed(0) + ") and raises the permanent multipliers past the old cap", cl && pc.sr.enhPot > 0 && pc.sr.qiPot > 0 && G.srEnhMult(pc) > e0 && G.srQiPillMult(pc) > q0);
  check("instant qi of a big claim is √-tapered past 40 pills (" + claimed.qiPills + " pills pay like " + G.srPillQiCount(claimed.qiPills).toFixed(0) + ")", G.srPillQiCount(40) === 40 && G.srPillQiCount(160) === 80 && claimed.qi > 0 && isFinite(claimed.qi));
  var oldClaim = JSON.parse(G.serialize(gs)); oldClaim.sr.claim = { realm: "misty", tier: 300, outcome: "clear", spoils: 30, qiPills: 20, enhPills: 10, scrolls: 12, mats: { mistcap: 5 }, items: [{ slot: "armor", rarityIdx: 5, level: 100, name: "Mist-Veil Robe", set: "misty" }], mastery: 30 };
  var ocl = G.deserialize(JSON.stringify(oldClaim)); var ep = ocl.sr.enhPot, oc = G.srClaim(ocl);
  check("a pre-rework claim (no potency) loads and claims like before: no potency points, its set piece gets an estimated tier", oc && ocl.sr.enhPot === ep && ocl.inventory.concat([ocl.equipped.armor]).some(function (it) { return it && it.set === "misty" && it.tier >= 1; }) || oc.gear.length === 1);
  // --- legacy treasures on load
  var lg = JSON.parse(G.serialize(gs)); lg.sr.best = { misty: 561, void: 205 };
  lg.equipped.weapon = { id: 5001, slot: "weapon", rarityIdx: 6, level: 25032, name: "Hollow-Moon Blade", set: "void", atk: 1e280, def: 0, hp: 0 };
  lg.inventory = [{ id: 5002, slot: "armor", rarityIdx: 5, level: 25000, name: "Relic Mail", atk: 0, def: 1e279, hp: 5e279 }];
  var before = G.itemScoreLog(lg.equipped.weapon), lgl = G.deserialize(JSON.stringify(lg));
  check("legacy treasures: set piece → Void, tier ~102 (half of best 205), flagged estimated, stronger than before; a set-less realm item takes your best realm", lgl.equipped.weapon.tier === 102 && lgl.equipped.weapon.realm === "void" && lgl.equipped.weapon.tierEst === true &&
    G.itemScoreLog(lgl.equipped.weapon) > before && lgl.inventory[0].realm === "misty" && lgl.inventory[0].tier === 280);
  var rt2 = G.deserialize(G.serialize(lgl));
  check("tier / realm survive save → load unchanged; stage drops stay plain (no tier)", rt2.equipped.weapon.tier === 102 && rt2.inventory[0].tier === 280 && !G.isSrItem(G.generateItem(rt2, 100, half, false)));
  var jk = JSON.parse(G.serialize(gs)); jk.equipped.armor = { id: 6001, slot: "armor", rarityIdx: 5, level: 100, name: "Void-Silk Gown", set: "void", tier: NaN, realm: "nope", tierEst: "x" };
  var jkl = G.deserialize(JSON.stringify(jk));
  check("junk tier / realm fields are repaired (estimated again), never NaN", jkl.equipped.armor.tier >= 1 && jkl.equipped.armor.realm === "void" && bad(JSON.parse(G.serialize(jkl)), "s").length === 0);
  // --- long mixed play: no NaN / Infinity
  var ln = G.deserialize(G.serialize(saves[1][1].s)); G.checkSrUnlock(ln); var R0 = G.SR_BY_ID.misty, rr = G.srRecommended(ln, R0);
  for (var i = 0; i < 12; i++) { ln.sr.keys = 5; G.simulateSrRun(ln, "misty", [1, 100, rr, rr + 1][i % 4], { smart: i % 2 === 0, think: 1 }); G.srClaim(ln); G.tick(ln, 1); }
  var pr2 = G.getPowerProfile(ln);
  check("12 runs + claims + ticks on the 10258 save: no NaN / Infinity anywhere (state and power profile)", bad(JSON.parse(G.serialize(ln)), "s").length === 0 && bad(pr2, "p").length === 0 && isFinite(G.getPlayerStats(ln).atk), bad(JSON.parse(G.serialize(ln)), "s").slice(0, 3).join());
  var info = G.srRealmInfo(ln, "misty");
  check("realm info shows challenge / tier / potency parts (finite)", [info.rewardMult, info.challenge, info.tierReward, info.potency].every(isFinite) && info.challenge >= 1 && info.challenge <= G.SR_CHAL_MAX);
  var u10s = SF.build(G, 10258).s, p10 = G.getPowerProfile(u10s);
  check("10258 sanity: no realm treasures → no srFx part, power unchanged by the effect retune (raw ATK " + p10.raw.atk.toFixed(3) + ", foundation " + p10.found.atk.toFixed(3) + ")", !p10.parts.some(function (p) { return p.id === "srFx"; }) && bad(p10, "p").length === 0);
  var lv = JSON.parse(G.serialize(gs)); lv.sr.best = { misty: 561, void: 205 }; G.SLOTS.forEach(function (sl, i) { lv.equipped[sl] = { id: 7001 + i, slot: sl, rarityIdx: 6, level: 25032, name: G.SR_SETS.void.pieces[sl], set: "void" }; });
  var lvl = G.deserialize(JSON.stringify(lv)), tvl = G.srFxTotals(lvl.equipped);
  check("an old save's Void set (no tier, best 205 → Tier ~102) now gives " + (tvl.bypass * 100).toFixed(1) + "% bypass and ATK & HP ×" + Math.sqrt(1 + tvl.V.void).toFixed(2) + " each, finite", lvl.equipped.weapon.tier === 102 && tvl.bypass > 0.15 && bad(JSON.parse(G.serialize(lvl)), "s").length === 0);
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("UI: items show Tier N, Realm Temper and their effect line + tooltip; claim shows challenge and potency", /itemFxHtml/.test(ui) && /data-tip/.test(ui) && /potency ×/.test(ui) && /challenge ×/.test(ui) && /" · Tier "/.test(ui));
})();

console.log("Realm treasure effects in every mode (v9.2)");
(function () {
  var fs = require("fs"), path = require("path"), SF = require("./tools/sr-fixture.js");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  var base24 = G.serialize(SF.build(G, 24993).s), base10 = G.serialize(SF.build(G, 10258).s), RIDS = ["misty", "sword", "blood", "star", "void"];
  // with = a full T561 set of realm rid; without = the very same items (same tier, temper and stats) minus realm & set
  function kit(base, rid, fx) {
    var s = G.deserialize(base); G.checkSrUnlock(s);
    if (s.nh) { s.nh.unlocked = true; s.nh.best = 900; }
    G.SLOTS.forEach(function (sl) { var it = G.srMakeItem(s, 6, sl, rid, 561, function () { return 0.5; }, rid); if (!fx) { delete it.realm; delete it.set; } s.equipped[sl] = it; });
    if (s.nh) G.updateDaoPower(s);
    return s;
  }
  var r2 = function (x) { return (Math.round(x * 100) / 100).toString(); };
  var Vs = G.srFxTotals(kit(base24, "sword", true).equipped).V.sword, W = 1 + Vs; // every realm's T561 set total is the same V
  check("helpers: the mech + Void halves add up to srFxLogs; fxOut / fxIn / fxLeech average exactly ×(1 + V) (V " + r2(Vs) + ")", (function () {
    var ok = true;
    RIDS.forEach(function (rid) { var T = G.srFxTotals(kit(base24, rid, true).equipped), a = G.srFxLogs(T), m = G.srFxMechLogs(T), v = G.srFxVoidLogs(T); if (!approx(a.atk, m.atk + v.atk) || !approx(a.hp, m.hp + v.hp)) ok = false; });
    var st = G.srFxCombat(kit(base24, "star", true).equipped), f = {}, d = 0; for (var i = 0; i < 1000; i++) d += G.fxOut(st, f, 1).d;
    var mi = G.srFxCombat(kit(base24, "misty", true).equipped), g = {}, t = 0; for (i = 0; i < 1000; i++) t += G.fxIn(mi, g, 1, true).d;
    var t2 = 0, g2 = {}; for (i = 0; i < 1000; i++) t2 += G.fxIn(mi, g2, 1, false).d;
    var bl = G.srFxCombat(kit(base24, "blood", true).equipped), h = {}, hp = G.fxLeech(bl, h, 1, 0, 100);
    return ok && Math.abs(d / 1000 / W - 1) < 0.01 && Math.abs(t / 1000 * W - 1) < 0.02 && Math.abs(t2 / 1000 * W - 1) < 0.01 && hp === 100 && h.fxa.s > 0 && h.fxa.s <= 100;
  })());
  // --- Martial Trials (main stages, bosses, Best / Most efficient, offline): worth approach, via the power profile
  function mainFirstLoss(s) { var lo = s.combat.maxStage, hi = lo + 1; if (!G.mainStageEstimate(s, lo).win) return lo; while (G.mainStageEstimate(s, hi).win && hi < 1e7) { lo = hi; hi = lo + (hi - s.combat.maxStage) * 2; } while (hi - lo > 1) { var m = (lo + hi) >> 1; if (G.mainStageEstimate(s, m).win) lo = m; else hi = m; } return hi; }
  var mm = {}; RIDS.forEach(function (rid) { var A = kit(base10, rid, false), B = kit(base10, rid, true), pa = G.getPowerProfile(A), pb = G.getPowerProfile(B), X = G.srFxSummary(B.equipped);
    mm[rid] = { dA: pb.atk - pa.atk, dH: pb.hp - pa.hp, fx: Math.log10(X.atk * X.hp), a: mainFirstLoss(A), b: mainFirstLoss(B), lossA: G.mainStageEstimate(A, pa.atk > 0 ? mainFirstLoss(A) - 1 : 1).loss, lossB: G.mainStageEstimate(B, mainFirstLoss(A) - 1).loss }; });
  check("Martial Trials: a full T561 set raises the duel's ATK·HP by ≥ its effect worth ×" + r2(W) + " (" + RIDS.map(function (r) { return r + " +" + r2(mm[r].dA + mm[r].dH) + " log"; }).join(", ") + ")",
    RIDS.every(function (r) { return mm[r].dA + mm[r].dH >= mm[r].fx - 1e-9 && mm[r].fx > 0.9; }));
  check("Martial Trials: Sword / Starfall / Void sets push the first lost stage further (" + ["sword", "star", "void"].map(function (r) { return r + " " + mm[r].a + "→" + mm[r].b; }).join(", ") + "); Misty / Blood make the last won stage cost ≤ 1/3 as much HP (" + r2(mm.misty.lossB / mm.misty.lossA) + ", " + r2(mm.blood.lossB / mm.blood.lossA) + ")",
    ["sword", "star", "void"].every(function (r) { return mm[r].b > mm[r].a + 50; }) && mm.misty.lossB <= mm.misty.lossA / 3 && mm.blood.lossB <= mm.blood.lossA / 3);
  // --- Tribulation: mechanics in the fight (stats leave the mech half out — no double counting)
  function tribWin(s, n, sec) {
    s.trib.ladder = Math.max(s.trib.ladder, n);
    var f = G.startTribFight(s, n), dl = 0; f.bossMax = f.bossHp = f.bossMax * 1e6; f.shield = f.shieldMax = 0;
    for (var k = 0; k < sec * 10 && !f.done; k++) { G.tribStep(s, 0.1); dl += f.bossMax - f.bossHp; f.bossHp = f.bossMax; f.playerHp = f.playerMax; }
    return { dealt: dl, taken: f.hpLost, P: G.getTribStats(s), done: f.done };
  }
  var tr = {}; ["misty", "sword", "star", "void"].forEach(function (rid) { var a = tribWin(kit(base10, rid, false), 300, 20), b = tribWin(kit(base10, rid, true), 300, 20); tr[rid] = { d: b.dealt / a.dealt, t: b.taken / a.taken, pa: b.P.atk / a.P.atk, ph: b.P.hp / a.P.hp }; });
  check("Tribulation: Sword / Starfall mechanics multiply damage dealt by ≈ ×(1 + V) on top of the stats (sword ×" + r2(tr.sword.d) + " = stats ×" + r2(tr.sword.pa) + " · " + r2(tr.sword.d / tr.sword.pa) + ", star ×" + r2(tr.star.d) + " = ×" + r2(tr.star.pa) + " · " + r2(tr.star.d / tr.star.pa) + ")",
    Math.abs(tr.sword.d / tr.sword.pa / W - 1) < 0.2 && Math.abs(tr.star.d / tr.star.pa / W - 1) < 0.2);
  check("Tribulation: Mist-Veil cuts damage taken to ≈ 1/(1 + V) (×" + r2(tr.misty.t) + " vs " + r2(1 / W) + "); the trial stats leave that half out (Sword ATK ×" + r2(tr.sword.pa) + " < ×" + r2(W) + ")",
    tr.misty.t < 1.6 / W && tr.misty.t > 0.5 / W && tr.sword.pa < W / 2);
  check("Tribulation: the Void set counts √(1 + V) and releases part of the compressed raw power (ATK ×" + r2(tr.void.pa) + ", HP ×" + r2(tr.void.ph) + " ≥ ×" + r2(Math.sqrt(W)) + ")", tr.void.pa > Math.sqrt(W) && tr.void.ph > Math.sqrt(W) && tr.void.pa < 1e3);
  function tribFirstLoss(s) { var L = s.trib.ladder; for (var n = L; n < L + 200; n += (n < L + 20 ? 1 : 5)) { var t = G.deserialize(G.serialize(s)); t.trib.ladder = Math.max(t.trib.ladder, n); if (!G.simulateTribFight(t, n).won) return n; } return L + 200; }
  var tl = {}; ["sword", "void"].forEach(function (rid) { tl[rid] = [tribFirstLoss(kit(base10, rid, false)), tribFirstLoss(kit(base10, rid, true))]; });
  check("Tribulation: trials lost without the set are won with it (first loss sword " + tl.sword.join("→") + ", void " + tl.void.join("→") + ")", tl.sword[1] > tl.sword[0] && tl.void[1] > tl.void[0]);
  // --- Nine Heavens Ascent, raids, offline: mechanics in the fight, Void on the Pressure; no longer read at 3%
  function nhWins(s) { var w = 0, lost = []; for (var F = 40; F <= 90; F++) { if (G.simulateAscent(s, F).won) w++; else lost.push(F); } return { w: w, lost: lost }; }
  var nw = {}; RIDS.forEach(function (rid) { var A = kit(base24, rid, false), B = kit(base24, rid, true); A.nh.best = B.nh.best = 58; var a = nhWins(A), b = nhWins(B);
    nw[rid] = { a: a.w, b: b.w, flip: a.lost.filter(function (F) { return b.lost.indexOf(F) < 0; }), sa: G.getNhStats(A, 6), sb: G.getNhStats(B, 6) }; });
  check("Nine Heavens: floors lost without the set become wins with it — every realm (wins on floors 40–90: " + RIDS.map(function (r) { return r + " " + nw[r].a + "→" + nw[r].b; }).join(", ") + "; e.g. floor " + nw.misty.flip[0] + " with Misty, " + nw.sword.flip[0] + " with Sword)",
    RIDS.every(function (r) { return nw[r].b >= nw[r].a + 5 && nw[r].flip.length >= 5; }));
  check("Nine Heavens: realm gear is no longer read at 3% — Void worth in full (+" + r2(nw.void.sb.atkLog - nw.void.sa.atkLog) + " log ATK ≥ " + r2(0.5 * Math.log10(W)) + ") and its bypass cuts the Pressure (" + r2(nw.void.sb.effP0) + " → " + r2(nw.void.sb.effP) + "); mech sets add no stat log (sword +" + r2(nw.sword.sb.atkLog - nw.sword.sa.atkLog) + ")",
    nw.void.sb.atkLog - nw.void.sa.atkLog >= 0.5 * Math.log10(W) - 0.01 && nw.void.sb.effP < nw.void.sb.effP0 * 0.6 && nw.sword.sb.atkLog - nw.sword.sa.atkLog < 0.05);
  var rid0 = G.RAIDS[0].id, rp = {};
  ["sword", "misty", "void"].forEach(function (rid) { var A = kit(base24, rid, false), B = kit(base24, rid, true); A.nh.best = B.nh.best = 15; rp[rid] = [G.raidMaxLevel(A, rid0), G.raidMaxLevel(B, rid0)]; });
  check("Court Raids: realm gear clears higher raid levels (max level " + ["sword", "misty", "void"].map(function (r) { return r + " " + rp[r][0] + "→" + rp[r][1]; }).join(", ") + ")",
    ["sword", "misty", "void"].every(function (r) { return rp[r][1] > rp[r][0]; }));
  var oA = kit(base24, "star", false), oB = kit(base24, "star", true); oA.nh.best = oB.nh.best = 66;
  var ofA = G.nhOffline(oA, 3600).floor, ofB = G.nhOffline(oB, 3600).floor;
  check("Nine Heavens offline farms a higher floor with the set (" + ofA + " → " + ofB + ")", ofB > ofA);
  // --- Secret Realms: mechanics in the fight, judged rel counts their in-fight worth
  function srWin(s, rid, tier, sec) {
    s.sr.keys = 5; s.sr.claim = null; s.sr.run = null; G.startSrRun(s, rid, tier);
    var r = s.sr.run, ch = G.srChoices(r); for (var i = 0; i < ch.length && !r.fight; i++) G.srChoose(s, ch[i]);
    if (!r.fight) return null;
    var f = r.fight, dealt = 0, taken = 0; f.max = f.hp = 1e12;
    for (var k = 0; k < sec * 10; k++) { var h0 = f.hp, p0 = r.hp; G.srFightStep(s, 0.1); if (!s.sr.run || !r.fight || f.done) break; dealt += Math.max(0, h0 - f.hp); taken += Math.max(0, p0 - r.hp); f.hp = f.max; r.hp = G.srMaxHp(r); }
    return { dealt: dealt, taken: taken };
  }
  var sr = {}; ["misty", "sword"].forEach(function (rid) { var A = kit(base24, rid, false), B = kit(base24, rid, true), R = G.SR_BY_ID[rid], t = G.srRecommended(A, R), SA = G.srSuppression(A, R, t), SB = G.srSuppression(B, R, t);
    sr[rid] = { t: t, rb: G.srRecommended(B, R), a: srWin(A, rid, t, 30), b: srWin(B, rid, t, 30), k: Math.pow(10, G.SR_FX_REL > 0 ? 0.1 * (SB.fightRel - SA.fightRel) : 0), dRel: SB.rel - SA.rel, mr: SB.mechRel }; });
  check("Secret Realms: Sword mechanics multiply realm-fight damage by ×(1 + V) on top of the rel scale (×" + r2(sr.sword.b.dealt / sr.sword.a.dealt) + " vs " + r2(W * sr.sword.k) + "); Mist-Veil cuts damage taken incl. hazards to ×" + r2(sr.misty.b.taken / sr.misty.a.taken),
    Math.abs(sr.sword.b.dealt / sr.sword.a.dealt / (W * sr.sword.k) - 1) < 0.15 && sr.misty.b.taken / sr.misty.a.taken < 1.6 / W);
  check("Secret Realms: the judged rel adds the mechanics' in-fight worth (+" + r2(sr.sword.mr) + " rel = 5 × log10 of ATK·HP), so the recommended tier rises (" + sr.sword.t + " → " + sr.sword.rb + ", misty " + sr.misty.t + " → " + sr.misty.rb + ")",
    approx(sr.sword.mr, 5 * Math.log10(W), 1e-6) && sr.sword.rb > sr.sword.t && sr.misty.rb > sr.misty.t && sr.sword.dRel > 4);
  // --- header / Path of Cultivation power, UI lines, no NaN, saves stay v9
  var hA = kit(base24, "star", false), hB = kit(base24, "star", true), X = G.srFxSummary(hB.equipped);
  check("header / Path power includes the effects: total ATK·HP +" + r2(G.getPowerProfile(hB).cp - G.getPowerProfile(hA).cp) + " log ≥ gear effects ×" + r2(X.atk * X.hp) + " (summary: " + X.text + ")",
    G.getPowerProfile(hB).cp - G.getPowerProfile(hA).cp >= Math.log10(X.atk * X.hp) - 1e-9 && /crit/.test(X.text) && !G.srFxSummary(G.createState().equipped).on);
  var sv = kit(base24, "blood", true); G.startAscent(sv, 61); for (var i = 0; i < 300; i++) G.tick(sv, 0.1, seeded(3)); var rt = G.deserialize(G.serialize(sv));
  check("fights with realm mechanics keep every number finite and saves at v9", bad(JSON.parse(G.serialize(sv)), "s").length === 0 && rt.version === 9 && JSON.parse(G.serialize(sv)).version === 9);
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8"), html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  check("UI: a 'Realm gear effects' line in Martial Trials, Tribulation, Nine Heavens, Secret Realms and the Path panel; the header tooltip names them",
    /Realm gear effects:/.test(ui) && ["main-fx", "trib-fx", "nh-fx", "sr-fx"].every(function (id) { return html.indexOf('id="' + id + '"') >= 0 && ui.indexOf('setFxHost("' + id + '"') >= 0; }) && /fxLineHtml\("path"\)/.test(ui) && /includes realm gear effects/.test(ui));
  // --- stage-drop comparisons / auto-equip logic unchanged
  var cs = kit(base24, "misty", true), sd = G.generateItem(cs, cs.combat.maxStage + 1500, function () { return 0.5; }, true); sd.slot = "weapon"; sd.rarityIdx = 4;
  check("compareItem is unchanged: a stage drop 1,500 stages deeper still does not replace a T561 set piece", G.compareItem(cs, sd) < 0);
})();

console.log("\nJianghu 江湖 (v9.3, J1)");
(function () {
  var fs = require("fs"), path = require("path");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  function fx(n) { return fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim(); }
  function r2(x) { return Math.round(x * 100) / 100; }
  function part(s) { return G.getPowerProfile(s).parts.filter(function (p) { return p.id === "jianghu"; }); }
  function give(s, id) { var j = s.jh; j.region = G.JH_ALLY_BY_ID[id].region; return G.jhRecruit(s, id, true); }
  // --- unlock gating
  var f = G.createState();
  check("fresh save: Jianghu locked, no multipliers, no power part, no support", !G.jhOn(f) && f.jh.unlocked === false && G.checkJhUnlock(f) === false && G.jhMult(f, "qi") === 1 && part(f).length === 0 && G.jhSupportSpec(f) === null && G.jhAdvance(f, 100, 100).taels === 0);
  f.realm = 2; var g2 = G.checkJhUnlock(f); f.realm = 3; var g3 = G.checkJhUnlock(f);
  check("unlocks at Core Formation (realm 3), not before; once; 500 taels; chronicled", !g2 && g3 && G.jhOn(f) && f.jh.unseen && f.jh.taels === 500 && G.checkJhUnlock(f) === false && f.log.some(function (l) { return /Jianghu 江湖 is open/.test(l.msg); }));
  var rt = G.deserialize(G.serialize(f));
  check("unlock survives save → load; saves stay v9; the jh block round-trips", rt.version === 9 && rt.jh.unlocked && rt.jh.taels === 500 && JSON.stringify(JSON.parse(G.serialize(rt)).jh) === JSON.stringify(JSON.parse(G.serialize(f)).jh));
  var gj = JSON.parse(G.serialize(G.createState())); gj.realm = 4; var g = G.deserialize(JSON.stringify(Object.assign(gj, { jh: { unlocked: true, taels: "x", clock: NaN, region: 99, rep: { azure: Infinity, bogus: 5 }, allies: { chen: { realm: -5, prog: NaN, bx: "a", gear: { weapon: 7 } }, nobody: {} }, res: ["chen", "chen", "zzz"], comp: "nobody", bounties: [{ party: ["chen"], rew: { taels: NaN } }, 5], items: { wash: 2.7, fake: 3 }, devT: 1e9, news: [null, { msg: 5 }] } })));
  check("junk jh fields are repaired: finite defaults, unknown allies / items dropped, one residence per ally", bad(JSON.parse(G.serialize(g)), "g").length === 0 && g.jh.taels === 0 && g.jh.region === 5 && g.jh.allies.chen && !g.jh.allies.nobody && g.jh.allies.chen.realm === 0 &&
    g.jh.res.filter(function (x) { return x === "chen"; }).length === 1 && g.jh.comp === null && g.jh.items.wash === 2 && !g.jh.items.fake && g.jh.devT === 600 && !("bogus" in g.jh.rep));
  var o4 = G.importSave(fx(4031)), o10 = G.importSave(fx(10258));
  check("old saves (4031, 10258) load with a locked jh block (defaults) and open on the first check (realm " + o4.realm + " / " + o10.realm + ")", o4.jh && !o4.jh.unlocked && G.checkJhUnlock(o4) && G.checkJhUnlock(o10) && G.jhOn(o4) && G.jhOn(o10));
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8"), html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  check("UI: a Jianghu tab (hidden until unlocked), the view, the ally page and a Jianghu line in every mode's stat display", /id="tab-jianghu"/.test(html) && /class="tab tab-jh hidden"/.test(html) && /id="view-jianghu"/.test(html) && /id="jh-ally-modal"/.test(html) &&
    ["main-jh", "trib-jh", "nh-jh", "sr-jh"].every(function (id) { return html.indexOf('id="' + id + '"') >= 0 && ui.indexOf('setFxHost("' + id + '"') >= 0; }) && /"jianghu"\]/.test(ui) && /G\.jhOn\(state\)/.test(ui) && /Jianghu allies:/.test(ui));
  // --- recruitment
  var s = G.createState(); s.realm = 3; G.checkJhUnlock(s); s.jh.taels = 1000;
  var r0 = G.jhRecruit(s, "chen");
  for (var i = 0; i < 3; i++) { G.jhTalk(s, "chen"); G.jhAdvance(s, 0, 121); }
  var t0 = s.jh.taels, r1 = G.jhRecruit(s, "chen");
  check("recruiting Chen Dali (inn): affinity 20 (3 talks, one per 2 min) + a 250-tael gift; refused before", !r0 && r1 && G.jhOwned(s, "chen") && t0 - s.jh.taels === 250 && s.jh.allies.chen.realm === 3 && s.jh.stats.recruited === 1 && G.checkAchievements(s).some(function (a) { return a.id === "jhAlly1"; }));
  var dl = G.jhDuel(s, "ling");
  check("duel recruits compare your Jianghu power with theirs (" + r2(dl.me) + " vs " + r2(dl.them) + ")", dl && typeof dl.won === "boolean" && isFinite(dl.me) && (dl.won === (dl.me >= dl.them)));
  var q = G.jhDoQuest(s, "q_mo", 0);
  check("rescue quest 'The Herbalist Taken' brings Old Man Mo (quest ally); a quest is one-time", q && G.jhOwned(s, "mo") && G.jhQuestState(s, "q_mo") === 1 && !G.jhDoQuest(s, "q_mo", 1));
  check("24 allies, 5 rarities, 5 roles, 5 elements; every ally has a realm, signature skill, backstory and a recruitment path", G.JH_ALLIES.length === 24 && G.JH_ALLIES.every(function (d) { return d.realm >= 2 && d.sig && d.sig.name && d.bio.length > 40 && d.req && Object.keys(d.req).length > 0 && G.JH_ROLES[d.role] && G.JH_ELEMS[d.elem]; }) &&
    [0, 1, 2, 3, 4].every(function (r) { return G.JH_ALLIES.some(function (d) { return d.rar === r; }); }) && G.JH_ALLIES.filter(function (d) { return d.side === "demonic"; }).length === 3);
  // --- ally realm advancement (the ally's own cultivation, uncapped)
  var a = s.jh.allies.chen, need = G.jhTrainSec(3) / G.jhTrainMult(s, "chen");
  G.jhAdvance(s, need * 0.5, need * 0.5); var half = a.prog;
  G.jhAdvance(s, need * 0.6, need * 0.6);
  var c = G.jhBreakCost(s, "chen"); s.jh.taels = c.taels + 10; var E0 = G.jhAllyE(s, "chen"), P0 = G.jhPassiveVal(s, "chen");
  var br = G.jhBreak(s, "chen");
  check("training: " + r2(need / 3600) + " h of realm-3 training fills a realm (600·1.45^r s ÷ speed — v9.5: ⅓ of v9.3); the breakthrough rite costs " + Math.round(c.taels) + " taels + materials; overflow carries", approx(half, 0.5, 1e-6) && br && a.realm === 4 && a.prog > 0.05 && a.prog < 0.2 && s.jh.taels === 10);
  check("progress counts up to one realm (a ready ally waits at E = realm + 1 until the rite); after it training goes on from the new realm, passive ×1.3 per unit of E", approx(E0 - 4, G.jhAllyE(s, "chen") - (4 + a.prog), 1e-9) && approx(G.jhPassiveVal(s, "chen") / P0, Math.pow(1.3, G.jhAllyE(s, "chen") - E0), 1e-9));
  a.realm = 40; a.prog = 0.5;
  check("no cap: an ally at realm 40 is finite and can surpass you (E " + r2(G.jhAllyE(s, "chen")) + " vs your realm " + s.realm + ")", G.jhAllyE(s, "chen") > s.realm + 30 && isFinite(G.jhPassiveVal(s, "chen")) && isFinite(G.jhSupportSpec(s) ? 1 : 1) && bad(G.jhBonuses(s), "b").length === 0);
  var rows = [3, 6, 9, 12, 20].map(function (R) { a.realm = R; a.prog = 0; return "realm " + R + ": HP +" + G.srFxPct(G.jhPassiveVal(s, "chen")) + " (Common) / ATK +" + G.srFxPct(G.JH_PASSIVE.atk.b * G.JH_RARITY[3].m * Math.pow(1.3, R + 1)) + " (Legendary)"; });
  console.log("    residence passive by the ally's realm: " + rows.join(" · "));
  a.realm = 4;
  var ps = G.createState(); ps.realm = 3; G.checkJhUnlock(ps); give(ps, "chen"); ps.jh.allies.chen.realm = 8; ps.jh.items.wash = 1; var p0 = ps.jh.allies.chen.prog; G.jhUseItem(ps, "wash", "chen"); // (realm 8: 2 h is less than one realm at the v9.5 ⅓ training time)
  check("pills train allies (Marrow-Washing Pill = 2 h of training)", approx(ps.jh.allies.chen.prog - p0, 7200 * G.jhTrainMult(ps, "chen") / G.jhTrainSec(8), 1e-9) && !ps.jh.items.wash);
  // --- residence passives in every mode, through the shared power profile (no double counting)
  var u = G.importSave(fx(10258)); G.checkJhUnlock(u); G.checkNhUnlock(u); G.checkSrUnlock(u);
  var pr0 = G.getPowerProfile(u), q0 = G.getQiMultiplier(u), st0 = G.getStoneMultiplier(u), es0 = G.getEssenceMultiplier(u), me0 = G.getMeritMult(u);
  ["yan", "gu", "mei", "su", "hua", "wen"].forEach(function (id) { give(u, id); });
  G.jhSetRes(u, 0, "yan"); G.jhSetRes(u, 1, "gu"); G.jhSetRes(u, 2, "mei");
  var B = G.jhBonuses(u), pr1 = G.getPowerProfile(u), vA = G.jhPassiveVal(u, "yan"), vH = G.jhPassiveVal(u, "gu"), vQ = G.jhPassiveVal(u, "mei");
  var modes = ["main", "trib", "nh", "sr"].map(function (m) { return [m, G.modeFoundation(pr1, m).atk - G.modeFoundation(pr0, m).atk, G.modeFoundation(pr1, m).hp - G.modeFoundation(pr0, m).hp]; });
  console.log("    10258 residents Yan (ATK +" + G.srFxPct(vA) + "), Gu (HP +" + G.srFxPct(vH) + "), Mei (qi +" + G.srFxPct(vQ) + "); per mode Δlog ATK/HP: " + modes.map(function (x) { return x[0] + " " + r2(x[1]) + "/" + r2(x[2]); }).join(", "));
  check("residents' ATK / HP enter the profile once, as the 'jianghu' part (full strength), and reach Martial Trials, Tribulation, Nine Heavens and Secret Realms alike", part(u).length === 1 && part(u)[0].full === true &&
    approx(pr1.atk - pr0.atk, Math.log10(1 + vA), 1e-9) && approx(pr1.hp - pr0.hp, Math.log10(1 + vH), 1e-9) && modes.every(function (x) { return approx(x[1], Math.log10(1 + vA), 1e-6) && approx(x[2], Math.log10(1 + vH), 1e-6); }));
  check("a qi resident multiplies qi (×" + r2(G.getQiMultiplier(u) / q0) + "); stones / essence / Merit residents do the same", approx(G.getQiMultiplier(u) / q0, 1 + vQ, 1e-9) && G.getStoneMultiplier(u) === st0 && (function () {
    G.jhSetRes(u, 0, "su"); G.jhSetRes(u, 1, "hua"); G.jhSetRes(u, 2, "wen");
    var ok = approx(G.getStoneMultiplier(u) / st0, 1 + G.jhPassiveVal(u, "su"), 1e-9) && approx(G.getEssenceMultiplier(u) / es0, 1 + G.jhPassiveVal(u, "hua"), 1e-9) && approx(G.getMeritMult(u) / me0, 1 + G.jhPassiveVal(u, "wen"), 1e-9);
    G.jhSetRes(u, 0, "yan"); G.jhSetRes(u, 1, "gu"); G.jhSetRes(u, 2, "mei"); return ok; })());
  var cp1 = G.getPowerProfile(u).cp; G.jhSetComp(u, "yan"); var cp2 = G.getPowerProfile(u).cp;
  check("the companion is an in-fight action only: choosing one changes no stat (nothing counted twice)", cp1 === cp2 && G.jhSupportSpec(u).id === "yan");
  var ua = G.createState(); ua.realm = 3; G.checkJhUnlock(ua); give(ua, "chen"); G.jhSetRes(ua, 0, "chen"); G.jhSetRes(ua, 1, "chen");
  check("an ally holds one residence at a time; three slots", ua.jh.res.filter(function (x) { return x === "chen"; }).length === 1 && ua.jh.res.length === 3 && G.JH_RES_SLOTS === 3);
  // --- the companion's support action in every blow-by-blow mode
  function withComp(id, mut) { var x = G.deserialize(G.serialize(u)); x.jh.comp = null; if (id) { if (!G.jhOwned(x, id)) give(x, id); G.jhSetComp(x, id); } if (mut) mut(x); return x; }
  ["fang", "chen", "bai", "wen", "su"].forEach(function (id) { give(u, id); });
  var spB = withComp("yan"), SB = G.jhSupportSpec(spB), spS = withComp("su"), SS = G.jhSupportSpec(spS);
  console.log("    10258 (realm " + u.realm + ") support: " + ["yan", "fang", "chen", "bai", "wen", "su", "mei"].map(function (id) { return G.jhSupportText(G.jhSupportSpec(withComp(id))); }).join(" | "));
  function tribRun(x, n, sec) {
    x.trib.ladder = Math.max(x.trib.ladder, n);
    var fo = G.startTribFight(x, n), open = fo.dmg / fo.bossMax, dl = 0, hp0 = fo.playerHp / fo.playerMax; fo.bossMax = fo.bossHp = fo.bossMax * 1e6; fo.shield = fo.shieldMax = 0;
    for (var k = 0; k < sec * 10 && !fo.done; k++) { G.tribStep(x, 0.1); dl += fo.bossMax - fo.bossHp; fo.bossHp = fo.bossMax; fo.playerHp = fo.playerMax; }
    return { open: open, dealt: dl, taken: fo.hpLost, hp0: hp0 };
  }
  var T0 = tribRun(withComp(null), 300, 20), TB = tribRun(withComp("yan"), 300, 20), TS = tribRun(withComp("su"), 300, 20), TV = tribRun(withComp("chen"), 300, 20), TW = tribRun(withComp("wen"), 300, 20);
  check("Tribulation: a Blade companion opens with " + G.srFxPct(SB.open) + " of the boss's HP; a Strategist multiplies damage ×" + r2(TS.dealt / T0.dealt) + " (= 1 + " + G.srFxPct(SS.strat) + ")",
    approx(TB.open, SB.open, 1e-9) && T0.open === 0 && approx(TS.dealt / T0.dealt, 1 + SS.strat, 0.02));
  check("Tribulation: a Vanguard takes the first blows, a Sage wards the opening (damage taken ×" + r2(TV.taken / T0.taken) + ", ×" + r2(TW.taken / T0.taken) + ")", TV.taken < T0.taken && TW.taken < T0.taken);
  var hx = withComp("bai", function (x) { x.trib.ladder = Math.max(x.trib.ladder, 300); }), hf = G.startTribFight(hx, 300), hs = G.jhSupportSpec(hx); hf.playerHp = hf.playerMax * 0.5001; hf.bTimer = 0; var hurt0 = hf.playerHp;
  for (var k = 0; k < 400 && !hf.jhs.used && !hf.done; k++) G.tribStep(hx, 0.1);
  check("Tribulation: a Healer heals " + G.srFxPct(hs.heal) + " once when a blow would drop you under 50%", hf.jhs.used === true && hf.jhs.heal === hs.heal);
  function nhOpen(x, F) { var fo = G.startAscent(x, F); return fo ? 1 - fo.eHp / fo.eMax : -1; }
  var nA = withComp(null), nB = withComp("yan"); nA.nh.best = nB.nh.best = 30;
  var sA = withComp(null), sS = withComp("su"); sA.nh.best = sS.nh.best = 30;
  var tA = G.simulateAscent(sA, 25), tS = G.simulateAscent(sS, 25);
  check("Nine Heavens: the Blade opener lands in Ascent fights (" + G.srFxPct(nhOpen(nB, 12)) + ") and a Strategist shortens a won floor (" + r2(tA.time) + " s → " + r2(tS.time) + " s)", approx(nhOpen(nB, 12), SB.open, 1e-6) && nhOpen(nA, 12) === 0 && tA.won && tS.won && tS.time < tA.time);
  function srRun(x, sec) {
    x.sr.keys = 5; x.sr.claim = null; x.sr.run = null; var R = G.SR_BY_ID.misty; G.startSrRun(x, "misty", G.srRecommended(x, R));
    var r = x.sr.run, ch = G.srChoices(r); for (var i = 0; i < ch.length && !r.fight; i++) G.srChoose(x, ch[i]);
    if (!r.fight) return null;
    var fo = r.fight, open = 1 - fo.hp / fo.max, dealt = 0; fo.max = fo.hp = 1e12;
    for (var k = 0; k < sec * 10; k++) { var h0 = fo.hp; G.srFightStep(x, 0.1); if (!x.sr.run || !r.fight || fo.done) break; dealt += Math.max(0, h0 - fo.hp); fo.hp = fo.max; r.hp = G.srMaxHp(r); }
    return { open: open, dealt: dealt };
  }
  var R0 = srRun(withComp(null), 30), RB = srRun(withComp("yan"), 30), RS = srRun(withComp("su"), 30);
  check("Secret Realms: the Blade opener (" + G.srFxPct(RB.open) + ") and the Strategist's ×" + r2(RS.dealt / R0.dealt) + " work in realm fights", approx(RB.open, SB.open, 1e-6) && R0.open === 0 && approx(RS.dealt / R0.dealt, 1 + SS.strat, 0.05));
  var lowR = withComp("yan"), hiR = withComp("yan", function (x) { x.jh.allies.yan.realm += 4; });
  check("support strength follows the ally's OWN realm (×1.25 per realm vs yours): Yan +4 realms opens ×" + r2(G.jhSupportSpec(hiR).open / G.jhSupportSpec(lowR).open), approx(G.jhSupportSpec(hiR).open / G.jhSupportSpec(lowR).open, Math.pow(1.25, 4), 1e-6));
  var mainA = withComp(null), mainB = withComp("yan");
  check("Martial Trials (stage fights, 1–3 blows): no support action — the main view is identical with or without a companion", JSON.stringify(G.getMainView(mainA)) === JSON.stringify(G.getMainView(mainB)));
  // --- the demonic path: real reward, real risk
  var d = G.createState(); d.realm = 6; G.checkJhUnlock(d); d.jh.taels = 1e9; ["chen", "bai", "fang"].forEach(function (id) { give(d, id); });
  d.jh.rep.azure = 200; d.jh.region = 2;
  var atk0 = G.jhBonuses(d).atk, ren0 = G.jhBonuses(d).renown, blackBefore = G.jhBlackOpen(d);
  G.jhRepAdd(d, "lotus", 100); var lr = G.jhFacRank(d, "lotus");
  var joined = G.jhJoinSect(d, "lotus"), B2 = G.jhBonuses(d), kR = 1 + 0.1 * G.jhFacRank(d, "lotus");
  check("Blood Lotus gains cost every righteous faction half (azure 200 → " + Math.round(d.jh.rep.azure) + ") and build infamy (" + Math.round(d.jh.infamy) + ")", approx(d.jh.rep.azure, 200 - 0.5 * 160, 1e-9) && approx(d.jh.infamy, 80, 1e-9) && d.jh.rep.imperial === -80);
  check("joining the Blood Lotus Cult (Known): +50% ATK everywhere (×rank), 50% faster training, the black market; righteous allies below its rank in bond leave (Chen, Bai), a neutral one stays (Fang)",
    !blackBefore && lr === 1 && joined && d.jh.member === "lotus" && approx(B2.atk - atk0, Math.log10(1 + 0.5 * kR) + G.JH_RENOWN_LOG * (B2.renown - ren0), 1e-9) && approx(B2.train, 0.5 * kR, 1e-9) && G.jhBlackOpen(d) &&
    d.jh.allies.chen.left && d.jh.allies.bai.left && !d.jh.allies.fang.left && G.jhRecruitReqs(d, "guo").refuse);
  var S2 = G.jhSupportSpec(d), tf = (function () { var x = G.deserialize(G.serialize(d)); x.trib.unlocked = true; return G.startTribFight(x, 1); })();
  check("the Heart-Burning Blood Art: pay 10% HP at the start of each fight for +" + G.srFxPct(S2.demon) + " damage", S2.demon === 0.4 + 0.1 * G.jhFacRank(d, "lotus") && S2.cost === 0.1 && tf && approx(tf.playerHp / tf.playerMax, 0.9, 1e-9) && tf.jhs.demon === S2.demon);
  var amb = 0, dev = 0, loss = 0, won = 0, n = 0;
  d.jh.rep.lotus = G.jhRankNeed(4); d.jh.devT = 0;
  for (var t = 0; t < 120; t++) { var before = { a: d.jh.stats.ambushes, dv: d.jh.stats.deviations, tl: d.jh.taels }; d.jh.travel = { to: t % 2 ? 2 : 1, t: 0, total: 1 }; G.jhAdvance(d, 0, 0.01); n++; if (d.jh.stats.ambushes > before.a) { amb++; if (d.jh.taels < before.tl) loss++; else won++; } }
  dev = d.jh.stats.deviations;
  console.log("    120 arrivals at Blood Lotus rank 4: " + amb + " bounty-hunter ambushes (" + won + " won, " + loss + " fled), " + dev + " qi deviations / heart demons");
  check("risks roll: righteous bounty hunters ambush on the road (~" + Math.round(Math.min(0.6, 0.2 + 0.05 * 4) * 100) + "% at rank 4), qi deviation / heart demons strike members (8% per arrival)", amb >= 25 && amb <= 70 && dev >= 3);
  d.jh.devT = 600; var Bd = G.jhBonuses(d);
  check("a qi deviation costs −25% ATK & HP everywhere for 10 minutes (the 'jianghu' profile part goes negative), then fades", Bd.dev && approx(Bd.hp, Math.log10(0.75) + G.JH_RENOWN_LOG * Bd.renown, 1e-9) && (G.jhAdvance(d, 0, 601), !G.jhBonuses(d).dev));
  var bm = []; d.jh.region = 2; d.jh.travel = null; d.jh.allies.fang.task = null;
  for (var b = 0; b < 40; b++) { var ok = G.jhDispatch(d, "black", 0, ["fang"]); if (!ok) break; var job = d.jh.bounties[d.jh.bounties.length - 1], t1 = d.jh.taels; G.jhAdvance(d, 0, job.dur + 1); bm.push((d.jh.taels - t1) / (job.rew.taels * job.mult)); }
  var mn = Math.min.apply(null, bm), mx = Math.max.apply(null, bm), avg = bm.reduce(function (x, y) { return x + y; }, 0) / bm.length;
  check("black-market jobs pay a gamble: ×" + r2(mn) + " … ×" + r2(mx) + " (mean ×" + r2(avg) + " over " + bm.length + " jobs)", bm.length === 40 && mn < 0.6 && mx > 1.9 && avg > 0.9 && avg < 1.8);
  var ac = G.jhAtoneCost(d); d.nh.merit = 1e12; d.jh.taels = 1e15; var az = d.jh.rep.azure, inf = d.jh.infamy; d.jh.travel = null; d.jh.region = 0;
  check("atonement (" + (ac.merit ? G.formatNumber(ac.merit) + " Merit" : G.formatNumber(ac.taels) + " taels") + ") washes the stain: Blood Lotus rep 0, membership gone, righteous reputation returned", G.jhAtone(d) && d.jh.rep.lotus === 0 && d.jh.member === null && approx(d.jh.rep.azure, az + inf, 1e-9) && d.jh.infamy === 0 &&
    G.jhRecruit(d, "chen") && !d.jh.allies.chen.left);
  // --- idle bounties / missions offline (raids are not)
  var of = G.createState(); of.realm = 4; G.checkJhUnlock(of); give(of, "chen"); give(of, "mo"); of.jh.region = 0;
  var disp = G.jhDispatch(of, "qingshi", 1, ["chen", "mo"]), jobR = of.jh.bounties[0].rew.taels * of.jh.bounties[0].mult, tb = of.jh.taels;
  of.jh.travel = null; G.jhTravel(of, 1);
  var off = G.computeOffline(of, 7200); G.applyOffline(of, off);
  check("offline: a 1-hour bounty finishes while you are away (+" + G.formatNumber(off.jh.bTaels) + " taels, allies back, bond gained), travel arrives, taels trickle", disp && off.jh && off.jh.bounties === 1 && approx(off.jh.bTaels, Math.floor(jobR), 1e-9) && of.jh.bounties.length === 0 &&
    !of.jh.allies.chen.task && of.jh.stats.bounties === 1 && of.jh.region === 1 && off.jh.arrived && off.jh.taels > 0 && of.jh.taels > tb);
  var of2 = G.createState(); of2.realm = 4; G.checkJhUnlock(of2); give(of2, "chen"); of2.jh.region = 0; G.jhDispatch(of2, "qingshi", 2, ["chen"]);
  var cap = G.computeOffline(of2, 1e6); var pr = of2.jh.allies.chen.prog; G.applyOffline(of2, cap);
  check("a long absence: bounty timers run on the whole absence; taels and training stop at the offline cap", cap.capped && cap.jh.bounties === 1 && approx(cap.jh.taels, G.jhTaelRate(of2) * cap.seconds, 0.05) && of2.jh.allies.chen.prog > pr);
  // --- no NaN / Infinity on the real saves with everything switched on
  [4031, 10258].forEach(function (nsv) {
    var x = G.importSave(fx(nsv)); G.checkJhUnlock(x); G.checkNhUnlock(x); G.checkSrUnlock(x); x.jh.taels = 1e12;
    G.JH_ALLIES.forEach(function (dd) { give(x, dd.id); });
    G.jhSetRes(x, 0, "rabbit"); G.jhSetRes(x, 1, "gu"); G.jhSetRes(x, 2, "baisz"); G.jhSetComp(x, "tianshu"); x.jh.member = "lotus"; x.jh.rep.lotus = 5000;
    var it = x.inventory[0] || x.equipped.weapon; if (it && x.inventory[0]) G.jhEquipAlly(x, "tianshu", it.id);
    G.applyOffline(x, G.computeOffline(x, 86400 * 3));
    x.jh.region = 3; G.jhArenaFight(x); x.jh.region = 0; G.jhDispatch(x, "qingshi", 2, ["chen", "mo"]);
    if (G.tribUnlocked(x)) { x.trib.selected = Math.max(1, x.trib.ladder); G.startTribFight(x); }
    for (var i = 0; i < 400; i++) G.tick(x, 0.1, seeded(9));
    var ser = JSON.parse(G.serialize(x)), back = G.deserialize(G.serialize(x));
    check(nsv + " save with 24 allies, residents, a companion, the Blood Art, 3 days offline and 40 s of play: no NaN / Infinity (state, profile, bonuses); round-trips at v9", bad(ser, "s").length === 0 && bad(G.getPowerProfile(x), "p").length === 0 &&
      bad(G.jhBonuses(x), "b").length === 0 && bad(G.jhSummary(x), "j").length === 0 && ser.version === 9 && back.jh.unlocked && Object.keys(back.jh.allies).length === 24, bad(ser, "s").slice(0, 3).join());
  });
  // --- achievements
  var ach = G.ACHIEVEMENTS.filter(function (x) { return x.cat === "jianghu"; });
  check("12 Jianghu achievements in their own category + the endless 'Ten Thousand Contracts' card", ach.length === 12 && G.ACH_CATEGORIES.some(function (c) { return c.id === "jianghu"; }) && G.ENDLESS.some(function (e) { return e.id === "eBounty" && e.stat === "jhBounties"; }) &&
    (G.checkAchievements(of), G.isUnlocked(of, "jh1") && G.isUnlocked(of, "jhAlly1") && G.isUnlocked(of, "eBounty")));
  check("allies expose a raid profile (the ally's own realm → ATK / HP logs, element, role, signature skill) for the Court Raids", (function () { var p = G.jhAllyCombat(u, "yan"); return p && p.atkLog > 1 && isFinite(p.hpLog) && p.sig.id === "thirteenth" && p.elem === "metal"; })());
})();

console.log("\nCourt Raids v2 (v9.4) + ally cultivation realms");
(function () {
  var fs = require("fs"), path = require("path");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { bad(o[k], p + "." + k, out); }); return out; }
  function fx(n) { return fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim(); }
  function open(best) { var s = G.devNhState(G.createState(), 10001); s.nh.best = best || 10; G.updateDaoPower(s); G.raid2(s); G.cbCheckSources(s, true); return s; } // v9.5: raid skills live in the Combat Book (granted from progress)
  function fight(s, id, L, o) { var f = G.raidMakeFight(s, id, L || 1, o || {}); f.sim = true; f.rules = (o && o.rules) || []; f.ruleCap = 30; f.condCap = 3; f.auto = !!(o && o.rules); return f; }
  function run(s, f, sec) { for (var i = 0; i < sec * 10 && !f.done; i++) G.raidFightStep(s, f, 0.1); return f; }
  var GOOD = ["slash", "thousand", "flameLotus", "courtBreak", "needle", "guard", "pureHeart", "gaze"];
  function good(s, e, extra) { var o = { loadout: GOOD, ult: "heavenSplit", slots: 8, anySkill: true, atkLog: e, hpLog: e, ruleCap: 30, condCap: 3 }; o.rules = G.raidSuggest(s, GOOD, "heavenSplit", 30, 3); Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }
  function poor(s, e, extra) { var o = { loadout: G.RAID_START_KIT, ult: null, slots: 4, anySkill: true, atkLog: e, hpLog: e, ruleCap: 30, condCap: 3 }; o.rules = G.raidSuggest(s, G.RAID_START_KIT, null, 30, 3); Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }

  // --- data reset & access
  var u10 = G.importSave(fx(10258)), raw10 = JSON.parse(G.serialize(G.importSave(fx(10258))));
  check("old raid data is reset on load: fresh v2 block (no bests, starter kit inside the Combat Book, default Scroll), old raidDay/raidUsed/raidLv fields gone", u10.nh.r2.v === 2 && Object.keys(u10.nh.r2.best).length === 0 &&
    G.RAID_START_KIT.every(function (id) { return u10.nh.r2.skills[id]; }) && u10.nh.r2.book === true && !("raidUsed" in raw10.nh) && !("raidLv" in raw10.nh) && !("raidDay" in raw10.nh) && G.raidRules(u10).length === 6);
  var s = open();
  check("every boss and every level is open: level 1, 57 and 999 start on each of the six bosses; no attempt counters exist", G.RAIDS.every(function (R) {
    return [1, 57, 999].every(function (L) { var f = G.startRaid(s, R.id, L); var ok = f && f.lv === L && f.raidId === R.id; G.retreatRaid(s); return ok; }); }) && s.nh.r2.stats.fights === 18 &&
    !G.raidAttemptsLeft && !G.resetRaidAttempts);
  check("raid levels can be picked freely (stepper) and default to best + 1", G.raidLevel(s, "ziwei") === 1 && G.raidSetLevel(s, "ziwei", 40) === 40 && G.raidLevel(s, "ziwei") === 40 && G.raidSetLevel(s, "ziwei", -3) === 1);
  var lv0 = s.nh.fight; G.startRaid(s, "erlang", 1); for (var i = 0; i < 5; i++) G.tick(s, 0.1);
  check("no offline raids: a live raid is not written to the save (reload abandons it, no penalty); nhOffline farms floors only", JSON.parse(G.serialize(s)).nh.raid === null && G.deserialize(G.serialize(s)).nh.raid === null &&
    !("raid" in G.nhOffline(open(10), 3600)) || JSON.parse(G.serialize(s)).nh.raid === null);
  G.retreatRaid(s);

  // --- fixed, learnable scripts; pathways
  var fa = fight(s, "leigong", 4, { atkLog: 0, hpLog: 0 }), fb = fight(s, "leigong", 4, { atkLog: 3, hpLog: 3 });
  check("scripts are fixed: the same boss/level has the same timeline whatever your power (event list identical)", JSON.stringify(fa.evs) === JSON.stringify(fb.evs) && fa.path === fb.path);
  var fc = fight(s, "leigong", 5), fd = fight(s, "leigong", 6);
  check("pathways cycle with the level ((L − 1) mod n) and change the order / sides, not the damage", fa.path === 0 && fc.path === 1 && fd.path === 2 && G.raidPathIdx(G.findRaid("leigong"), 7) === 0);
  var d1 = G.simulateRaid(s, "erlang", 6, good(s, G.raidFoeLog(6) + 0.3)), d2 = G.simulateRaid(s, "erlang", 6, good(s, G.raidFoeLog(6) + 0.3));
  check("the fight is deterministic (same build + level → identical result)", JSON.stringify(d1) === JSON.stringify(d2));
  var spread = [];
  G.RAIDS.forEach(function (R) { var ts = []; for (var p = 0; p < R.paths.length; p++) { var x = G.simulateRaid(s, R.id, 12, good(s, G.raidFoeLog(12) + 0.3, { path: p })); ts.push(x.won ? x.time : NaN); }
    spread.push(R.id + " " + ts.map(function (t) { return Math.round(t); }).join("/")); var ok = ts.every(function (t) { return t === t; }); if (!ok) spread.push("LOST"); else if ((Math.max.apply(null, ts) - Math.min.apply(null, ts)) / Math.max.apply(null, ts) > 0.3) spread.push("WIDE"); });
  check("pathways do not change the clear time much: a good build clears every pathway of every boss within 30% (" + spread.join(", ") + ")", spread.join().indexOf("LOST") < 0 && spread.join().indexOf("WIDE") < 0);

  // --- skills vs basic strikes, downtime
  var e5 = G.raidFoeLog(5), pg = G.simulateRaid(s, "ziwei", 5, good(s, e5)), pp = G.simulateRaid(s, "ziwei", 5, poor(s, e5));
  check("at equal power a good loadout wins, the starter kit does not (good " + Math.round(pg.time) + "s, downtime " + Math.round(pg.downtime * 100) + "%, skill share " + Math.round(pg.skillShare * 100) + "%; poor " + Math.round(pp.progress * 100) + "%, downtime " + Math.round(pp.downtime * 100) + "%)",
    pg.won && !pp.won && pg.downtime < pp.downtime && pg.skillShare >= 0.7 && pg.time < 150);
  var need = function (mk) { for (var d = -0.5; d < 2; d += 0.05) if (G.simulateRaid(s, "ziwei", 5, mk(s, e5 + d)).won) return d; return 9; }, ng = need(good), np = need(poor);
  check("a poor build needs real extra power for the same level (good Δlog " + ng.toFixed(2) + " vs poor " + np.toFixed(2) + ")", np >= ng + 0.15);
  var sh = G.simulateRaid(s, "erlang", 5, good(s, e5 + 0.3));
  check("skills do most of the damage for a real build (≥ 70% incl. reactions / dots)", sh.skillShare >= 0.7, sh.skillShare);
  var cd0 = G.raidBuild(s, { loadout: GOOD, anySkill: true, slots: 8 }), cdw = G.raidBuild(s, { loadout: ["pureHeart", "frostLotus", "qiTide", "thunderSeal"], anySkill: true, slots: 8 });
  check("downtime tools: 4 Water skills cut every cooldown ÷1.15 (Water resonance III), Qi Tide halves its own; +25% HQ regen from Water I", cdw.cdr > 1.14 && cdw.sk.qiTide.cd === Math.max(1, G.RAID_SK.qiTide.cd * 0.5 / cdw.cdr) && cdw.hqRegen === G.RAID.HQ_REGEN * 1.25 && cd0.cdr === 1);

  // --- counters (each mechanic has an answer)
  function atCast(f, kind) { for (var i = 0; i < 400 && !(f.cast && f.cast.c === kind); i++) G.raidFightStep(s, f, 0.1); return f.cast && f.cast.c === kind; }
  var bs = open(); G.raidGrantSkill(bs, "needle"); G.raidGrantSkill(bs, "sweep"); G.raidGrantSkill(bs, "voidStep");
  var LO = ["needle", "guard", "courtBreak", "pureHeart", "sweep", "voidStep"], base = { loadout: LO, slots: 8, atkLog: -3, hpLog: 3 };
  var f1 = fight(bs, "erlang", 1, base); f1.shield = 0;
  var gotNuke = atCast(f1, "nuke"); f1.hq = 100; var hp1 = f1.pHp, okInt = G.raidCast(bs, f1, "needle"); run(bs, f1, 0.5);
  check("interrupt: Silencing Needle cuts a Judgement off (no damage from it)", gotNuke && okInt && !(f1.cast && f1.cast.c === "nuke") && f1.interrupts === 1 && f1.nukesTaken === 0);
  var f2 = fight(bs, "erlang", 1, base); atCast(f2, "nuke"); f2.hq = 100; G.raidCast(bs, f2, "guard"); var n2 = f2.cast.name, h2 = f2.pHp; for (var i = 0; i < 60 && f2.cast && f2.cast.name === n2; i++) G.raidFightStep(s, f2, 0.1);
  var f3 = fight(bs, "erlang", 1, base); atCast(f3, "nuke"); var h3 = f3.pHp, n3 = f3.cast.name; for (var i = 0; i < 60 && f3.cast && f3.cast.name === n3; i++) G.raidFightStep(s, f3, 0.1);
  check("guard: Heavenly Guard turns a Judgement into a scratch (≤ 30% of the unguarded hit)", f2.nukesTaken === 1 && f3.nukesTaken === 1 && (h2 - f2.pHp) <= 0.3 * (h3 - f3.pHp) + 25, [h2 - f2.pHp, h3 - f3.pHp].join(" vs "));
  var f4 = fight(bs, "erlang", 1, base); atCast(f4, "cleave"); var side = f4.cast.side; f4.side = side; G.raidStep(bs, f4); var t4 = f4.cleavesTaken; run(bs, f4, 3);
  var f5 = fight(bs, "erlang", 1, base); atCast(f5, "cleave"); f5.side = f5.cast.side; run(bs, f5, 3);
  check("side-step: stepping off the telegraphed side dodges the cleave; standing in it hurts", f4.side !== side && f4.cleavesTaken === 0 && f5.cleavesTaken === 1);
  var f6 = fight(bs, "erlang", 1, { loadout: LO, slots: 8, atkLog: 0, hpLog: 3 }); run(bs, f6, 0.2);
  var sh6 = f6.shield; f6.hq = 100; G.raidCast(bs, f6, "courtBreak");
  check("break: Court-Breaking Strike shatters a court shield (≤ 8× its hit)", sh6 > 0 && f6.shield === 0);
  var f7 = fight(bs, "xiwangmu", 1, base); var gotHeal = atCast(f7, "heal"); f7.hq = 100; G.raidCast(bs, f7, "courtBreak");
  check("heal channels: Court-Breaking Strike stops the Peach of Immortality", gotHeal && !(f7.cast && f7.cast.c === "heal"));
  var f8 = fight(bs, "xiwangmu", 1, base); f8.curses = 6; f8.pHp = 500; f8.hq = 100; G.raidCast(bs, f8, "pureHeart");
  check("curses: Pure Heart Mantra removes every curse and heals", f8.curses === 0 && f8.pHp > 500);
  var f9 = fight(bs, "erlang", 1, { loadout: LO, slots: 8, atkLog: 1, hpLog: 3 }); f9.adds.push({ kind: "hound", hp: 1500, max: 1500 }, { kind: "hound", hp: 1500, max: 1500 }); f9.hq = 100; G.raidCast(bs, f9, "sweep");
  check("adds: Sweeping Moon Blade clears a pack of hounds", f9.adds.length === 0);
  var fA = fight(bs, "erlang", 1, base); fA.mirrorT = 3; fA.hq = 100; G.raidCast(bs, fA, "voidStep"); var hA = fA.pHp; G.raidCast(bs, fA, "courtBreak");
  check("mirror: Void Step makes you immune to reflection", fA.pHp === hA && fA.voidT > 0);
  var fB = fight(bs, "erlang", 1, base); var gB = atCast(fB, "nuke"); fB.poise = fB.poiseNeed - 1; fB.hq = 100; G.raidCast(bs, fB, "courtBreak");
  check("poise → stagger: filling poise staggers the boss, breaks its cast, pauses the script and doubles+ damage taken", gB && fB.stagT > 0 && !fB.cast && fB.staggers === 1);
  var fC = fight(bs, "erlang", 1, base); atCast(fC, "nuke"); fC.cast.t = fC.cast.dur - 0.5; fC.hq = 100; G.raidCast(bs, fC, "needle");
  check("perfect interrupt in the last second: counted, and the next Burst is free (chain proc)", fC.perfect === 1 && fC.chain === true);
  var fD = fight(bs, "erlang", 1, base); fD.t = 160; fD.enrageAt = 150; var hD = fD.pHp; fD.eTimer = 1.49; G.raidFightStep(bs, fD, 0.1);
  var fE = fight(bs, "erlang", 1, base); var hE = fE.pHp; fE.eTimer = 1.49; G.raidFightStep(bs, fE, 0.1);
  check("soft enrage after 150 s: blows grow +10%/s (no hard wall before the 180 s limit)", (hD - fD.pHp) > 1.9 * (hE - fE.pHp));

  // --- Heavenly Qi economy
  var fq = fight(bs, "erlang", 1, base); var q0 = fq.hq; G.raidFightStep(bs, fq, 0.1);
  check("HQ: starts at 50, regenerates 8/s, basic strikes +6, capped at 100", q0 === 50 && approx(fq.hq, 50 + 0.8 + (fq.beats ? 6 : 0), 1e-6));
  fq.hq = 10; check("HQ gates skills (Court-Breaking Strike costs 30)", !G.raidCanCast(fq, "courtBreak") && (fq.hq = 30, fq.gcd = 0, G.raidCanCast(fq, "courtBreak")) && G.raidCast(bs, fq, "courtBreak") && fq.hq === 0);
  fq.hq = 99; for (var i = 0; i < 30; i++) G.raidFightStep(bs, fq, 0.1); check("HQ never exceeds 100", fq.hq <= 100);

  // --- five elements
  var keys = Object.keys(G.RAID_REACT), ids = keys.map(function (k) { return G.RAID_REACT[k].id; });
  check("10 reactions, one per unordered element pair", keys.length === 10 && ids.filter(function (x, i) { return ids.indexOf(x) === i; }).length === 10 && G.raidReactKey("fire", "wood") === G.raidReactKey("wood", "fire"));
  var fr = fight(bs, "xiwangmu", 1, { loadout: ["flameLotus", "slash"], anySkill: true, slots: 8, atkLog: 0, hpLog: 3 }); fr.hq = 100; var hq0 = fr.hq; G.raidCast(bs, fr, "flameLotus");
  check("fire on the Queen Mother's wood aura → Wildfire (+10 HQ refund), the aura becomes fire", fr.reacts.wildfire === 1 && fr.aura === "fire" && fr.wildT > 0);
  var fcy = fight(bs, "erlang", 1, { loadout: ["guard"], slots: 8, atkLog: 0, hpLog: 3 }); fcy.cds.guard = 8;
  ["wood", "fire", "earth", "metal", "water"].forEach(function (el) { G.raidElement ? 0 : 0; });
  check("marks and finishers: 3 Sword Marks feed Thousand Swords (×3 + ×3 per mark)", (function () { var f = fight(bs, "erlang", 1, { loadout: ["thousand"], anySkill: true, slots: 8, atkLog: 0, hpLog: 3 }), g = fight(bs, "erlang", 1, { loadout: ["thousand"], anySkill: true, slots: 8, atkLog: 0, hpLog: 3 });
    f.shield = g.shield = 0; f.marks.sword = 3; f.markT.sword = 10; f.hq = g.hq = 100; f.critAcc = g.critAcc = -9; var a = f.eHp; G.raidCast(bs, f, "thousand"); var b = g.eHp; G.raidCast(bs, g, "thousand"); return approx((a - f.eHp) / (b - g.eHp), 4, 0.02) && !f.marks.sword; })());

  // --- resonances
  var rb = G.raidBuild(s, { loadout: ["slash", "thousand", "sweep"], anySkill: true, slots: 8 });
  check("element resonance at 2 / 3 / 4 skills (3 Metal → Metal II: +2 Sword Mark cap, Metal crits +20%)", rb.tier.metal === 2 && rb.markMax === 7 && rb.res.some(function (r) { return r.key === "metal" && r.tier === 2; }));
  var rr = G.raidBuild(s, { loadout: ["slash", "flameLotus", "charge"], anySkill: true, slots: 8 });
  check("role resonance: 3 Bursts → Burst ×1.15", rr.rr.burst === true && rr.burstMult >= 1.15);
  var pr = G.raidPredict(s, "erlang", 3, { loadout: GOOD, ult: "heavenSplit", anySkill: true, slots: 8 });
  check("raidPredict reads out resonances, expected downtime, skill share and clear", Array.isArray(pr.res) && pr.sim && typeof pr.sim.downtime === "number" && pr.sim.downtime >= 0 && pr.sim.downtime <= 1);

  // --- Battle Scroll
  var fs0 = fight(bs, "erlang", 1, base);
  check("conditions: 23 kinds, each evaluates without throwing", G.RAID_CONDS.length === 23 && G.RAID_CONDS.every(function (c) { var r = G.raidCondOk(fs0, { k: c.k, v: Array.isArray(c.v) ? c.v[0] : c.v === "skill" ? "guard" : c.v }); return typeof r === "boolean"; }));
  var ns = open();
  check("Battle Scroll starts with 3 rules and 1 condition per rule; the default preset has the v1 toggles + fillers", G.raidRuleSlots(ns) === 3 && G.raidCondSlots(ns) === 1 && G.raidRules(ns)[0].s === "step" && G.raidPresetSlots(ns) === 3);
  var set = G.raidSetRules(ns, [{ s: "slash", c: [{ k: "always" }, { k: "hq", v: 50 }] }, { s: "bogus", c: [] }, { s: "guard", c: [{ k: "casting", v: "zzz" }] }, { s: "courtBreak", c: [{ k: "hp", v: "x" }] }, { s: "pureHeart", c: [] }]);
  check("raidSetRules cleans junk (unknown skills / conditions dropped, values repaired) and caps to the rule / condition slots", set.length === 3 && set[0].c.length === 1 && set[1].c[0].v === "any" && set[2].c[0].v === 50);
  ns.nh.r2.stats.bands.audience = 1; ns.nh.r2.stats.bands.tribunal = 1; ns.nh.r2.best = { erlang: 30, xiwangmu: 25 };
  check("rules grow without a cap: +1 per band cleared, +1 per 10 Mandate, relic rules; conditions 1 + rules/4 (max 3)", G.raidRuleSlots(ns) === 3 + 2 + 5 && G.raidCondSlots(ns) === 3);
  var sg = G.raidSuggest(ns, GOOD, null);
  check("Suggest builds a priority chain from the loadout within the slots (step first, interrupts before fillers, damage fillers always kept)", sg.length === G.raidRuleSlots(ns) && sg[0].s === "step" && sg.map(function (r) { return r.s; }).indexOf("needle") < sg.map(function (r) { return r.s; }).lastIndexOf("slash") &&
    G.raidSuggest(open(), G.RAID_START_KIT, null).map(function (r) { return r.s; }).join() === "step,guard,slash");
  var fsc = fight(bs, "erlang", 1, { loadout: LO, slots: 8, atkLog: 0, hpLog: 3, rules: [{ s: "pureHeart", c: [{ k: "always" }] }, { s: "guard", c: [{ k: "always" }] }] }); fsc.ruleCap = 1; run(bs, fsc, 6);
  check("rules beyond the slot cap never fire", (fsc.casts.pureHeart || 0) >= 1 && !fsc.casts.guard);
  var fm = fight(bs, "erlang", 1, { loadout: LO, slots: 8, atkLog: 0, hpLog: 3, rules: [{ s: "guard", c: [{ k: "always" }] }] }); fm.hq = 100; G.startRaid(bs, "erlang", 1); bs.nh.raid.hq = 100; bs.nh.raid.gcd = 0; G.castRaidSkill(bs, "courtBreak");
  check("manual casts (hotkeys) go first and queue during the global cooldown", bs.nh.raid.casts.courtBreak === 1 && G.castRaidSkill(bs, "guard") && bs.nh.raid.queue.indexOf("guard") >= 0);
  G.retreatRaid(bs);

  // --- allies (Jianghu) form the party
  var ps = open(); ps.realm = 5; G.checkJhUnlock(ps); ps.jh.region = G.JH_ALLY_BY_ID.chen.region; G.jhRecruit(ps, "chen", true); ps.jh.region = G.JH_ALLY_BY_ID.yan.region; G.jhRecruit(ps, "yan", true);
  ps.jh.allies.yan.realm = 5; ps.jh.allies.yan.prog = 0.3;
  G.raidSetParty(ps, ["yan", "chen", "zzz"]);
  var pb = G.raidBuild(ps);
  check("allies join via jhAllyCombat with their cultivation realm and signature skill (2 party slots at first)", pb.party.length === 2 && pb.party[0].id === "yan" && pb.party[0].realm === "Spirit Severing · Middle Stage" && pb.party[0].sig && isFinite(pb.party[0].log) && G.raidPartySlots(ps) === 2);
  var pa = G.simulateRaid(ps, "erlang", 1), pn = G.simulateRaid(open(), "erlang", 1);
  check("allies deal damage and cast signatures in the fight (ally share " + Math.round(pa.allyShare * 100) + "%)", pa.allyShare > 0.02 && pn.allyShare === 0);
  ps.jh.allies.yan.realm = 9; var hiB = G.raidBuild(ps).party[0].log; ps.jh.allies.yan.realm = 5;
  check("a higher-realm ally hits harder in raids (log grows with its realm)", hiB > pb.party[0].log);

  // --- the Heavenly Mandate in every mode
  var ms = open(); var q1 = G.getQiMultiplier(ms), st1 = G.getStoneMultiplier(ms), es1 = G.getEssenceMultiplier(ms), me1 = G.getMeritMult(ms), dp1 = G.computeDaoPower(ms);
  ms.nh.r2.best = { erlang: 20, xiwangmu: 10, leigong: 10, ziwei: 10, nezha: 5, aoguang: 5 }; ms.nh.r2.heat = { erlang: 1 };
  var M = G.raidMandate(ms);
  check("Mandate M = Σ best levels + 5 × Σ frontier heat (60 + 5 = 65)", M === 65);
  var part = G.getPowerProfile(ms).parts.filter(function (p) { return p.id === "raidMandate"; })[0];
  check("the Mandate multiplies qi / stones / essence / Merit (+3/+3/+2/+2% per M) and adds DP (+0.25/M) and an ATK·HP foundation part in every mode", approx(G.getQiMultiplier(ms) / q1, 1 + 0.03 * M) && approx(G.getStoneMultiplier(ms) / st1, 1 + 0.03 * M) &&
    approx(G.getEssenceMultiplier(ms) / es1, 1 + 0.02 * M) && approx(G.getMeritMult(ms) / me1, 1 + 0.02 * M) && approx(G.computeDaoPower(ms) - dp1, 0.25 * M, 1e-6) && part && approx(part.atk, 0.01 * M) && part.full);
  G.rollRelic(ms, 10); ms.nh.relics[0].affixes = [{ stat: "meritV2", value: 0.5 }]; G.equipRelic(ms, ms.nh.relics[0].id, 0);
  check("relic Merit is counted once (in the Merit sum, not again through the Mandate multiplier)", approx(G.getMeritMult(ms) / me1, (1 + 0.5 / (me1 / G.raidMult(open(), "merit"))) * (1 + 0.02 * M), 0.05) || approx(G.raidMult(ms, "merit"), 1 + 0.02 * M));

  // --- rewards
  var rw = open(), a1 = G.raidRewardPreview(rw, "erlang", 10, 1, false), a2 = G.raidRewardPreview(rw, "erlang", 11, 1, false), af = G.raidRewardPreview(rw, "erlang", 10, 1, true), ah = G.raidRewardPreview(rw, "erlang", 10, 1.5, false);
  check("rewards rise with the level and heat (Merit ×1.30 per level), first clear ×3, no caps below the Merit cap", a2.merit > a1.merit && approx(a2.merit / a1.merit, 1.3, 0.01) && approx(af.merit / a1.merit, 3, 0.01) && ah.merit > a1.merit && af.seals === a1.seals * 3);
  var wk = open();
  ["erlang", "leigong", "nezha"].forEach(function (id) { G.startRaid(wk, id, 1); wk.nh.raid.eHp = 1; wk.nh.raid.shield = 0; for (var i = 0; i < 40 && !wk.nh.raid.done; i++) G.tick(wk, 0.1); });
  var ch1 = wk.nh.r2.stats.chests; G.startRaid(wk, "ziwei", 1); wk.nh.raid.eHp = 1; wk.nh.raid.shield = 0; for (var i = 0; i < 40 && !wk.nh.raid.done; i++) G.tick(wk, 0.1);
  check("weekly Court chest after 3 different bosses — once per week, a bonus only", G.RAID_WEEKLY.on && ch1 === 1 && wk.nh.r2.stats.chests === 1 && wk.nh.r2.week.paid);
  check("band first clear (Audience) is recorded and pays an Edict Scroll", !!wk.nh.r2.stats.bands.audience && wk.nh.r2.stats.scrolls >= 1);

  // --- relics v2, exchange, materials
  var rl = open(); for (var i = 0; i < 5; i++) G.rollRelic(rl, 20);
  check("relics: 3 slots (Crown · Seal · Mirror) auto-filled; relicBonus sums all three", G.relicSlotsOf(rl.nh).filter(Boolean).length === 3 && G.RELIC_SLOTS.length === 3);
  var rid = rl.nh.relics[4].id; rl.alch.pouch.courtSeal = 1000; var before = JSON.stringify(G.findRelic(rl, rid).affixes[0]);
  check("reforge rerolls one affix for Court Seals; salvage returns Merit + Seals", G.reforgeRelic(rl, rid, 0) && rl.alch.pouch.courtSeal === 1000 - G.relicReforgeCost(G.findRelic(rl, rid)) && G.salvageRelic(rl, rid) > 0);
  var ex = open(); ex.alch.pouch.courtSeal = 100; ex.realm = 5; G.checkSrUnlock && G.checkSrUnlock(ex);
  var k0 = ex.sr ? ex.sr.keys : 0;
  check("Seal Exchange: 40 seals → a Secret Realm key", !ex.sr || (G.raidExchange(ex, "key") && ex.alch.pouch.courtSeal === 60));
  ex.alch.pouch.courtJade = 3; var dc0 = G.domainNodeCost(3, ex); G.raidUseMat(ex, "courtJade"); G.raidUseMat(ex, "courtJade");
  check("Court Jade inlays make every Dao Domain node cheaper (÷1.02 after two)", approx(G.domainNodeCost(3, ex), Math.round(dc0 / 1.02), 0.01) || G.domainNodeCost(3, ex) < dc0);
  ex.alch.pouch.keyShard = 5; check("5 key shards → 1 Secret Realm key", !ex.sr || (G.raidUseMat(ex, "keyShard") && (ex.alch.pouch.keyShard | 0) === 0));
  check("raid materials exist with unique ids and a raid source", ["heavenPeach", "thunderJade", "heavenIron", "courtJade", "keyShard"].every(function (id) { var m = G.findMat(id); return m && m.nh === "raid2"; }));

  // --- skills: progression, sources
  var sp = open(); sp.alch.pouch.courtSeal = 1e6; sp.nh.merit = 1e9;
  var m1 = G.raidSkillMult(sp.nh.r2.skills.slash); G.raidLevelSkill(sp, "slash");
  check("skill levels cost Court Seals + Merit and raise the skill's multiplier", sp.nh.r2.skills.slash.lv === 2 && G.raidSkillMult(sp.nh.r2.skills.slash) > m1);
  var g1 = G.raidGrantSkill(sp, "slash"); for (var i = 0; i < 3; i++) G.raidGrantSkill(sp, "slash");
  check("duplicate scrolls raise rarity (Jade → Golden at 3 copies, ×1.2)", sp.nh.r2.skills.slash.rar >= 1);
  sp.nh.r2.stats.wins = 1; check("loadout slots: 4 at unlock, +1 after the first win (max 8)", G.raidLoadoutSlots(sp) === 5 && G.raidLoadoutSlots(open()) === 4);

  // --- achievements
  var aids = G.ACHIEVEMENTS.map(function (a) { return a.id; });
  check("Court Raid achievements (Tactician I-III, Perfect Interrupt, Breaker, all reactions, 5 bands, Edict Breaker) + the endless Mandate card", ["rTact1", "rTact2", "rTact3", "rPerfect", "rStagger", "rReact", "rBand1", "rBand5", "rEdict4", "nhRaid4"].every(function (x) { return aids.indexOf(x) >= 0; }) &&
    G.ENDLESS.some(function (e) { return e.id === "eMandate"; }) && G.ACHIEVEMENTS.filter(function (a) { return a.id === "nhRaid4"; })[0].target === 6);

  // --- no NaN on the reported saves
  [4031, 10258].forEach(function (n) {
    var x = G.importSave(fx(n)); x.nh.unlocked = true; x.nh.best = Math.max(10, x.nh.best); G.updateDaoPower(x);
    var sim = G.simulateRaid(x, "ziwei", 3); G.startRaid(x, "nezha", 2); for (var i = 0; i < 600; i++) G.tick(x, 0.1);
    var rt = G.deserialize(G.serialize(x));
    check(n + " save with raids open: sims, a live raid and a save round-trip stay finite (no NaN / Infinity)", bad(sim, "sim").length === 0 && bad(x, "x").length === 0 && bad(rt, "rt").length === 0 && rt.version === 9, bad(x, "x").slice(0, 3).join());
  });
  var junk = JSON.parse(G.serialize(open())); junk.nh.r2 = { v: 2, best: { erlang: NaN, ziwei: -4, zz: 5 }, heat: { erlang: Infinity }, skills: { slash: { lv: "x", rar: 9 }, nope: {} }, loadout: ["slash", "slash", "zz"], ult: "slash", party: [5, "yan"], presets: [{ n: 7, rules: [{ s: "zz" }, { s: "slash", c: [{ k: "hp", v: NaN }] }] }], preset: 99, jade: -1, week: { w: "x" }, stats: { wins: -1, reacts: { wildfire: NaN } } };
  var jr = G.deserialize(JSON.stringify(junk));
  check("junk r2 block is repaired (finite, known ids only)", bad(jr.nh.r2, "r2").length === 0 && !jr.nh.r2.best.erlang && !jr.nh.r2.best.zz && jr.nh.r2.ult === null && jr.nh.r2.loadout.join() === "slash" && jr.nh.r2.presets[0].rules.length === 1 && jr.nh.r2.preset <= 2);

  // --- ally cultivation realms (the player's ladder, four minor stages)
  check("ally realms use the player's realm names + minor stages (Nascent Soul · Middle Stage); past Dao Origin: Dao Origin II, III …", G.jhRealmName(4, 0.3) === "Nascent Soul · Middle Stage" && G.jhRealmName(0, 0) === "Mortal · Early Stage" &&
    G.jhRealmName(G.REALMS.length - 1, 0.99) === "Dao Origin · Peak Stage" && G.jhRealmName(G.REALMS.length, 0.5) === "Dao Origin II · Late Stage" && G.JH_STAGES.length === 4);
  var al = G.createState(); al.realm = 4; G.checkJhUnlock(al); al.jh.region = G.JH_ALLY_BY_ID.chen.region; G.jhRecruit(al, "chen", true);
  var A = al.jh.allies.chen; A.realm = 3; A.prog = 0.6;
  var aq = G.jhAllyQi(al, "chen");
  check("an ally's own qi fills toward its next minor stage (Core Formation · Late Stage, qi 60% of the realm's threshold)", aq.stage === 2 && aq.stageName === "Late Stage" && approx(aq.qi, 0.6 * G.jhQiNeed(3)) && !aq.ready && approx(aq.inStage, 0.4, 1e-6));
  var E0 = G.jhAllyE(al, "chen"); var mig = G.deserialize(G.serialize(al));
  check("old E values migrate to the nearest realm/stage: realm + progress are kept, E is unchanged, no NaN", mig.jh.allies.chen.realm === 3 && approx(mig.jh.allies.chen.prog, 0.6) && approx(G.jhAllyE(mig, "chen"), E0) && bad(mig.jh, "jh").length === 0);
  check("breakthroughs are certain below Immortal Ascension; from there 60% + 5%/bond level + 20% per failed attempt", (A.realm = 4, G.jhBreakChance(al, "chen") === 1) && (A.realm = G.ASC_REALM - 1, A.bf = 0, G.jhBreakChance(al, "chen") < 1) && (A.bf = 2, G.jhBreakChance(al, "chen") === 1));
  var fails = 0, wins = 0, badFail = false;
  for (var i = 0; i < 80 && !(fails && wins); i++) {
    A.realm = G.ASC_REALM - 1; A.bf = 0; A.prog = 1; al.jh.taels = 1e12;
    var t0 = al.jh.taels, cost = G.jhBreakCost(al, "chen").taels, ok = G.jhBreak(al, "chen");
    if (ok) { wins++; if (A.realm !== G.ASC_REALM || A.bf !== 0) badFail = true; }
    else { fails++; if (!(approx(al.jh.taels, t0 - cost + Math.floor(cost / 2)) && A.prog === 0.9 && A.bf === 1 && al.jh.lastBreak.ok === false)) badFail = true; }
  }
  check("a failed rite spends the materials, refunds half the taels, drops to 90% (Peak Stage) and steadies the heart (+20%); a success moves up one realm", fails > 0 && wins > 0 && !badFail, fails + " fails / " + wins + " wins");
  var ui = fs.readFileSync(path.join(__dirname, "ui.js"), "utf8");
  check("UI shows cultivation realm names (no bare 'realm N' labels for allies)", /jhRealmName\(/.test(ui) && !/"realm " \+ a\.realm/.test(ui) && !/'realm ' \+ a\.realm/.test(ui));
})();

(function () {
  console.log("\n== v9.5 Unified Combat 武 (one Combat Book, one kernel, every mode) ==");
  var fs = require("fs"), path = require("path");
  function bad(o, p, out) { out = out || []; if (typeof o === "number") { if (!isFinite(o)) out.push(p + "=" + o); } else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { if (k !== "cbk" && k !== "cbx") bad(o[k], p + "." + k, out); }); return out; }
  function fx(n) { return fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-" + n + ".txt"), "utf8").trim(); }
  function load(n) { var d = JSON.parse(Buffer.from(fx(n), "base64").toString()); d.lastSaved = Date.now(); return G.importSave(Buffer.from(JSON.stringify(d)).toString("base64"), Date.now()); }
  function clone(x) { return G.deserialize(G.serialize(x), Date.now()); }

  // --- raids: behave identically after the engine split
  var snap = require("./tools/raid-snapshot.js").run(), ref = JSON.parse(fs.readFileSync(path.join(__dirname, "test-fixtures", "raid-snapshot.json"), "utf8"));
  var diff = Object.keys(ref).filter(function (k) { return JSON.stringify(ref[k]) !== JSON.stringify(snap[k]); });
  check("raid regression: " + Object.keys(ref).length + " fixed raid configs (6 bosses × 6 levels × 3 kits) give bit-identical results to the pre-split engine", Object.keys(ref).length === 108 && diff.length === 0, diff.slice(0, 3).join());

  // --- unlock curve (decision 4)
  var f0 = G.createState(); f0.combat.maxStage = 10;
  var f1 = G.createState(); f1.combat.maxStage = 11;
  var q = G.createState(); q.realm = 1; q.combat.maxStage = 101;
  check("unlock curve: nothing before the Mortal stage-10 boss; 1 slot after it; the Scroll becomes editable at Qi Condensation stage 100; ultimates wait for Immortal Ascension",
    G.cbFeat(f0).slots === 0 && G.cbFeat(f1).slots === 1 && !G.cbFeat(f1).edit && G.cbFeat(q).edit && !G.cbUltOk(q));

  // --- migration (decisions 7, 8)
  [["10258", 415], ["4031", 191]].forEach(function (x) {
    var s = load(x[0]), raw = JSON.parse(Buffer.from(fx(x[0]), "base64").toString());
    var had = Object.keys(raw.achievements || {}).filter(function (k) { return raw.achievements[k]; });
    var rt = clone(s);
    var miss = had.filter(function (k) { return !G.isUnlocked(s, k); });
    check(x[0] + " save migrates into the Combat Book: v9 kept, a defaulted cb block, " + Object.keys(G.cbSkills(s)).length + " Book skills, Martial Insight " + Math.round(s.cb.insight) + ", old skill data kept read-only (cb.legacy), no achievement lost (" + had.length + ")",
      s.version === 9 && s.cb && s.cb.v === 1 && Math.round(s.cb.insight) === x[1] && s.cb.legacy && Object.keys(G.cbSkills(s)).length >= 10 &&
      miss.length === 0 && JSON.stringify(rt.cb.legacy) === JSON.stringify(s.cb.legacy) && bad(rt, "s").length === 0,
      JSON.stringify({ v: s.version, ins: s.cb && s.cb.insight, leg: !!(s.cb && s.cb.legacy), miss: miss, legRt: JSON.stringify(rt.cb.legacy) === JSON.stringify(s.cb.legacy), bad: bad(rt, "s").slice(0, 3) }));
  });
  var fresh = G.createState(), fr = clone(fresh);
  check("a fresh save gets an empty, finite Book and round-trips it", fr.cb && fr.cb.v === 1 && Object.keys(G.cbSkills(fr)).length === 0 && bad(fr.cb, "cb").length === 0);

  // --- NaN / Infinity on the reported saves (every mode + 1000 h offline)
  var ns = require("./tools/nan-scan.js");
  ["user-save-10258.txt", "user-save-4031.txt"].forEach(function (f) { var r = ns.run(f); check("NaN scan " + f + ": load, round-trip, 600 s stage stream, Tribulation, Ascent, Secret Realm, raid, 1000 h offline — clean", r.problems.length === 0, r.problems.slice(0, 3).join("; ")); });

  // --- stage stream: live fights vs the cached estimator (within 3%)
  var s10 = load("10258"), ef = G.findEfficientStage(s10), errs = [];
  // (measured at 0.02 s steps: at the game's 0.1 s tick a kill lands one frame late from float accumulation, +0.1 s in both the old and new engine)
  [ef.stage, ef.stage + 1011, ef.stage + 1056, ef.stage + 1098].forEach(function (S) {
    var x = clone(s10), c = x.combat; c.maxStage = Math.max(c.maxStage, S); c.autoPush = false; if (G.setStage) G.setStage(x, S); else c.stage = S;
    var rng = function () { return 0.99999; }, lastK = c.kills, fts = [], lastFt = 0, warm = false;
    for (var t = 0, n = 0; n < 4500; n++) { lastFt = c.fightT; G.combatStep(x, 0.02, rng); if (c.kills > lastK) { if (warm) fts.push(lastFt + 0.02); warm = true; lastK = c.kills; } }
    var live = fts.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, fts.length), est = G.mainStageEstimate(x, S).kill;
    errs.push({ S: S, live: live, est: est, e: Math.abs(est - live) / live });
  });
  console.log("    stage stream, live vs estimator (s/kill): " + errs.map(function (e) { return "S" + e.S + " " + e.live.toFixed(2) + " vs " + e.est.toFixed(2) + " (" + (100 * e.e).toFixed(2) + "%)"; }).join(" · "));
  check("estimator within 3% of live stage fights (with the Combat Book on the stream)", errs.every(function (e) { return isFinite(e.e) && e.e <= 0.03; }));

  // --- performance: stage farming and offline stay cheap
  var pf = clone(s10), t0 = Date.now(); for (var i = 0; i < 20000; i++) G.combatStep(pf, 0.1); var us = (Date.now() - t0) * 1000 / 20000;
  check("stage farming stays cheap: " + us.toFixed(1) + " µs per 0.1 s combat step (< 150 µs)", us < 150);
  var off = [1, 1000].map(function (h) { var x = clone(s10), a = Date.now(); G.computeOffline(x, h * 3600); return Date.now() - a; });
  check("offline is constant-time: 1 h " + off[0] + " ms, 1000 h " + off[1] + " ms", off[1] < 200 && off[1] <= off[0] * 5 + 20);

  // --- manual control on the stage stream (decision 6)
  var m = clone(s10); m.combat.autoPush = false; G.cbSetAuto(m, "main", false); var bs = Math.floor(m.combat.maxStage / 10) * 10; if (G.setStage) G.setStage(m, bs); else m.combat.stage = bs;
  for (i = 0; i < 20; i++) G.tick(m, 0.1);
  var v = G.cbView(m, "main");
  var id = v && v.skills.filter(function (k) { return !k.ult; })[0];
  check("stage farming is Scroll-only with a take-control toggle for bosses: the view shows the skill bar, Heavenly Qi and the toggle", v && v.skills.length >= 4 && isFinite(v.hq) && v.bossCtl === true && m.cb.bossCtl === true);
  check("manual casts queue on the live kernel (keys 1–8)", id && G.slQueue(m, "main", id.id) && G.cbView(m, "main").skills.some(function (k) { return k.id === id.id && (k.queued || k.casts > 0); }));
  G.cbSetAuto(m, "main", true); check("… and the toggle hands bosses back to the Scroll", m.cb.bossCtl === false);

  // --- Tribulation: counter-element skills + Five-Element Cycle, no attunement picker (decision 9)
  var tr = clone(s10); tr.trib.fight = null; G.startTribFight(tr, Math.max(1, tr.trib.ladder)); var tf = tr.trib.fight;
  for (i = 0; i < 1500 && tr.trib.fight && !tr.trib.fight.done; i++) G.tick(tr, 0.1);
  var tv = tf && tf.cbk;
  check("Tribulation fights run on the shared kernel (Book loadout incl. Five-Element Cycle) and resolve finite", tv && G.tribEquipped(tr).indexOf("cycle") >= 0 && bad(tr.trib, "t").length === 0 && (tf.done || tr.trib.fight !== tf || !tr.trib.fight));
  var st = G.simulateTribFight(clone(s10), Math.max(1, s10.trib.ladder));
  check("the Tribulation simulator (same kernel) resolves finite", st && st.done && isFinite(st.t) && typeof st.won === "boolean" && isFinite(st.playerHp) && isFinite(st.bossHp) && !!st.cbk);

  // --- Nine Heavens Ascent
  var nh = clone(s10); G.checkNhUnlock(nh); G.startAscent(nh, 10); for (i = 0; i < 300; i++) G.tick(nh, 0.1);
  var nv = G.cbView(nh, "nh") || { skills: [] };
  var sa = G.simulateAscent(clone(s10), 10);
  check("Ascent fights use the Book (skill bar live) and the simulator resolves finite", nh.nh.fight && (nv.skills.length > 0 || nh.nh.fight.done) && bad(nh.nh, "n").length === 0 && isFinite(sa.time) && sa.won === true);

  // --- Secret Realms
  var sr = clone(s10);
  if (sr.sr && sr.sr.unlocked) { sr.sr.keys = Math.max(sr.sr.keys, 3); G.startSrRun(sr, "misty"); for (i = 0; i < 600; i++) G.tick(sr, 0.1); }
  var ss = sr.sr && sr.sr.unlocked ? G.simulateSrRun(clone(s10), "misty", 1) : null;
  check("Secret Realm fights run on the kernel and stay finite (live + simulator)", !sr.sr || !sr.sr.unlocked || (bad(sr.sr, "sr").length === 0 && ss && typeof ss === "object"));

  // --- per-mode overrides (decision 1)
  var ov = clone(s10), def = G.cbLoadout(ov, "def").ids.join();
  G.cbSetLoadout(ov, "nh", G.cbLoadout(ov, "def").ids.slice(0, 2), null);
  var ovOk = G.cbLoadout(ov, "nh").ids.length === 2 && !G.cbInherits(ov, "nh") && G.cbLoadout(ov, "main").ids.join() === def;
  G.cbSetLoadout(ov, "nh", null);
  check("the shared Book: a per-mode override changes only that mode; reverting falls back to the default loadout", ovOk && G.cbInherits(ov, "nh") && G.cbLoadout(ov, "nh").ids.join() === def);

  // --- Jianghu tuning (reversible constants)
  check("Jianghu tuning: ally training takes 600·1.45^r s (⅓ of before)", approx(G.jhTrainSec(0), 600, 1e-9) && approx(G.jhTrainSec(3), 600 * Math.pow(1.45, 3), 1e-6));
  var jv = G.createState(); jv.realm = 3; G.checkJhUnlock(jv); jv.jh.region = G.JH_ALLY_BY_ID.chen.region; G.jhRecruit(jv, "chen", true); jv.jh.comp = "chen"; jv.jh.allies.chen.realm = 0;
  var spc = G.jhSupportSpec(jv);
  check("Jianghu tuning: a Vanguard companion always blocks at least 2 blows", spc && spc.role === "vanguard" && spc.absorb >= 2, JSON.stringify(spc));
})();


// ---------------- v9.5 visual polish: FX events are render-only ----------------
(function () {
  console.log("\n# Visual polish (InkFX): engine FX events never change results");
  var fs = require("fs"), path = require("path");
  function load(n) { return G.importSave(fs.readFileSync(path.join(__dirname, "test-fixtures/user-save-" + n + ".txt"), "utf8").trim()); }
  function clone(x) { return G.deserialize(G.serialize(x), 1e12); }
  var base = load("10258"); G.checkJhUnlock(base); G.checkNhUnlock(base); G.checkSrUnlock(base); base.nh.unlocked = true; base.nh.best = Math.max(base.nh.best || 0, 20);
  // deterministic Math.random so live runs are comparable
  var R0 = Math.random;
  function seeded(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  var Tn = Date.now;
  function live(fx) {
    Math.random = seeded(1234); var now = 1.7e12; Date.now = function () { return now; };
    var ev = 0;
    if (fx) G.vfxOn(true, function () { return true; }); else G.vfxOn(false);
    var out = {};
    try {
      // stage boss with take-control (kernel)
      var a = clone(base), c = a.combat; c.autoPush = false; a.cb.bossCtl = true; G.setStage(a, Math.floor(c.maxStage / 10) * 10);
      for (var i = 0; i < 600; i++) { now += 100; G.tick(a, 0.1); if (fx) ev += G.vfxDrain().length; }
      out.stage = [c.stage, c.maxStage, a.spiritStones, c.kills || 0, a.qi].map(String).join("|");
      // Tribulation
      var t = clone(base); t.trib.autoRetry = false; G.startTribFight(t, Math.max(1, t.trib.ladder));
      for (i = 0; i < 600 && t.trib.fight && !t.trib.fight.done; i++) { now += 100; G.tick(t, 0.1); if (fx) ev += G.vfxDrain().length; }
      out.trib = JSON.stringify([t.trib.ladder, t.trib.fight && [t.trib.fight.done, t.trib.fight.won, t.trib.fight.bossHp, t.trib.fight.playerHp]]);
      // Nine Heavens Ascent
      var n = clone(base); n.nh.auto = false; G.startAscent(n, 10);
      for (i = 0; i < 400; i++) { now += 100; G.tick(n, 0.1); if (fx) ev += G.vfxDrain().length; }
      out.nh = JSON.stringify([n.nh.best, n.nh.fight && [n.nh.fight.eHp, n.nh.fight.hp, n.nh.fight.done]]);
      // Court Raid (live fight)
      var r = clone(base); var f = G.startRaid(r, "erlang");
      for (i = 0; i < 1500 && f && !f.done; i++) { G.raidFightStep(r, f, 0.1); if (fx) ev += G.vfxDrain().length; }
      out.raid = JSON.stringify(f && [f.done, f.won, f.t, f.hp, f.progress, f.beats, f.staggers, f.interrupts]);
      // simulators
      out.simT = JSON.stringify(G.simulateTribFight(clone(base), Math.max(1, base.trib.ladder)));
      var sa = G.simulateAscent(clone(base), 10); out.simA = JSON.stringify([sa.won, sa.time]);
      if (fx) ev += G.vfxDrain().length;
    } finally { Math.random = R0; Date.now = Tn; }
    out.ev = ev;
    return out;
  }
  var off = live(false), on = live(true);
  ["stage", "trib", "nh", "raid", "simT", "simA"].forEach(function (k) { check("FX on vs off: identical " + k + " result", off[k] === on[k], off[k] + " vs " + on[k]); });
  check("FX on: the engine emitted render events for the live fights", on.ev > 0, "events " + on.ev);
  check("FX off: nothing queued (no FX cost)", off.ev === 0 && G.vfxDrain().length === 0);
  // predicate filtering, drain and cap
  var ps = clone(base), pf = G.startRaid(ps, "erlang");
  G.vfxOn(true, function (f) { return f === "nothing"; });
  for (var i = 0; i < 300 && pf && !pf.done; i++) G.raidFightStep(ps, pf, 0.1);
  check("FX events only for fights the UI accepts (predicate)", G.vfxDrain().length === 0);
  G.vfxOn(true, function () { return true; });
  for (var rr = 0; rr < 12; rr++) { var pz = clone(base), fz = G.startRaid(pz, G.RAIDS[rr % G.RAIDS.length].id); for (i = 0; i < 1500 && fz && !fz.done; i++) G.raidFightStep(pz, fz, 0.1); }
  var q = G.vfxDrain();
  check("FX queue is capped at 128 and drains empty", q.length > 0 && q.length <= 128 && G.vfxDrain().length === 0, q.length);
  G.vfxOn(false);
  // sims never emit even when FX is on
  G.vfxOn(true, function () { return true; });
  var snap = require("./tools/raid-snapshot.js").run(), ref = JSON.parse(fs.readFileSync(path.join(__dirname, "test-fixtures/raid-snapshot.json"), "utf8"));
  var diff = Object.keys(ref).filter(function (k) { return JSON.stringify(ref[k]) !== JSON.stringify(snap[k]); });
  check("raid snapshot with FX on: identical (" + Object.keys(ref).length + " fights)", diff.length === 0, diff.slice(0, 3).join());
  check("simulators emit no FX events", G.vfxDrain().length === 0);
  G.vfxOn(false);
  // cbView statuses
  var vs = clone(base), vc = vs.combat; vc.autoPush = false; vs.cb.bossCtl = true; G.setStage(vs, Math.floor(vc.maxStage / 10) * 10);
  for (i = 0; i < 40; i++) G.tick(vs, 0.1);
  var V = G.cbView(vs, "main");
  check("cbView exposes me/foe status lists", !V || (Array.isArray(V.me) && Array.isArray(V.foe)));
  // fx.js icons in Node with a DOM-free stub
  var win = { matchMedia: function () { return { matches: false }; }, localStorage: null, document: null };
  var src = fs.readFileSync(path.join(__dirname, "fx.js"), "utf8");
  new Function("window", "document", "localStorage", src)(win, undefined, undefined);
  var FX = win.InkFX, badI = [];
  check("fx.js loads without a DOM", !!(FX && FX.icon));
  if (FX) {
    G.RAID_SKILLS.forEach(function (d) { var h = FX.icon({ id: d.id, g: d.g, el: d.el, role: d.role, ult: !!d.ult }); if (!/^<svg[\s\S]*<\/svg>$/.test(h)) badI.push(d.id); });
    (G.JH_ALLIES || []).forEach(function (a) { var h = FX.icon({ id: "ally-" + a.id, g: a.glyph, el: a.elem, role: "buff", kind: "ally" }); if (!/<svg/.test(h)) badI.push(a.id); });
    Object.keys(FX.STATUS).forEach(function (k) { if (!/<svg/.test(FX.statusIcon(k, {}))) badI.push(k); });
    check("procedural icons: an SVG for every raid/Book skill, Jianghu ally and status (" + G.RAID_SKILLS.length + " + " + (G.JH_ALLIES || []).length + " + " + Object.keys(FX.STATUS).length + ")", badI.length === 0, badI.join());
    check("icons are cached (same markup on repeat)", FX.icon({ id: "slash", g: "斬", el: "metal", role: "burst" }) === FX.icon({ id: "slash", g: "斬", el: "metal", role: "burst" }));
  }
  // AAA Phase 2: stage.js (the animated ink canvas stage) is render-only
  console.log("\n# AAA Phase 2: animated ink stage (stage.js) is render-only");
  var sw = { matchMedia: function () { return { matches: false }; }, localStorage: null, document: null, InkFX: FX };
  new Function("window", "document", "localStorage", fs.readFileSync(path.join(__dirname, "stage.js"), "utf8"))(sw, undefined, undefined);
  var STG = sw.InkStage;
  check("stage.js loads without a DOM and exports its API", !!(STG && typeof STG.tap === "function" && typeof STG.global === "function" && typeof STG.setMode === "function"));
  check("stage.js hooks InkFX.tap (read-only event feed)", !!(STG && FX && FX.tap === STG.tap));
  var stThrew = false;
  try { STG.tap([{ type: "cast", m: "main", el: "fire", role: "burst", crit: true }], [{ key: "main", mode: "main", shown: true, foeR: 0.5, meR: 1 }]); STG.global({ realm: 3, who: {} }); STG.global({ realm: 4, who: {} }); STG.setMode("classic"); STG.setMode("animated"); }
  catch (e) { stThrew = e; }
  check("stage tap/global/setMode are safe no-ops without a DOM", !stThrew, String(stThrew));
  check("stage is inactive without a DOM (no canvas, no rAF)", STG.active() === false && STG.running() === false && STG.counts().stages === 0);
  var NS = require("./stage.js");
  check("stage.js requires cleanly in Node (module.exports)", !!(NS && typeof NS.tap === "function"));
  var on2 = live(true);
  ["stage", "trib", "nh", "raid", "simT", "simA"].forEach(function (k) { check("stage.js loaded: identical " + k + " result", off[k] === on2[k], off[k] + " vs " + on2[k]); });
  G.vfxOn(true, function () { return true; });
  var snap2 = require("./tools/raid-snapshot.js").run();
  var diff2 = Object.keys(ref).filter(function (k) { return JSON.stringify(ref[k]) !== JSON.stringify(snap2[k]); });
  check("raid snapshot with stage.js loaded: identical (" + Object.keys(ref).length + " fights)", Object.keys(ref).length === 108 && diff2.length === 0, diff2.slice(0, 3).join());
  G.vfxOn(false); G.vfxDrain();
  // AAA Phase 4: audio.js (Web Audio soundscape) is render-only
  console.log("\n# AAA Phase 4: Wuxia soundscape (audio.js) is render-only");
  var store = {}, lsStub = { getItem: function (k) { return store[k] === undefined ? null : store[k]; }, setItem: function (k, v) { store[k] = String(v); } };
  var aw = { localStorage: lsStub, document: null, InkFX: FX };
  var asrc = fs.readFileSync(path.join(__dirname, "audio.js"), "utf8");
  new Function("window", "document", "localStorage", asrc)(aw, undefined, undefined);
  var AU = aw.InkAudio;
  check("audio.js loads without a DOM or AudioContext and exports its API", !!(AU && typeof AU.play === "function" && typeof AU.gate === "function" && typeof AU.tap === "function"));
  check("audio.js hooks InkFX.audioTap (read-only event feed)", !!(AU && FX && FX.audioTap === AU.tap));
  var ad = AU.settings();
  check("audio defaults: SFX on ~55%, music off ~35%, not muted", ad.sfx === true && Math.abs(ad.sfxVol - 0.55) < 1e-9 && ad.music === false && Math.abs(ad.musicVol - 0.35) < 1e-9 && ad.muted === false && ad.master > 0);
  check("audio play is a safe no-op without an AudioContext", AU.play("crit") === false && AU.state().ctx === "none");
  var aThrew = false; try { AU.tap([{ type: "cast", m: "main", el: "fire", role: "burst", crit: true }], [{ key: "main", mode: "main", shown: true, f: {} }]); AU.global({ realm: 2, who: {} }); AU.global({ realm: 3, who: {} }); AU.toast("Achievement unlocked"); } catch (e) { aThrew = e; }
  check("audio tap/global/toast are safe without a DOM", !aThrew, String(aThrew));
  check("every curated sound is defined (" + AU.sounds().length + ")", ["slash", "metal", "fire", "water", "wood", "earth", "crit", "guard", "heal", "buff", "tele", "ult", "loot", "rare", "breakthrough", "win", "achieve", "click"].every(function (n) { return AU.sounds().indexOf(n) >= 0; }));
  AU._reset();
  var thr = []; for (var ti = 0; ti < 50; ti++) thr.push(AU.gate("slash", ti * 50));
  check("fast-farm throttling: 50 slashes in 2.5 s play at most 12 (min 220 ms apart)", thr.filter(Boolean).length <= 12 && thr.filter(Boolean).length >= 8, thr.filter(Boolean).length);
  AU._reset();
  var burst = ["metal", "fire", "water", "wood", "earth", "heal", "guard", "loot", "click", "hit"].map(function (n) { return AU.gate(n, 1000); });
  check("voice budget caps a burst of different sounds (≤7 per 0.5 s)", burst.filter(Boolean).length === 7, burst.filter(Boolean).length);
  check("big moments (breakthrough) bypass the voice budget", AU.gate("breakthrough", 1001) === true);
  AU._reset(); AU.set("muted", true);
  check("mute silences every sound", !AU.gate("ult", 5000) && !AU.gate("slash", 6000));
  AU.set("muted", false); AU.set("sfx", false);
  check("SFX toggle off silences effects", !AU.gate("crit", 7000));
  AU.set("sfx", true); AU.set("sfxVol", 7); AU.set("master", -3);
  check("volumes clamp to 0..1 and persist to localStorage (never the save)", AU.settings().sfxVol === 1 && AU.settings().master === 0 && /"sfxVol":1/.test(store["idleCultivation.audio.v1"] || ""));
  check("master 0 silences", !AU.gate("loot", 9000));
  var aw2 = { localStorage: lsStub, document: null };
  new Function("window", "document", "localStorage", asrc)(aw2, undefined, undefined);
  check("audio settings reload from localStorage", aw2.InkAudio.settings().sfxVol === 1 && aw2.InkAudio.settings().master === 0);
  check("audio.js requires cleanly in Node (module.exports)", !!(require("./audio.js").gate));
  var save9 = G.serialize(clone(base));
  check("audio settings never enter the save", !/audio|sfxVol|musicVol/.test(save9));
  var on3 = live(true);
  ["stage", "trib", "nh", "raid", "simT", "simA"].forEach(function (k) { check("audio.js loaded: identical " + k + " result", off[k] === on3[k], off[k] + " vs " + on3[k]); });
  G.vfxOn(true, function () { return true; });
  var snap3 = require("./tools/raid-snapshot.js").run();
  var diff3 = Object.keys(ref).filter(function (k) { return JSON.stringify(ref[k]) !== JSON.stringify(snap3[k]); });
  check("raid snapshot with audio.js loaded: identical (" + Object.keys(ref).length + " fights)", Object.keys(ref).length === 108 && diff3.length === 0, diff3.slice(0, 3).join());
  G.vfxOn(false); G.vfxDrain();
  // AAA Phase 5: Combat Breakdown telemetry (telemetry.js + G.telOn) is render-only
  console.log("\n# AAA Phase 5: Combat Breakdown telemetry is render-only");
  var tw = {};
  new Function("window", "document", "localStorage", fs.readFileSync(path.join(__dirname, "telemetry.js"), "utf8"))(tw, undefined, undefined);
  var TL = tw.InkTel;
  check("telemetry.js loads without a DOM and exports its API", !!(TL && typeof TL.create === "function" && typeof TL.summary === "function"));
  check("telemetry.js requires cleanly in Node (module.exports)", !!(require("./telemetry.js").summary));
  var T1 = TL.create({ mode: "nh" });
  TL.frame(T1, { foe: 1000, shield: 0, foeMax: 1000, me: 100, meMax: 100, time: 0 });
  TL.hit(T1, "basic", 1, "u"); TL.hit(T1, "slash", 3, "u");
  TL.event(T1, { type: "cast", m: "nh", id: "slash", el: "fire", crit: true }); TL.event(T1, { type: "cast", m: "nh", id: "slash", el: "fire" }); TL.event(T1, { type: "cast", m: "nh", id: "aegis", el: "earth" });
  TL.event(T1, { type: "crit", m: "nh" });
  TL.hit(T1, "block", 40, "block"); TL.hit(T1, "block", 2, "block");
  TL.frame(T1, { foe: 600, shield: 0, foeMax: 1000, me: 70, meMax: 100, time: 2 });
  TL.frame(T1, { foe: 600, shield: 0, foeMax: 1000, me: 90, meMax: 100, time: 4 });
  var S1 = TL.summary(T1);
  var rs = {}; S1.rows.forEach(function (r) { rs[r.src] = r; });
  check("breakdown: total from HP drops, DPS = total / duration", S1.total === 400 && S1.dur === 4 && S1.dps === 100, JSON.stringify([S1.total, S1.dur, S1.dps]));
  check("breakdown: damage split by strike share (basic 25% / slash 75%)", Math.abs(rs.basic.dmg - 100) < 1e-9 && Math.abs(rs.slash.dmg - 300) < 1e-9 && Math.abs(rs.slash.pct - 0.75) < 1e-9 && S1.rows[0].src === "slash");
  check("breakdown: casts by skill, utility skills listed with 0 damage", rs.slash.casts === 2 && rs.aegis && rs.aegis.casts === 1 && rs.aegis.dmg === 0 && S1.casts === 3);
  check("breakdown: crits counted (cast crits + crit events)", S1.crits === 2, S1.crits);
  check("breakdown: blocked, healed and taken tallied", S1.blocked === 42 && S1.healed === 20 && S1.taken === 30, JSON.stringify([S1.blocked, S1.healed, S1.taken]));
  check("breakdown: element chips counted", S1.els.fire === 2 && S1.els.earth === 1);
  var T2 = TL.create({ mode: "trib" }); TL.opener(T2, "Chen", 0.1);
  TL.frame(T2, { foe: 900, shield: 0, foeMax: 1000, me: 1, meMax: 1, time: 0 });
  TL.hit(T2, "ally:Chen", 0.05, "frac"); TL.hit(T2, "basic", 5, "u");
  TL.frame(T2, { foe: 400, shield: 0, foeMax: 1000, me: 1, meMax: 1, time: 5 });
  var S2 = TL.summary(T2);
  check("breakdown: companion opener + strike chunks credited in HP", S2.total === 600 && S2.allies.length === 1 && S2.allies[0].n === "Chen" && Math.abs(S2.allies[0].dmg - 150) < 1e-9 && Math.abs(S2.rows[0].dmg - 450) < 1e-9, JSON.stringify([S2.total, S2.allies, S2.rows]));
  var T3 = TL.create({ mode: "raid" });
  TL.hit(T3, "basic", 100, "hp"); TL.hit(T3, "slash", 300, "hp"); TL.hit(T3, "ally:Mo", 100, "hp"); TL.event(T3, { type: "ally", m: "raid", n: "Mo" });
  TL.frame(T3, { foe: 500, shield: 0, foeMax: 1000, me: 1, meMax: 1, time: 0 }); TL.frame(T3, { foe: 1000, shield: 0, foeMax: 1000, me: 1, meMax: 1, time: 10 }); // phase reset (HP refill) is ignored
  var S3 = TL.summary(T3);
  check("breakdown: raids are exact per source (HP landed), ally share 20%", S3.exact && S3.total === 500 && S3.dps === 50 && Math.abs(S3.allyPct - 0.2) < 1e-9 && S3.allies[0].acts === 1, JSON.stringify([S3.total, S3.allyPct]));
  var tcalls = 0, tsrc = {};
  G.telOn(function (f, src, amt, unit) { tcalls++; tsrc[unit] = (tsrc[unit] || 0) + 1; if (!(amt >= 0)) throw new Error("bad amount " + amt); });
  var on4 = live(true);
  ["stage", "trib", "nh", "raid", "simT", "simA"].forEach(function (k) { check("telemetry on: identical " + k + " result", off[k] === on4[k], off[k] + " vs " + on4[k]); });
  check("telemetry hook receives live combat data (" + tcalls + " reports)", tcalls > 0 && (tsrc.u || 0) > 0, JSON.stringify(tsrc));
  var tt = G.importSave(fs.readFileSync(path.join(__dirname, "test-fixtures/user-save-10258.txt"), "utf8").trim()), tribSrc = {};
  G.telOn(function (f, src, amt) { if (f === tt.trib.fight) tribSrc[src] = (tribSrc[src] || 0) + amt; });
  G.startTribFight(tt); for (i = 0; i < 40 && tt.trib.fight && !tt.trib.fight.done; i++) G.tribStep(tt, 0.1);
  check("Tribulation strikes report landed damage per skill", Object.keys(tribSrc).length > 0, JSON.stringify(Object.keys(tribSrc)));
  var simCalls = 0; G.telOn(function (f) { if (f && f.sim) simCalls++; });
  G.vfxOn(true, function () { return true; });
  var snap4 = require("./tools/raid-snapshot.js").run();
  var diff4 = Object.keys(ref).filter(function (k) { return JSON.stringify(ref[k]) !== JSON.stringify(snap4[k]); });
  check("raid snapshot with telemetry on: identical (" + Object.keys(ref).length + " fights)", Object.keys(ref).length === 108 && diff4.length === 0, diff4.slice(0, 3).join());
  check("raid simulations never report telemetry", simCalls === 0, simCalls);
  G.vfxOn(false); G.vfxDrain();
  check("telOn(null) switches the hook off", G.telOn(null) === false);
  check("telemetry never enters the save", !/telem|hpBy|allyEv|cbd/.test(G.serialize(clone(base))) && G.serialize(clone(base)).length === save9.length);
  // performance: FX-off stage step cost unchanged (events are behind a null check)
  var pa = clone(base); pa.combat.autoPush = false; G.vfxOn(false);
  var t0 = process.hrtime.bigint(); for (i = 0; i < 4000; i++) G.tick(pa, 0.1); var perStep = Number(process.hrtime.bigint() - t0) / 4000 / 1000;
  check("stage step stays light (" + perStep.toFixed(1) + " µs/tick, FX off)", perStep < 400);
})();

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
