/*
 * Idle Cultivation — core game logic.
 * Pure(ish) functions operating on a plain state object. No DOM access here,
 * so this file can be loaded headlessly by Node (see smoke-test.js).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.IdleGame = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SAVE_VERSION = 9; // v9: unified power profile (every mode reads one set of sources), Heavenly Depth past the stage soft cap, realm-gap suppression in the Secret Realms (tiers renumbered), Qi Condensation & Celestial Forge, Marks-only Ascension; v8: Secret Realms; v7: Nine Heavens (state.nh: Dao Power, Ascent, Domains, Court Raids, Celestial Relics) + two realms beyond Dao Ancestor; v6: endless (infinitely tiered) achievements (state.endless ranks); v5: materials pouch, alchemy furnace & pill-gated breakthroughs (state.alch); v4: Immortal Ascension (state.trib.asc)
  var OFFLINE_CAP_SEC = 8 * 3600;
  var LOG_MAX = 40;
  var INVENTORY_MAX = 12; // base Spatial Ring capacity (achievements expand it, see getInventoryMax)
  var AUTO_BUY_INTERVAL = 0.5; // seconds between auto-buy passes
  var AUTO_BUY_PER_PASS = 5; // max purchases per currency per pass
  var AUTO_BUY_SAVE_SEC = 60; // auto-buy qi pauses when breakthrough is < this many seconds of saving away

  var PLAYER_ATTACK_INTERVAL = 0.8; // seconds
  var ENEMY_ATTACK_INTERVAL = 1.2;
  var RECOVERY_TIME = 3; // seconds after defeat
  var RESPAWN_TIME = 0.6; // seconds between enemies

  // ------------------------------------------------------- number safety
  /* Everything in the main game grows exponentially with the stage, and doubles overflow past ~1.8e308
     (Infinity; Infinity - Infinity = NaN; JSON writes both as null). Two guards keep every number finite:
     1. Stage soft cap: past exponent STAGE_SOFTCAP (stage 4001) the stage-driven exponent used by enemies,
        gear power, sell values and stone rewards approaches STAGE_SOFTCAP + STAGE_SOFTCAP_SPAN smoothly
        (slope 1 at the cap, so there is no balance cliff). Below the cap every number is bit-identical.
     2. Soft ceiling: any derived magnitude above 1e300 (player stats multiply gear × Killing Intent × realm ×
        body × relic and can pass 1e308 at stage ~4000) is compressed in log space towards 1e306. It is
        monotone and never drops a value below 1e300, i.e. still above the largest (capped) enemy stat. */
  var STAGE_SOFTCAP = 4000;
  var STAGE_SOFTCAP_SPAN = 350; // max boss HP ≈ 2.5e298
  var SOFT_CEIL_LOG = 300, SOFT_CEIL_SPAN = 6; // identity up to 1e300, asymptote 1e306
  var NUM_CAP = 1e300; // currencies (qi, stones) and lifetime sums are clamped here
  function stageExp(g) {
    if (!(g > STAGE_SOFTCAP)) return g;
    if (!isFinite(g)) return STAGE_SOFTCAP + STAGE_SOFTCAP_SPAN;
    return STAGE_SOFTCAP + STAGE_SOFTCAP_SPAN * (1 - Math.exp(-(g - STAGE_SOFTCAP) / STAGE_SOFTCAP_SPAN));
  }
  function softCeilLog(L) {
    if (!(L > SOFT_CEIL_LOG)) return L;
    if (!isFinite(L)) return SOFT_CEIL_LOG + SOFT_CEIL_SPAN;
    return SOFT_CEIL_LOG + SOFT_CEIL_SPAN * (1 - Math.exp(-(L - SOFT_CEIL_LOG) / SOFT_CEIL_SPAN));
  }
  /* Identity for finite x <= 1e300; larger (or Infinity) is compressed below 1e306; NaN -> 0. */
  function softCeil(x) {
    if (x !== x) return 0;
    if (x <= 1e300) return x;
    return Math.pow(10, softCeilLog(isFinite(x) ? Math.log10(x) : Infinity));
  }
  function finiteOr(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  /* v9 Heavenly Depth: past the stage soft cap the exponent that stageExp() discards keeps counting, at a fraction
     of the natural growth, in log space only (no real number ever needs to hold it). depthExp(g) = g − stageExp(g):
     exactly 0 up to stage 4001, then it grows smoothly to ≈ g − 4350. Enemies take DEPTH_ENEMY of it, gear
     DEPTH_GEAR (by the item's level, applied when stats are read, so old gear gains it too) and stone rewards
     DEPTH_STONES. Enemies outgrow gear, so main stages wall again (≈ stage 14–15K for the stage-10,258 save). */
  var DEPTH_ENEMY = 0.096, DEPTH_GEAR = 0.0165, DEPTH_STONES = 0.1;
  var LOG117 = Math.log10(1.17), LOG1155 = Math.log10(1.155), LOG115 = Math.log10(1.15), LOG1145 = Math.log10(1.145);
  function depthExp(g) { return g > STAGE_SOFTCAP ? Math.max(0, Math.min(1e12, g) - stageExp(Math.min(1e12, g))) : 0; }
  function gearDepthLog(level) { return DEPTH_GEAR * depthExp(Math.floor(finiteOr(level, 1)) - 1) * LOG115; }
  /* log10(10^a + 10^b) without overflow (either side may be -Infinity). */
  function logAdd(a, b) { if (a === -Infinity) return b; if (b === -Infinity) return a; var m = Math.max(a, b); return m + Math.log10(Math.pow(10, a - m) + Math.pow(10, b - m)); }
  function lg10(v) { return v > 0 ? (isFinite(v) ? Math.log10(v) : 308) : -Infinity; }
  /* Add to a currency-like amount without ever producing Infinity/NaN. */
  function safeAdd(a, b) {
    a = finiteOr(a, 0);
    if (b !== b) b = 0; else if (!isFinite(b)) b = b > 0 ? NUM_CAP : -NUM_CAP;
    return Math.max(-NUM_CAP, Math.min(NUM_CAP, a + b));
  }

  // ---------------------------------------------------------------- realms
  var REALMS = [
    { name: "Mortal", threshold: 40000 },
    { name: "Qi Condensation", threshold: 2.5e6 },
    { name: "Foundation Establishment", threshold: 1.6e8 },
    { name: "Core Formation", threshold: 5.0e9 },
    { name: "Nascent Soul", threshold: 1.5e11 },
    { name: "Spirit Severing", threshold: 5.0e12 },
    { name: "Immortal Ascension", threshold: 2.0e14 },
    // v5: three realms beyond Immortal Ascension, gated by tribulation materials (see BREAK_REQS)
    { name: "Dao Seeking", threshold: 8.0e15 },
    { name: "True Immortal", threshold: 3.0e17 },
    { name: "Dao Ancestor", threshold: 1.2e19 },
    // v7: two realms beyond Dao Ancestor, gated by Nine Heavens Ascent progress (BREAK_REQS minHeaven)
    { name: "Heavenly Sovereign", threshold: 5.0e20 },
    { name: "Dao Origin", threshold: Infinity }
  ];
  var ASC_REALM = 6; // index of Immortal Ascension: realms beyond it also temper the body for the tribulation
  var POST_REALM_TRIB = 0.10; // +10% tribulation ATK & HP per realm beyond Immortal Ascension
  var REALM_QI_MULT = 4; // qi multiplier per realm reached
  var REALM_COMBAT_MULT = 1.6; // combat stat multiplier per realm reached

  // ------------------------------------------------------------ qi upgrades
  var QI_UPGRADES = [
    { id: "breath", name: "Turtle Breathing Technique", desc: "+0.5 qi/sec", kind: "qps", value: 0.5, baseCost: 15, growth: 1.15 },
    { id: "mat", name: "Jade Meditation Mat", desc: "+1 qi per Meditate", kind: "click", value: 1, baseCost: 30, growth: 1.15 },
    { id: "herb", name: "Spirit Herb Garden", desc: "+3 qi/sec", kind: "qps", value: 3, baseCost: 150, growth: 1.15 },
    { id: "slip", name: "Jade Slip Library", desc: "+12 qi/sec", kind: "qps", value: 12, baseCost: 1100, growth: 1.15 },
    { id: "array", name: "Spirit Gathering Array", desc: "+45 qi/sec", kind: "qps", value: 45, baseCost: 6500, growth: 1.15 },
    { id: "furnace", name: "Heaven-Earth Pill Furnace", desc: "+200 qi/sec", kind: "qps", value: 200, baseCost: 45000, growth: 1.15 },
    { id: "vein", name: "Spirit Vein Cave", desc: "+1000 qi/sec", kind: "qps", value: 1000, baseCost: 3.5e5, growth: 1.15 },
    { id: "dao", name: "Dao Heart Insight", desc: "+10% all qi gain (compounding)", kind: "mult", value: 0.10, baseCost: 2500, growth: 1.6 }
  ];

  // -------------------------------------------------------- stone upgrades
  var STONE_UPGRADES = [
    { id: "sword", name: "Azure Sword Art", desc: "+2 base attack", kind: "atk", value: 2, baseCost: 10, growth: 1.15 },
    { id: "skin", name: "Iron Skin Tempering", desc: "+1 base defense", kind: "def", value: 1, baseCost: 12, growth: 1.15 },
    { id: "meridian", name: "Vital Meridians", desc: "+12 base HP", kind: "hp", value: 12, baseCost: 10, growth: 1.15 },
    { id: "intent", name: "Killing Intent", desc: "+8% attack & HP (compounding)", kind: "power", value: 0.08, baseCost: 150, growth: 1.35 },
    { id: "fortune", name: "Heavenly Fortune", desc: "+10% spirit stones & drop chance", kind: "fortune", value: 0.10, baseCost: 80, growth: 1.3 }
  ];

  // ------------------------------------------------------------------ gear
  var SLOTS = ["weapon", "armor", "talisman"];
  var RARITIES = [
    { id: "common", name: "Mortal", weight: 60, mult: 1.0 },
    { id: "uncommon", name: "Spirit", weight: 25, mult: 1.5 },
    { id: "rare", name: "Earth", weight: 10, mult: 2.2 },
    { id: "epic", name: "Heaven", weight: 4, mult: 3.2 },
    { id: "legendary", name: "Immortal", weight: 1, mult: 5.0 },
    // v8: Secret Realm grades — weight 0, so they never drop in the main game (only realm elites & lords)
    { id: "primordial", name: "Primordial", weight: 0, mult: 7.5 },
    { id: "chaos", name: "Chaos", weight: 0, mult: 11 },
    { id: "dao", name: "Dao", weight: 0, mult: 16 }
  ];
  var GEAR_NAMES = {
    weapon: ["Jian", "Saber", "Spear", "Guandao", "Fan", "Flying Sword"],
    armor: ["Robe", "Scale Vest", "Silk Mantle", "Dragon Hide", "Cloud Armor"],
    talisman: ["Jade Pendant", "Bagua Charm", "Soul Bell", "Phoenix Feather", "Spirit Seal"]
  };
  var GEAR_PREFIX = ["Rusty", "Plain", "Tempered", "Moonlit", "Azure", "Crimson", "Thunder", "Frost", "Starfall", "Primordial"];

  // --------------------------------------------------------------- enemies
  var ENEMY_NAMES = ["Wild Wolf", "Mountain Bandit", "Venom Serpent", "Rogue Disciple", "Iron-Hide Boar",
    "Blood Bat Swarm", "Corpse Puppet", "Demonic Cultivator", "Ghost General"];
  var BOSS_NAMES = ["Bandit Chief", "Ancient Python King", "Blood Sect Elder", "Jiangshi Emperor",
    "Nine-Tailed Fox", "Heart Demon", "Tribulation Thunder Beast", "Fallen Immortal"];
  // Portrait art: assets/enemies/<slug>.jpg (one per distinct enemy). Unknown names fall back to
  // ENEMY_IMAGE_FALLBACK (ui.js additionally shows an ink placeholder if an image fails to load).
  var ENEMY_IMAGE_DIR = "assets/enemies/";
  var ENEMY_IMAGE_FALLBACK = null;
  function enemySlug(name) { return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""); }
  var ENEMY_IMAGES = {};
  ENEMY_NAMES.concat(BOSS_NAMES).forEach(function (n) { ENEMY_IMAGES[n] = enemySlug(n); });
  function enemyImage(name) {
    var slug = ENEMY_IMAGES[name] || ENEMY_IMAGE_FALLBACK;
    return slug ? { slug: slug, src: ENEMY_IMAGE_DIR + slug + ".jpg" } : null;
  }

  // ------------------------------------------------------------- materials
  /* v5 alchemy. Materials drop into a stackable pouch (state.alch.pouch, id -> count), separate from the gear bag.
     kind: herb / ore (normal foes of a stage band), core / soul (bosses and the Ghost General), trib (tribulation only).
     Normal foes favour their own kind (beasts forage herbs; bandits, disciples, puppets and ghosts carry ores) 70/30. */
  var MAT_BANDS = [
    { id: 1, name: "Foothill Wilds", from: 1, to: 29, herb: "spiritGrass", ore: "coldIron" },
    { id: 2, name: "Misty Peaks", from: 30, to: 149, herb: "bloodGinseng", ore: "jadeMarrow" },
    { id: 3, name: "Sunless Marsh", from: 150, to: 499, herb: "lingzhi", ore: "starIron" },
    { id: 4, name: "Burning Wastes", from: 500, to: 999, herb: "flameLotus", ore: "dragonCrystal" },
    { id: 5, name: "Heaven's Edge", from: 1000, to: Infinity, herb: "moonDew", ore: "voidStone" }
  ];
  var BEASTS = { "Wild Wolf": 1, "Venom Serpent": 1, "Iron-Hide Boar": 1, "Blood Bat Swarm": 1 };
  function M(id, name, glyph, kind, tier, flavour, extra) {
    var m = { id: id, name: name, glyph: glyph, kind: kind, tier: tier, flavour: flavour };
    if (extra) Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    return m;
  }
  var MATERIALS = [
    // stage bands (normal foes)
    M("spiritGrass", "Spirit Grass", "草", "herb", 1, "Dew-heavy blades that hum faintly when qi passes over them.", { band: 1 }),
    M("coldIron", "Cold Iron", "鐵", "ore", 1, "Frost clings to it even in summer; bandits hammer it into crude blades.", { band: 1 }),
    M("bloodGinseng", "Blood Ginseng", "參", "herb", 2, "A crimson root shaped like a sleeping child. It pulses if you listen.", { band: 2 }),
    M("jadeMarrow", "Jade Marrow", "髓", "ore", 2, "Milky jade from the heart of the mountain, soft as tallow when warm.", { band: 2 }),
    M("lingzhi", "Nine-Leaf Lingzhi", "芝", "herb", 3, "A lacquered mushroom that grows one leaf per century.", { band: 3 }),
    M("starIron", "Starfall Iron", "星", "ore", 3, "Fallen from the Silver River; it still remembers the cold of the void.", { band: 3 }),
    M("flameLotus", "Red Flame Lotus", "蓮", "herb", 4, "Blooms in lava pools; its petals burn without ever turning to ash.", { band: 4 }),
    M("dragonCrystal", "Dragon-Vein Crystal", "晶", "ore", 4, "Crystallised earth-qi from where a dragon vein surfaces.", { band: 4 }),
    M("moonDew", "Immortal Moon Dew", "露", "herb", 5, "Gathered at the edge of heaven on the one night the moon is full twice.", { band: 5 }),
    M("voidStone", "Void Stone", "虛", "ore", 5, "A pebble of nothing. It weighs as much as the mountain it fell from.", { band: 5 }),
    // boss cores & souls (tied to the boss roster; the Ghost General is an elite normal foe)
    M("banditSoul", "Bandit Chief's Soul", "匪", "soul", 1, "Still greedy, still counting coins that are no longer there.", { boss: "Bandit Chief" }),
    M("pythonCore", "Python King Core", "蟒", "core", 1, "A beast core coiled with a hundred years of venomous qi.", { boss: "Ancient Python King" }),
    M("ghostSoul", "Ghost General's Soul", "鬼", "soul", 2, "A soul in rusted armour that still salutes a fallen banner.", { foe: "Ghost General", chance: 0.10 }),
    M("bloodSoul", "Blood Elder's Soul", "血", "soul", 2, "Drips even when you hold it perfectly still.", { boss: "Blood Sect Elder" }),
    M("corpseCore", "Jiangshi Corpse Core", "屍", "core", 2, "Cold, hopping slightly in the pouch. Keep it away from talismans.", { boss: "Jiangshi Emperor" }),
    M("foxCore", "Nine-Tailed Fox Core", "狐", "core", 3, "Nine wisps of illusion curl around it; it smells of plum blossom.", { boss: "Nine-Tailed Fox" }),
    M("demonSoul", "Heart Demon Soul", "魔", "soul", 3, "Whispers your own doubts back to you, in your own voice.", { boss: "Heart Demon" }),
    M("thunderCore", "Thunder Beast Core", "霆", "core", 4, "Crackles and bites the fingers; the furnace loves it.", { boss: "Tribulation Thunder Beast" }),
    M("immortalSoul", "Fallen Immortal's Soul", "仙", "soul", 4, "A broken halo of light that still dreams of the Heavenly Court.", { boss: "Fallen Immortal" }),
    // tribulation-only (dropped by tribulation bosses on a won trial)
    M("thunderEssence", "Heavenly Thunder Essence", "雷", "trib", 5, "One bolt of the Nine Heavens, sealed in a gourd before it could land.", { trib: [0] }),
    M("fiveElement", "Five-Element Essence", "行", "trib", 5, "Metal, wood, water, fire and earth braided into a single bead.", { trib: [1, 2, 3, 4, 5] }),
    M("demonCrystal", "Heart Demon Crystal", "心", "trib", 6, "The Mirror Demon's last reflection, frozen mid-smile.", { trib: [6] }),
    M("daoFragment", "Dao Fragment", "道", "trib", 6, "A shard of the Arbiter's scale. Holding it, you briefly understand everything.", { trib: [7] }),
    M("chaosStone", "Primordial Chaos Stone", "沌", "trib", 7, "Stuff from before heaven and earth parted. Only trials of Tier XV and beyond shed it.", { tribMinN: 112 }),
    // Nine Heavens (v7): Heaven Lords of the Ascent and Heavenly Court Raids
    M("heavenCrystal", "Nine-Heavens Dao Crystal", "穹", "heaven", 8, "A Heaven Lord's condensed law. It rings like a bell when the pressure rises.", { nh: "lord" }),
    M("courtSeal", "Celestial Court Seal", "璽", "heaven", 8, "Jade stamped by the Heavenly Court itself; lesser immortals bow to it.", { nh: "raid" }),
    // Court Raids v2 (v9.4): cross-mode materials (use them in the Court Raids pane)
    M("heavenPeach", "Heavenly Peach", "桃", "heaven", 8, "From the Queen Mother's orchard; one bite and your bones remember their shape. (Use: +30 physique XP, or 2 Dao Marks.)", { nh: "raid2" }),
    M("thunderJade", "Thunder Jade", "震", "heaven", 8, "Leigong's drum-jade, still humming. It wakes sleeping artifacts. (Use: +3 Dao Marks.)", { nh: "raid2" }),
    M("heavenIron", "Heaven-Forged Iron", "鍛", "heaven", 8, "Metal from the Court's own armouries, too heavy for any mortal forge. (10 → +1 Celestial Forge level.)", { nh: "raid2" }),
    M("courtJade", "Court Jade", "玉", "heaven", 8, "Inlaid into the Dao, it makes each Domain node a little lighter. (Use: Domain nodes cost ÷(1 + 1% per jade).)", { nh: "raid2" }),
    M("keyShard", "Realm Key Shard", "匙", "heaven", 7, "A fifth of a Secret Realm key. (5 → 1 realm key.)", { nh: "raid2" }),
    // Secret Realms (v8): realm spoils, and a few from realm events
    M("mistcap", "Mistcap Lingzhi", "菌", "secret", 5, "A pale lingzhi that only grows where the valley fog never lifts. Faintly poisonous, deeply nourishing.", { sr: "misty" }),
    M("tombShard", "Tomb Sword Shard", "刃", "secret", 6, "A splinter of a sword buried with its master; it still hums with his last intent.", { sr: "sword" }),
    M("lotusSeed", "Blood Lotus Seed", "蕊", "secret", 6, "Warm as a heartbeat. The alchemists say every seed remembers whose blood it drank.", { sr: "blood" }),
    M("starIronFrag", "Fallen Star Iron", "隕", "secret", 7, "A shard of a star that fell on a sect ten thousand years ago. It is still cooling.", { sr: "star" }),
    M("voidPearl", "Void Pearl", "珠", "secret", 8, "A pearl of perfect nothing from the Void Palace. It reflects every face but yours.", { sr: "void" })
  ];
  var MAT_KINDS = [
    { id: "herb", name: "Spirit Herbs", glyph: "草" }, { id: "ore", name: "Ores & Jades", glyph: "石" },
    { id: "core", name: "Beast Cores", glyph: "丹" }, { id: "soul", name: "Souls", glyph: "魂" }, { id: "trib", name: "Tribulation Relics", glyph: "劫" },
    { id: "heaven", name: "Nine-Heavens Treasures", glyph: "九" }, { id: "secret", name: "Secret Realm Spoils", glyph: "秘" }
  ];
  var MAT_BY_ID = {}, BOSS_MAT = {};
  MATERIALS.forEach(function (m) { MAT_BY_ID[m.id] = m; if (m.boss) BOSS_MAT[m.boss] = m.id; });
  var SOUL_IDS = MATERIALS.filter(function (m) { return m.kind === "core" || m.kind === "soul"; }).map(function (m) { return m.id; });
  var TRIB_MAT_IDS = MATERIALS.filter(function (m) { return m.kind === "trib"; }).map(function (m) { return m.id; });
  var MAT_REPEAT_BASE = 0.15, MAT_REPEAT_MAX = 0.4, MAT_FAVOUR = 0.7;
  var MAT_CAP = 1e9; // pouch stacks clamp here (keeps counts finite / integral)
  function findMat(id) { return MAT_BY_ID[id] || null; }
  function bandFor(stage) { for (var i = 0; i < MAT_BANDS.length; i++) if (stage <= MAT_BANDS[i].to) return MAT_BANDS[i]; return MAT_BANDS[MAT_BANDS.length - 1]; }
  function matRepeatChance(state) { return Math.min(MAT_REPEAT_MAX, MAT_REPEAT_BASE * Math.sqrt(Math.max(1, finiteOr(getFortune(state), 1)))); }

  // ---------------------------------------------------------------- pills
  /* Breakthrough pills, one per target realm (BREAK_REQS[r] = requirements to reach realm r).
     qiCost is paid when refining (20% of the realm threshold); minStage = lifetime best stage; minLadder = tribulation trials passed. */
  function R(pill, glyph, qiCost, mats, dur, minStage, minLadder, minHeaven) { return { pill: pill, glyph: glyph, qiCost: qiCost, mats: mats, dur: dur, minStage: minStage || 0, minLadder: minLadder || 0, minHeaven: minHeaven || 0 }; }
  var BREAK_REQS = [
    null,
    R("Qi Condensation Pill", "凝", 25000, { spiritGrass: 4, coldIron: 3 }, 5),
    R("Foundation Establishment Pill", "基", 5e5, { spiritGrass: 8, coldIron: 8, banditSoul: 2 }, 8, 20),
    R("Golden Core Pill", "金", 3.2e7, { bloodGinseng: 6, jadeMarrow: 6, pythonCore: 2, ghostSoul: 2 }, 12, 40),
    R("Nascent Soul Pill", "嬰", 1e9, { bloodGinseng: 15, jadeMarrow: 15, bloodSoul: 2, corpseCore: 2, foxCore: 1 }, 15, 120),
    R("Spirit Severing Pill", "神", 3e10, { lingzhi: 20, starIron: 20, demonSoul: 2, thunderCore: 2, immortalSoul: 1 }, 20, 400),
    R("Heavenly Ascension Pill", "昇", 1e12, { flameLotus: 25, dragonCrystal: 25, immortalSoul: 3, ghostSoul: 5, thunderEssence: 2 }, 25, 1000, 1),
    R("Dao Seeking Pill", "問", 4e13, { moonDew: 40, voidStone: 40, immortalSoul: 5, thunderEssence: 10, fiveElement: 15 }, 30, 1500, 16),
    R("True Immortal Pill", "真", 1.6e15, { moonDew: 80, voidStone: 80, demonSoul: 6, demonCrystal: 10, daoFragment: 5 }, 40, 3000, 64),
    R("Dao Ancestor Pill", "祖", 6e16, { moonDew: 150, voidStone: 150, thunderEssence: 30, demonCrystal: 20, daoFragment: 20, chaosStone: 5 }, 60, 4000, 120),
    // v7: minHeaven = Heavens of the Nine Heavens Ascent conquered (Heaven Lord defeated)
    R("Heavenly Sovereign Pill", "帝", 2.4e18, { moonDew: 200, voidStone: 200, chaosStone: 10, heavenCrystal: 10, courtSeal: 3 }, 80, 10001, 120, 3),
    R("Dao Origin Pill", "源", 1e20, { chaosStone: 20, daoFragment: 40, heavenCrystal: 40, courtSeal: 12 }, 120, 12000, 160, 9)
  ];
  BREAK_REQS.forEach(function (r, i) { if (r) r.id = "bt" + i; });
  /* Optional auxiliary pills: held at most one of each, consumed by (and applied at) the next breakthrough.
     stoneMult × the spirit-stone reward of the foe at your best stage, so the price keeps pace with your income. */
  var AUX_PILLS = [
    { id: "retain", name: "Qi-Sealing Pill", glyph: "蘊", desc: "Keeps 25% of your qi through the next breakthrough (at most half the new realm's threshold).",
      mats: { spiritGrass: 6, coldIron: 4 }, stoneMult: 10, dur: 10 },
    { id: "swift", name: "Wind-Chasing Pill", glyph: "疾", desc: "For the first 10 minutes after the next breakthrough, qi gain ×3.",
      mats: { bloodGinseng: 6, jadeMarrow: 6, ghostSoul: 1 }, stoneMult: 20, dur: 15 },
    { id: "empower", name: "Profound Heaven Pill", glyph: "玄", desc: "The next breakthrough grants ×5 qi instead of ×4 — permanently (+25% qi per empowered realm).",
      mats: { lingzhi: 10, starIron: 10, foxCore: 1, demonSoul: 1 }, stoneMult: 40, dur: 20 }
  ];
  var AUX_RETAIN_SHARE = 0.25, AUX_RETAIN_CAP = 0.5, AUX_SWIFT_SEC = 600, AUX_SWIFT_MULT = 3, AUX_EMPOWER = 1.25;
  var ALCH_RECENT_MAX = 8;

  // ---------------------------------------------------------- achievements
  /* Each achievement tracks one lifetime stat (never reset by breakthrough) and grants a permanent reward:
     qi / stones: additive % bonus, bag: Spatial Ring slots, offlineH: offline cap (hours, max wins),
     perk: unlocks an automation / convenience perk (see PERKS). */
  var PERKS = [
    { id: "buyX10", name: "Ten-Fold Purchase", desc: "Buy ×10 button on every technique & art card.", toggle: false },
    { id: "buyMax", name: "Boundless Purchase", desc: "Buy Max button on every technique & art card.", toggle: false },
    { id: "autoSell", name: "Discerning Eye", desc: "Drops that are not an upgrade are sold on the spot.", toggle: true, def: true },
    { id: "autoEquip", name: "Instinctive Arms", desc: "Drops that beat your equipped piece are equipped at once.", toggle: true, def: true },
    { id: "autoBuyQi", name: "Self-Turning Scriptures", desc: "Buys the cheapest affordable qi technique (up to 5 every ½s); pauses to save when a breakthrough is under 1 min away.", toggle: true, def: true },
    { id: "autoBuyStone", name: "Tireless Tempering", desc: "Buys the cheapest affordable Body & Sword Art (up to 5 every ½s).", toggle: true, def: true },
    { id: "autoBreak", name: "Heaven's Will", desc: "Breaks through automatically the moment every requirement (qi, pill, stage, trials) is met.", toggle: true, def: false },
    { id: "autoAlch", name: "Furnace Spirit", desc: "Starts refining your next breakthrough pill as soon as its materials are in the pouch and every other requirement is met (qi for the breakthrough plus the refining).", toggle: true, def: true },
    { id: "autoExplore", name: "Wayfinder's Compass", desc: "Secret Realm runs explore on their own: routes, rooms and encounters take a cautious default every 1.5 s (battle skills still follow your auto toggles).", toggle: true, def: false },
    // Tribulation-tab automation (Tribulation achievements tBuy10 … tAutoDom; the rules live in tribAutoBuy near the end of this file)
    { id: "tribBuyX10", name: "Tenfold Thunder", desc: "Buy ×10 button on every Paths of Growth node and learned skill scroll.", toggle: false, trib: true },
    { id: "tribBuyMax", name: "Boundless Tribulation", desc: "Buy Max button on every Paths of Growth node and learned skill scroll, and on each Dao Domain (buys its next nodes while Merit lasts).", toggle: false, trib: true },
    { id: "autoTribTree", name: "Self-Tempering Paths", desc: "Levels the cheapest Paths of Growth node you already own (level 1+), up to 5 per second. Never learns a new node; Thunder-Forged Bones and Unshakable Mind stop at their 90% cap.", toggle: true, def: true, trib: true },
    { id: "autoTribSkill", name: "Self-Honing Scrolls", desc: "Upgrades the cheapest skill scroll you have learned, up to 5 per second. Never learns a new scroll and never changes what is equipped.", toggle: true, def: true, trib: true },
    { id: "autoQiCond", name: "Breathing Dao Core", desc: "Every 5 s, condenses only the qi above your reserve: the next breakthrough's qi (plus its pill's refining qi) and, while technique auto-buy is on, 10× your cheapest technique. Never touches the qi a breakthrough needs.", toggle: true, def: false, trib: true },
    { id: "autoAscNode", name: "Self-Opening Meridians", desc: "Opens the cheapest open-able acupoint (fewest Dao Marks, then meridian order) between trials. Keystones only when they have no mutually exclusive rival; rival keystones stay your choice. Keeps 5 Dao Marks in reserve (a paid physique switch).", toggle: true, def: true, trib: true },
    { id: "autoEngrave", name: "Engraver's Hand", desc: "Between trials, fills empty engraving sockets of awakened artifacts (equipped one first) with your strongest loose engraving. Never swaps, unsockets or dissolves.", toggle: true, def: true, trib: true },
    { id: "autoAwaken", name: "Waking Relics", desc: "Awakens eligible artifacts with Dao Marks between trials: equipped artifact first, then the most refined. Acupoints are bought first when both are on; keeps 5 Dao Marks in reserve.", toggle: true, def: true, trib: true },
    { id: "autoDomain", name: "Domains Unfold", desc: "Buys the next node of your active Dao Domain (then your second path), cheapest first, up to 5 per second. Never picks, switches or respecs a path; does nothing until you choose one.", toggle: true, def: true, trib: true }
  ];
  var ACH_CATEGORIES = [
    { id: "cultivation", name: "Cultivation", glyph: "氣" },
    { id: "combat", name: "Combat", glyph: "武" },
    { id: "realms", name: "Realms", glyph: "境" },
    { id: "treasures", name: "Treasures", glyph: "寶" },
    { id: "alchemy", name: "Alchemy", glyph: "丹" },
    { id: "tribulation", name: "Tribulation", glyph: "劫" },
    { id: "heavens", name: "Nine Heavens 九天", glyph: "九" }, // v7
    { id: "secret", name: "Secret Realms 秘境", glyph: "秘" }, // v8
    { id: "jianghu", name: "Jianghu 江湖", glyph: "江" }, // v9.3
    { id: "endless", name: "Endless 無盡", glyph: "無" } // infinitely tiered achievements (ENDLESS below)
  ];
  function stoneArtLevels(state) { var n = 0; STONE_UPGRADES.forEach(function (u) { n += state.stoneUpgrades[u.id] || 0; }); return n; }
  var STAT_FNS = {
    clicks: function (s) { return s.stats.clicks; },
    totalQi: function (s) { return s.totalQi; },
    qiBought: function (s) { return s.stats.qiBought; },
    kills: function (s) { return s.combat.kills; },
    maxStage: function (s) { return s.combat.maxStage; },
    bosses: function (s) { return s.stats.bosses; },
    realm: function (s) { return s.realm; },
    itemsFound: function (s) { return s.stats.itemsFound; },
    bestRarity: function (s) { return s.stats.bestRarity; },
    itemsSold: function (s) { return s.stats.itemsSold; },
    stonesEarned: function (s) { return s.stats.stonesEarned; },
    // alchemy (v5, state.alch, lifetime)
    pillsRefined: function (s) { return s.alch.stats.pillsRefined; },
    matsFound: function (s) { return s.alch.stats.matsFound; },
    soulKinds: function (s) { var n = 0; SOUL_IDS.forEach(function (id) { if (s.alch.stats.seen[id]) n++; }); return n; },
    tribMatKinds: function (s) { var n = 0; TRIB_MAT_IDS.forEach(function (id) { if (s.alch.stats.seen[id]) n++; }); return n; },
    auxKinds: function (s) { return Object.keys(s.alch.stats.aux).filter(function (k) { return s.alch.stats.aux[k]; }).length; },
    // Heavenly Tribulation (state.trib, lifetime)
    tribLadder: function (s) { return s.trib.ladder; },
    tribClears: function (s) { return s.trib.stats.clears; }, // every trial won (first clears + repeats)
    tribTiers: function (s) { return Math.floor(s.trib.ladder / 8); }, // tiers complete (ladder 120 = Tier XV complete = 15)
    stagesCleared: function (s) { return Math.max(0, s.combat.maxStage - 1); }, // best stage is the next uncleared one
    tribFlawless: function (s) { return s.trib.stats.flawless; },
    tribSwift: function (s) { return s.trib.stats.swift; },
    tribSurges: function (s) { return s.trib.stats.surges; },
    tribHarmony: function (s) { return Object.keys(s.trib.stats.harmonized).length; },
    tribEssence: function (s) { return s.trib.stats.essenceEarned; },
    tribArtifacts: function (s) { return artifactsOwned(s); },
    // Immortal Ascension & tribulation feats (v4)
    tribBestStreak: function (s) { return s.trib.stats.bestStreak; },
    tribLowHp: function (s) { return s.trib.stats.lowHp; },
    tribMirrorNoGuard: function (s) { return s.trib.stats.mirrorNoGuard; },
    tribManualArbiter: function (s) { return s.trib.stats.manualArbiter; },
    ascMaxHeat: function (s) { return s.trib.asc ? s.trib.asc.stats.maxHeat : 0; },
    ascPhysAll: function (s) { var a = s.trib.asc, n = 0; if (a) PHYSIQUES.forEach(function (p) { if (a.stats.physWins[p.id] > 0) n++; }); return n; },
    ascKeystones: function (s) { return keystonesOwned(s); },
    ascMeridians: function (s) { return meridiansOpened(s); },
    ascAwakened: function (s) { return awakenedCount(s); },
    // Nine Heavens (v7, state.nh, lifetime)
    nhHeavens: function (s) { return s.nh ? Math.floor(s.nh.best / NH_FLOORS) : 0; },
    nhDp: function (s) { return s.nh ? s.nh.dpBest : 0; },
    nhCapstones: function (s) { return s.nh ? capstonesOwned(s) : 0; },
    nhDual: function (s) { return s.nh && s.nh.stats.dualUsed ? 1 : 0; },
    nhRaids: function (s) { return s.nh ? s.nh.stats.raidClears : 0; },
    nhRaidKinds: function (s) { return s.nh && s.nh.r2 ? Object.keys(s.nh.r2.stats.kinds).length : 0; },
    raidRulesBest: function (s) { return s.nh && s.nh.r2 ? s.nh.r2.stats.rulesBest : 0; },
    raidPerfect: function (s) { return s.nh && s.nh.r2 ? s.nh.r2.stats.perfect : 0; },
    raidStaggers: function (s) { return s.nh && s.nh.r2 ? s.nh.r2.stats.staggers : 0; },
    raidReactKinds: function (s) { return s.nh && s.nh.r2 ? Object.keys(s.nh.r2.stats.reacts).length : 0; },
    raidBands: function (s) { return s.nh && s.nh.r2 ? Object.keys(s.nh.r2.stats.bands).length : 0; },
    raidEdictBest: function (s) { return s.nh && s.nh.r2 ? s.nh.r2.stats.edictBest : 0; },
    raidMandate: function (s) { return s.nh && s.nh.r2 ? Math.floor(raidMandate(s)) : 0; },
    nhRelics: function (s) { return s.nh ? s.nh.stats.relicsFound : 0; },
    // Secret Realms (v8, state.sr, lifetime)
    srClears: function (s) { return s.sr ? s.sr.stats.clears : 0; },
    srRealms: function (s) { var n = 0; if (s.sr) SR_REALMS.forEach(function (R) { if (s.sr.best[R.id] > 0) n++; }); return n; },
    srDeep: function (s) { return s.sr ? s.sr.stats.deep : 0; },
    srNoRest: function (s) { return s.sr ? s.sr.stats.noRest : 0; },
    srElites: function (s) { return s.sr ? s.sr.stats.elites : 0; },
    srSet: function (s) { return s.sr ? Math.max(s.sr.stats.setMax | 0, setMaxCount(s)) : 0; },
    srInsight: function (s) { return s.sr ? insightTotal(s) : 0; },
    srMastery: function (s) { var m = 0; if (s.sr) SR_REALMS.forEach(function (R) { m = Math.max(m, srMasteryRank(s, R.id)); }); return m; },
    // Jianghu (v9.3, state.jh, lifetime)
    jhOn: function (s) { return s.jh && s.jh.unlocked ? 1 : 0; },
    jhAllies: function (s) { return s.jh ? s.jh.stats.recruited : 0; },
    jhBounties: function (s) { return s.jh ? s.jh.stats.bounties : 0; },
    jhBond: function (s) { return s.jh ? s.jh.stats.maxBond : 0; },
    jhAllyRealm: function (s) { return s.jh ? s.jh.stats.maxRealm : 0; },
    jhSect: function (s) { return s.jh && (s.jh.member || s.jh.stats.lotusJoined) ? 1 : 0; },
    jhRank: function (s) { return s.jh ? s.jh.stats.bestRank : 0; },
    jhRegions: function (s) { return s.jh ? s.jh.visited.length : 0; },
    jhArena: function (s) { return s.jh ? s.jh.stats.arena : 0; },
    jhLotus: function (s) { return s.jh ? s.jh.stats.lotusJoined : 0; }
  };
  function A(id, cat, name, desc, stat, target, reward) { return { id: id, cat: cat, name: name, desc: desc, stat: stat, target: target, reward: reward }; }
  var ACHIEVEMENTS = [
    // Cultivation
    A("med100", "cultivation", "Opening the Meridians", "Meditate 100 times.", "clicks", 100, { qi: 0.05 }),
    A("qi10k", "cultivation", "Gathering Mist", "Gather 10K qi over your whole journey.", "totalQi", 1e4, { qi: 0.05 }),
    A("tech50", "cultivation", "Diligent Disciple", "Master 50 qi techniques (lifetime purchases).", "qiBought", 50, { qi: 0.05 }),
    A("med1k", "cultivation", "Iron-Will Discipline", "Meditate 1,000 times.", "clicks", 1000, { perk: "buyX10" }),
    A("qi1m", "cultivation", "Flowing River of Qi", "Gather 1M qi over your whole journey.", "totalQi", 1e6, { perk: "buyMax" }),
    A("tech500", "cultivation", "Hall of Ten Thousand Scrolls", "Master 500 qi techniques (lifetime purchases).", "qiBought", 500, { perk: "autoBuyQi" }),
    A("qi1b", "cultivation", "Boundless Qi Sea", "Gather 1B qi over your whole journey.", "totalQi", 1e9, { qi: 0.10 }),
    // Combat
    A("k5", "combat", "First Blood on the Blade", "Slay 5 foes.", "kills", 5, { stones: 0.05 }),
    A("b1", "combat", "Chief Slayer", "Slay your first boss.", "bosses", 1, { stones: 0.05 }),
    A("st15", "combat", "Mountain Gate Trial", "Reach stage 15.", "maxStage", 15, { bag: 4 }),
    A("b3", "combat", "Scourge of Tyrants", "Slay 3 bosses.", "bosses", 3, { perk: "autoEquip" }),
    A("k100", "combat", "Hundred-Foe Sword", "Slay 100 foes.", "kills", 100, { stones: 0.05 }),
    A("st50", "combat", "Cloud-Piercing Peak", "Reach stage 50.", "maxStage", 50, { bag: 4 }),
    A("st200", "combat", "Ladder to Heaven", "Reach stage 200.", "maxStage", 200, { bag: 4 }),
    A("b25", "combat", "Demon-Subduing Blade", "Slay 25 bosses.", "bosses", 25, { bag: 8 }),
    A("k1000", "combat", "Thousand-Corpse Mountain", "Slay 1,000 foes.", "kills", 1000, { stones: 0.10 }),
    A("b100", "combat", "Bane of Immortals", "Slay 100 bosses.", "bosses", 100, { stones: 0.15 }),
    // Realms
    A("r1", "realms", "Qi Condensed", "Reach Qi Condensation.", "realm", 1, { perk: "autoSell" }),
    A("r2", "realms", "Foundation Laid", "Reach Foundation Establishment.", "realm", 2, { offlineH: 12 }),
    A("r3", "realms", "Golden Core", "Reach Core Formation.", "realm", 3, { perk: "autoBuyStone" }),
    A("r4", "realms", "Birth of the Nascent Soul", "Reach Nascent Soul.", "realm", 4, { perk: "autoBreak" }),
    A("r5", "realms", "Severing Mortal Ties", "Reach Spirit Severing.", "realm", 5, { offlineH: 24 }),
    A("r6", "realms", "Ascended Immortal", "Reach Immortal Ascension.", "realm", 6, { qi: 0.25, stones: 0.25 }),
    A("r7", "realms", "Seeker of the Dao", "Reach Dao Seeking.", "realm", 7, { qi: 0.25, essence: 0.15 }),
    A("r8", "realms", "True Immortal", "Reach True Immortal.", "realm", 8, { qi: 0.30, stones: 0.30, essence: 0.20 }),
    A("r9", "realms", "Ancestor of Ten Thousand Daos", "Reach Dao Ancestor.", "realm", 9, { qi: 0.50, stones: 0.50, essence: 0.50 }),
    A("r10", "realms", "Sovereign of the Heavens", "Reach Heavenly Sovereign.", "realm", 10, { qi: 0.50, stones: 0.50, essence: 0.50, merit: 0.20 }),
    A("r11", "realms", "Origin of the Dao", "Reach Dao Origin, the peak of cultivation.", "realm", 11, { qi: 1.0, stones: 1.0, essence: 1.0, might: 0.15 }),
    // Treasures
    A("i1", "treasures", "Fortuitous Encounter", "Find your first treasure.", "itemsFound", 1, { stones: 0.05 }),
    A("sold25", "treasures", "Jianghu Peddler", "Sell or salvage 25 treasures.", "itemsSold", 25, { stones: 0.05 }),
    A("i50", "treasures", "Treasure Hunter", "Find 50 treasures.", "itemsFound", 50, { qi: 0.05 }),
    A("epic", "treasures", "Heaven-Sent Relic", "Find a Heaven-grade (or better) treasure.", "bestRarity", 3, { qi: 0.05 }),
    A("stones1m", "treasures", "Spirit-Stone Magnate", "Earn 1M spirit stones in total.", "stonesEarned", 1e6, { stones: 0.05 }),
    A("leg", "treasures", "Immortal's Legacy", "Find an Immortal-grade treasure.", "bestRarity", 4, { qi: 0.10, stones: 0.10 }),
    A("i1000", "treasures", "Dragon's Hoard", "Find 1,000 treasures.", "itemsFound", 1000, { bag: 8 }),
    // Alchemy (v5)
    A("pill1", "alchemy", "First Fire of the Furnace", "Refine your first pill.", "pillsRefined", 1, { qi: 0.05 }),
    A("mat100", "alchemy", "Herb Gatherer", "Collect 100 materials.", "matsFound", 100, { stones: 0.05 }),
    A("pill5", "alchemy", "Furnace Keeper", "Refine 5 pills.", "pillsRefined", 5, { perk: "autoAlch" }),
    A("aux3", "alchemy", "Master of Auxiliary Pills", "Refine each of the 3 auxiliary pills.", "auxKinds", 3, { qi: 0.10, stones: 0.10 }),
    A("mat1k", "alchemy", "Bottomless Pouch", "Collect 1,000 materials.", "matsFound", 1000, { qi: 0.10 }),
    A("souls", "alchemy", "Keeper of Souls", "Collect every boss core and soul (9 kinds).", "soulKinds", 9, { qi: 0.10, stones: 0.10 }),
    A("tmat1", "alchemy", "Thunder in a Gourd", "Obtain your first tribulation material.", "tribMatKinds", 1, { essence: 0.10 }),
    A("mat10k", "alchemy", "Ten Thousand Herbs", "Collect 10,000 materials.", "matsFound", 1e4, { stones: 0.15 }),
    A("tmatAll", "alchemy", "Relics of Every Heaven", "Obtain all 5 tribulation materials.", "tribMatKinds", 5, { essence: 0.25, qi: 0.15 }),
    // Tribulation (endgame; rewards: essence %, skill slots, artifact power %, offline essence trickle, qi / stones %)
    A("t1", "tribulation", "Thunder Heeded", "Clear the Nine Heavens Thunder Cloud.", "tribLadder", 1, { essence: 0.10 }),
    A("t4", "tribulation", "Halfway Through the Storm", "Clear 4 tribulation bosses.", "tribLadder", 4, { skillSlot: 1 }),
    A("t8", "tribulation", "Tribulation Transcended", "Clear all 8 Tier I tribulations (opens Tier II).", "tribLadder", 8, { qi: 0.15, stones: 0.15 }),
    A("t16", "tribulation", "Thrice-Struck Immortal", "Reach Tribulation Tier III (clear 16 ladder bosses).", "tribLadder", 16, { skillSlot: 1 }),
    A("t32", "tribulation", "Fifth Heaven's Verdict", "Reach Tribulation Tier V (clear 32 ladder bosses).", "tribLadder", 32, { essence: 0.25, qi: 0.25, stones: 0.25 }),
    A("tFlaw", "tribulation", "Untouched by Heaven", "Clear a tribulation without losing any HP (reflect included).", "tribFlawless", 1, { essence: 0.10 }),
    A("tHarm", "tribulation", "Five Elements Harmonized", "Shatter a shield with its overcoming element for all 5 elements.", "tribHarmony", 5, { artifactPower: 0.25 }),
    A("tSurge", "tribulation", "Lightning Rod", "Survive 50 lightning surges.", "tribSurges", 50, { trickle: 0.05 }),
    A("tSwift", "tribulation", "Lightning-Swift Verdict", "Clear a tribulation with more than half the time left.", "tribSwift", 1, { stones: 0.10 }),
    A("tEss1k", "tribulation", "Essence Gatherer", "Earn 1,000 Tribulation Essence in total.", "tribEssence", 1000, { essence: 0.10 }),
    A("tEss100k", "tribulation", "Sea of Tribulation", "Earn 100K Tribulation Essence in total.", "tribEssence", 1e5, { qi: 0.15 }),
    A("tArt1", "tribulation", "Heaven-Forged Relic", "Obtain your first tribulation artifact.", "tribArtifacts", 1, { artifactPower: 0.10 }),
    A("tArt8", "tribulation", "Eight Treasures of Tribulation", "Obtain all 8 tribulation artifacts.", "tribArtifacts", 8, { artifactPower: 0.50 }),
    /* Immortal Ascension era (v4). Rewards that can be earned before Tier XV complete (essence totals, flawless,
       surges, streak, low-HP wins) only grant Dao Marks / Ascension perks, so pre-Tier-XV balance is untouched. */
    A("tXV", "tribulation", "Fifteenth Heaven Breached", "Complete Tribulation Tier XV (120 trials) — opens Immortal Ascension.", "tribLadder", 120, { marks: 10, skillSlot: 1 }),
    A("tXX", "tribulation", "Gate of the Twentieth Heaven", "Complete Tribulation Tier XX (160 trials).", "tribLadder", 160, { marks: 15, decreeSlot: 1 }),
    A("tXXX", "tribulation", "Thirty Heavens Sundered", "Complete Tribulation Tier XXX (240 trials).", "tribLadder", 240, { marks: 20, essence: 0.25, qi: 0.25, stones: 0.25 }),
    A("tL", "tribulation", "Beyond the Fiftieth Heaven", "Complete Tribulation Tier L (400 trials).", "tribLadder", 400, { marks: 40, essence: 0.50, qi: 0.50, stones: 0.50 }),
    A("tHeat6", "tribulation", "Defying the Decree", "Win a Tier XV+ trial at Decree heat 6 or more.", "ascMaxHeat", 6, { marks: 5, respecDisc: 0.5 }),
    A("tHeat12", "tribulation", "Heaven's Wrath Endured", "Win a Tier XV+ trial at Decree heat 12 or more.", "ascMaxHeat", 12, { marks: 10, decreeSlot: 1, essence: 0.15 }),
    A("tPhys5", "tribulation", "Five Bodies, One Dao", "Win a trial with each of the 5 Divine Physiques.", "ascPhysAll", 5, { marks: 15, artifactPower: 0.25 }),
    A("tKey1", "tribulation", "The First Keystone", "Open your first meridian keystone.", "ascKeystones", 1, { marks: 3 }),
    A("tMer12", "tribulation", "Twelve Meridians Flowing", "Open the first acupoint of all 12 meridians.", "ascMeridians", 12, { marks: 10, qi: 0.10, stones: 0.10 }),
    A("tAwk1", "tribulation", "The Relic Opens Its Eyes", "Awaken your first artifact.", "ascAwakened", 1, { marks: 5, artifactPower: 0.10 }),
    A("tAwk8", "tribulation", "Eight Relics Awakened", "Awaken all 8 tribulation artifacts.", "ascAwakened", 8, { artifactPower: 0.25, qi: 0.30, stones: 0.30 }),
    A("tSurge500", "tribulation", "Storm Walker", "Survive 500 lightning surges.", "tribSurges", 500, { marks: 5 }),
    A("tSurge5k", "tribulation", "Heart of the Storm", "Survive 5,000 lightning surges.", "tribSurges", 5000, { marks: 10, respecDisc: 0.25 }),
    A("tMirror", "tribulation", "An Unguarded Heart", "Defeat the Mirror Heart Demon Lord (Tier XV+) with no defensive technique (Heavenly Guard or any Defense skill) in your Tribulation loadout.", "tribMirrorNoGuard", 1, { marks: 8 }),
    A("tManual", "tribulation", "The Arbiter, By Hand", "Defeat the Heavenly Dao Arbiter (Tier XV+) without a single auto-cast skill.", "tribManualArbiter", 1, { marks: 10 }),
    A("tLowHp", "tribulation", "A Hair's Breadth", "Win a tribulation with less than 5% HP left.", "tribLowHp", 1, { marks: 5 }),
    A("tEss1M", "tribulation", "River of Essence", "Earn 1M Tribulation Essence in total.", "tribEssence", 1e6, { marks: 3 }),
    A("tEss1B", "tribulation", "Ocean of Essence", "Earn 1B Tribulation Essence in total.", "tribEssence", 1e9, { marks: 8 }),
    A("tEss1T", "tribulation", "Sea Beyond the Heavens", "Earn 1T Tribulation Essence in total.", "tribEssence", 1e12, { marks: 15, decreeSlot: 1 }),
    A("tFlaw10k", "tribulation", "Ten Thousand Untouched", "Clear 10,000 tribulations without losing any HP.", "tribFlawless", 10000, { marks: 10 }),
    A("tStreak50", "tribulation", "Unbroken Fifty", "Win 50 tribulations in a row.", "tribBestStreak", 50, { marks: 8, respecDisc: 0.25 }),
    /* Tribulation automation ladder (all on trials passed, so they arrive in this order). Recognised at load too
       (recogniseTribAuto) so an existing save sees what it has already earned without waiting for a tick. */
    A("tBuy10", "tribulation", "Ten Strikes of Thunder", "Complete Tribulation Tier III (24 trials).", "tribLadder", 24, { perk: "tribBuyX10" }),
    A("tBuyMax", "tribulation", "The Storm Without Measure", "Complete Tribulation Tier VIII (64 trials).", "tribLadder", 64, { perk: "tribBuyMax" }),
    A("tAutoTree", "tribulation", "Paths That Walk Themselves", "Complete Tribulation Tier XX (160 trials).", "tribLadder", 160, { perk: "autoTribTree" }),
    A("tAutoSkill", "tribulation", "Scrolls That Turn Themselves", "Complete Tribulation Tier XXV (200 trials).", "tribLadder", 200, { perk: "autoTribSkill" }),
    A("tAutoCond", "tribulation", "The Dao Core Breathes", "Complete Tribulation Tier XXXIII (264 trials).", "tribLadder", 264, { perk: "autoQiCond" }),
    A("tAutoMer", "tribulation", "Meridians Open Unbidden", "Complete Tribulation Tier XXXV (280 trials).", "tribLadder", 280, { perk: "autoAscNode" }),
    A("tAutoEng", "tribulation", "The Engraver's Hand", "Complete Tribulation Tier XL (320 trials).", "tribLadder", 320, { perk: "autoEngrave" }),
    A("tAutoAwk", "tribulation", "Relics Wake Unbidden", "Complete Tribulation Tier XLV (360 trials).", "tribLadder", 360, { perk: "autoAwaken" }),
    A("tAutoDom", "tribulation", "Domains Unfold Themselves", "Complete Tribulation Tier LV (440 trials).", "tribLadder", 440, { perk: "autoDomain" }),
    // Nine Heavens (v7). Rewards only act inside the Nine Heavens (merit %, Comprehension, might = log10 power, raid damage %)
    A("nh1", "heavens", "The First Heaven Breached", "Defeat the Heaven Lord of the Azure Cloud Heaven.", "nhHeavens", 1, { merit: 0.10 }),
    A("nh3", "heavens", "Three Heavens Trodden", "Conquer 3 Heavens of the Ascent.", "nhHeavens", 3, { comp: 20 }),
    A("nh9", "heavens", "Nine Heavens Ascended", "Conquer all 9 Heavens of the Ascent.", "nhHeavens", 9, { might: 0.10 }),
    A("nhDp", "heavens", "Hundredfold Dao", "Reach 100 Dao Power.", "nhDp", 100, { merit: 0.15 }),
    A("nhCap", "heavens", "Master of a Domain", "Buy a Dao Domain capstone.", "nhCapstones", 1, { comp: 30 }),
    A("nhDual", "heavens", "Two Paths, One Dao", "Walk a second Domain path at once.", "nhDual", 1, { merit: 0.15 }),
    A("nhRaid", "heavens", "Court Challenger", "Win a Heavenly Court Raid.", "nhRaids", 1, { raid: 0.10 }),
    A("nhRaid4", "heavens", "Every Court Bows", "Defeat all 6 Heavenly Court bosses.", "nhRaidKinds", 6, { might: 0.10 }),
    // Court Raids v2 (v9.4): Tactician tiers open loadout / rule / preset slots; bands open slots in the raid itself
    A("rTact1", "heavens", "Court Tactician I", "Win a Court Raid with 5 different Battle Scroll rules firing.", "raidRulesBest", 5, { raid: 0.05 }),
    A("rTact2", "heavens", "Court Tactician II", "Win a Court Raid with 8 different Battle Scroll rules firing.", "raidRulesBest", 8, { raid: 0.05 }),
    A("rTact3", "heavens", "Court Tactician III", "Win a Court Raid with 12 different Battle Scroll rules firing.", "raidRulesBest", 12, { raid: 0.10 }),
    A("rPerfect", "heavens", "Perfect Interrupt", "Land 50 interrupts in the last second of a cast (winning raids).", "raidPerfect", 50, { raid: 0.05 }),
    A("rStagger", "heavens", "Breaker of Courts", "Stagger raid bosses 100 times (winning raids).", "raidStaggers", 100, { raid: 0.05 }),
    A("rReact", "heavens", "Five-Phase Adept", "Trigger all 10 element reactions.", "raidReactKinds", 10, { raid: 0.10 }),
    A("rBand1", "heavens", "Audience Granted", "Clear an Audience-band raid (any level).", "raidBands", 1, { merit: 0.05 }),
    A("rBand2", "heavens", "Before the Tribunal", "Clear a Tribunal-band raid (level 10+).", "raidBands", 2, { merit: 0.10 }),
    A("rBand3", "heavens", "Imperial Summons", "Clear an Imperial-band raid (level 30+).", "raidBands", 3, { merit: 0.10, raid: 0.05 }),
    A("rBand4", "heavens", "Celestial Verdict", "Clear a Celestial-band raid (level 60+).", "raidBands", 4, { merit: 0.15, raid: 0.05 }),
    A("rBand5", "heavens", "Primordial Court", "Clear a Primordial-band raid (level 100+).", "raidBands", 5, { merit: 0.20, raid: 0.10 }),
    A("rEdict4", "heavens", "Edict Breaker", "Win a Court Raid under 4 or more edicts.", "raidEdictBest", 4, { raid: 0.10 }),
    A("nhRelic", "heavens", "A Relic of the Court", "Obtain a Celestial Relic.", "nhRelics", 1, { merit: 0.05 }),
    // Secret Realms (v8). srLoot = % Secret Realm spoils; keyMax = realm key capacity; keyRegen = % key regeneration speed
    A("sr1", "secret", "Into the Hidden World", "Clear your first Secret Realm.", "srClears", 1, { qi: 0.10 }),
    A("srAll", "secret", "Five Worlds Walked", "Clear all 5 Secret Realms.", "srRealms", 5, { qi: 0.25, stones: 0.25, keyMax: 1 }),
    A("srDeep", "secret", "Breathing the Miasma", "Clear a Secret Realm with miasma at 75 or more.", "srDeep", 1, { srLoot: 0.10 }),
    A("srNoRest", "secret", "No Rest for the Seeker", "Clear a Secret Realm without resting at a shrine.", "srNoRest", 1, { srLoot: 0.10 }),
    A("srElite25", "secret", "Elite Hunter", "Defeat 25 Secret Realm elites.", "srElites", 25, { stones: 0.10 }),
    A("sr25", "secret", "Wayfinder", "Clear 25 Secret Realms.", "srClears", 25, { perk: "autoExplore" }),
    A("srPrim", "secret", "Primordial Treasure", "Find a Primordial-grade (or better) treasure.", "bestRarity", 5, { qi: 0.10, stones: 0.10 }),
    A("srDao", "secret", "Treasure of the Great Dao", "Find a Dao-grade treasure.", "bestRarity", 7, { keyMax: 1, srLoot: 0.15 }),
    A("srSet", "secret", "Full Regalia", "Wear all 3 pieces of a Secret Realm set.", "srSet", 3, { srLoot: 0.10 }),
    A("srIns30", "secret", "Pavilion of Insight", "Reach 30 insight levels in the Scroll Pavilion.", "srInsight", 30, { qi: 0.15, stones: 0.15 }),
    A("srMas5", "secret", "Master of a Hidden World", "Reach mastery rank 5 in any Secret Realm.", "srMastery", 5, { keyRegen: 0.25 }),
    // Jianghu (v9.3)
    A("jh1", "jianghu", "Down the Mountain", "Enter the Jianghu (reach Core Formation).", "jhOn", 1, { qi: 0.05, stones: 0.05 }),
    A("jhAlly1", "jianghu", "A Friend on the Road", "Recruit your first ally.", "jhAllies", 1, { qi: 0.05 }),
    A("jhAlly6", "jianghu", "A Band of Heroes", "Recruit 6 allies.", "jhAllies", 6, { qi: 0.10, stones: 0.10 }),
    A("jhAlly15", "jianghu", "Heroes of the Rivers and Lakes", "Recruit 15 allies.", "jhAllies", 15, { essence: 0.15, merit: 0.10 }),
    A("jhBounty25", "jianghu", "Bounty Hunter", "Complete 25 bounties or missions.", "jhBounties", 25, { stones: 0.15 }),
    A("jhBond10", "jianghu", "Sworn Siblings", "Raise an ally to bond 10.", "jhBond", 10, { qi: 0.15 }),
    A("jhRealm7", "jianghu", "The Student Surpasses", "Raise an ally to Dao Seeking.", "jhAllyRealm", 7, { qi: 0.10, stones: 0.10 }),
    A("jhSect", "jianghu", "Robes of a Sect", "Join a sect.", "jhSect", 1, { essence: 0.10 }),
    A("jhExalt", "jianghu", "Friend of the Jianghu", "Reach Exalted with any faction.", "jhRank", 5, { qi: 0.25, stones: 0.25 }),
    A("jhWander", "jianghu", "Wanderer", "Visit every region of the Jianghu.", "jhRegions", 6, { srLoot: 0.10 }),
    A("jhArena10", "jianghu", "Champion of the Capital", "Reach arena rank 10.", "jhArena", 10, { merit: 0.10 }),
    A("jhLotus", "jianghu", "The Crooked Path", "Join the Blood Lotus Cult.", "jhLotus", 1, { stones: 0.10 })
  ];
  var BASE_OFFLINE_HOURS = OFFLINE_CAP_SEC / 3600;

  /* Endless achievements (v6): one card each, ranked by an unbounded milestone ladder (ENDLESS_LADDERS).
     Every rank reached adds `reward` once more (additive, like every other achievement bonus). Ranks are stored in
     state.endless (id -> rank) so a rank-up can be announced; the stat is lifetime and never decreases, and stored
     ranks are re-derived from the stats on every load (raised and announced, or clamped down), so retuning a ladder
     needs no save migration. tribPower: +% tribulation ATK & HP. Inputs are clamped at NUM_CAP, so every rank,
     threshold and bonus stays finite. */
  var ENDLESS = [
    { id: "eStage", cat: "endless", name: "Ten Thousand Li Road", glyph: "路", stat: "stagesCleared", unit: "stages cleared", ladder: "d15",
      desc: "Clear stages: ranks at 1, 10, 50, 100, 500, 1K, 5K … without end.", reward: { qi: 0.03, stones: 0.03 } },
    { id: "eTrials", cat: "endless", name: "Endless Thunder", glyph: "霆", stat: "tribClears", unit: "trials won", ladder: "d125",
      desc: "Win Tribulation Trials (repeat clears count): ranks at 1, 5, 10, 25, 50, 100, 250, 500 … without end.", reward: { essence: 0.03 } },
    { id: "eTiers", cat: "endless", name: "Heavens Beyond Heavens", glyph: "天", stat: "tribTiers", unit: "tiers complete", ladder: "t5",
      desc: "Complete Tribulation Tiers (8 trials each): ranks at 1, 2, 3, 5, 8, 10, then every 5 tiers without end.", reward: { essence: 0.05, tribPower: 0.02 } },
    // v7 Nine Heavens
    { id: "eHeavens", cat: "endless", name: "Ninefold Ascent", glyph: "昇", stat: "nhHeavens", unit: "Heavens conquered", ladder: "t5",
      desc: "Conquer Heavens of the Nine Heavens Ascent: ranks at 1, 2, 3, 5, 8, 10, then every 5 Heavens without end.", reward: { merit: 0.04, might: 0.01 } },
    { id: "eRaids", cat: "endless", name: "Court of Ten Thousand Raids", glyph: "庭", stat: "nhRaids", unit: "raids won", ladder: "d125",
      desc: "Win Heavenly Court Raids: ranks at 1, 5, 10, 25, 50, 100, 250 … without end.", reward: { merit: 0.03, raid: 0.03 } },
    { id: "eMandate", cat: "endless", name: "Heaven's Mandate", glyph: "命", stat: "raidMandate", unit: "Mandate", ladder: "d125",
      desc: "Raise the Heavenly Mandate (Σ best raid levels + edict heat): ranks at 1, 5, 10, 25, 50, 100, 250 … without end.", reward: { merit: 0.02, raid: 0.02 } },
    // v8 Secret Realms
    { id: "eSecret", cat: "endless", name: "Ten Thousand Hidden Worlds", glyph: "秘", stat: "srClears", unit: "realms cleared", ladder: "d125",
      desc: "Clear Secret Realms (any realm, any tier): ranks at 1, 5, 10, 25, 50, 100, 250 … without end.", reward: { qi: 0.03, srLoot: 0.02 } },
    // v9.3 Jianghu
    { id: "eBounty", cat: "endless", name: "Ten Thousand Contracts", glyph: "榜", stat: "jhBounties", unit: "bounties done", ladder: "d125",
      desc: "Complete Jianghu bounties and missions: ranks at 1, 5, 10, 25, 50, 100, 250 … without end.", reward: { qi: 0.02, stones: 0.03 } }
  ];
  /* Milestone ladders. m(k) = k-th milestone (0-based); r(v) = number of milestones <= v, closed form (v >= 1, finite).
     d15:  1, 10, 50, 100, 500, 1K, …   m(0) = 1, odd k: 10^((k+1)/2), even k: 5·10^(k/2)
     d125: 1, 5, 10, 25, 50, 100, 250 … m(0) = 1, m(1) = 5, then j = k − 2: {1, 2.5, 5}[j mod 3] · 10^(⌊j/3⌋ + 1)
     t5:   1, 2, 3, 5, 8, 10, 15, 20 …  first six fixed, then 10 + 5·(k − 5) */
  var T5_HEAD = [1, 2, 3, 5, 8, 10], D125_STEP = [1, 2.5, 5];
  var ENDLESS_LADDERS = {
    d15: {
      m: function (k) { return k === 0 ? 1 : k % 2 ? Math.pow(10, (k + 1) / 2) : 5 * Math.pow(10, k / 2); },
      r: function (v) { var e = Math.floor(Math.log10(v)); return e < 1 ? 1 : 2 * e + (v >= 5 * Math.pow(10, e) ? 1 : 0); }
    },
    d125: {
      m: function (k) { if (k === 0) return 1; if (k === 1) return 5; var j = k - 2; return D125_STEP[j % 3] * Math.pow(10, Math.floor(j / 3) + 1); },
      r: function (v) {
        if (v < 5) return 1; if (v < 10) return 2;
        var e = Math.floor(Math.log10(v)), p = Math.pow(10, e);
        return 2 + 3 * (e - 1) + 1 + (v >= 2.5 * p ? 1 : 0) + (v >= 5 * p ? 1 : 0);
      }
    },
    t5: {
      m: function (k) { return k < T5_HEAD.length ? T5_HEAD[k] : 10 + 5 * (k - 5); },
      r: function (v) { if (v >= 10) return 6 + Math.floor((v - 10) / 5); var n = 0; while (n < 5 && T5_HEAD[n] <= v) n++; return n; }
    }
  };
  function ladderOf(l) { return ENDLESS_LADDERS[l] || ENDLESS_LADDERS.d15; }
  /* Milestone k (0-based) of a ladder (default d15). */
  function endlessMilestone(k, ladder) {
    k = Math.max(0, Math.floor(finiteOr(k, 0)));
    return ladderOf(ladder).m(k);
  }
  /* Number of milestones <= v (0 below 1). Closed form, then nudged at most a couple of steps for float error
     (bounded, so it cannot spin where r ± 1 is no longer representable). */
  function endlessRank(v, ladder) {
    v = typeof v === "number" ? (v !== v ? 0 : Math.min(NUM_CAP, v)) : 0;
    if (!(v >= 1)) return 0;
    var L = ladderOf(ladder), r = L.r(v);
    if (r < 9007199254740991) {
      for (var i = 0; i < 3 && r > 0 && L.m(r - 1) > v; i++) r--;
      for (i = 0; i < 3 && L.m(r) <= v; i++) r++;
    }
    return r;
  }
  var ENDLESS_MAX_RANK = endlessRank(NUM_CAP, "d15"); // 600 for the stage ladder (1e300 = milestone index 599)
  ENDLESS.forEach(function (e) { e.maxRank = endlessRank(NUM_CAP, e.ladder); });
  function findEndless(id) { for (var i = 0; i < ENDLESS.length; i++) if (ENDLESS[i].id === id) return ENDLESS[i]; return null; }
  function endlessStoredRank(state, id) {
    var r = state.endless && state.endless[id], e = findEndless(id);
    return e && typeof r === "number" && r > 0 ? Math.min(e.maxRank, Math.floor(r)) : 0;
  }
  /* Live progress: current stat, rank it earns, previous / next threshold and the bar ratio between them. */
  function endlessProgress(state, e) {
    var cur = finiteOr(STAT_FNS[e.stat](state), 0), rank = endlessRank(cur, e.ladder);
    var prev = rank > 0 ? endlessMilestone(rank - 1, e.ladder) : 0, next = endlessMilestone(rank, e.ladder), maxed = rank >= e.maxRank;
    var ratio = maxed || !(next > prev) ? 1 : Math.max(0, Math.min(1, (cur - prev) / (next - prev)));
    return { current: cur, rank: rank, prev: prev, next: next, ratio: ratio, maxed: maxed };
  }
  /* Total reward of an endless achievement at a rank (each key × rank). */
  function endlessReward(e, rank) { var out = {}; Object.keys(e.reward).forEach(function (k) { out[k] = e.reward[k] * rank; }); return out; }
  var ROMAN = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  function romanRank(n) {
    n = Math.max(0, Math.floor(finiteOr(n, 0)));
    if (n === 0) return "—";
    if (n > 3999) return "×" + formatNumber(n); // beyond classical numerals
    var out = "";
    ROMAN.forEach(function (p) { while (n >= p[0]) { out += p[1]; n -= p[0]; } });
    return out;
  }
  /* Raise stored ranks to what the stats earn. Returns one entry per achievement that ranked up ({ endless, from, to }). */
  function syncEndless(state) {
    var fresh = [];
    if (!state.endless) state.endless = {};
    ENDLESS.forEach(function (e) {
      var had = endlessStoredRank(state, e.id), now = endlessProgress(state, e).rank;
      if (now <= had) return;
      state.endless[e.id] = now;
      fresh.push({ id: e.id, cat: e.cat, name: e.name, glyph: e.glyph, reward: endlessReward(e, now), endless: true, from: had, to: now });
    });
    return fresh;
  }

  function findPerk(id) { for (var i = 0; i < PERKS.length; i++) if (PERKS[i].id === id) return PERKS[i]; return null; }
  function achievementProgress(state, ach) {
    var cur = STAT_FNS[ach.stat](state) || 0;
    return { current: cur, target: ach.target, ratio: Math.max(0, Math.min(1, cur / ach.target)), done: cur >= ach.target };
  }
  function isUnlocked(state, id) { return !!(state.achievements && state.achievements[id]) || (id.charAt(0) === "e" && findEndless(id) && endlessStoredRank(state, id) > 0) || false; }
  function rewardText(r) {
    var parts = [];
    if (r.perk) parts.push("Perk: " + findPerk(r.perk).name);
    if (r.bag) parts.push("Spatial Ring +" + r.bag + " slots");
    if (r.offlineH) parts.push("Offline cap " + r.offlineH + "h");
    if (r.qi && r.stones && r.qi === r.stones) parts.push("+" + Math.round(r.qi * 100) + "% qi & stones");
    else {
      if (r.qi) parts.push("+" + Math.round(r.qi * 100) + "% qi");
      if (r.stones) parts.push("+" + Math.round(r.stones * 100) + "% spirit stones");
    }
    if (r.essence) parts.push("+" + Math.round(r.essence * 100) + "% essence");
    if (r.skillSlot) parts.push("+" + r.skillSlot + " skill slot");
    if (r.artifactPower) parts.push("+" + Math.round(r.artifactPower * 100) + "% artifact power");
    if (r.trickle) parts.push("Offline essence trickle");
    if (r.marks) parts.push("+" + r.marks + " Dao Marks");
    if (r.decreeSlot) parts.push("+" + r.decreeSlot + " Decree slot");
    if (r.respecDisc) parts.push("−" + Math.round(r.respecDisc * 100) + "% respec fee");
    if (r.tribPower) parts.push("+" + Math.round(r.tribPower * 100) + "% trib ATK & HP");
    if (r.merit) parts.push("+" + Math.round(r.merit * 100) + "% Heavenly Merit");
    if (r.comp) parts.push("+" + formatNumber(r.comp) + " Comprehension");
    if (r.might) parts.push("+" + Math.round((Math.pow(10, r.might) - 1) * 100) + "% Heavens might");
    if (r.raid) parts.push("+" + Math.round(r.raid * 100) + "% raid damage");
    if (r.srLoot) parts.push("+" + Math.round(r.srLoot * 100) + "% Secret Realm spoils");
    if (r.keyMax) parts.push("+" + r.keyMax + " realm key capacity");
    if (r.keyRegen) parts.push("+" + Math.round(r.keyRegen * 100) + "% key regeneration");
    return parts.join(", ");
  }
  /* Aggregate every unlocked reward. */
  function getAchievementBonuses(state) {
    var b = { qi: 0, stones: 0, bag: 0, offlineH: BASE_OFFLINE_HOURS, perks: {}, unlocked: 0, total: ACHIEVEMENTS.length + ENDLESS.length,
      essence: 0, skillSlot: 0, artifactPower: 0, trickle: 0, marks: 0, decreeSlot: 0, respecDisc: 0, tribPower: 0, merit: 0, comp: 0, might: 0, raid: 0, srLoot: 0, keyMax: 0, keyRegen: 0, endless: {} };
    ACHIEVEMENTS.forEach(function (a) {
      if (!isUnlocked(state, a.id)) return;
      b.unlocked++;
      var r = a.reward;
      if (r.qi) b.qi += r.qi;
      if (r.stones) b.stones += r.stones;
      if (r.bag) b.bag += r.bag;
      if (r.offlineH) b.offlineH = Math.max(b.offlineH, r.offlineH);
      if (r.perk) b.perks[r.perk] = true;
      if (r.essence) b.essence += r.essence;
      if (r.skillSlot) b.skillSlot += r.skillSlot;
      if (r.artifactPower) b.artifactPower += r.artifactPower;
      if (r.trickle) b.trickle += r.trickle;
      if (r.marks) b.marks += r.marks;
      if (r.decreeSlot) b.decreeSlot += r.decreeSlot;
      if (r.respecDisc) b.respecDisc += r.respecDisc;
      if (r.merit) b.merit += r.merit;
      if (r.comp) b.comp += r.comp;
      if (r.might) b.might += r.might;
      if (r.raid) b.raid += r.raid;
      if (r.srLoot) b.srLoot += r.srLoot;
      if (r.keyMax) b.keyMax += r.keyMax;
      if (r.keyRegen) b.keyRegen += r.keyRegen;
    });
    // endless achievements: reward × stored rank (counted as unlocked from rank I)
    ENDLESS.forEach(function (e) {
      var rank = endlessStoredRank(state, e.id), r = e.reward;
      b.endless[e.id] = rank;
      if (!rank) return;
      b.unlocked++;
      if (r.qi) b.qi += r.qi * rank;
      if (r.stones) b.stones += r.stones * rank;
      if (r.essence) b.essence += r.essence * rank;
      if (r.tribPower) b.tribPower += r.tribPower * rank;
      if (r.merit) b.merit += r.merit * rank;
      if (r.might) b.might += r.might * rank;
      if (r.raid) b.raid += r.raid * rank;
      if (r.srLoot) b.srLoot += r.srLoot * rank;
    });
    return b;
  }
  function perkUnlockedBy(perkId) {
    for (var i = 0; i < ACHIEVEMENTS.length; i++) if (ACHIEVEMENTS[i].reward.perk === perkId) return ACHIEVEMENTS[i];
    return null;
  }
  function hasPerk(state, perkId) { var a = perkUnlockedBy(perkId); return !!a && isUnlocked(state, a.id); }
  /* Unlocked AND switched on (toggle-less perks are always on once unlocked). */
  function perkActive(state, perkId) {
    if (!hasPerk(state, perkId)) return false;
    var p = findPerk(perkId);
    if (!p.toggle) return true;
    var t = state.perkToggles && state.perkToggles[perkId];
    return typeof t === "boolean" ? t : !!p.def;
  }
  function setPerkToggle(state, perkId, on) {
    var p = findPerk(perkId);
    if (!p || !p.toggle) return false;
    state.perkToggles[perkId] = !!on;
    return true;
  }
  function getInventoryMax(state) { return INVENTORY_MAX + getAchievementBonuses(state).bag; }
  function getOfflineCapSec(state) { return getAchievementBonuses(state).offlineH * 3600; }
  /* Unlock every achievement whose target is met. Returns the newly unlocked definitions. */
  function checkAchievements(state, now) {
    var fresh = [];
    ACHIEVEMENTS.forEach(function (a) {
      if (isUnlocked(state, a.id)) return;
      if (!achievementProgress(state, a).done) return;
      state.achievements[a.id] = now || Date.now();
      state.achUnseen.push(a.id);
      if (a.reward.perk) {
        var p = findPerk(a.reward.perk);
        if (p.toggle && typeof state.perkToggles[p.id] !== "boolean") state.perkToggles[p.id] = !!p.def;
      }
      addLog(state, "Achievement — " + a.name + "! " + rewardText(a.reward) + ".", "ach");
      fresh.push(a);
    });
    syncEndless(state).forEach(function (x) {
      if (state.achUnseen.indexOf(x.id) < 0) state.achUnseen.push(x.id);
      addLog(state, "Endless achievement — " + x.name + " reaches rank " + romanRank(x.to) + "! Total " + rewardText(x.reward) + ".", "ach");
      fresh.push(x);
    });
    return fresh;
  }
  function markAchievementsSeen(state) { state.achUnseen = []; }
  /* One-shot: the endless ranks credited by the v6 load migration (for a single summary toast); cleared on read. */
  function takeEndlessLoaded(state) { var l = state.endlessLoaded || []; delete state.endlessLoaded; return l; }
  /* One-shot: the Tribulation automation achievements recognised by the load (recogniseTribAuto); cleared on read. */
  function takeTribAutoLoaded(state) { var l = state.tribAutoLoaded || []; state.tribAutoLoaded = []; return l; }

  // ------------------------------------------------------------ utilities
  function upgradeCost(def, owned) {
    return Math.ceil(def.baseCost * Math.pow(def.growth, owned));
  }
  function findDef(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* Total cost of the next n levels (sum of the exact per-level costs, so it matches n single buys). */
  function bulkCost(def, owned, n) {
    var total = 0;
    for (var i = 0; i < n; i++) total += upgradeCost(def, owned + i);
    return total;
  }
  /* How many levels `budget` can afford (capped at `limit`, default 10000), and their total cost. */
  function maxAffordable(def, owned, budget, limit) {
    limit = limit || 10000;
    budget = budget !== budget ? 0 : Math.min(budget, NUM_CAP);
    var n = 0, total = 0;
    while (n < limit) {
      var c = upgradeCost(def, owned + n);
      if (!isFinite(c) || total + c > budget) break;
      total += c; n++;
    }
    return { count: n, cost: total };
  }

  var SUFFIXES = ["", "K", "M", "B", "T"];
  function formatNumber(n) {
    if (n === Infinity) return "∞";
    if (typeof n !== "number" || isNaN(n)) return "0";
    var sign = n < 0 ? "-" : "";
    n = Math.abs(n);
    if (n < 1000) {
      if (n < 10 && n % 1 !== 0) return sign + n.toFixed(1);
      return sign + Math.floor(n).toString();
    }
    var tier = Math.floor(Math.log10(n) / 3);
    if (tier < SUFFIXES.length) {
      var scaled = n / Math.pow(1000, tier);
      var s = scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2);
      // guard against rounding like 999.95 -> "1000.0K"
      if (parseFloat(s) >= 1000 && tier + 1 < SUFFIXES.length) return sign + (scaled / 1000).toFixed(2) + SUFFIXES[tier + 1];
      return sign + s + SUFFIXES[tier];
    }
    return sign + n.toExponential(2).replace("e+", "e");
  }

  function formatDuration(sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h > 0) return h + "h " + m + "m";
    if (m > 0) return m + "m " + s + "s";
    return s + "s";
  }

  // ----------------------------------------------------------------- state
  function createState(now) {
    var s = {
      version: SAVE_VERSION,
      qi: 0,
      totalQi: 0,
      stones: 0,
      realm: 0,
      qiUpgrades: {},
      stoneUpgrades: {},
      equipped: { weapon: null, armor: null, talisman: null },
      inventory: [],
      nextItemId: 1,
      combat: {
        stage: 1,
        maxStage: 1,
        autoPush: true,
        enemyHp: 0,
        playerHp: 0,
        playerTimer: 0,
        enemyTimer: 0,
        recovering: 0,
        respawn: 0,
        kills: 0,
        fightT: 0, // v9: seconds into the current duel (a duel past MAIN_DUEL_LIMIT is a stalemate: you fall back)
        frame: 0 // v9: combat HP is stored divided by 10^frame (see mainFrame)
      },
      // lifetime stats (never reset by breakthrough; combat.kills / combat.maxStage / totalQi are lifetime too)
      stats: { clicks: 0, breakthroughs: 0, playTime: 0, realmTime: 0,
        bosses: 0, itemsFound: 0, itemsSold: 0, stonesEarned: 0, bestRarity: -1, qiBought: 0 },
      achievements: {}, // id -> unlock timestamp
      achUnseen: [], // unlocked but not yet viewed in the Achievements tab
      endless: {}, // v6: endless achievement id -> rank reached
      perkToggles: {}, // perkId -> bool (automation switches)
      trib: createTribState(), // Heavenly Tribulation (endgame, persists across breakthrough)
      alch: createAlchState(), // materials pouch, pills & furnace (v5, persists across breakthrough)
      nh: createNhState(), // Nine Heavens (v7, unlocks at 10,000 stages cleared, persists across breakthrough)
      sr: createSrState(), // Secret Realms (v8, unlocks at Nascent Soul, persists across breakthrough)
      jh: createJhState(), // Jianghu 江湖 (v9.3, unlocks at Core Formation, persists across breakthrough)
      power: { qiLog: 0, forge: 0 }, // v9: Qi Condensation (log10 of all qi condensed) and Celestial Forge level
      autoBuyTimer: 0,
      tribAuto: { timer: 0, condT: 0, counts: {} }, // v9+: Tribulation automation throttle + lifetime purchase counts (optional field, defaults on load)
      cb: createCbState(), // v9.5 Unified Combat: the Combat Book (defaulted block, save stays v9)
      log: [],
      lastSaved: now || Date.now()
    };
    s.nh.r2.skills = {}; s.nh.r2.book = true; // the Book owns the skill store: a new cultivator starts with none (Sword Qi Slash at the stage-10 boss)
    QI_UPGRADES.forEach(function (u) { s.qiUpgrades[u.id] = 0; });
    STONE_UPGRADES.forEach(function (u) { s.stoneUpgrades[u.id] = 0; });
    resetFight(s);
    return s;
  }

  function addLog(state, msg, type) {
    state.log.unshift({ t: Date.now(), msg: msg, type: type || "info" });
    if (state.log.length > LOG_MAX) state.log.length = LOG_MAX;
  }

  // -------------------------------------------------------------- qi math
  function getQiMultiplier(state) {
    var dao = Math.pow(1 + upgradeValue(state, findDef(QI_UPGRADES, "dao")), state.qiUpgrades.dao || 0);
    return Math.pow(REALM_QI_MULT, state.realm) * dao * (1 + getAchievementBonuses(state).qi) * (1 + getTribMainBonus(state).qi) * getAlchQiMult(state, true) * getSrQiMult(state) * jhMult(state, "qi") * raidMult(state, "qi");
  }
  /* Alchemy qi factors: Profound Heaven Pill (permanent ×1.25 per empowered realm, at most one per breakthrough)
     and the Wind-Chasing Pill boost (×3 while boostT > 0). Both are exactly 1 for a fresh state. */
  /* Secret Realm qi factors: qi pills taken (permanent, diminishing, at most ×4) × a Verdant Mist 3-piece set. 1 on fresh saves. */
  function getSrQiMult(state) { return state.sr ? srQiPillMult(state) * setBonus(state).qi : 1; }
  function getAlchQiMult(state, withBoost) {
    var a = state.alch;
    if (!a) return 1;
    var m = Math.pow(AUX_EMPOWER, Math.max(0, Math.min(REALMS.length, a.empowered | 0)));
    if (withBoost && a.boostT > 0) m *= AUX_SWIFT_MULT;
    return m;
  }
  function getQiPerSec(state) {
    var base = 0;
    QI_UPGRADES.forEach(function (u) {
      if (u.kind === "qps") base += upgradeValue(state, u) * (state.qiUpgrades[u.id] || 0);
    });
    return base * getQiMultiplier(state);
  }
  function getClickPower(state) {
    var mat = findDef(QI_UPGRADES, "mat");
    var base = 1 + upgradeValue(state, mat) * (state.qiUpgrades.mat || 0);
    // clicks also channel 5% of passive qi/sec so they stay relevant
    return base * getQiMultiplier(state) + getQiPerSec(state) * 0.05;
  }
  function gainQi(state, amount) {
    state.qi = safeAdd(state.qi, amount);
    state.totalQi = safeAdd(state.totalQi, amount);
  }
  function meditate(state) {
    var g = getClickPower(state);
    gainQi(state, g);
    state.stats.clicks++;
    return g;
  }

  function buyUpgrade(state, id) {
    var def = findDef(QI_UPGRADES, id);
    if (!def) return false;
    var cost = upgradeCost(def, state.qiUpgrades[id] || 0);
    if (!(state.qi >= cost) || !isFinite(cost)) return false;
    state.qi -= cost;
    state.qiUpgrades[id] = (state.qiUpgrades[id] || 0) + 1;
    state.stats.qiBought++;
    return true;
  }
  function buyStoneUpgrade(state, id) {
    var def = findDef(STONE_UPGRADES, id);
    if (!def) return false;
    var cost = upgradeCost(def, state.stoneUpgrades[id] || 0);
    if (!(state.stones >= cost) || !isFinite(cost)) return false;
    state.stones -= cost;
    state.stoneUpgrades[id] = (state.stoneUpgrades[id] || 0) + 1;
    return true;
  }
  /* Bulk buy: n = number or "max". ×10 is all-or-nothing; "max" buys as many as affordable.
     Returns levels bought (0 if unaffordable). */
  function bulkBuy(state, list, owned, currency, id, n) {
    var def = findDef(list, id);
    if (!def) return 0;
    var have = state[owned][id] || 0, count, cost;
    if (n === "max") { var m = maxAffordable(def, have, state[currency]); count = m.count; cost = m.cost; }
    else { count = Math.max(0, Math.floor(n)); cost = bulkCost(def, have, count); if (!(cost <= state[currency])) return 0; }
    if (!count || !isFinite(cost)) return 0;
    state[currency] -= cost;
    state[owned][id] = have + count;
    if (owned === "qiUpgrades") state.stats.qiBought += count;
    return count;
  }
  function buyUpgradeBulk(state, id, n) { return bulkBuy(state, QI_UPGRADES, "qiUpgrades", "qi", id, n); }
  function buyStoneUpgradeBulk(state, id, n) { return bulkBuy(state, STONE_UPGRADES, "stoneUpgrades", "stones", id, n); }
  function cheapest(list, owned) {
    var best = null, bc = Infinity;
    list.forEach(function (u) { var c = upgradeCost(u, owned[u.id] || 0); if (c < bc) { bc = c; best = u; } });
    return { def: best, cost: bc };
  }
  /* Auto-buy pass: cheapest affordable first, up to AUTO_BUY_PER_PASS per currency. */
  function autoBuy(state) {
    var bought = { qi: 0, stone: 0 };
    if (perkActive(state, "autoBuyQi")) {
      for (var i = 0; i < AUTO_BUY_PER_PASS; i++) {
        var thr = breakthroughQiTarget(state), qps = getQiPerSec(state);
        if (isFinite(thr) && state.realm < REALMS.length - 1 && qps > 0 && (thr - state.qi) / qps < AUTO_BUY_SAVE_SEC) break; // save for breakthrough
        var c = cheapest(QI_UPGRADES, state.qiUpgrades);
        if (!c.def || c.cost > state.qi || !buyUpgrade(state, c.def.id)) break;
        bought.qi++;
      }
    }
    if (perkActive(state, "autoBuyStone")) {
      for (var j = 0; j < AUTO_BUY_PER_PASS; j++) {
        var cs = cheapest(STONE_UPGRADES, state.stoneUpgrades);
        if (!cs.def || cs.cost > state.stones || !buyStoneUpgrade(state, cs.def.id)) break;
        bought.stone++;
      }
    }
    if (perkActive(state, "autoBuyStone") && forgeUnlocked(state)) { // v9: the Celestial Forge joins auto-buy when it is the cheapest stone sink
      for (var k = 0; k < AUTO_BUY_PER_PASS; k++) {
        var ca = cheapest(STONE_UPGRADES, state.stoneUpgrades).cost, fc = forgeCost(state);
        if (!(fc <= ca || !isFinite(ca)) || !buyForge(state)) break;
        bought.stone++;
      }
    }
    return bought;
  }

  /* ---- v9 late-game sinks: Qi Condensation and the Celestial Forge ----------------------------------------------
     Qi Condensation (from Immortal Ascension, realm 6): pour all current qi into your Dao Core. The core remembers the
     log10 of everything ever condensed (qiLog); it grants 0.2·√(qiLog − 14) log10 ATK & HP in every mode (foundation).
     Leftover qi at a breakthrough from realm 6+ condenses automatically, so a qi surplus is never wasted.
     Celestial Forge (after stage 4,001, where Heavenly Depth begins): a stone sink that never saturates. One level
     opens per FORGE_STAGES best stages past 4,001; level L costs 200 × the stone value of stage 4,001 + FORGE_STAGES·L
     (so it tracks the stone economy even after stones reach the 1e300 cap). +0.005 log10 (+1.16%) ATK / DEF / HP per
     level in every mode. */
  var FORGE_STAGES = 25;
  function powerOf(state) { if (!state.power) state.power = { qiLog: 0, forge: 0 }; return state.power; }
  function qiCondUnlocked(state) { return state.realm >= ASC_REALM; }
  function qiCondBonus(state) { var p = state.power; return p && p.qiLog > QI_COND_BASE ? QI_COND_K * Math.sqrt(Math.min(1e6, p.qiLog) - QI_COND_BASE) : 0; }
  function qiCondPreview(state, extraQi) {
    var p = powerOf(state), after = extraQi > 0 ? logAdd(p.qiLog > 0 ? p.qiLog : -Infinity, lg10(extraQi)) : p.qiLog;
    var b = after > QI_COND_BASE ? QI_COND_K * Math.sqrt(after - QI_COND_BASE) : 0;
    return { before: qiCondBonus(state), after: b, logAfter: after };
  }
  function condenseQiAmount(state, amt, quiet) {
    var p = powerOf(state);
    amt = finiteOr(amt, 0);
    if (!(amt > 0)) return 0;
    var b0 = qiCondBonus(state);
    p.qiLog = Math.min(1e6, logAdd(p.qiLog > 0 ? p.qiLog : -Infinity, lg10(amt)));
    if (!quiet) addLog(state, "Qi Condensation — " + formatNumber(amt) + " qi pressed into your Dao Core (+" + ((Math.pow(10, qiCondBonus(state) - b0) - 1) * 100).toFixed(2) + "% ATK & HP everywhere).", "realm");
    return amt;
  }
  function condenseQi(state) {
    if (!qiCondUnlocked(state) || !(state.qi > 0)) return false;
    var amt = state.qi;
    state.qi = 0;
    return condenseQiAmount(state, amt) > 0;
  }
  function forgeUnlocked(state) { return finiteOr(state.combat.maxStage, 1) > STAGE_SOFTCAP + 1; }
  function forgeLevel(state) { return state.power ? Math.max(0, Math.min(1e6, Math.floor(finiteOr(state.power.forge, 0)))) : 0; }
  function forgeMax(state) { return Math.max(0, Math.floor((finiteOr(state.combat.maxStage, 1) - STAGE_SOFTCAP - 1) / FORGE_STAGES)); }
  function forgeCost(state, lv) {
    lv = lv === undefined ? forgeLevel(state) : lv;
    var st = STAGE_SOFTCAP + 1 + FORGE_STAGES * lv;
    return Math.min(NUM_CAP / 10, Math.ceil(FORGE_BASE * getEnemy(Math.min(1e9, st)).stones));
  }
  function buyForge(state) {
    if (!forgeUnlocked(state) || forgeLevel(state) >= forgeMax(state)) return false;
    var c = forgeCost(state);
    if (!isFinite(c) || !(state.stones >= c)) return false;
    state.stones -= c;
    powerOf(state).forge = forgeLevel(state) + 1;
    return true;
  }
  function buyForgeBulk(state, n) { var k = 0, max = n === "max" ? 1e4 : Math.max(0, Math.floor(n)); while (k < max && buyForge(state)) k++; return k; }

  // ---------------------------------------------------------------- realms
  function getRealm(state) { return REALMS[state.realm]; }
  function getBreakthroughThreshold(state) { return REALMS[state.realm].threshold; }
  /* v5: a breakthrough needs the qi threshold, the realm's pill (refined from materials) and, for later realms,
     a lifetime best stage and a number of tribulation trials passed — see getBreakthroughReqs for the checklist. */
  function canBreakthrough(state) {
    var r = nextReq(state);
    return !!r && state.qi >= getBreakthroughThreshold(state) && pillCount(state, r.id) >= 1 &&
      state.combat.maxStage >= r.minStage && state.trib.ladder >= r.minLadder && heavensMet(state, r);
  }
  function heavensMet(state, r) { return !r.minHeaven || (!!state.nh && Math.floor(state.nh.best / NH_FLOORS) >= r.minHeaven); }
  function breakthroughProgress(state) {
    var t = getBreakthroughThreshold(state);
    if (!isFinite(t)) return 1;
    return Math.max(0, Math.min(1, state.qi / t));
  }
  /* Breakthrough: resets qi and qi upgrades; keeps spirit stones, stone upgrades,
     gear and stage progress. Grants permanent x3 qi and x1.6 combat stats. */
  function breakthrough(state) {
    if (!canBreakthrough(state)) return false;
    var a = state.alch, r = nextReq(state), used = [];
    a.pills[r.id] = 0;
    var keep = 0, fromRealm = state.realm;
    state.realm++;
    if (a.pills.retain > 0) { // Qi-Sealing Pill
      a.pills.retain = 0; used.push("Qi-Sealing");
      var nt = REALMS[state.realm].threshold;
      keep = Math.min(finiteOr(state.qi, 0) * AUX_RETAIN_SHARE, isFinite(nt) ? nt * AUX_RETAIN_CAP : NUM_CAP);
    }
    if (a.pills.swift > 0) { a.pills.swift = 0; a.boostT = AUX_SWIFT_SEC; used.push("Wind-Chasing"); }
    if (a.pills.empower > 0) { a.pills.empower = 0; a.empowered = Math.min(REALMS.length, (a.empowered | 0) + 1); used.push("Profound Heaven"); }
    if (fromRealm >= ASC_REALM && state.qi > keep) condenseQiAmount(state, state.qi - keep, true); // v9: surplus qi condenses, never lost
    state.qi = keep;
    QI_UPGRADES.forEach(function (u) { state.qiUpgrades[u.id] = 0; });
    state.stats.breakthroughs++;
    state.stats.realmTime = 0;
    resetFight(state);
    addLog(state, "Breakthrough! You swallow the " + r.pill + " and reach " + REALMS[state.realm].name + "." + (used.length ? " (" + used.join(", ") + " pill" + (used.length > 1 ? "s" : "") + " took effect)" : ""), "realm");
    srGrantKeys(state, 1, "your breakthrough shakes loose a realm key"); // only once the Secret Realms are open
    return true;
  }

  // ---------------------------------------------------------------- alchemy
  function createAlchState() {
    return {
      pouch: {}, // material id -> count
      pills: {}, // breakthrough pill id ("bt1".."bt9") or aux pill id -> count held
      furnace: null, // { pill, t, dur, cost: { qi, stones, mats } } while refining
      empowered: 0, // breakthroughs taken with a Profound Heaven Pill (permanent ×1.25 qi each)
      boostT: 0, // seconds of Wind-Chasing Pill boost left
      seed: 424242, // material-drop RNG (separate from the gear RNG so drop sequences stay reproducible)
      recent: [], // last few notable drops for the pouch panel
      stats: { matsFound: 0, pillsRefined: 0, seen: {}, aux: {}, starter: false }
    };
  }
  function alchRng(state) { // mulberry32 on the saved seed
    var a = state.alch;
    a.seed = (a.seed | 0) + 0x6D2B79F5 | 0;
    var t = Math.imul(a.seed ^ a.seed >>> 15, 1 | a.seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function matCount(state, id) { return state.alch.pouch[id] | 0; }
  function addMat(state, id, n, notable) {
    n = Math.floor(finiteOr(n, 0));
    if (!(n > 0) || !MAT_BY_ID[id]) return 0;
    var a = state.alch;
    a.pouch[id] = Math.min(MAT_CAP, (a.pouch[id] | 0) + n);
    a.stats.matsFound = Math.min(NUM_CAP, finiteOr(a.stats.matsFound, 0) + n);
    a.stats.seen[id] = true;
    if (notable) { a.recent.unshift({ id: id, n: n }); if (a.recent.length > ALCH_RECENT_MAX) a.recent.length = ALCH_RECENT_MAX; }
    return n;
  }
  function hasMats(state, mats) { return Object.keys(mats).every(function (id) { return matCount(state, id) >= mats[id]; }); }
  function spendMats(state, mats) { Object.keys(mats).forEach(function (id) { state.alch.pouch[id] = matCount(state, id) - mats[id]; }); }
  function refundMats(state, mats) { Object.keys(mats).forEach(function (id) { state.alch.pouch[id] = Math.min(MAT_CAP, matCount(state, id) + mats[id]); }); }

  /* Drops for a defeated main-game foe. first = first clear of this stage (it was your best stage):
     always one band material. Repeat kills: matRepeatChance. Bosses always drop their core/soul.
     The Ghost General (elite normal foe) drops its soul on first clear or with a 10% chance. */
  function rollEnemyMaterials(state, stage, enemy, first) {
    var out = {}, band = bandFor(stage);
    function give(id, n) { n = addMat(state, id, n, MAT_BY_ID[id].kind !== "herb" && MAT_BY_ID[id].kind !== "ore"); if (n) out[id] = (out[id] || 0) + n; }
    if (first || alchRng(state) < matRepeatChance(state)) {
      var favour = BEASTS[enemy.name] ? band.herb : band.ore, other = favour === band.herb ? band.ore : band.herb;
      give(enemy.boss || alchRng(state) < MAT_FAVOUR ? favour : other, 1);
    }
    if (enemy.boss && BOSS_MAT[enemy.name]) give(BOSS_MAT[enemy.name], 1);
    if (enemy.name === "Ghost General" && (first || alchRng(state) < MAT_BY_ID.ghostSoul.chance)) give("ghostSoul", 1);
    return out;
  }
  /* Tribulation drops on a won trial: boss-specific material, 1 + 1 per 3 tiers (×2 on a first clear).
     Tier XV+ trials (ladder index >= 112) also shed Primordial Chaos Stones (more after Ascension tiers). */
  function rollTribMaterials(state, B, first) {
    var out = {}, base = (1 + Math.floor((B.tier - 1) / 3)) * (first ? 2 : 1);
    MATERIALS.forEach(function (m) {
      if (m.trib && m.trib.indexOf(B.index) >= 0) out[m.id] = (out[m.id] || 0) + base;
      if (m.tribMinN && B.n >= m.tribMinN) out[m.id] = (out[m.id] || 0) + 1 + (first ? 1 : 0) + Math.max(0, Math.floor((B.tier - 15) / 2));
    });
    Object.keys(out).forEach(function (id) { out[id] = addMat(state, id, out[id], true); });
    return out;
  }
  function matsText(mats) {
    return Object.keys(mats).filter(function (id) { return mats[id] > 0; }).map(function (id) { return mats[id] + "× " + MAT_BY_ID[id].name; }).join(", ");
  }

  /* Where to find a material, for tooltips and the breakthrough checklist. */
  function bossStages(name) { var i = BOSS_NAMES.indexOf(name); return i < 0 ? null : { first: 10 * (i + 1), every: 10 * BOSS_NAMES.length }; }
  function matSource(id) {
    var m = MAT_BY_ID[id];
    if (!m) return "";
    if (m.band) { var b = MAT_BANDS[m.band - 1]; return "Normal foes, stages " + b.from + (isFinite(b.to) ? "–" + b.to : "+") + " (" + b.name + ")" + (m.kind === "herb" ? ", mostly beasts" : ", mostly bandits, cultivators & the undead"); }
    if (m.boss) { var bs = bossStages(m.boss); return "Boss " + m.boss + " — stage " + bs.first + ", " + (bs.first + bs.every) + ", " + (bs.first + 2 * bs.every) + " … (always drops)"; }
    if (m.foe) return m.foe + " — stages 9, 18, 27 … (" + Math.round(m.chance * 100) + "% per kill, sure on first clear)";
    if (m.tribMinN) return "Heavenly Tribulation — any trial of Tier XV or beyond";
    if (m.nh === "lord") return "Nine Heavens — Heaven Lords of the Ascent (3 on the first defeat, 1 on repeats)";
    if (m.nh === "raid") return "Nine Heavens — Heavenly Court Raids (3 + ½ per raid level per win, ×heat, ×3 on a first clear)";
    if (m.nh === "raid2") return "Nine Heavens — Heavenly Court Raids (per win, more at higher levels; ×3 on a first clear)";
    if (m.sr) return "Secret Realms — " + SR_BY_ID[m.sr].name + " spoils (elites, treasure caches, run rewards)";
    return "Heavenly Tribulation — " + m.trib.map(function (i) { return TRIB_BOSSES[i].name; }).join(", ") + " (more per clear at higher tiers)";
  }
  /* A stage at or below your best where the material can be farmed right now (null if none / tribulation-only). */
  function huntStage(state, id) {
    var m = MAT_BY_ID[id], max = state.combat.maxStage;
    if (!m || m.kind === "trib" || m.kind === "heaven" || m.kind === "secret") return null;
    if (m.boss) { var bs = bossStages(m.boss); if (max < bs.first) return null; return bs.first + Math.floor((max - bs.first) / bs.every) * bs.every; }
    if (m.foe) { for (var s = max - max % 9; s >= 9; s -= 9) if (!isBoss(s)) return s; return null; }
    var b = MAT_BANDS[m.band - 1];
    if (max < b.from) return null;
    for (var st = Math.min(max, b.to); st >= b.from; st--) {
      if (isBoss(st)) continue;
      var beast = !!BEASTS[ENEMY_NAMES[(st - 1) % ENEMY_NAMES.length]];
      if (beast === (m.kind === "herb")) return st;
    }
    return Math.min(max, b.to);
  }
  function matHint(state, id) {
    var m = MAT_BY_ID[id], src = matSource(id);
    if (!m) return "";
    if (m.kind === "heaven") return src + (nhUnlocked(state) ? "" : " (opens at 10,000 stages cleared)");
    if (m.kind === "secret") { var R = SR_BY_ID[m.sr]; return src + (!srUnlocked(state) ? " (opens at Nascent Soul)" : state.realm < R.realm ? " (opens at " + REALMS[R.realm].name + ")" : ""); }
    if (m.kind === "trib") {
      if (!tribUnlocked(state)) return src + " (unlocks at best stage " + TRIB_UNLOCK_STAGE + ")";
      if (m.tribMinN && state.trib.ladder < m.tribMinN) return src + " (reach trial " + (m.tribMinN + 1) + ")";
      return src;
    }
    var h = huntStage(state, id);
    return src + (h ? " · farm stage " + h : " · not reached yet");
  }

  // pills & furnace
  function nextReq(state) { return state.realm < REALMS.length - 1 ? BREAK_REQS[state.realm + 1] : null; }
  function findPill(id) {
    for (var i = 1; i < BREAK_REQS.length; i++) if (BREAK_REQS[i].id === id) return { type: "break", realm: i, def: BREAK_REQS[i], name: BREAK_REQS[i].pill, glyph: BREAK_REQS[i].glyph };
    var a = findDef(AUX_PILLS, id);
    if (a) return { type: "aux", def: a, name: a.name, glyph: a.glyph };
    var x = findDef(SR_PILLS, id);
    return x ? { type: "secret", def: x, name: x.name, glyph: x.glyph } : null;
  }
  function pillCount(state, id) { return state.alch.pills[id] | 0; }
  function stoneBase(state) { return getEnemy(Math.max(1, state.combat.maxStage)).stones; }
  /* Full cost of refining a pill now: { qi, stones, mats, dur }. */
  function pillCost(state, id) {
    var p = findPill(id);
    if (!p) return null;
    if (p.type === "break") return { qi: p.def.qiCost, stones: 0, mats: p.def.mats, dur: p.def.dur };
    return { qi: 0, stones: Math.ceil(Math.min(NUM_CAP, p.def.stoneMult * stoneBase(state))), mats: p.def.mats, dur: p.def.dur };
  }
  /* Why a pill cannot be refined right now (null = it can). */
  function refineBlock(state, id) {
    var p = findPill(id), a = state.alch;
    if (!p) return "Unknown pill";
    if (a.furnace) return "The furnace is busy";
    if (p.type === "break") {
      if (p.realm !== state.realm + 1) return p.realm <= state.realm ? "Realm already reached" : "Refine the pills in realm order";
      if (pillCount(state, id) >= 1) return "Already prepared";
    } else if (p.type === "secret") {
      if (!srUnlocked(state)) return "The Secret Realms are closed";
      if (p.def.needPhys && !(state.asc && state.asc.physique)) return "Choose a physique first (Immortal Ascension)";
    } else if (pillCount(state, id) >= 1) return "Already prepared (used at your next breakthrough)";
    else if (state.realm >= REALMS.length - 1) return "No breakthrough left to empower";
    var c = pillCost(state, id);
    if (!hasMats(state, c.mats)) return "Missing materials";
    if (!(state.qi >= c.qi)) return "Needs " + formatNumber(c.qi) + " qi";
    if (!(state.stones >= c.stones)) return "Needs " + formatNumber(c.stones) + " spirit stones";
    return null;
  }
  function startRefine(state, id) {
    if (refineBlock(state, id)) return false;
    var c = pillCost(state, id), p = findPill(id);
    spendMats(state, c.mats);
    state.qi -= c.qi; state.stones -= c.stones;
    state.alch.furnace = { pill: id, t: 0, dur: c.dur, cost: { qi: c.qi, stones: c.stones, mats: c.mats } };
    addLog(state, "The furnace roars — refining a " + p.name + " (" + c.dur + "s).", "alch");
    return true;
  }
  /* Cancelling never destroys anything: every material, qi and stone is refunded. */
  function cancelRefine(state) {
    var f = state.alch.furnace;
    if (!f) return false;
    refundMats(state, f.cost.mats || {});
    state.qi = safeAdd(state.qi, f.cost.qi || 0); state.stones = safeAdd(state.stones, f.cost.stones || 0);
    state.alch.furnace = null;
    addLog(state, "You bank the furnace fire; the ingredients are returned to your pouch.", "alch");
    return true;
  }
  function furnaceStep(state, dt) {
    var f = state.alch.furnace;
    if (!f || !(dt > 0)) return null;
    f.t = Math.min(f.dur, finiteOr(f.t, 0) + dt);
    if (f.t < f.dur) return null;
    var p = findPill(f.pill), a = state.alch;
    a.furnace = null;
    if (!p) return null;
    if (p.type === "secret") {
      a.stats.pillsRefined = finiteOr(a.stats.pillsRefined, 0) + 1;
      var gq = srApplyPill(state, p.def);
      addLog(state, "Pill refined — " + p.name + "! " + p.def.desc + (gq > 0 ? " (+" + formatNumber(gq) + " qi)" : ""), "alch");
      return f.pill;
    }
    a.pills[f.pill] = Math.min(1, pillCount(state, f.pill) + 1);
    a.stats.pillsRefined = finiteOr(a.stats.pillsRefined, 0) + 1;
    if (p.type === "aux") a.stats.aux[f.pill] = true;
    addLog(state, "Pill refined — " + p.name + "! " + (p.type === "break" ? "Your path to " + REALMS[p.realm].name + " is open." : p.def.desc), "alch");
    return f.pill;
  }
  /* Auto-alchemy (Furnace Spirit perk): refine the next breakthrough pill once everything else is ready. */
  function autoAlchemy(state) {
    if (!perkActive(state, "autoAlch") || state.alch.furnace) return false;
    var r = nextReq(state);
    if (!r || pillCount(state, r.id) >= 1) return false;
    if (state.combat.maxStage < r.minStage || state.trib.ladder < r.minLadder || !heavensMet(state, r)) return false;
    if (!(state.qi >= getBreakthroughThreshold(state) + r.qiCost)) return false;
    return startRefine(state, r.id);
  }
  /* Qi the player is saving towards: the threshold, plus the refining cost while the pill is still missing. */
  function breakthroughQiTarget(state) {
    var r = nextReq(state), thr = getBreakthroughThreshold(state);
    if (!r) return thr;
    return thr + (pillCount(state, r.id) >= 1 || (state.alch.furnace && state.alch.furnace.pill === r.id) ? 0 : r.qiCost);
  }

  /* Breakthrough checklist for the next realm. Items: qi, pill (with its materials as sub-items), stage, trials. */
  function getBreakthroughReqs(state) {
    var r = nextReq(state);
    if (!r) return { max: true, items: [], met: 0, total: 0, ratio: 1, ready: false };
    var items = [], hasPill = pillCount(state, r.id) >= 1, refining = !!(state.alch.furnace && state.alch.furnace.pill === r.id);
    var thr = getBreakthroughThreshold(state);
    items.push({ id: "qi", kind: "qi", label: "Qi", glyph: "氣", have: state.qi, need: thr, ok: state.qi >= thr,
      hint: "Meditate and buy techniques" + (hasPill ? "" : " — refining the pill costs another " + formatNumber(r.qiCost) + " qi") });
    items.push({ id: r.id, kind: "pill", label: r.pill, glyph: r.glyph, have: hasPill ? 1 : 0, need: 1, ok: hasPill, refining: refining,
      hint: hasPill ? "Prepared" : refining ? "Refining in the furnace…" : "Refine it in the Alchemy Furnace (" + r.dur + "s, " + formatNumber(r.qiCost) + " qi + the materials below)" });
    Object.keys(r.mats).forEach(function (id) {
      var have = matCount(state, id);
      items.push({ id: id, kind: "mat", sub: true, label: MAT_BY_ID[id].name, glyph: MAT_BY_ID[id].glyph, matKind: MAT_BY_ID[id].kind, have: have, need: r.mats[id],
        ok: hasPill || refining || have >= r.mats[id], hint: hasPill || refining ? "In the pill" : matHint(state, id), hunt: hasPill || refining ? null : huntStage(state, id) });
    });
    if (r.minStage) items.push({ id: "stage", kind: "stage", label: "Best stage", glyph: "武", have: state.combat.maxStage, need: r.minStage, ok: state.combat.maxStage >= r.minStage,
      hint: "Push the Martial Trials" });
    if (r.minLadder) items.push({ id: "ladder", kind: "trib", label: "Tribulation trials passed", glyph: "劫", have: state.trib.ladder, need: r.minLadder, ok: state.trib.ladder >= r.minLadder,
      hint: tribUnlocked(state) ? "Clear trials in the Heavenly Tribulation (" + r.minLadder + " = Tier " + tierNumeral(Math.floor((r.minLadder - 1) / 8) + 1) + " boss " + ((r.minLadder - 1) % 8 + 1) + ")" : "The Heavenly Tribulation unlocks at best stage " + TRIB_UNLOCK_STAGE });
    if (r.minHeaven) {
      var hc = state.nh ? Math.floor(state.nh.best / NH_FLOORS) : 0;
      items.push({ id: "heaven", kind: "heaven", label: "Heavens conquered", glyph: "九", have: hc, need: r.minHeaven, ok: hc >= r.minHeaven,
        hint: nhUnlocked(state) ? "Defeat Heaven Lords in the Nine Heavens Ascent (Heaven " + heavenNumeral(r.minHeaven) + ")" : "The Nine Heavens open at 10,000 stages cleared" });
    }
    var main = items.filter(function (it) { return !it.sub; }), met = main.filter(function (it) { return it.ok; }).length;
    // progress summary: every item weighted equally, partial credit for partial counts
    var parts = items.filter(function (it) { return !(it.kind === "pill"); });
    var ratio = parts.reduce(function (acc, it) { return acc + (it.ok ? 1 : Math.max(0, Math.min(1, finiteOr(it.have / it.need, 0)))); }, 0) / Math.max(1, parts.length);
    return { max: false, realm: state.realm + 1, name: REALMS[state.realm + 1].name, req: r, items: items, met: met, total: main.length, ratio: ratio,
      ready: met === main.length, hasPill: hasPill, refining: refining, missing: items.filter(function (it) { return !it.ok; }) };
  }

  /* v9 Path of Cultivation: one summary of "where am I going and what should I do now".
     { goal, reqs, blocker: { label, mode, tab, hint } | null, advice: [{ id, text, mode, tab }] (≤ 4), power }.
     mode / tab name where to go: main, cultivate, alchemy, trib, asc, nh, sr. */
  var PATH_MODE_TAB = { main: "cultivate", cultivate: "cultivate", alchemy: "alchemy", trib: "tribulation", asc: "tribulation", nh: "tribulation", sr: "cultivate" };
  function pathBlocker(state, it) {
    var mode = "cultivate", hint = it.hint || "";
    if (it.kind === "qi") mode = "cultivate";
    else if (it.kind === "pill") mode = "alchemy";
    else if (it.kind === "stage") mode = "main";
    else if (it.kind === "trib") mode = "trib";
    else if (it.kind === "heaven") mode = "nh";
    else if (it.kind === "mat") {
      var mk = it.matKind;
      mode = mk === "trib" ? "trib" : mk === "heaven" ? "nh" : mk === "secret" ? "sr" : "main";
      if (mode === "main" && it.hunt) hint = "Farm stage " + it.hunt + " — " + hint;
    }
    return { id: it.id, label: it.label, glyph: it.glyph, have: it.have, need: it.need, mode: mode, tab: PATH_MODE_TAB[mode], hint: hint };
  }
  function getCultivationPath(state) {
    var reqs = getBreakthroughReqs(state), prof = getPowerProfile(state), out = { reqs: reqs, advice: [], blocker: null };
    out.goal = reqs.max ? { name: "The peak of the Dao", realm: state.realm, ratio: 1, done: true } : { name: reqs.name, realm: reqs.realm, ratio: reqs.ratio, met: reqs.met, total: reqs.total, ready: reqs.ready };
    if (!reqs.max && !reqs.ready) {
      var miss = reqs.missing.filter(function (it) { return it.kind !== "pill" || !it.refining; });
      // the slowest-looking requirement first: lowest have/need ratio (materials are sub-items of the pill)
      miss.sort(function (a, b) { return finiteOr(a.have / a.need, 0) - finiteOr(b.have / b.need, 0); });
      if (miss.length) out.blocker = pathBlocker(state, miss[0]);
      out.blockers = miss.slice(0, 4).map(function (it) { return pathBlocker(state, it); });
    }
    var adv = out.advice;
    function push(id, text, mode) { if (adv.length < 4) adv.push({ id: id, text: text, mode: mode, tab: PATH_MODE_TAB[mode] }); }
    if (reqs.ready) push("break", "Break through to " + reqs.name + " now", "cultivate");
    var s = state.sr;
    if (s && s.unlocked) {
      if (s.claim) push("srClaim", "Claim your waiting Secret Realm spoils", "sr");
      else if (!s.run && s.keys >= srKeyMax(state)) push("srKeys", "Realm keys are full (" + s.keys + ") — run a Secret Realm", "sr");
    }
    if (raidsUnlocked(state)) { var rw = raid2(state), wk = RAID_WEEKLY.on && rw.week.w === raidWeekIdx(Date.now()) ? rw.week : { got: {}, paid: false };
      if (!rw.stats.wins) push("raid", "The Heavenly Court Raids are open — every boss and level, no attempt limits", "nh");
      else if (RAID_WEEKLY.on && !wk.paid) push("raid", "Weekly Court chest: beat " + (RAID_WEEKLY.bosses - Object.keys(wk.got).length) + " more different raid boss" + (RAID_WEEKLY.bosses - Object.keys(wk.got).length > 1 ? "es" : ""), "nh"); }
    if (tribUnlocked(state)) {
      var tc = Math.min(tribUpgradeCost(state, "fist"), tribUpgradeCost(state, "marrow"));
      if (state.trib.essence >= tc) push("trees", "Essence ready: raise the Fist / Marrow trees (they count in every mode)", "trib");
    }
    if (nhUnlocked(state) && DOMAINS.some(function (d) { return !domainNodeBlock(state, d.id); })) push("domain", "Heavenly Merit ready: open a Dao Domain node", "nh");
    if ((s && (s.unlocked || nhUnlocked(state))) && s.scrolls > 0 && QI_UPGRADES.concat(STONE_UPGRADES).some(function (u) { return insightLevel(state, u.id) < SR_INSIGHT_MAX && s.scrolls >= insightCost(state, u.id); })) push("insight", "Insight Scrolls ready: deepen a technique in the Scroll Pavilion", "sr");
    var a = ascOf(state);
    if (a && a.unlocked && MERIDIANS.some(function (m) { for (var i = 0; i < 5; i++) if (!nodeBlock(state, nodeId(m, i))) return true; return !nodeBlock(state, m.id + ".k"); })) push("asc", "Dao Marks ready: open an acupoint", "asc");
    if (forgeUnlocked(state) && forgeLevel(state) < forgeMax(state) && state.stones >= forgeCost(state)) push("forge", "Spirit stones ready: temper at the Celestial Forge", "main");
    if (qiCondUnlocked(state) && state.qi > 0 && (reqs.max || state.qi > 10 * getBreakthroughThreshold(state))) push("qiCond", "Surplus qi: condense it into your Dao Core", "cultivate");
    if (!state.alch.furnace && !reqs.max && !reqs.hasPill && !refineBlock(state, reqs.req.id)) push("furnace", "The furnace is idle — refine the " + reqs.req.pill, "alchemy");
    var top = prof.parts.slice().sort(function (x, y) { return (y.atk + y.hp) - (x.atk + x.hp); }).slice(0, 3);
    out.power = { cp: prof.cp, atk: prof.atk, hp: prof.hp, def: prof.def, raw: prof.raw.atk + prof.raw.hp, found: prof.found.atk + prof.found.hp, top: top, depth: prof.depth };
    return out;
  }
  /* A log10 magnitude as text: plain suffix form below 1e300, "m.mme N" beyond (the true value, never capped). */
  function formatLog(L) {
    if (L === -Infinity || L !== L) return "0";
    if (L < 300) return formatNumber(Math.pow(10, L));
    var e = Math.floor(L), m = Math.pow(10, L - e);
    if (m >= 9.995) { m = 1; e++; }
    return m.toFixed(2) + "e" + e.toLocaleString("en-US");
  }

  /* Migration helper: returning players past the first realm get half of the (non-tribulation) materials for their next pill. */
  function grantStarterBundle(state) {
    var a = state.alch, r = nextReq(state), got = {};
    if (a.stats.starter || state.realm < 1 || !r) return null;
    a.stats.starter = true;
    Object.keys(r.mats).forEach(function (id) {
      if (MAT_BY_ID[id].kind === "trib") return;
      var n = Math.floor(r.mats[id] / 2);
      if (n > 0) { a.pouch[id] = Math.min(MAT_CAP, matCount(state, id) + n); a.stats.seen[id] = true; got[id] = n; }
    });
    if (Object.keys(got).length) addLog(state, "The sect's alchemists send a starter pouch for your " + r.pill + ": " + matsText(got) + ".", "alch");
    return got;
  }

  // ---------------------------------------------------------- player stats
  // ------------------------------------------------ unified power profile (v9)
  /* ONE calculation of the player's might that every mode reads (getPowerProfile).
     raw        — magnitude that grows with stages and realms: base + Azure Sword Art / Iron Skin / Vital Meridians +
                  gear (with Heavenly Depth) × realm (1.6^realm) × Killing Intent × qi-body. Suppressible: the Secret
                  Realms compress it above their ceiling; the Tribulation reads it at TRIB_RAW_K per order of magnitude.
     foundation — trained techniques, body and treasures that pass every ceiling at full strength: tribulation trees,
                  artifacts, Ascension, physique, realm tempering, endless tribulation power, relics, Dao Domains,
                  achievement might, Secret Realm pills & sets, ladder tempering, realm mastery, Qi Condensation and
                  the Celestial Forge.
     All values are log10, so nothing can overflow. Each foundation part names its home mode ("native"): that mode's
     own formula already contains it, so every mode adds exactly the parts it does not own (modeFoundation). */
  var LOG11 = Math.log10(1.1), LOG106 = Math.log10(1.06);
  var LADDER_TEMPER = 0.005; // +0.5% ATK & HP per tribulation trial passed (linear), in every mode
  var MASTERY_FOUND = 0.002; // +0.2% ATK & HP per Secret Realm mastery rank (all realms summed), in every mode
  var QI_COND_BASE = 14, QI_COND_K = 0.2; // Qi Condensation: 0.2·√(log10(total qi condensed) − 14) log10 ATK & HP
  var FORGE_BASE = 200, FORGE_LOG = 0.005; // Celestial Forge: +0.005 log10 (+1.16%) ATK / DEF / HP per level
  var NH_FOUND_K = 0.03; // the Nine Heavens read foundation built elsewhere at 3% (their own Domains / relics at full)
  function foundationParts(state) {
    var out = [], t = state.trib, L = (t && t.levels) || {};
    function add(id, label, native, atk, hp, def) {
      atk = finiteOr(atk, 0); hp = finiteOr(hp, 0); def = finiteOr(def, 0);
      if (!(atk || hp || def)) return null;
      var p = { id: id, label: label, native: native, atk: atk, hp: hp, def: def };
      out.push(p);
      return p;
    }
    // Tribulation-native (these were already inside getTribStats before v9)
    add("trees", "Tribulation trees (Fist · Marrow)", "trib", (L.fist | 0) * LOG11, (L.marrow | 0) * LOG11, (L.marrow | 0) * LOG106);
    var art = t && t.artifact && findArtifact(t.artifact), ach = getAchievementBonuses(state);
    if (art && t.artifacts[art.id] > 0) {
      var st = artifactStats(state, art, t.artifacts[art.id]), mn = artifactMain(state, art, t.artifacts[art.id]);
      add("artifact", "Artifact — " + art.name, "trib", Math.log10(1 + (st.atk || 0)), Math.log10(1 + (st.hp || 0)), Math.log10(1 + (st.def || 0)));
      var am = add("artifactMain", "Artifact — main-game ATK", "main", Math.log10(1 + (mn.atk || 0)), 0, 0);
      if (am) am.only = "main"; // the artifact's main-game effect stays main-only (its tribulation stats are above)
    }
    var M = getAscMods(state);
    if (M.active) add("asc", "Immortal Ascension (meridians · engravings · resonance)", "trib", Math.log10(1 + M.atk), Math.log10(1 + M.hp), Math.log10(1 + M.def));
    var pf = physiqueFactors(M);
    if (M.phys) add("physique", "Divine Physique — " + findPhysique(M.phys).name + " (Lv " + M.physLv + ")", "trib", Math.log10(pf.atk), Math.log10(pf.hp), 0);
    var rb = 1 + POST_REALM_TRIB * Math.max(0, state.realm - ASC_REALM);
    add("realmTemper", "Realm tempering (realms beyond Immortal Ascension)", "trib", Math.log10(rb), Math.log10(rb), 0);
    if (ach.tribPower) add("tribPower", "Endless tribulation power", "trib", Math.log10(1 + ach.tribPower), Math.log10(1 + ach.tribPower), 0);
    var R = state.nh && state.nh.relicEq ? relicBonus(state) : null;
    if (R && R.trib) add("relicTrib", "Celestial Relic — tribulation affix", "trib", Math.log10(1 + R.trib), Math.log10(1 + R.trib), 0);
    // Nine Heavens-native
    if (state.nh && state.nh.unlocked) { var D = getDomainMods(state); add("domains", "Dao Domains", "nh", D.might, D.vital, 0); }
    if (R && R.might) add("relicMight", "Celestial Relic — might", "nh", R.might, R.might * 0.5, 0);
    if (ach.might) add("achMight", "Achievement might", "nh", ach.might, ach.might, 0);
    // main-native (inside the main-game formula before v9)
    if (state.sr) { var sm = srStatMult(state); add("srPills", "Secret Realm enhancement pills & set bonuses", "main", Math.log10(sm.atk), Math.log10(sm.hp), Math.log10(sm.def)); }
    // v9.1/9.2 realm treasure effects: universal, at full strength in every mode (never scaled by a mode's k). The mech half
    // is delivered as in-fight mechanics by the blow-by-blow modes (modeFoundation opt.noMech), as stats elsewhere.
    var fxt = srFxTotals(state.equipped), fxm = srFxMechLogs(fxt), fxv = srFxVoidLogs(fxt);
    var pm = add("srFx", "Realm treasure effects (evasion · pierce · lifesteal · crits)", null, fxm.atk, fxm.hp, 0);
    if (pm) { pm.full = true; pm.mech = true; }
    var pv = add("srVoid", "Realm treasure effects (Void transcendence √(1+V))", null, fxv.atk, fxv.hp, 0);
    if (pv) pv.full = true;
    // v9 universal sources (native to no mode: every mode adds them)
    // ladder tempering: tribulation progress tempers you in every OTHER mode (trib itself already pays essence per clear)
    if (t && t.ladder > 0) add("ladder", "Ladder tempering (" + t.ladder + " trials passed)", "trib", Math.log10(1 + LADDER_TEMPER * t.ladder), Math.log10(1 + LADDER_TEMPER * t.ladder), 0);
    var ranks = srMasteryTotal(state);
    if (ranks) add("mastery", "Secret Realm mastery (" + ranks + " ranks)", null, Math.log10(1 + MASTERY_FOUND * ranks), Math.log10(1 + MASTERY_FOUND * ranks), 0);
    var qc = qiCondBonus(state);
    if (qc) add("qiCond", "Qi Condensation (Dao Core)", null, qc, qc, 0);
    var fg = forgeLevel(state) * FORGE_LOG;
    if (fg) add("forge", "Celestial Forge (Lv " + forgeLevel(state) + ")", null, fg, fg, fg);
    // v9.3 Jianghu: Residence passives (ATK / HP), sect membership, Renown (and a qi deviation's −25%) — universal, full strength
    // v9.4 Court Raids: the Heavenly Mandate (+0.01 log10 ATK & HP per M) and relic cross-mode affixes — universal, full strength
    if (state.nh && state.nh.r2) { var mf = raidMandateFx(state), pmd = add("raidMandate", "Heavenly Mandate (M " + formatNumber(mf.M) + ")", null, mf.log, mf.log, 0); if (pmd) pmd.full = true;
      var rbx = relicBonus(state), prl = add("relicAll", "Celestial Relics — ATK & HP in every mode", null, rbx.allLog, rbx.allLog, 0); if (prl) prl.full = true; }
    if (state.jh && state.jh.unlocked) { var jb = jhBonuses(state), pj = add("jianghu", "Jianghu — residents, sect & renown" + (jb.dev ? " (qi deviation −25%)" : ""), null, jb.atk, jb.hp, 0); if (pj) pj.full = true; }
    return out;
  }
  /* Divine Physique ATK / HP factors (v9: they now stack with realm tempering instead of replacing it). */
  function physiqueFactors(M) {
    var pl = M.physLv, pa = 1, ph = 1;
    if (M.phys === "sword") { pa = 1.2 + 0.01 * pl; ph = 0.85; } else if (M.phys === "thunder") pa = 1 + 0.01 * pl; else if (M.phys === "blood") ph = 1.3 + 0.01 * pl;
    return { atk: pa, hp: ph };
  }
  /* Raw (suppressible) logs and their breakdown. Gear gains Heavenly Depth from its level. */
  function rawLogs(state) {
    var su = state.stoneUpgrades;
    var art = { atk: lg10(6 + upgradeValue(state, STONE_UPGRADES[0]) * (su.sword || 0)), def: lg10(2 + upgradeValue(state, STONE_UPGRADES[1]) * (su.skin || 0)),
      hp: lg10(60 + upgradeValue(state, STONE_UPGRADES[2]) * (su.meridian || 0)) };
    var sum = { atk: art.atk, def: art.def, hp: art.hp }, depth = 0, temper = 0;
    SLOTS.forEach(function (slot) {
      var it = state.equipped[slot];
      if (!it) return;
      var d = gearDepthLog(it.level), tp = itemTemperLog(it);
      if (d > depth) depth = d;
      if (tp > temper) temper = tp;
      ["atk", "def", "hp"].forEach(function (k) { var v = finiteOr(it[k], 0); if (v > 0) sum[k] = logAdd(sum[k], Math.log10(v) + d + tp); });
    });
    var lr = state.realm * Math.log10(REALM_COMBAT_MULT), lp = (su.intent || 0) * Math.log10(1 + upgradeValue(state, STONE_UPGRADES[3]));
    var owned = 0;
    QI_UPGRADES.forEach(function (u) { owned += state.qiUpgrades[u.id] || 0; });
    var lb = Math.log10(1 + owned * 0.005);
    var parts = [
      { id: "gear", label: "Arts & gear" + (depth > 0 ? " (Heavenly Depth up to ×10^" + depth.toFixed(1) + " on gear)" : "") + (temper > 0 ? " (Realm Temper up to ×10^" + temper.toFixed(2) + ")" : ""), atk: sum.atk, def: sum.def, hp: sum.hp },
      { id: "realm", label: "Realm (" + REALMS[state.realm].name + ", ×1.6 per realm)", atk: lr, def: lr, hp: lr },
      { id: "intent", label: "Killing Intent (Lv " + (su.intent || 0) + ")", atk: lp, def: 0, hp: lp },
      { id: "body", label: "Qi-tempered body (+0.5% per technique level)", atk: lb, def: lb, hp: lb }
    ];
    return { atk: sum.atk + lr + lp + lb, def: sum.def + lr + lb, hp: sum.hp + lr + lp + lb, parts: parts, depth: depth, temper: temper };
  }
  function clampLog(v) { return Math.max(-1e6, Math.min(1e6, finiteOr(v, 0))); }
  /* The unified power profile: { raw, found, atk / def / hp totals (log10), cp = log10(ATK·HP), parts, rawParts }. */
  function getPowerProfile(state) {
    var raw = rawLogs(state), parts = foundationParts(state), f = { atk: 0, hp: 0, def: 0 };
    parts.forEach(function (p) { f.atk += p.atk; f.hp += p.hp; f.def += p.def; });
    var r = { atk: clampLog(raw.atk), hp: clampLog(raw.hp), def: clampLog(raw.def) };
    f = { atk: clampLog(f.atk), hp: clampLog(f.hp), def: clampLog(f.def) };
    return { raw: r, found: f, atk: r.atk + f.atk, hp: r.hp + f.hp, def: r.def + f.def, cp: r.atk + r.hp + f.atk + f.hp,
      rawParts: raw.parts, parts: parts, depth: raw.depth, temper: raw.temper };
  }
  /* Foundation a mode adds on top of its own formula: every part not native to it, × k (default 1). */
  function modeFoundation(prof, mode, k, opt) {
    var o = { atk: 0, hp: 0, def: 0 };
    k = k === undefined ? 1 : k;
    prof.parts.forEach(function (p) {
      if (p.native === mode || (p.only && p.only !== mode) || (p.mech && opt && opt.noMech)) return;
      var kk = p.full ? 1 : k; // v9.2: realm treasure effects always count at full strength
      o.atk += p.atk * kk; o.hp += p.hp * kk; o.def += p.def * kk;
    });
    return o;
  }

  // ---------------------------------------------------------- player stats
  /* Main-game stats: raw × every foundation source. Below 1e300 (and before Heavenly Depth) this is the exact v8
     real-number product (bit-identical for saves without v9 sources); beyond, the profile's logs are soft-ceiled for
     display only — combat runs in a shifted frame (mainFrame), so nothing is thrown away. */
  function getPlayerStats(state) {
    var su = state.stoneUpgrades, prof = getPowerProfile(state);
    var atk = 6 + upgradeValue(state, STONE_UPGRADES[0]) * (su.sword || 0);
    var def = 2 + upgradeValue(state, STONE_UPGRADES[1]) * (su.skin || 0);
    var hp = 60 + upgradeValue(state, STONE_UPGRADES[2]) * (su.meridian || 0);
    SLOTS.forEach(function (slot) {
      var it = state.equipped[slot];
      if (it) { atk += it.atk || 0; def += it.def || 0; hp += it.hp || 0; }
    });
    var realmMult = Math.pow(REALM_COMBAT_MULT, state.realm);
    var power = Math.pow(1 + upgradeValue(state, STONE_UPGRADES[3]), su.intent || 0);
    var owned = 0;
    QI_UPGRADES.forEach(function (u) { owned += state.qiUpgrades[u.id] || 0; });
    var body = 1 + owned * 0.005; // qi practice tempers the body: +0.5% per qi upgrade
    var relic = 1 + getTribMainBonus(state).atk; // equipped tribulation artifact (1 until one is owned)
    var sm = srStatMult(state); // Secret Realms: enhancement pills × set bonuses (exactly 1 without them)
    var out = {
      atk: atk * realmMult * power * body * relic * sm.atk,
      def: def * realmMult * body * sm.def,
      hp: hp * realmMult * power * body * sm.hp
    };
    var ff = modeFoundation(prof, "main");
    if (ff.atk || ff.def || ff.hp) { out.atk *= Math.pow(10, Math.min(300, ff.atk)); out.def *= Math.pow(10, Math.min(300, ff.def)); out.hp *= Math.pow(10, Math.min(300, ff.hp)); }
    // Overflow region / Heavenly Depth: take the profile's logs and soft-ceil them (display numbers only).
    if (prof.depth > 0 || prof.temper > 0 || !(out.atk <= 1e300 && out.def <= 1e300 && out.hp <= 1e300)) { // v9.1: Realm Temper lives in the logs only
      out.atk = Math.pow(10, softCeilLog(prof.atk));
      out.def = Math.pow(10, softCeilLog(prof.def));
      out.hp = Math.pow(10, softCeilLog(prof.hp));
    }
    return out;
  }
  /* Uncapped main-game logs (never soft-ceiled): { atk, def, hp }. */
  function getPlayerLogs(state) { var p = getPowerProfile(state); return { atk: p.atk, def: p.def, hp: p.hp }; }
  function getFortune(state) {
    return 1 + upgradeValue(state, STONE_UPGRADES[4]) * (state.stoneUpgrades.fortune || 0);
  }
  /* Spirit-stone reward multiplier from combat: Heavenly Fortune × achievement bonuses (drop chance uses fortune only). */
  function getStoneMultiplier(state) {
    return getFortune(state) * (1 + getAchievementBonuses(state).stones) * (1 + getTribMainBonus(state).stones) * jhMult(state, "stones") * raidMult(state, "stones");
  }
  function earnStones(state, amount) {
    state.stones = safeAdd(state.stones, amount);
    state.stats.stonesEarned = safeAdd(state.stats.stonesEarned, amount);
  }

  // ---------------------------------------------------------------- enemies
  function isBoss(stage) { return stage % 10 === 0; }
  function getEnemy(stage) {
    var boss = isBoss(stage);
    var g = stage - 1, ge = stageExp(g); // ge === g up to stage 4001 (soft cap beyond)
    var name = boss ? BOSS_NAMES[(stage / 10 - 1) % BOSS_NAMES.length]
      : ENEMY_NAMES[g % ENEMY_NAMES.length];
    var img = enemyImage(name), dx = depthExp(g); // v9 Heavenly Depth (0 up to stage 4001)
    var stones = 3 * Math.pow(1.145, ge) * (boss ? 5 : 1);
    if (dx > 0) stones = Math.min(NUM_CAP, Math.pow(10, Math.min(400, Math.log10(stones) + DEPTH_STONES * dx * LOG1145)));
    return {
      name: name,
      boss: boss,
      image: img ? img.slug : null,
      imageSrc: img ? img.src : null,
      hp: 25 * Math.pow(1.17, ge) * (boss ? 3 : 1),
      atk: 4 * Math.pow(1.155, ge) * (boss ? 1.4 : 1),
      def: 1 * Math.pow(1.155, ge),
      stones: stones,
      // exact magnitudes including Heavenly Depth (log10; hp/atk/def above stop growing at the soft cap)
      hpLog: Math.log10(25 * (boss ? 3 : 1)) + (ge + DEPTH_ENEMY * dx) * LOG117,
      atkLog: Math.log10(4 * (boss ? 1.4 : 1)) + (ge + DEPTH_ENEMY * dx) * LOG1155,
      defLog: (ge + DEPTH_ENEMY * dx) * LOG1155,
      depth: DEPTH_ENEMY * dx * LOG117
    };
  }
  /* Main-game combat frame (v9). Past 1e290 (or once Heavenly Depth applies) the duel runs on every magnitude divided
     by 10^shift (an integer), so enemy HP beyond 1e308 and the player's full, un-ceiled power can meet; below that the
     frame is the plain v8 numbers (shift 0, bit-identical). combat.frame remembers the shift combat HP is stored in. */
  function mainFrame(state, stage, ctx) { // ctx (optional): { prof, p } precomputed once for many stages (stage scans)
    var e = getEnemy(stage), prof = ctx ? ctx.prof : getPowerProfile(state);
    var top = Math.max(prof.atk, prof.hp, prof.def, e.hpLog, e.atkLog);
    if (top <= 290 && !(e.depth > 0) && !(prof.depth > 0) && !(prof.temper > 0)) return { shift: 0, p: ctx ? ctx.p : getPlayerStats(state), e: e, prof: prof };
    var sh = Math.max(0, Math.ceil(top - 290)), pw = function (L) { return Math.pow(10, L - sh); };
    return { shift: sh, p: { atk: pw(prof.atk), def: pw(prof.def), hp: pw(prof.hp) },
      e: { name: e.name, boss: e.boss, hp: pw(e.hpLog), atk: pw(e.atkLog), def: pw(e.defLog), stones: e.stones }, prof: prof, enemy: e };
  }
  /* Bring stored combat HP into the current frame (stats changed, stage changed). Returns the frame. */
  function syncMainFrame(state) {
    var c = state.combat, fr = mainFrame(state, c.stage), old = finiteOr(c.frame, 0);
    if (fr.shift !== old) { var k = Math.pow(10, old - fr.shift); c.enemyHp *= k; c.playerHp *= k; c.frame = fr.shift; }
    return fr;
  }
  /* Display view of the duel in true magnitudes (log10): current / max HP of both sides, ATK, DEF. */
  function getMainView(state) {
    var c = state.combat, fr = mainFrame(state, c.stage), sh = finiteOr(c.frame, 0), e = getEnemy(c.stage);
    var L = function (v, s) { return v > 0 ? Math.log10(v) + s : -Infinity; };
    return { eHpLog: L(c.enemyHp, sh), eMaxLog: e.hpLog, eAtkLog: e.atkLog, eDefLog: e.defLog, depth: e.depth,
      pHpLog: L(c.playerHp, sh), pMaxLog: fr.prof.hp, pAtkLog: fr.prof.atk, pDefLog: fr.prof.def,
      eRatio: Math.max(0, Math.min(1, c.enemyHp / Math.max(1e-300, fr.e.hp * Math.pow(10, fr.shift - sh)))),
      pRatio: Math.max(0, Math.min(1, c.playerHp / Math.max(1e-300, fr.p.hp * Math.pow(10, fr.shift - sh)))) };
  }
  /* atk² / (atk + def), floored at 1. atk² overflows past ~1.3e154, so there the algebraically identical
     atk / (1 + def/atk) is used (the old form returned Infinity or, with Infinite atk, NaN). */
  function damage(atk, def) {
    if (!(atk > 0)) return 1;
    var sq = atk * atk, d = isFinite(sq) ? sq / (atk + def) : atk / (1 + def / atk);
    return d > 1 ? softCeil(d) : 1;
  }

  function resetFight(state) {
    var c = state.combat, fr = mainFrame(state, c.stage);
    c.frame = fr.shift;
    c.enemyHp = fr.e.hp;
    c.playerHp = fr.p.hp;
    c.playerTimer = 0;
    c.enemyTimer = 0;
    c.fightT = 0;
  }
  function setStage(state, stage) {
    stage = Math.max(1, Math.min(stage, state.combat.maxStage));
    state.combat.stage = stage;
    state.combat.recovering = 0;
    state.combat.respawn = 0;
    resetFight(state);
  }

  // ------------------------------------------------------------------ gear
  function rollRarity(rng, bonus) {
    // bonus shifts weight toward rarer tiers (bosses)
    var total = 0, weights = RARITIES.map(function (r, i) {
      var w = r.weight * (i === 0 ? 1 : 1 + bonus * i);
      total += w; return w;
    });
    var roll = rng() * total;
    for (var i = 0; i < weights.length; i++) { roll -= weights[i]; if (roll <= 0) return i; }
    return 0;
  }
  function generateItem(state, stage, rng, boss) {
    rng = rng || Math.random;
    var slot = SLOTS[Math.floor(rng() * SLOTS.length)];
    var rIdx = rollRarity(rng, boss ? 1.5 : 0);
    var r = RARITIES[rIdx];
    var p = r.mult * Math.pow(1.15, stageExp(stage - 1)) * (0.85 + rng() * 0.3);
    var item = { id: state.nextItemId++, slot: slot, rarity: r.id, rarityIdx: rIdx, level: stage, atk: 0, def: 0, hp: 0 };
    if (slot === "weapon") { item.atk = 2.5 * p; }
    else if (slot === "armor") { item.def = 1.2 * p; item.hp = 6 * p; }
    else { item.atk = 1 * p; item.hp = 5 * p; item.def = 0.4 * p; }
    var prefix = GEAR_PREFIX[Math.min(GEAR_PREFIX.length - 1, Math.floor(stage / 6))];
    var names = GEAR_NAMES[slot];
    item.name = prefix + " " + names[Math.floor(rng() * names.length)];
    return item;
  }
  function itemScore(item) {
    if (!item) return 0;
    return (item.atk || 0) * 2 + (item.def || 0) * 2.5 + (item.hp || 0) * 0.3;
  }
  /* ---- Realm treasures (v9.1, effects retuned "very powerful"). A Secret Realm item carries its source tier (item.tier)
     and realm (item.realm):
     - Realm Temper: its stats count ×10^(SR_TEMPER_K · tier) (applied when stats are read, like Heavenly Depth);
     - a realm effect of strength v(t) = 0.2 · (t/100)^0.9 per piece — no cap, it keeps growing with the tier. The pieces
       of one realm add up; 3 pieces of that realm's set resonate (×2.5). A realm's total V is worth ×(1 + V) in a duel:
       Misty / Blood on HP, Sword / Starfall on ATK, Void √(1 + V) on each (full T100 set ×2.5, T561 ×8.1, T1000 ×12.9).
       Mechanics never waste value past their natural limit: evasion stops at 90% and the rest becomes damage
       reduction, pierce past 100% becomes bonus damage, crit chance past 100% becomes crit damage, lifesteal past full HP
       becomes a shield, Void bypass approaches (never reaches) 100%: 1 − 1/(1 + V/6).
     Effects enter the unified power profile as the foundation part "srFx" (every mode); the Void bypass also lets that
     share of the raw power a Secret Realm ceiling withholds through (srSuppression). */
  var SR_TEMPER_K = 0.005, SR_TEMPER_TIER_MAX = 20000, SR_FX_K = 0.2, SR_FX_EXP = 0.9, SR_FX_SET = 2.5, SR_FX_TIER_MAX = 1e6;
  var SR_FX = {
    misty: { id: "evade", name: "Mist-Veil Evasion", glyph: "霧", stat: "HP" },
    sword: { id: "pierce", name: "Sword-Intent Pierce", glyph: "劍", stat: "ATK" },
    blood: { id: "leech", name: "Crimson Lifesteal", glyph: "血", stat: "HP" },
    star: { id: "crit", name: "Starfall Critical", glyph: "星", stat: "ATK" },
    void: { id: "bypass", name: "Hollow-Moon Transcendence", glyph: "虛", stat: "ATK & HP" }
  };
  function isSrItem(it) { return !!(it && (it.tier > 0 || it.realm || it.set || it.rarityIdx >= 5 || (SR_ITEM_NAMES[it.slot] && SR_ITEM_NAMES[it.slot].indexOf(it.name) >= 0))); }
  function itemTier(it) { return it && it.tier > 0 ? Math.min(1e7, it.tier) : 0; }
  function itemRealm(it) { return it ? (SR_BY_ID[it.realm] ? it.realm : it.set && SR_BY_ID[it.set] ? it.set : null) : null; }
  function itemTemperLog(it) { var t = itemTier(it); return t ? SR_TEMPER_K * Math.min(SR_TEMPER_TIER_MAX, t) : 0; }
  /* Strength of one piece from tier t: 0.2 · (t/100)^0.9 (T100 0.2, T251 0.46, T561 0.94, T1000 1.59). */
  function srFxPiece(t) { t = Math.max(0, Math.min(SR_FX_TIER_MAX, finiteOr(t, 0))); return t > 0 ? SR_FX_K * Math.pow(t / 100, SR_FX_EXP) : 0; }
  /* The mechanics a realm total V shows (display) — all worth exactly ×(1 + V) together. */
  function srFxDerive(rid, V) {
    V = Math.max(0, finiteOr(V, 0));
    var F = SR_FX[rid], o = { realm: rid, id: F.id, name: F.name, glyph: F.glyph, V: V, worth: 1 + V };
    if (F.id === "evade") { o.evade = Math.min(0.9, V / (1 + V)); o.dr = 1 + V > 10 ? 1 - 10 / (1 + V) : 0; }
    else if (F.id === "pierce") { o.pierce = Math.min(1, V); o.bonus = Math.max(0, V - 1); }
    else if (F.id === "leech") { o.leech = V; o.shield = Math.min(1, 0.25 * V); } // v9.2: striking a foe's whole health heals V × max HP
    else if (F.id === "crit") { o.crit = V > 0 ? Math.min(1, 0.4 * Math.sqrt(V)) : 0; o.cd = o.crit > 0 ? 1 + V / o.crit : 1; }
    else if (F.id === "bypass") o.bypass = 1 - 1 / (1 + V / 6);
    o.text = srFxText(o);
    return o;
  }
  /* One item's effect on its own: srFxDerive of its piece strength (+ .v, .tier) or null. */
  function itemFx(it) {
    var rid = itemRealm(it), t = itemTier(it);
    if (!rid || !SR_FX[rid] || !t) return null;
    var o = srFxDerive(rid, srFxPiece(t));
    o.v = o.V; o.tier = t;
    return o;
  }
  function srFxPct(v) { return v >= 10 ? formatNumber(Math.round(v * 100)) + "%" : (Math.round(v * 1000) / 10) + "%"; }
  function srFxMul(x) { return x >= 100 ? formatNumber(x) : (Math.round(x * 100) / 100).toString(); }
  function srFxText(o) {
    var w = " (" + SR_FX[o.realm].stat + " ×" + srFxMul(SR_FX[o.realm].stat === "ATK & HP" ? Math.sqrt(o.worth) : o.worth) + (SR_FX[o.realm].stat === "ATK & HP" ? " each" : "") + ")";
    if (o.id === "evade") return srFxPct(o.evade) + " chance to evade a blow" + (o.dr > 0 ? " + " + srFxPct(o.dr) + " damage reduction (past the 90% cap)" : "") + w;
    if (o.id === "pierce") return "blows ignore " + srFxPct(o.pierce) + " of enemy defence (+" + srFxPct(o.pierce) + " damage)" + (o.bonus > 0 ? " + " + srFxPct(o.bonus) + " bonus damage" : "") + w;
    if (o.id === "leech") return "lifesteal: striking away a foe's whole health heals " + srFxPct(o.leech) + " of your max HP; overflow becomes a shield of up to " + srFxPct(o.shield) + " max HP" + w;
    if (o.id === "crit") return srFxPct(o.crit) + " critical chance, crits deal ×" + srFxMul(o.cd) + w;
    if (o.id === "bypass") return srFxPct(o.bypass) + " of the power a ceiling withholds slips through (realm ceilings, Heavenly Pressure, the tribulation's compression)" + w;
    return "";
  }
  /* Totals of an equipment layout: per-realm totals V ({ misty, sword, blood, star, void }), each realm's derived
     mechanics (fx[rid]) and flat fields for readouts (evade, dr, pierce, bonus, leech, shield, crit, cd, bypass). */
  function srFxTotals(eq) {
    var V = { misty: 0, sword: 0, blood: 0, star: 0, void: 0 }, counts = setCountsOf(eq);
    SLOTS.forEach(function (sl) {
      var it = eq && eq[sl], o = itemFx(it);
      if (!o) return;
      V[o.realm] += o.v * (it.set && counts[it.set] >= 3 && it.set === o.realm ? SR_FX_SET : 1);
    });
    var tot = { V: V, fx: {}, evade: 0, dr: 0, pierce: 0, bonus: 0, leech: 0, shield: 0, crit: 0, cd: 0, bypass: 0 };
    Object.keys(V).forEach(function (rid) {
      if (!(V[rid] > 0)) return;
      var d = srFxDerive(rid, V[rid]); tot.fx[rid] = d;
      ["evade", "dr", "pierce", "bonus", "leech", "shield", "crit", "cd", "bypass"].forEach(function (k) { if (d[k] !== undefined) tot[k] = d[k]; });
    });
    return tot;
  }
  /* What the effects are worth in a duel, as log10 ATK / HP / DEF: ×(1 + V) per realm on its stat (Void: √ on both). */
  function srFxLogs(tot) {
    var V = (tot && tot.V) || {}, L = function (x) { return Math.log10(1 + Math.max(0, finiteOr(x, 0))); };
    var a = L(V.sword) + L(V.star) + 0.5 * L(V.void), h = L(V.misty) + L(V.blood) + 0.5 * L(V.void);
    return { atk: finiteOr(a, 0), hp: finiteOr(h, 0), def: 0 };
  }
  /* v9.2 — the two halves of srFxLogs. MECH: what Sword / Starfall (ATK) and Misty / Blood (HP) are worth; the modes with
     a blow-by-blow fight (Tribulation, Nine Heavens Ascent & raids, Secret Realms) deliver this half as real mechanics
     inside the fight (srFxCombat / fxOut / fxIn / fxLeech) instead of as stats. VOID: Void's √(1 + V) ATK & HP worth,
     which every mode adds as stats (and its bypass works on each mode's suppression). */
  function srFxMechLogs(tot) {
    var V = (tot && tot.V) || {}, L = function (x) { return Math.log10(1 + Math.max(0, finiteOr(x, 0))); };
    return { atk: finiteOr(L(V.sword) + L(V.star), 0), hp: finiteOr(L(V.misty) + L(V.blood), 0), def: 0 };
  }
  function srFxVoidLogs(tot) { var v = 0.5 * Math.log10(1 + Math.max(0, finiteOr(tot && tot.V && tot.V.void, 0))); return { atk: finiteOr(v, 0), hp: finiteOr(v, 0), def: 0 }; }
  /* Everything a fight needs from the equipped realm treasures. Expected values (deterministic accumulators, no rng):
       damage ×(1 + V_sword) (the defence ignored + bonus damage) · crits every 1/crit blows for ×cd (average ×(1 + V_star))
       · evade every 1/evade foe blows, the rest −dr (average taken ÷(1 + V_misty)) · lifesteal: removing a whole foe's
       health heals leech × max HP, overflow → shield (≤ shield × max HP) · bypass: share of a mode's suppression ignored. */
  function srFxCombat(eq) {
    var T = srFxTotals(eq), V = T.V, on = false;
    Object.keys(V).forEach(function (k) { if (V[k] > 0) on = true; });
    return { on: on, T: T, atk: 1 + Math.max(0, finiteOr(V.sword, 0)), pierce: T.pierce, crit: T.crit, cd: T.cd > 1 ? T.cd : 1, evade: T.evade, dr: T.dr,
      leech: T.leech, shield: T.shield, bypass: T.bypass, mech: srFxMechLogs(T), vd: srFxVoidLogs(T) };
  }
  function fxAcc(f) {
    var a = f.fxa;
    if (!a || typeof a !== "object") a = f.fxa = { c: 0, e: 0, s: 0 };
    if (!(a.c >= 0 && a.c < 2)) a.c = 0; if (!(a.e >= 0 && a.e < 2)) a.e = 0; if (!(a.s >= 0 && isFinite(a.s))) a.s = 0;
    return a;
  }
  /* Outgoing blow: returns { d, crit }. */
  function fxOut(C, f, dmg) {
    if (!C || !C.on || !(dmg > 0)) return { d: dmg, crit: false };
    var a = fxAcc(f), d = dmg * C.atk, crit = false;
    if (C.crit > 0) { a.c += C.crit; if (a.c >= 1) { a.c -= 1; d *= C.cd; crit = true; } }
    return { d: isFinite(d) ? d : dmg, crit: crit };
  }
  /* Incoming damage: evadable blows can be evaded, anything else is cut by the evade share; all of it −dr, then the
     lifesteal shield soaks. Returns
     { d, evaded, soaked }. */
  function fxIn(C, f, dmg, evadable) {
    if (!C || !C.on || !(dmg > 0)) return { d: dmg, evaded: false, soaked: 0 };
    var a = fxAcc(f);
    if (evadable && C.evade > 0) { a.e += C.evade; if (a.e >= 1) { a.e -= 1; return { d: 0, evaded: true, soaked: 0 }; } }
    // damage that cannot be dodged (burns, bolts, hazards) is blunted by the evade share instead: same average ÷(1 + V)
    var d = dmg * (1 - Math.min(0.999, C.dr || 0)) * (evadable ? 1 : 1 - Math.min(0.9, C.evade || 0)), so = 0;
    if (a.s > 0) { so = Math.min(a.s, d); a.s -= so; d -= so; }
    return { d: Math.max(0, d), evaded: false, soaked: so };
  }
  /* Lifesteal after a blow removed frac of the foe's max health: returns the new HP (overflow tops up the shield). */
  function fxLeech(C, f, frac, hp, max) {
    if (!C || !(C.leech > 0) || !(frac > 0) || !(max > 0)) return hp;
    var h = C.leech * Math.min(1, frac) * max, room = Math.max(0, max - hp);
    if (h <= room) return hp + h;
    var a = fxAcc(f); a.s = Math.min(C.shield * max, a.s + h - room);
    return max;
  }
  /* The same effects as a readout: { atk, hp } multipliers (all effects incl. Void worth) and a short mechanics list. */
  function srFxSummary(eq) {
    var C = srFxCombat(eq), T = C.T, bits = [];
    if (!C.on) return { on: false, atk: 1, hp: 1, text: "", C: C };
    if (T.V.misty > 0) bits.push("evade " + srFxPct(T.evade) + (T.dr > 0 ? " + " + srFxPct(T.dr) + " DR" : ""));
    if (T.V.sword > 0) bits.push("pierce " + srFxPct(T.pierce) + (T.bonus > 0 ? " + " + srFxPct(T.bonus) + " dmg" : ""));
    if (T.V.blood > 0) bits.push("lifesteal " + srFxPct(T.leech) + " · shield ≤" + srFxPct(T.shield));
    if (T.V.star > 0) bits.push("crit " + srFxPct(T.crit) + " ×" + srFxMul(T.cd));
    if (T.V.void > 0) bits.push("bypass " + srFxPct(T.bypass));
    return { on: true, atk: Math.pow(10, C.mech.atk + C.vd.atk), hp: Math.pow(10, C.mech.hp + C.vd.hp), text: bits.join(", "), C: C };
  }
  /* v9.1 load step: realm treasures from before the rework (no item.tier) get realm = their set (else your best realm)
     and an estimated tier = half your best clear there (at least 1), flagged tierEst. They only gain power. */
  function srInferItemTiers(s) {
    var best = (s.sr && s.sr.best) || {}, top = null;
    SR_REALMS.forEach(function (R) { if ((best[R.id] | 0) > 0 && (!top || (best[R.id] | 0) >= (best[top] | 0))) top = R.id; });
    function fix(it) {
      if (!it || typeof it !== "object" || it.tier > 0 || !isSrItem(it)) return;
      var rid = it.set && SR_BY_ID[it.set] ? it.set : SR_BY_ID[it.realm] ? it.realm : top || "misty";
      it.realm = rid; it.tier = Math.max(1, Math.floor((best[rid] | 0) / 2)); it.tierEst = true;
    }
    SLOTS.forEach(function (sl) { fix(s.equipped[sl]); });
    s.inventory.forEach(fix);
    if (s.sr) { [s.sr.claim, s.sr.last].forEach(function (c) { if (c && c.items) c.items.forEach(fix); }); if (s.sr.run && s.sr.run.items) s.sr.run.items.forEach(fix); }
  }
  /* log10 of the score including Heavenly Depth (v9: gear from deeper stages is stronger than its stored numbers)
     and Realm Temper (v9.1). */
  function itemScoreLog(item) {
    if (!item) return -1e9;
    var s = itemScore(item);
    return (s > 0 && isFinite(s) ? Math.log10(s) : s > 0 ? 308 : -1e9) + gearDepthLog(item.level) + itemTemperLog(item);
  }
  /* Effective item stats (with Heavenly Depth and Realm Temper) as log10, for display. */
  function itemStatLogs(item) {
    var d = gearDepthLog(item.level), tp = itemTemperLog(item), L = function (v) { return v > 0 ? lg10(v) + d + tp : -Infinity; };
    return { atk: L(item.atk), def: L(item.def), hp: L(item.hp), depth: d, temper: tp };
  }
  /* Score gain of equipping item. Set-aware (v8): with Secret Realm set pieces involved, the whole layout's score is
     weighed by its set factor; without any set piece this is exactly the old itemScore difference. */
  function compareItem(state, item) {
    var cur = state.equipped[item.slot];
    // v9: compared in log space (depth-aware); only the sign / ordering is used
    if (!(item.set || (cur && cur.set) || setMaxCount(state) >= 2 || itemFx(item) || itemFx(cur))) return itemScoreLog(item) - itemScoreLog(cur);
    var now = { weapon: state.equipped.weapon, armor: state.equipped.armor, talisman: state.equipped.talisman }, next = { weapon: now.weapon, armor: now.armor, talisman: now.talisman };
    next[item.slot] = item;
    var sum = function (eq) { var l = -Infinity; SLOTS.forEach(function (sl) { var v = itemScoreLog(eq[sl]); if (v > -1e9) l = logAdd(l, v); }); return l === -Infinity ? -1e9 : l; };
    // v9.1: realm effects are weighed too (their duel worth, averaged over ATK / HP / DEF like the set factor)
    var fx = function (eq) { var l = srFxLogs(srFxTotals(eq)); return (l.atk + l.hp + l.def) / 3; };
    return (sum(next) + Math.log10(equipSetFactor(next)) + fx(next)) - (sum(now) + Math.log10(equipSetFactor(now)) + fx(now));
  }
  function itemSellValue(item) {
    return Math.ceil(2 * Math.pow(1.145, stageExp((item.level | 0) - 1)) * (1 + (item.rarityIdx | 0)));
  }
  function equipItem(state, itemId) {
    var idx = -1;
    for (var i = 0; i < state.inventory.length; i++) if (state.inventory[i].id === itemId) idx = i;
    if (idx < 0) return false;
    var item = state.inventory.splice(idx, 1)[0];
    var prev = state.equipped[item.slot];
    state.equipped[item.slot] = item;
    if (prev) state.inventory.push(prev);
    // keep current hp ratio sane
    var fr = syncMainFrame(state);
    state.combat.playerHp = Math.min(state.combat.playerHp, fr.p.hp);
    return true;
  }
  function sellItem(state, itemId) {
    for (var i = 0; i < state.inventory.length; i++) {
      if (state.inventory[i].id === itemId) {
        var it = state.inventory.splice(i, 1)[0];
        earnStones(state, itemSellValue(it));
        state.stats.itemsSold++;
        return true;
      }
    }
    return false;
  }
  function sellWorse(state) {
    var count = 0, gained = 0;
    state.inventory = state.inventory.filter(function (it) {
      if (compareItem(state, it) <= 0) { count++; gained += itemSellValue(it); return false; }
      return true;
    });
    earnStones(state, gained);
    state.stats.itemsSold += count;
    return { count: count, stones: gained };
  }
  function addItem(state, item) {
    if (state.inventory.length >= getInventoryMax(state)) {
      // auto-salvage the drop if the bag is full
      earnStones(state, itemSellValue(item));
      state.stats.itemsSold++;
      return false;
    }
    state.inventory.push(item);
    return true;
  }

  /* Route a fresh drop through the automation perks.
     Returns "equipped" | "sold" | "kept" | "salvaged". */
  function handleDrop(state, item) {
    state.stats.itemsFound++;
    if (item.rarityIdx > state.stats.bestRarity) state.stats.bestRarity = item.rarityIdx;
    var better = compareItem(state, item) > 0;
    var rName = RARITIES[item.rarityIdx].name;
    if (better && perkActive(state, "autoEquip")) {
      var prev = state.equipped[item.slot];
      state.equipped[item.slot] = item;
      state.combat.playerHp = Math.min(state.combat.playerHp, syncMainFrame(state).p.hp);
      var tail = "";
      if (prev) {
        if (perkActive(state, "autoSell")) { var v = itemSellValue(prev); earnStones(state, v); state.stats.itemsSold++; tail = " (sold old " + prev.name + " for " + formatNumber(v) + ")"; }
        else if (!addItem(state, prev)) tail = " (bag full — salvaged old " + prev.name + ")";
      }
      addLog(state, "Auto-equipped " + rName + " " + item.name + tail + ".", "loot-" + item.rarity);
      return "equipped";
    }
    if (!better && perkActive(state, "autoSell")) {
      var val = itemSellValue(item);
      earnStones(state, val);
      state.stats.itemsSold++;
      addLog(state, "Auto-sold " + rName + " " + item.name + " for " + formatNumber(val) + " stones.", "loot-" + item.rarity);
      return "sold";
    }
    var kept = addItem(state, item);
    addLog(state, (kept ? "Found " : "Bag full — salvaged ") + rName + " " + item.name + ".", "loot-" + item.rarity);
    return kept ? "kept" : "salvaged";
  }

  // ---------------------------------------------------------------- combat
  function onEnemyDefeated(state, rng) {
    var c = state.combat;
    var enemy = getEnemy(c.stage);
    var reward = enemy.stones * getStoneMultiplier(state);
    earnStones(state, reward);
    c.kills++;
    if (enemy.boss) state.stats.bosses++;
    if (enemy.boss && c.stage === c.maxStage) earnInsight(state, 1 + Math.floor(c.stage / 1000), "stage boss");
    var result = { stones: reward, item: null, stage: c.stage, drop: null, mats: rollEnemyMaterials(state, c.stage, enemy, c.stage === c.maxStage) };
    var dropChance = enemy.boss ? 1 : Math.min(0.5, 0.12 * getFortune(state));
    if (rng() < dropChance) {
      var item = generateItem(state, c.stage, rng, enemy.boss);
      result.item = item;
      result.drop = handleDrop(state, item);
    }
    if (enemy.boss) addLog(state, "Slew boss " + enemy.name + " (stage " + c.stage + ") for " + formatNumber(reward) + " stones" + (Object.keys(result.mats).length ? " and " + matsText(result.mats) : "") + "!", "boss");
    if (c.stage === c.maxStage) {
      c.maxStage++;
      if (c.autoPush) c.stage++;
    } else if (c.autoPush && c.stage < c.maxStage) {
      c.stage++;
    }
    c.respawn = RESPAWN_TIME;
    return result;
  }

  /* Self-heal: a non-finite HP or timer (e.g. from an old overflowed save) would stall the duel forever
     (NaN <= 0 is false), so restart the current fight instead. */
  function repairCombat(state) {
    var c = state.combat, bad = false;
    ["playerTimer", "enemyTimer", "recovering", "respawn", "frame", "fightT"].forEach(function (k) { if (!isFinite(c[k]) || typeof c[k] !== "number") { c[k] = 0; bad = true; } });
    if (typeof c.enemyHp !== "number" || !isFinite(c.enemyHp) || typeof c.playerHp !== "number" || !isFinite(c.playerHp)) { resetFight(state); bad = true; }
    return bad;
  }
  var MAIN_DUEL_LIMIT = 180; // v9 stalemate guard (v8 duels never lasted this long: someone always died first)
  function combatStep(state, dt, rng) {
    var c = state.combat;
    rng = rng || Math.random;
    repairCombat(state);
    // v9.5: the stage stream — the Combat Book kernel runs across foes (HQ / cooldowns carry; never saved)
    var K = (c.maxStage > 10 || state.realm > 0) ? cbMainK(state) : null;
    if (K && !K.B.all.length) K = null;
    if (c.recovering > 0) {
      c.recovering -= dt;
      if (c.recovering <= 0) { c.recovering = 0; resetFight(state); }
      return;
    }
    if (c.respawn > 0) {
      c.respawn -= dt;
      if (c.respawn <= 0) {
        c.respawn = 0;
        var keepHp = c.playerHp, keepFrame = finiteOr(c.frame, 0);
        resetFight(state);
        // regain 30% hp between fights
        var maxHp = c.playerHp;
        keepHp *= Math.pow(10, keepFrame - c.frame);
        c.playerHp = Math.min(maxHp, keepHp + maxHp * 0.3);
      }
      return;
    }
    var fr = syncMainFrame(state), p = fr.p, e = fr.e;
    c.playerTimer += dt;
    c.enemyTimer += dt;
    c.fightT = finiteOr(c.fightT, 0) + dt;
    if (c.fightT > MAIN_DUEL_LIMIT) { // v9: neither side can finish (Heavenly Depth foes with huge HP) — a stalemate counts as a loss
      c.recovering = RECOVERY_TIME;
      var back = c.autoPush && c.stage > 1 && c.stage === c.maxStage;
      addLog(state, "Stalemate with " + e.name + " at stage " + c.stage + " — neither of you can finish the other. " + (back ? "Falling back to stage " + (c.stage - 1) + "…" : "Regrouping…"), "defeat");
      if (back) c.stage--;
      return;
    }
    if (K) {
      c.cbx = { dP: damage(p.atk, e.def), pHp: p.hp };
      K.auto = !(state.cb.bossCtl && isBoss(c.stage)); // stage farming is Scroll-only; "take control on boss stages" hands you the bar
      slTick(state, c, K, CB_A.main, dt);
      if (c.enemyHp <= 0) { K.bossCast = null; K.bossT = 0; onEnemyDefeated(state, rng); return; }
      // stage bosses (every 10th stage, from Qi Condensation): a telegraphed killing technique — the boss stops striking while it
      // gathers (2.5 s), then lands two blows at once (Guard −80%, Golden Bell soaks, an interrupt cancels it)
      if (isBoss(c.stage) && state.realm >= 1) {
        if (K.bossCast) {
          K.bossCast.t += dt; c.enemyTimer -= dt;
          if (K.bossCast.t >= K.bossCast.dur) {
            K.bossCast = null;
            var nk = slIn(K, CB.NUKE_BLOWS * damage(e.atk, p.def), "nuke", p.hp, c.playerHp);
            c.playerHp -= nk; mainCbLog(state, e.name + " unleashes its killing technique" + (nk > 0 ? "" : " — fully blocked") + "!");
            if (c.playerHp <= 0) {
              c.playerHp = 0; c.recovering = RECOVERY_TIME;
              var fellN = c.autoPush && c.stage > 1 && c.stage === c.maxStage;
              addLog(state, "Defeated by " + e.name + "'s killing technique at stage " + c.stage + ". " + (fellN ? "Falling back to stage " + (c.stage - 1) + " to recover…" : "Recovering…"), "defeat");
              if (fellN) c.stage--;
              return;
            }
          }
        } else if ((K.bossT = (K.bossT || 0) + dt) >= CB.NUKE_EVERY) { K.bossT = 0; K.bossCast = { c: "nuke", t: 0, dur: CB.NUKE_CAST }; mainCbLog(state, e.name + " gathers a killing technique…"); }
      }
    }
    while (c.playerTimer >= PLAYER_ATTACK_INTERVAL) {
      c.playerTimer -= PLAYER_ATTACK_INTERVAL;
      if (K) slBeat(state, c, K, CB_A.main); else c.enemyHp -= damage(p.atk, e.def);
      if (c.enemyHp <= 0) { if (K) { K.bossCast = null; K.bossT = 0; } onEnemyDefeated(state, rng); return; }
    }
    if (K && slFoeStop(c)) c.enemyTimer = Math.min(c.enemyTimer, ENEMY_ATTACK_INTERVAL * 0.999);
    while (c.enemyTimer >= ENEMY_ATTACK_INTERVAL) {
      c.enemyTimer -= ENEMY_ATTACK_INTERVAL;
      c.playerHp -= K ? slIn(K, damage(e.atk, p.def), "hit", p.hp, c.playerHp) : damage(e.atk, p.def);
      if (c.playerHp <= 0) {
        c.playerHp = 0;
        c.recovering = RECOVERY_TIME;
        // v5: while pushing, a defeat at your best stage falls back one stage — the next win pushes forward again,
        // so an idle cultivator at a wall keeps farming stones and materials instead of losing forever
        var fell = c.autoPush && c.stage > 1 && c.stage === c.maxStage;
        addLog(state, "Defeated by " + e.name + " at stage " + c.stage + ". " + (fell ? "Falling back to stage " + (c.stage - 1) + " to recover…" : "Recovering…"), "defeat");
        if (fell) c.stage--;
        return;
      }
    }
  }

  /* Analytical duel estimate (full hp, no carry-over): can player win and how long does it take? */
  function estimateFight(state, stage) {
    var fr = mainFrame(state, stage), p = fr.p, e = fr.e;
    var hitsToKill = Math.max(1, Math.ceil(e.hp / damage(p.atk, e.def)));
    var kb = cbKillBeats(cbMainTable(state), e.hp / damage(p.atk, e.def)); // v9.5: the rotation table (skills in strike units)
    if (kb) hitsToKill = kb.mean;
    var killTime = hitsToKill * PLAYER_ATTACK_INTERVAL;
    var hitsToDie = Math.max(1, Math.ceil(p.hp / damage(e.atk, p.def)));
    var dieTime = hitsToDie * ENEMY_ATTACK_INTERVAL;
    return { win: killTime < dieTime, time: killTime + RESPAWN_TIME };
  }

  /* ---- Martial Trials stage finder: "Best" (the frontier) and "Most efficient" (highest stone rate you can farm forever).
     The estimate replays combatStep's rules exactly (same frame, same damage(), same attack intervals): you hit every
     PLAYER_ATTACK_INTERVAL, the foe every ENEMY_ATTACK_INTERVAL and your blow lands first on a tie; a kill is followed by
     RESPAWN_TIME and a 30%-of-max heal. A stage is "reliable" when one fight costs no more than that heal (and never a
     stalemate), so farming it never loses — HP can only settle, not drain. Among reliable stages the one with the most
     stones per second (log10) wins; drops and materials are reported alongside (boss stages always drop). */
  var MAIN_REGEN = 0.3, EFF_SCAN_FULL = 6000, EFF_SCAN_STEP_TARGET = 3000;
  function mainStageCtx(state) { return { prof: getPowerProfile(state), p: getPlayerStats(state), stoneLog: lg10(getStoneMultiplier(state)), fortune: getFortune(state) }; }
  function mainStageEstimate(state, stage, ctx) {
    ctx = ctx || mainStageCtx(state);
    stage = Math.max(1, Math.floor(stage));
    var fr = mainFrame(state, stage, ctx), p = fr.p, e = fr.e, en = fr.enemy || fr.e;
    var dP = damage(p.atk, e.def), dE = damage(e.atk, p.def);
    var hits = Math.ceil(e.hp / dP);
    if (!(hits >= 1)) hits = 1;
    var kill = hits * PLAYER_ATTACK_INTERVAL, killMax = kill;
    // v9.5: with Combat Book skills the strike count comes from the rotation table (mean over start offsets; the worst offset
    // decides HP loss / reliability, so the estimate stays conservative)
    var kb = ctx.cbT === undefined ? (ctx.cbT = cbMainTable(state)) : ctx.cbT;
    if (kb && hits > 1) { var kk = cbKillBeats(kb, e.hp / dP); if (kk) { hits = kk.mean; kill = kk.mean * PLAYER_ATTACK_INTERVAL; killMax = kk.max * PLAYER_ATTACK_INTERVAL; } }
    var taken = Math.max(0, Math.ceil(killMax / ENEMY_ATTACK_INTERVAL - 1e-9) - 1); // foe blows that land before yours kills
    var loss = taken * dE / p.hp;                                                   // share of max HP one fight costs
    var win = isFinite(kill) && killMax <= MAIN_DUEL_LIMIT && loss < 1;
    var reliable = win && loss <= MAIN_REGEN + 1e-12;
    var cycle = kill + RESPAWN_TIME;
    var stonesLog = lg10(en.stones) + ctx.stoneLog;
    var drop = en.boss ? 1 : Math.min(0.5, 0.12 * ctx.fortune);
    return { stage: stage, boss: !!en.boss, hits: hits, kill: kill, cycle: cycle, loss: loss, win: win, reliable: reliable,
      stonesLog: stonesLog, rateLog: win ? stonesLog - Math.log10(cycle) : -Infinity, dropsPerMin: win ? 60 * drop / cycle : 0 };
  }
  function bestStage(state) { return Math.max(1, Math.floor(finiteOr(state.combat.maxStage, 1))); }
  function findEfficientStage(state) {
    var max = bestStage(state), ctx = mainStageCtx(state), best = null, fallback = null, n = 0, seen = {};
    function consider(s) {
      s = Math.max(1, Math.min(max, Math.floor(s)));
      if (seen[s]) return; seen[s] = 1; n++;
      var est = mainStageEstimate(state, s, ctx);
      if (est.reliable) { if (!best || est.rateLog > best.rateLog + 1e-12 || (Math.abs(est.rateLog - best.rateLog) <= 1e-12 && s > best.stage)) best = est; }
      else if (est.win && (!fallback || est.loss < fallback.loss)) fallback = est;
    }
    if (max <= EFF_SCAN_FULL) { for (var s = 1; s <= max; s++) consider(s); }
    else {
      // coarse pass (plus every boss stage next to a sample), then a full pass around the leader
      var step = Math.ceil(max / EFF_SCAN_STEP_TARGET);
      for (var c = max; c >= 1; c -= step) { consider(c); consider(Math.floor(c / 10) * 10); consider(Math.ceil(c / 10) * 10); }
      consider(1);
      var mid = best ? best.stage : fallback ? fallback.stage : max;
      for (var f = mid - 2 * step - 10; f <= mid + 2 * step + 10; f++) if (f >= 1 && f <= max) consider(f);
    }
    var pick = best || fallback || mainStageEstimate(state, 1, ctx);
    return { stage: pick.stage, est: pick, reliable: !!(best), best: max, evaluated: n };
  }
  /* Jumps used by the Martial Trials buttons. Best keeps your Push setting (pushing on from the frontier, or holding it);
     Most efficient turns Push off, otherwise the next kill would walk you away from the farm stage. */
  function goBestStage(state) {
    var b = bestStage(state);
    if (state.combat.stage === b) return false;
    setStage(state, b);
    return true;
  }
  function goEfficientStage(state, found) {
    found = found || findEfficientStage(state);
    var same = state.combat.stage === found.stage && !state.combat.autoPush;
    if (same) return false;
    if (state.combat.stage !== found.stage) setStage(state, found.stage);
    state.combat.autoPush = false;
    return true;
  }

  function tick(state, dt, rng) {
    if (!(dt > 0) || !isFinite(dt)) return;
    rng = rng || Math.random;
    gainQi(state, getQiPerSec(state) * dt);
    state.stats.playTime += dt;
    state.stats.realmTime += dt;
    // sub-step combat so large frames stay accurate
    var remaining = dt;
    var t = state.trib;
    while (remaining > 0) {
      var step = Math.min(0.1, remaining);
      combatStep(state, step, rng);
      if (t.fight && !t.fight.done) tribStep(state, step);
      if (state.nh.unlocked) nhSubStep(state, step);
      if (state.sr.run) srSubStep(state, step);
      remaining -= step;
    }
    var cbk = cbState(state); // v9.5: Combat Book grants (progress / first clears) once a second
    cbk.chkT = finiteOr(cbk.chkT, 0) + dt;
    if (cbk.chkT >= 1) { cbk.chkT = 0; cbCheckSources(state, false); }
    var tribUnlock = checkTribUnlock(state);
    var ascUnlock = checkAscUnlock(state);
    var nhUnlock = checkNhUnlock(state);
    var srUnlock = checkSrUnlock(state);
    nhTick(state, dt);
    srTick(state, dt);
    var jhUnlock = checkJhUnlock(state);
    if (jhOn(state)) jhAdvance(state, dt, dt);
    // auto-challenge: restart the selected trial a moment after the last one ended
    if (t.autoRetry && t.unlocked && t.fight && t.fight.done) {
      t.retryTimer -= dt;
      if (t.retryTimer <= 0) startTribFight(state);
    }
    // throttled automation
    state.autoBuyTimer = (state.autoBuyTimer || 0) + dt;
    if (state.autoBuyTimer >= AUTO_BUY_INTERVAL) {
      state.autoBuyTimer = 0;
      autoBuy(state);
    }
    tribAutoStep(state, dt); // Tribulation-side automation (own throttle, TRIB_AUTO_INTERVAL)
    // alchemy: furnace timer, Wind-Chasing boost countdown, Furnace Spirit auto-refine
    var refined = furnaceStep(state, dt);
    if (state.alch.boostT > 0) state.alch.boostT = Math.max(0, state.alch.boostT - dt);
    autoAlchemy(state);
    var broke = false;
    if (perkActive(state, "autoBreak") && canBreakthrough(state)) broke = breakthrough(state);
    return { unlocked: checkAchievements(state), breakthrough: broke, tribUnlock: tribUnlock, ascUnlock: ascUnlock, nhUnlock: nhUnlock, srUnlock: srUnlock, jhUnlock: jhUnlock, refined: refined };
  }

  // ------------------------------------------------------ heavenly tribulation
  /* Endgame raid ladder, unlocked when the lifetime best stage reaches TRIB_UNLOCK_STAGE.
     Tribulation fights use their own normalised stat block so the huge main-game numbers never leak in;
     v9: main-game power feeds in through the unified power profile — raw power at TRIB_RAW_K per order of magnitude
     (tribRawLog) and every foundation source at full strength (see getPowerProfile).
     Everything under state.trib survives breakthrough. The live fight (state.trib.fight) is transient:
     it is never resumed after a reload and never progresses offline. */
  var TRIB_UNLOCK_STAGE = 1000;
  var TRIB_TIME_LIMIT = 60; // seconds per fight
  var TRIB_ENRAGE_AT = 45; // boss damage ramps after this
  var TRIB_ENRAGE_RAMP = 0.15; // +15% boss damage per second of enrage
  /* v9 main-power factor (replaces the plain stage factor; capped at 1e200) = frontier × overpower:
       frontier  = 1.002^(best stage − 1000)                          (as before: pushing main stages lifts you)
       overpower = 10^(TRIB_RAW_K × orders of raw ATK·HP above the foe at your best stage)   (never below 1)
     so both pushing further and out-growing your frontier (gear, arts, Killing Intent, realms) raise tribulation power.
     Foundation (trees, artifacts, Ascension, Domains, relics, pills, forge …) adds on top at full strength. */
  var TRIB_STAGE_GROWTH = 1.002, TRIB_RAW_K = 0.005;
  function tribParLog(state) { var e = getEnemy(Math.max(1, Math.floor(finiteOr(state.combat.maxStage, 1)))); return e.hpLog + e.atkLog - (e.boss ? Math.log10(3 * 1.4) : 0); }
  function tribFrontierLog(state) { return Math.min(1e6, Math.max(0, finiteOr(state.combat.maxStage, 1) - TRIB_UNLOCK_STAGE)) * Math.log10(TRIB_STAGE_GROWTH); }
  /* v9.2: the Void set's bypass releases that share of the raw power this compression withholds, read at
     TRIB_VOID_READ (2%, four times the normal rate) — at 100% read a T561 set would add ~10^22 to every tribulation stat
     on a save far past its frontier, dwarfing every other realm. */
  var TRIB_VOID_READ = 0.02;
  function tribOverLog(state, prof) {
    var over = Math.max(0, finiteOr(prof.raw.atk + prof.raw.hp - tribParLog(state), 0)), by = srFxTotals(state.equipped).bypass || 0;
    return Math.max(0, TRIB_RAW_K * over + TRIB_VOID_READ * by * (1 - TRIB_RAW_K) * over);
  }
  function tribRawLog(prof, state) { return Math.max(0, Math.min(200, tribFrontierLog(state) + tribOverLog(state, prof))); }
  var TRIB_LOSS_SHARE = 0.6; // a loss pays this share of the clear reward, scaled by progress
  var TRIB_FIRST_CLEAR_MULT = 2;
  var TRIB_TIER_HP = 3, TRIB_TIER_ATK = 2, TRIB_TIER_ESSENCE = 2.5; // per ladder loop (Tier II, III, ...)
  var TRIB_ASC_SOFT_TK = 14, TRIB_ASC_TIER_HP = 2.2, TRIB_ASC_TIER_ATK = 1.6, TRIB_ASC_TIER_ESSENCE = 3.2; // Tier XVI+ loops (only reachable after Ascension unlocks at 120 clears)
  var TRIB_ATTUNE_CHANNEL = 1.5; // seconds of no strikes when re-attuning mid-fight
  var TRIB_RETRY_DELAY = 3;
  var TRIB_LOG_MAX = 8;
  var TRIB_BASE_SKILL_SLOTS = 2;
  var TRIB_MAIN_PER_CLEAR = 0.02; // +2% qi & spirit stones per tribulation boss cleared (ladder position)
  var TRIB_IMAGE_DIR = "assets/tribulation/";

  var ELEMENTS = [
    { id: "metal", name: "Metal", glyph: "金" },
    { id: "wood", name: "Wood", glyph: "木" },
    { id: "water", name: "Water", glyph: "水" },
    { id: "fire", name: "Fire", glyph: "火" },
    { id: "earth", name: "Earth", glyph: "土" }
  ];
  var ELEMENT_IDS = ELEMENTS.map(function (e) { return e.id; });
  // shield element -> the element that overcomes it (five-phase 克 cycle)
  var COUNTER = { metal: "fire", wood: "metal", water: "earth", fire: "water", earth: "wood" };
  function elementName(id) { for (var i = 0; i < ELEMENTS.length; i++) if (ELEMENTS[i].id === id) return ELEMENTS[i].name; return "None"; }

  /* hp/atk/def/essence are Tier I values. Mechanic blocks:
     shield {pct of HP, reform s} · surge {every s, pct of your max HP as true damage}
     regen {pct HP/s, burst pct of max HP that withers it, suppress s, floor: cannot drop below this HP share unless withered}
     tidal {every s, slow per stack, max} · burn {pct max HP/s per stack, max} · rebirth {hp, window s}
     armor {def × while shielded} · reflect {every, dur, pct} · will {drain/s} · cycle {every s} */
  var TRIB_BOSSES = [
    { slug: "nine-heavens-thunder-cloud", name: "Nine Heavens Thunder Cloud", glyph: "雷", element: null, hp: 5200, atk: 55, def: 10, essence: 40,
      surge: { every: 7, pct: 0.25 } },
    { slug: "myriad-sword-sovereign", name: "Myriad Sword Sovereign", glyph: "劍", element: "metal", hp: 5000, atk: 75, def: 15, essence: 45,
      shield: { pct: 0.9, reform: 9 } },
    { slug: "thornvine-ancestor", name: "Thornvine Ancestor", glyph: "藤", element: "wood", hp: 8000, atk: 85, def: 20, essence: 55,
      shield: { pct: 0.3, reform: 15 }, regen: { pct: 0.035, burst: 0.05, suppress: 6, floor: 0.3 } },
    { slug: "abyssal-flood-dragon", name: "Abyssal Flood Dragon", glyph: "龍", element: "water", hp: 9000, atk: 110, def: 25, essence: 65,
      shield: { pct: 0.6, reform: 10 }, tidal: { every: 4, slow: 0.15, max: 6 } },
    { slug: "vermilion-flame-phoenix", name: "Vermilion Flame Phoenix", glyph: "鳳", element: "fire", hp: 10000, atk: 120, def: 25, essence: 80,
      shield: { pct: 0.4, reform: 12 }, burn: { pct: 0.012, max: 8 }, rebirth: { hp: 0.6, window: 4 } },
    { slug: "mountain-bearing-titan", name: "Mountain-Bearing Titan", glyph: "山", element: "earth", hp: 12000, atk: 150, def: 40, essence: 95,
      shield: { pct: 0.6, reform: 10 }, armor: 8 },
    { slug: "mirror-heart-demon-lord", name: "Mirror Heart Demon Lord", glyph: "鏡", element: null, hp: 18000, atk: 150, def: 30, essence: 115,
      reflect: { every: 10, dur: 4, pct: 1.5 }, will: { drain: 4 } },
    { slug: "heavenly-dao-arbiter", name: "Heavenly Dao Arbiter", glyph: "道", element: "cycle", hp: 22000, atk: 160, def: 35, essence: 140,
      shield: { pct: 0.2, reform: 12 }, cycle: { every: 12 }, surge: { every: 9, pct: 0.18 }, reflect: { every: 16, dur: 3, pct: 0.5 }, will: { drain: 2 } }
  ];
  TRIB_BOSSES.forEach(function (b) { b.image = TRIB_IMAGE_DIR + b.slug + ".jpg"; });

  /* Growth trees (Tribulation Essence). Cost = ceil(baseCost × growth^level), like the other upgrades. */
  var TRIB_TREES = [
    { id: "body", name: "Body Tempering", glyph: "體" },
    { id: "dao", name: "Dao Comprehension", glyph: "悟" },
    { id: "soul", name: "Divine Soul", glyph: "魂" }
  ];
  var TRIB_UPGRADES = [
    { id: "bones", tree: "body", name: "Thunder-Forged Bones", desc: "+8% Lightning Resistance (diminishing, max 90%)", baseCost: 8, growth: 1.4 },
    { id: "marrow", tree: "body", name: "Jade Marrow", desc: "×1.1 max HP, ×1.06 DEF (compounding)", baseCost: 10, growth: 1.4 },
    { id: "fist", tree: "body", name: "Heaven-Defying Fist", desc: "×1.1 tribulation attack (compounding)", baseCost: 10, growth: 1.4 },
    { id: "metal", tree: "dao", name: "Metal Attunement", desc: "Shatters Wood shields", baseCost: 15, growth: 1.5, element: true },
    { id: "wood", tree: "dao", name: "Wood Attunement", desc: "Shatters Earth shields", baseCost: 15, growth: 1.5, element: true },
    { id: "water", tree: "dao", name: "Water Attunement", desc: "Shatters Fire shields", baseCost: 15, growth: 1.5, element: true },
    { id: "fire", tree: "dao", name: "Fire Attunement", desc: "Shatters Metal shields", baseCost: 15, growth: 1.5, element: true },
    { id: "earth", tree: "dao", name: "Earth Attunement", desc: "Shatters Water shields", baseCost: 15, growth: 1.5, element: true },
    { id: "sea", tree: "soul", name: "Sea of Consciousness", desc: "+25 Will", baseCost: 10, growth: 1.45 },
    { id: "tranquil", tree: "soul", name: "Tranquil Heart", desc: "+0.6 Will regen/s", baseCost: 12, growth: 1.45 },
    { id: "mind", tree: "soul", name: "Unshakable Mind", desc: "+10% debuff resistance: burn, tide, will drain (diminishing, max 90%)", baseCost: 10, growth: 1.45 }
  ];
  var TRIB_ELEM_DMG = 0.06; // +6% HP damage per level of the attuned element
  var TRIB_COUNTER_BASE = 1, TRIB_COUNTER_PER = 0.15; // shield damage × with the overcoming element
  var TRIB_OFF_SHIELD = 0.12, TRIB_SAME_SHIELD = 0.05; // wrong element barely scratches; same element almost nothing

  /* Active skills: auto-fire on cooldown when equipped + auto-cast is on (or press to trigger). Level 1 is free;
     upgrades cost essence. Five-Element Cycle unlocks once the Mirror Heart Demon Lord (ladder 7) has fallen. */
  var TRIB_SKILLS = [
    { id: "palm", name: "Thunder Palm", glyph: "掌", desc: "Burst strike for ×5 attack (+0.75 per level). Suppresses regeneration, denies rebirth.", baseCost: 20, growth: 1.5, unlock: 0 },
    { id: "guard", name: "Guard Stance", glyph: "守", desc: "4s window (+0.4s/lv) cutting all damage — surges & reflect too — by 70% (+3%/lv, max 92%).", baseCost: 20, growth: 1.5, unlock: 0 },
    { id: "purify", name: "Purify", glyph: "淨", desc: "Clears burn & tide stacks, restores 20 Will (+8/lv) and 8% HP (+1%/lv).", baseCost: 20, growth: 1.5, unlock: 0 },
    { id: "cycle", name: "Five-Element Cycle", glyph: "輪", desc: "Instantly attunes to the element that overcomes the current shield; +25% damage for 4s (+0.5s/lv).", baseCost: 60, growth: 1.5, unlock: 7 },
    // unlocks with Immortal Ascension (120 clears = Tier XV complete); the tXV achievement adds the slot for it
    { id: "sever", name: "Heaven-Severing Sword", glyph: "斬", desc: "A severing slash for ×10 attack (+1.2 per level) that always counts as the countering element and ignores half the boss's DEF.", baseCost: 2e7, growth: 1.5, unlock: 8 * 15 }
  ];
  function skillSpec(id, lv) {
    lv = Math.max(1, lv | 0);
    var k = lv - 1;
    if (id === "palm") return { cd: Math.max(6, 10 - 0.25 * k), mult: 5 + 0.75 * k };
    if (id === "guard") return { cd: Math.max(7, 12 - 0.3 * k), dur: 4 + 0.4 * k, red: Math.min(0.92, 0.7 + 0.03 * k) };
    if (id === "purify") return { cd: Math.max(7, 14 - 0.5 * k), will: 20 + 8 * k, heal: 0.08 + 0.01 * k };
    if (id === "cycle") return { cd: Math.max(5, 9 - 0.5 * k), dur: 4 + 0.5 * k, bonus: 0.25 };
    if (id === "sever") return { cd: Math.max(12, 20 - 0.4 * k), mult: 10 + 1.2 * k };
    return { cd: 10 };
  }

  /* Artifacts: only tribulation bosses drop them (guaranteed on each first clear; later tiers refine the same
     artifact to a higher level). One artifact slot. Tribulation stats + a small main-game bonus while equipped. */
  var TRIB_ARTIFACTS = [
    { id: "thunderPearl", boss: 0, name: "Thunder-Cloud Pearl", glyph: "雷", stats: { lightRes: 0.15, atk: 0.05 }, main: { qi: 0.10 } },
    { id: "swordTalisman", boss: 1, name: "Myriad-Sword Talisman", glyph: "劍", stats: { atk: 0.25 }, main: { atk: 0.10 } },
    { id: "heartSeed", boss: 2, name: "Thornvine Heart-Seed", glyph: "藤", stats: { burst: 0.5, hp: 0.10 }, main: { qi: 0.10 } },
    { id: "dragonPearl", boss: 3, name: "Abyssal Dragon Pearl", glyph: "龍", stats: { debuffRes: 0.25, will: 20 }, main: { stones: 0.10 } },
    { id: "phoenixPlume", boss: 4, name: "Vermilion Phoenix Plume", glyph: "鳳", stats: { hp: 0.25, revive: 0.3 }, main: { stones: 0.10 } },
    { id: "mountainSeal", boss: 5, name: "Mountain-Bearing Seal", glyph: "山", stats: { guard: 0.1, def: 0.5 }, main: { atk: 0.10 } },
    { id: "heartMirror", boss: 6, name: "Heart-Mirror Shard", glyph: "鏡", stats: { will: 40, reflectRed: 0.4 }, main: { qi: 0.15 } },
    { id: "arbiterScale", boss: 7, name: "Scale of the Dao Arbiter", glyph: "道", stats: { elem: 2, atk: 0.15 }, main: { qi: 0.10, stones: 0.10 } }
  ];
  var ART_STAT_TEXT = {
    lightRes: function (v) { return "+" + Math.round(v * 100) + "% lightning res"; },
    atk: function (v) { return "+" + Math.round(v * 100) + "% attack"; },
    hp: function (v) { return "+" + Math.round(v * 100) + "% HP"; },
    def: function (v) { return "+" + Math.round(v * 100) + "% DEF"; },
    burst: function (v) { return "+" + Math.round(v * 100) + "% burst"; },
    debuffRes: function (v) { return "+" + Math.round(v * 100) + "% debuff res"; },
    will: function (v) { return "+" + Math.round(v) + " Will"; },
    revive: function (v) { return "cheat death once (" + Math.round(v * 100) + "% HP)"; },
    guard: function (v) { return "Guard +" + Math.round(v * 100) + "% soak"; },
    reflectRed: function (v) { return "−" + Math.round(v * 100) + "% reflect taken"; },
    elem: function (v) { return "+" + v + " element levels"; }
  };
  function findArtifact(id) { for (var i = 0; i < TRIB_ARTIFACTS.length; i++) if (TRIB_ARTIFACTS[i].id === id) return TRIB_ARTIFACTS[i]; return null; }
  /* Scale factor for an owned artifact: +25% per refinement level above 1, × achievement artifact power. */
  function artifactScale(state, level) { return (1 + 0.25 * Math.max(0, level - 1)) * (1 + getAchievementBonuses(state).artifactPower); }
  function artifactStats(state, art, level) {
    var k = artifactScale(state, level), out = {};
    Object.keys(art.stats).forEach(function (key) {
      var v = art.stats[key];
      if (key === "revive") out[key] = Math.min(0.5, v * k);
      else if (key === "elem") out[key] = Math.max(1, Math.round(v * k));
      else if (key === "lightRes" || key === "debuffRes" || key === "reflectRed" || key === "guard") out[key] = Math.min(0.6, v * k);
      else out[key] = v * k;
    });
    return out;
  }
  function artifactMain(state, art, level) {
    var k = artifactScale(state, level), out = {};
    Object.keys(art.main).forEach(function (key) { out[key] = art.main[key] * k; });
    return out;
  }
  function artifactText(state, art, level) {
    var st = artifactStats(state, art, level), mn = artifactMain(state, art, level), parts = [];
    Object.keys(st).forEach(function (k) { parts.push(ART_STAT_TEXT[k](st[k])); });
    var m = [];
    if (mn.qi) m.push("+" + Math.round(mn.qi * 100) + "% qi");
    if (mn.stones) m.push("+" + Math.round(mn.stones * 100) + "% stones");
    if (mn.atk) m.push("+" + Math.round(mn.atk * 100) + "% ATK");
    return { trib: parts.join(" · "), main: m.join(" · ") };
  }

  function createTribState() {
    var t = {
      unlocked: false, // lifetime best stage reached TRIB_UNLOCK_STAGE (sticky)
      unseen: false, // tab badge until the Tribulation tab is first opened
      essence: 0,
      ladder: 0, // tribulation bosses cleared = index of the next uncleared ladder boss
      selected: 0, // ladder index chosen to fight (0..ladder)
      levels: {}, // growth tree levels
      skillLv: { palm: 1, guard: 1, purify: 1, cycle: 0, sever: 0 },
      equippedSkills: ["palm", "guard"],
      autoCast: { palm: true, guard: true, purify: true, cycle: true, sever: true },
      attune: null, // element id
      artifacts: {}, // artifact id -> refinement level
      artifact: null, // equipped artifact id
      holdBack: true, // stop striking during reflect phases unless Guard is up
      autoRetry: false,
      retryTimer: 0,
      stats: { attempts: 0, clears: 0, essenceEarned: 0, surges: 0, flawless: 0, swift: 0, harmonized: {},
        streak: 0, bestStreak: 0, lowHp: 0, mirrorNoGuard: 0, manualArbiter: 0 },
      asc: createAscState(), // Immortal Ascension (inert until 120 clears)
      fight: null,
      last: null // summary of the last finished fight
    };
    TRIB_UPGRADES.forEach(function (u) { t.levels[u.id] = 0; });
    return t;
  }

  function tribUnlocked(state) { return !!(state.trib && state.trib.unlocked); }
  /* Unlock the tab once lifetime best stage >= 1000. Returns true exactly once (for the toast). */
  function checkTribUnlock(state) {
    var t = state.trib;
    if (t.unlocked || state.combat.maxStage < TRIB_UNLOCK_STAGE) return false;
    t.unlocked = true;
    t.unseen = true;
    addLog(state, "Thunder rolls across nine heavens — the Heavenly Tribulation descends upon you. (Stage " + TRIB_UNLOCK_STAGE + " reached)", "trib");
    return true;
  }
  function markTribSeen(state) { state.trib.unseen = false; }

  function getTribLevel(state, id) { return state.trib.levels[id] | 0; }
  function getTribSkillSlots(state) { return TRIB_BASE_SKILL_SLOTS + getAchievementBonuses(state).skillSlot; }
  function skillUnlocked(state, id) { var d = findDef(TRIB_SKILLS, id); return !!d && state.trib.ladder >= d.unlock; }
  function getEssenceMultiplier(state) { return (1 + getAchievementBonuses(state).essence) * jhMult(state, "essence") * raidMult(state, "essence"); }
  function artifactsOwned(state) { var n = 0; TRIB_ARTIFACTS.forEach(function (a) { if (state.trib.artifacts[a.id] > 0) n++; }); return n; }

  /* Main-game feedback: +2% qi & stones per ladder boss cleared, plus the equipped artifact's main bonus. */
  function getTribMainBonus(state) {
    var b = { qi: 0, stones: 0, atk: 0 }, t = state.trib;
    if (!t) return b;
    b.qi = b.stones = TRIB_MAIN_PER_CLEAR * t.ladder;
    var art = t.artifact && findArtifact(t.artifact);
    if (art && t.artifacts[art.id] > 0) {
      var m = artifactMain(state, art, t.artifacts[art.id]);
      b.qi += m.qi || 0; b.stones += m.stones || 0; b.atk += m.atk || 0;
    }
    return b;
  }

  function getTribStats(state) {
    var t = state.trib, L = t.levels, prof = getPowerProfile(state);
    // v9 main-power factor (replaces the stage factor): 10^(TRIB_RAW_K × raw orders above a stage-1000 foe), <= 1e200
    // v9.2: realm treasure mechanics run inside the fight (P.fx), so their stat worth is left out here (noMech)
    var sfl = tribRawLog(prof, state), sf = Math.pow(10, sfl), fo = modeFoundation(prof, "trib", 1, { noMech: true });
    var a = { atk: 0, hp: 0, def: 0, lightRes: 0, debuffRes: 0, will: 0, burst: 0, revive: 0, guard: 0, reflectRed: 0, elem: 0 };
    var art = t.artifact && findArtifact(t.artifact);
    if (art && t.artifacts[art.id] > 0) { var st = artifactStats(state, art, t.artifacts[art.id]); Object.keys(st).forEach(function (k) { a[k] += st[k]; }); }
    // Immortal Ascension: every factor below is exactly 1 / +0 while Ascension is locked (bit-identical to v3)
    var M = getAscMods(state), pl = M.physLv, pw = 1;
    var rb = 1 + POST_REALM_TRIB * Math.max(0, state.realm - ASC_REALM); // realms beyond Immortal Ascension (1 below them)
    var pf = physiqueFactors(M), pa = rb * pf.atk, ph = rb * pf.hp; // v9: physique stacks with realm tempering (it used to replace it)
    var ep = (1 + getAchievementBonuses(state).tribPower) * (state.nh && state.nh.relicEq ? 1 + relicBonus(state).trib : 1); // endless ranks; Celestial Relic affix
    if (M.phys === "stillness") pw = 1 + 0.01 * pl + (pl >= 10 ? 0.3 : 0);
    var fa = Math.pow(10, Math.min(200, fo.atk)), fh = Math.pow(10, Math.min(200, fo.hp)), fd = Math.pow(10, Math.min(200, fo.def));
    return {
      stageFactor: sf, rawLog: sfl, foreign: fo, // v9: stageFactor = main-power factor (kept under its old name)
      atk: softCeil(100 * sf * Math.pow(1.1, L.fist | 0) * (1 + a.atk) * (1 + M.atk) * pa * ep * fa),
      hp: softCeil(2000 * sf * Math.pow(1.1, L.marrow | 0) * (1 + a.hp) * (1 + M.hp) * ph * ep * fh),
      def: softCeil(25 * sf * Math.pow(1.06, L.marrow | 0) * (1 + a.def) * (1 + M.def) * fd),
      lightRes: Math.min(0.9, 1 - Math.pow(0.92, L.bones | 0) + a.lightRes),
      debuffRes: Math.min(0.9, 1 - Math.pow(0.9, L.mind | 0) + a.debuffRes),
      willMax: (30 + 25 * (L.sea | 0) + a.will + M.will) * pw,
      willRegen: 0.6 * (L.tranquil | 0) + M.willRegen,
      burst: 1 + a.burst,
      revive: a.revive,
      guardBonus: a.guard,
      reflectRed: Math.min(0.8, a.reflectRed + M.reflectRed),
      elemBonus: a.elem + (M.phys === "chaos" ? (pl >= 5 ? 3 : 2) : 0),
      // Ascension-only fight factors (neutral when locked; only read when a fight carries f.asc)
      palmMult: 1 + M.palm, shieldDmg: 1 + M.shieldDmg + (M.phys === "chaos" ? 0.01 * pl : 0), haste: 1 + M.haste,
      cdr: Math.min(0.4, M.cdr), guardDur: M.guardDur, surgeMult: Math.max(0.4, 1 - M.surgeRed), critMult: 2 + M.critDmg,
      essenceMult: 1 + M.essence, mods: M, fx: srFxCombat(state.equipped)
    };
  }
  /* Effective level of an element (artifact bonus only applies to elements you have actually learned). */
  function elementLevel(state, el, stats) {
    var lv = getTribLevel(state, el);
    return lv > 0 ? lv + ((stats || getTribStats(state)).elemBonus || 0) : 0;
  }
  function shieldMultiplier(state, attune, shieldEl, stats, f) {
    if (!shieldEl) return 1;
    stats = stats || getTribStats(state);
    var cursed = f && f.asc && f.asc.decrees.cursed ? 0.5 : 1;
    if (attune && COUNTER[shieldEl] === attune) return (TRIB_COUNTER_BASE + TRIB_COUNTER_PER * elementLevel(state, attune, stats)) * cursed;
    var v = attune === shieldEl ? TRIB_SAME_SHIELD : TRIB_OFF_SHIELD, M = stats.mods;
    if (M && M.phys === "chaos") { // Five-Element Chaos Body: wrong elements still bite
      v *= attune === shieldEl ? 3 : 2.5;
      if (M.physLv >= 50 && attune) v = Math.max(v, 0.7 * (TRIB_COUNTER_BASE + TRIB_COUNTER_PER * elementLevel(state, attune, stats)) * cursed);
    }
    return v;
  }

  /* Boss for ladder index n (0-based): boss n % 8 at Tier floor(n / 8) + 1. */
  function getTribBoss(n) {
    n = Math.max(0, n | 0);
    var i = n % TRIB_BOSSES.length, tier = Math.floor(n / TRIB_BOSSES.length) + 1, b = TRIB_BOSSES[i];
    var tk = tier - 1, atkS = Math.pow(TRIB_TIER_ATK, tk), hpS = Math.pow(TRIB_TIER_HP, tk), essS = Math.pow(TRIB_TIER_ESSENCE, tk);
    if (tk > TRIB_ASC_SOFT_TK) { // beyond Tier XV the heavens judge the Dao, not raw might: gentler loops (only reachable after Ascension)
      var ex = tk - TRIB_ASC_SOFT_TK;
      atkS = Math.pow(TRIB_TIER_ATK, TRIB_ASC_SOFT_TK) * Math.pow(TRIB_ASC_TIER_ATK, ex);
      hpS = Math.pow(TRIB_TIER_HP, TRIB_ASC_SOFT_TK) * Math.pow(TRIB_ASC_TIER_HP, ex);
      essS = Math.pow(TRIB_TIER_ESSENCE, TRIB_ASC_SOFT_TK) * Math.pow(TRIB_ASC_TIER_ESSENCE, ex);
    }
    return {
      n: n, index: i, tier: tier, def: b, slug: b.slug, name: b.name, glyph: b.glyph, image: b.image, element: b.element,
      hp: softCeil(b.hp * hpS), atk: softCeil(b.atk * atkS), bdef: softCeil(b.def * atkS),
      essence: softCeil(b.essence * essS),
      surgePct: b.surge ? Math.min(0.45, b.surge.pct * (1 + 0.1 * tk)) : 0,
      willDrain: b.will ? b.will.drain * (1 + 0.25 * tk) : 0
    };
  }
  function tierNumeral(n) { var r = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"]; return r[n - 1] || String(n); }

  /* Ink-seal mechanic tags for the boss card: { id, label, tip }. */
  function getTribMechanics(n) {
    var B = getTribBoss(n), b = B.def, out = [];
    if (b.shield) {
      if (b.element === "cycle") out.push({ id: "cycle", label: "Five-Element Shield — shifts every " + b.cycle.every + "s",
        tip: "Its barrier (" + Math.round(b.shield.pct * 100) + "% of HP) changes element every " + b.cycle.every + "s: Metal → Wood → Water → Fire → Earth, re-forming each time. Re-attune to the overcoming element, or equip Five-Element Cycle." });
      else out.push({ id: "shield", el: b.element, label: elementName(b.element) + " Shield — needs " + elementName(COUNTER[b.element]),
        tip: "A " + elementName(b.element) + " barrier worth " + Math.round(b.shield.pct * 100) + "% of its HP absorbs damage first. " + elementName(COUNTER[b.element]) +
          " attunement shatters it (×" + TRIB_COUNTER_BASE + " +" + TRIB_COUNTER_PER + " per level); any other element barely scratches it (×" + TRIB_OFF_SHIELD + "). Re-forms " + b.shield.reform + "s after breaking." });
    }
    if (b.surge) out.push({ id: "surge", label: "Lightning Surge — pierces defence",
      tip: "Every " + b.surge.every + "s a bolt deals " + Math.round(B.surgePct * 100) + "% of your max HP, ignoring DEF. Only Lightning Resistance (Body Tempering) and Guard Stance reduce it." });
    if (b.regen) out.push({ id: "regen", label: "Regeneration — burst to suppress",
      tip: "Heals " + (b.regen.pct * 100).toFixed(1) + "% max HP per second. Any single hit worth ≥" + Math.round(b.regen.burst * 100) + "% of its max HP (Thunder Palm) withers it for " + b.regen.suppress + "s. Deep roots: while not withered it cannot be cut below " + Math.round(b.regen.floor * 100) + "% HP." });
    if (b.tidal) out.push({ id: "tidal", label: "Tidal Pressure — slows strikes",
      tip: "Every " + b.tidal.every + "s a stack of tide slows your strikes by " + Math.round(b.tidal.slow * 100) + "% (max " + b.tidal.max + "). Purify washes it away; debuff resistance softens it." });
    if (b.burn) out.push({ id: "burn", label: "Burning Plumage — burn",
      tip: "Each talon strike adds a burn stack: " + (b.burn.pct * 100).toFixed(1) + "% of your max HP per second per stack (max " + b.burn.max + "). Purify clears it." });
    if (b.rebirth) out.push({ id: "rebirth", label: "Rebirth — finish with a burst",
      tip: "At 0 HP it rises once from the ashes with " + Math.round(b.rebirth.hp * 100) + "% HP and a fresh shield — unless a Thunder Palm struck within the last " + b.rebirth.window + "s." });
    if (b.armor) out.push({ id: "armor", label: "Mountain Skin — ×" + b.armor + " DEF",
      tip: "While its Earth shield stands its defence is ×" + b.armor + ". Break the shield with Wood to expose it." });
    if (b.reflect) out.push({ id: "reflect", label: "Reflect " + Math.round(b.reflect.pct * 100) + "%",
      tip: "Every " + b.reflect.every + "s a " + b.reflect.dur + "s mirror phase returns " + Math.round(b.reflect.pct * 100) + "% of damage you deal as true damage. Guard Stance soaks it; 'Hold back' stops striking into the mirror." });
    if (b.will) out.push({ id: "will", label: "Will Drain " + fmtRate(B.willDrain) + "/s",
      tip: "Drains " + fmtRate(B.willDrain) + " Will per second. At 0 Will you are lost to the heart demon and the trial fails. Divine Soul (Will, regen, resistance) and Purify hold it off." });
    out.push({ id: "enrage", label: "Enrage " + TRIB_ENRAGE_AT + "s",
      tip: "After " + TRIB_ENRAGE_AT + "s its damage ramps +" + Math.round(TRIB_ENRAGE_RAMP * 100) + "% per second; at " + TRIB_TIME_LIMIT + "s the trial ends in failure." });
    return out;
  }
  function fmtRate(v) { return (Math.round(v * 10) / 10).toString(); }

  function tribUpgradeCost(state, id) { var d = findDef(TRIB_UPGRADES, id); return d ? upgradeCost(d, getTribLevel(state, id)) : Infinity; }
  function buyTribUpgrade(state, id) {
    var d = findDef(TRIB_UPGRADES, id), t = state.trib;
    if (!d || !t.unlocked) return false;
    var cost = upgradeCost(d, t.levels[id] | 0);
    if (t.essence < cost) return false;
    t.essence -= cost;
    t.levels[id] = (t.levels[id] | 0) + 1;
    if (d.element && !t.attune) t.attune = id; // first element learned becomes the attunement
    return true;
  }
  /* v9.5 Unified Combat: Tribulation techniques are Combat Book skills (Thunder Palm → palm, Guard Stance → guard, Purify →
     pureHeart, Five-Element Cycle → cycle, Heaven-Severing Sword → heavenSplit). Their Tribulation effect level is 3·(Book level) − 2;
     levels cost Martial Insight 悟. trib.skillLv / equippedSkills are kept read-only for one version (cb.legacy). */
  function tribEffLv(state, id) { var b = CB_TRIB_BOOK[id], st = b && cbSkills(state)[b]; return st ? Math.max(1, 3 * Math.max(1, st.lv) - 2) : 0; }
  function tribBookLv(state, id) { var b = CB_TRIB_BOOK[id], st = b && cbSkills(state)[b]; return st ? st.lv : 0; }
  function tribEquipped(state) {
    var B = cbBuild(state, "trib"), out = [];
    B.all.forEach(function (b) { var n = B.nat[b]; if (n) out.push(n); });
    return out;
  }
  function tribSkillCost(state, id) { var b = CB_TRIB_BOOK[id]; if (!b || !findDef(TRIB_SKILLS, id)) return Infinity; return cbSkills(state)[b] ? cbSkillCost(state, b) : cbLevelCost(1); }
  function upgradeTribSkill(state, id) {
    var d = findDef(TRIB_SKILLS, id), b = CB_TRIB_BOOK[id];
    if (!d || !b || !skillUnlocked(state, id)) return false;
    if (!cbSkills(state)[b]) { var c0 = cbLevelCost(1), cb = cbState(state); if (!(cb.insight >= c0)) return false; cb.insight -= c0; cbGrant(state, b, "Tribulation", true); return true; }
    return cbLevelSkill(state, b);
  }
  /* Equip / unequip a technique in the Tribulation loadout (creates the Tribulation override from what it inherits). */
  function toggleTribSkill(state, id) {
    var b = CB_TRIB_BOOK[id]; if (!b) return false;
    var cb = cbState(state), L = cbLoadout(state, "trib"), ids = L.ids.slice(), ult = L.ult, isU = RAID_SK[b].ult;
    if (isU ? ult === b : ids.indexOf(b) >= 0) { if (isU) ult = null; else ids.splice(ids.indexOf(b), 1); cbSetLoadout(state, "trib", ids, ult); return true; }
    if (!skillUnlocked(state, id) || !cbSkills(state)[b]) return false;
    if (isU) ult = b; else { if (ids.length >= cbSlotsFor(state, "trib")) return false; ids.push(b); }
    cbSetLoadout(state, "trib", ids, ult);
    return true;
  }
  function setTribAutoCast(state, id, on) { if (!findDef(TRIB_SKILLS, id)) return false; state.trib.autoCast[id] = !!on; return true; }
  function equipArtifact(state, id) {
    var t = state.trib;
    if (id === null) { t.artifact = null; return true; }
    if (!findArtifact(id) || !(t.artifacts[id] > 0)) return false;
    t.artifact = id;
    return true;
  }
  function selectTribBoss(state, n) {
    var t = state.trib;
    if (t.fight && !t.fight.done) return false;
    t.selected = Math.max(0, Math.min(t.ladder, n | 0));
    return true;
  }

  /* Set attunement. Before a fight: instant. During a fight: TRIB_ATTUNE_CHANNEL seconds without strikes. */
  function setAttunement(state, el) {
    var t = state.trib;
    if (el !== null && (ELEMENT_IDS.indexOf(el) < 0 || getTribLevel(state, el) < 1)) return false;
    if (t.attune === el) return true;
    t.attune = el;
    var f = t.fight;
    if (f && !f.done) {
      var X = f.asc;
      if (X && X.keys.decisive) { f.channel = 0; X.crit = 2; fightLog(f, "Decisive Turn — " + elementName(el) + " at once; crit window!", "skill"); return true; }
      f.channel = TRIB_ATTUNE_CHANNEL;
      if (X) f.channel *= (X.decrees.cursed ? 2 : 1) * (X.phys === "chaos" && X.lv >= 25 ? 0.5 : 1);
      fightLog(f, "Re-attuning to " + elementName(el) + "…", "info");
    }
    return true;
  }

  function fightLog(f, msg, type) {
    f.log.unshift({ t: Math.round(f.t * 10) / 10, msg: msg, type: type || "info" });
    if (f.log.length > TRIB_LOG_MAX) f.log.length = TRIB_LOG_MAX;
  }
  function currentShieldEl(f) { return f.shieldEl; }

  function startTribFight(state, n) {
    var t = state.trib;
    if (!t.unlocked) return null;
    cbCheckSources(state, true); // v9.5: the Book is current (the Tribulation kit on a fresh unlock)
    if (typeof n === "number") selectTribBoss(state, n);
    var B = getTribBoss(t.selected), P = getTribStats(state), b = B.def;
    var f = {
      n: B.n, t: 0, bossHp: B.hp, bossMax: B.hp,
      shieldMax: b.shield ? B.hp * b.shield.pct : 0, shield: b.shield ? B.hp * b.shield.pct : 0, shieldDown: 0,
      shieldEl: b.element === "cycle" ? ELEMENT_IDS[0] : b.element, cycleIdx: 0, cycleT: 0,
      playerMax: P.hp, playerHp: P.hp, willMax: b.will ? P.willMax : 0, will: b.will ? P.willMax : 0,
      pTimer: 0, bTimer: 0, surgeT: 0, reflectT: 0, reflectOn: 0, tidalT: 0,
      tidal: 0, burn: 0, regenOff: 0, burstMark: -99, reborn: false, revived: false,
      cds: {}, guardT: 0, cycleBuff: 0, channel: 0,
      dmg: 0, hpLost: 0, reflectTaken: 0, surges: 0, breaks: {},
      done: false, won: false, reason: "", essence: 0, log: [],
      limit: TRIB_TIME_LIMIT, enrageAt: TRIB_ENRAGE_AT, autoCasts: 0, noGuard: true,
      asc: null, // Immortal Ascension fight state (keystones, physique, decrees); null while Ascension is locked
      dom: null, domCrit: 0, domChain: 0, domRefused: false // Nine Heavens Dao Domain effects (null until a Domain path with nodes is active)
    };
    var K = slInit(state, "trib", f, { foeEl: f.shieldEl }); // v9.5: the Combat Book kernel (Tribulation loadout / Scroll)
    Object.keys(K.B.sk).forEach(function (id) { var k = K.B.sk[id]; if (k.nat) f.cds[k.nat] = 0; });
    f.noGuard = !K.B.all.some(function (id) { return RAID_SK[id].role === "defense"; }); // "no defensive technique in the loadout"
    t.fight = f;
    t.retryTimer = 0;
    t.stats.attempts++;
    fightLog(f, "The " + B.name + " descends (Tier " + tierNumeral(B.tier) + ").", "boss");
    var J = jhsInit(state, f); // v9.3 Jianghu companion support / Heart-Burning Blood Art
    if (J && J.cost > 0) { f.playerHp = Math.max(1, f.playerHp - J.cost * f.playerMax); fightLog(f, "Heart-Burning Blood Art: you burn 10% of your blood for power.", "skill"); }
    if (J && J.open > 0) { var jo = Math.min(f.bossHp * 0.999, J.open * f.bossMax); f.bossHp -= jo; f.dmg += jo; fightLog(f, J.n + " opens with a strike (" + Math.round(J.open * 100) + "% of its HP).", "skill"); }
    if (ascUnlocked(state)) initFightAsc(state, f, B, P);
    if (nhUnlocked(state)) { var Dm = getDomainMods(state); if (Dm.path || Dm.path2) f.dom = Dm; }
    return f;
  }
  function retreatTribFight(state) {
    var f = state.trib.fight;
    if (!f || f.done) return false;
    endTribFight(state, false, "You withdrew from the trial.");
    return true;
  }

  /* Can a skill be cast right now (equipped, unlocked, off cooldown, fight live)? */
  function canCastSkill(state, id) {
    var t = state.trib, f = t.fight;
    var K = f && slGet(state, "trib", f), b = CB_TRIB_BOOK[id];
    return !!f && !f.done && !!b && !!K.B.sk[b] && skillUnlocked(state, id) && tribEffLv(state, id) > 0 && !(f.cds[id] > 0) &&
      !(id === "purify" && f.asc && f.asc.decrees.sealed);
  }
  function castTribSkill(state, id) {
    if (!canCastSkill(state, id)) return false;
    var t = state.trib, f = t.fight, B = getTribBoss(f.n), P = getTribStats(state), sp = skillSpec(id, tribEffLv(state, id)), X = f.asc;
    f.cds[id] = sp.cd; TEL_TS = id;
    if (X) f.cds[id] *= skillCdMult(f, P, id);
    if (id === "palm") {
      var patk = palmAtk(f, P, sp), charged = X ? X.charges : 0;
      var dealt = strikeBoss(state, f, B, P, patk, true);
      fightLog(f, "Thunder Palm! " + formatNumber(dealt) + " damage" + (charged ? " (conduit ×" + charged + ")" : "") + ".", "skill");
      if (X) {
        X.charges = 0;
        if (X.keys.echo && !f.done) { var ed = strikeBoss(state, f, B, P, patk * 0.4, true); fightLog(f, "…Echoing Thunder rolls again — " + formatNumber(ed) + " more.", "skill"); }
      }
    } else if (id === "guard") {
      var dur = sp.dur;
      if (X) dur = (dur + P.guardDur) * (X.phys === "stillness" ? 1.3 : 1);
      f.guardT = dur;
      fightLog(f, "Guard Stance raised (" + dur.toFixed(1) + "s).", "skill");
    } else if (id === "purify") {
      var cleared = f.burn + f.tidal;
      f.burn = 0; f.tidal = 0;
      if (f.willMax) {
        if (X && X.keys.heartfire && f.will + sp.will > f.willMax) X.overflow += f.will + sp.will - f.willMax;
        f.will = Math.min(f.willMax, f.will + sp.will);
      }
      f.playerHp = Math.min(f.playerMax, f.playerHp + f.playerMax * sp.heal);
      fightLog(f, "Purify" + (cleared ? " washes away " + cleared + " stack" + (cleared === 1 ? "" : "s") : "") + (f.willMax ? ", Will restored" : "") + ".", "skill");
      if (X) {
        if (X.keys.rend && f.shield > 0 && B.def.shield) {
          var strip = f.shieldMax * 0.35;
          if (strip >= f.shield) { f.shield = 0; f.shieldDown = B.def.shield.reform; fightLog(f, "Cleansing Rend tears the " + elementName(f.shieldEl) + " shield away!", "break"); onShieldBreak(state, f, B, P); }
          else { f.shield -= strip; fightLog(f, "Cleansing Rend strips a layer from the shield.", "break"); }
        }
        if (X.awaken === "dragonPearl") X.hasteBuff = 4;
      }
    } else if (id === "cycle") {
      var want = f.shield > 0 && f.shieldEl ? COUNTER[f.shieldEl] : null, turned = false;
      if (want && getTribLevel(state, want) > 0 && t.attune !== want) { t.attune = want; f.channel = 0; turned = true; }
      f.cycleBuff = sp.dur;
      fightLog(f, "Five-Element Cycle turns" + (want && t.attune === want ? " to " + elementName(want) : "") + ".", "skill");
      if (X && turned && X.keys.decisive) { X.crit = 2; fightLog(f, "Decisive Turn — crit window!", "skill"); }
    } else if (id === "sever") {
      var sv = strikeBoss(state, f, B, P, P.atk * sp.mult, true, SEVER_OPT);
      fightLog(f, "Heaven-Severing Sword! " + formatNumber(sv) + " damage.", "skill");
    }
    return true;
  }
  var SEVER_OPT = { counter: true, pierce: 0.5 };
  /* Thunder Palm attack value (keystones / conduit charges / Palm nodes only once Ascension is active). */
  function palmAtk(f, P, sp) {
    var a = P.atk * sp.mult * P.burst, X = f.asc;
    if (X) { a *= P.palmMult * (X.keys.rivers ? 0.6 : 1); if (X.charges) a *= 1 + 0.6 * X.charges; }
    return a;
  }
  function skillCdMult(f, P, id) {
    var X = f.asc, k = 1 - P.cdr;
    if (X.phys === "thunder" && id === "palm") k *= X.lv >= 5 ? 0.7 : 0.8;
    if (X.phys === "stillness" && id === "purify" && X.lv >= 5) k *= 0.75;
    return k;
  }
  /* Sensible auto-cast rules (each skill is only considered when equipped with auto-cast on). */
  function autoCastWanted(state, id, f, B) {
    var b = B.def, t = state.trib;
    if (id === "palm" || id === "sever") {
      if (f.reflectOn > 0) {
        if (!(f.guardT > 0)) return false; // never burst into the mirror unguarded
        // even guarded, hold the burst if its reflection would be lethal (unless it finishes the boss)
        var P = getTribStats(state), sp = skillSpec(id, tribEffLv(state, id));
        var est = id === "palm" ? previewStrike(state, f, B, P, palmAtk(f, P, sp), true) : previewStrike(state, f, B, P, P.atk * sp.mult, true, SEVER_OPT);
        var refl = est.reflect * (id === "palm" && f.asc && f.asc.keys.echo ? 1.4 : 1);
        if (!est.kills && refl >= f.playerHp) return false;
      }
      return true;
    }
    if (id === "guard") {
      if (b.reflect && (f.reflectOn > 0 || b.reflect.every - f.reflectT < 0.4)) return true;
      if (b.surge && b.surge.every - f.surgeT < 0.5) return true;
      if (f.asc && f.asc.decrees.storm && 8 - f.asc.stormT < 0.5) return true;
      if (!b.reflect && !b.surge) return f.playerHp < f.playerMax * 0.75 || f.t > TRIB_ENRAGE_AT;
      return f.t > TRIB_ENRAGE_AT && f.playerHp < f.playerMax * 0.5;
    }
    if (id === "purify") return f.burn >= 3 || f.tidal >= 3 || (f.willMax > 0 && f.will < f.willMax * 0.5) || f.playerHp < f.playerMax * 0.35;
    if (id === "cycle") {
      if (!(f.shield > 0) || !f.shieldEl) return false;
      var want = COUNTER[f.shieldEl];
      return getTribLevel(state, want) > 0 || t.attune === want;
    }
    return false;
  }

  /* Side-effect-free forecast of one strike: damage it would deal (shield + HP actually removed), whether it
     would drop the boss to 0 and the reflected damage it would cost right now (mirror phase, guard, relics). */
  function previewStrike(state, f, B, P, atk, burst, opt) {
    var b = B.def, t = state.trib;
    opt = opt || {};
    var def = bossDef(f, B, opt);
    var raw = damage(atk, def) * (f.cycleBuff > 0 ? 1.25 : 1);
    raw *= 1 + TRIB_ELEM_DMG * (t.attune ? elementLevel(state, t.attune, P) : 0);
    if (f.asc) raw *= ascDamageMult(f, P);
    var dealt = 0, hp = f.bossHp, pierced = 0;
    if (f.shield > 0) {
      if (f.asc && f.asc.keys.pierce) { pierced = raw * 0.3; raw -= pierced; }
      var m = fightShieldMult(state, f, P, opt), sd = raw * m;
      if (sd < f.shield) { dealt += sd; raw = 0; } else { dealt += f.shield; raw = (sd - f.shield) / m; }
      raw += pierced;
    }
    if (raw > 0) {
      var before = Math.max(0, hp), withered = b.regen && burst && raw >= b.regen.burst * f.bossMax;
      hp -= raw;
      if (b.regen && b.regen.floor && !(f.regenOff > 0) && !withered && hp < f.bossMax * b.regen.floor) hp = Math.min(before, f.bossMax * b.regen.floor);
      dealt += before - Math.max(0, hp);
    }
    var reflect = b.reflect && f.reflectOn > 0 && !opt.noReflect ? dealt * b.reflect.pct * (1 - P.reflectRed) * guardFactor(state, f, P) : 0;
    if (f.asc && f.asc.phys === "stillness") reflect *= 0.6;
    return { dealt: dealt, kills: hp <= 0, reflect: reflect };
  }
  /* Boss DEF for a strike: Mountain Skin while shielded; Iron Heavens decree, Sword Bone / Severing pierce. */
  function bossDef(f, B, opt) {
    var b = B.def, d = B.bdef * (b.armor && f.shield > 0 ? b.armor : 1), X = f.asc;
    if (X) {
      if (X.decrees.iron) d *= 3;
      if (X.phys === "sword") d *= X.lv >= 25 ? 0.5 : 0.7;
      if (opt && opt.pierce) d *= 1 - opt.pierce;
    }
    return d;
  }
  /* Shield multiplier for this fight's strike: counter-forcing strikes, shield-damage nodes. */
  function fightShieldMult(state, f, P, opt) {
    var t = state.trib, m = shieldMultiplier(state, t.attune, f.shieldEl, P, f);
    if (f.asc) {
      if (opt && opt.counter && f.shieldEl) {
        var ce = COUNTER[f.shieldEl];
        m = Math.max(m, (TRIB_COUNTER_BASE + TRIB_COUNTER_PER * elementLevel(state, ce, P)) * (f.asc.decrees.cursed ? 0.5 : 1));
      }
      m *= P.shieldDmg;
    }
    return m;
  }
  function ascDamageMult(f, P) {
    var X = f.asc, k = 1;
    if (X.harvest) k *= 1 + 0.1 * X.harvest;
    if (X.thunder > 0) k *= 1 + 0.15 * X.thunder;
    if (X.crit > 0) k *= P.critMult;
    if (X.chaosBuff > 0) k *= 1.25;
    return k;
  }
  /* Apply one strike (normal or burst) to the boss through shield → HP. Returns HP+shield damage dealt. */
  function strikeBoss(state, f, B, P, atk, burst, opt) {
    var b = B.def, t = state.trib, X = f.asc;
    opt = opt || {};
    var def = bossDef(f, B, opt);
    var raw = damage(atk, def) * (f.cycleBuff > 0 ? 1.25 : 1);
    var lv = t.attune ? elementLevel(state, t.attune, P) : 0;
    raw *= 1 + TRIB_ELEM_DMG * lv;
    if (X) raw *= ascDamageMult(f, P);
    var Dm = f.dom, chainHit = 0;
    if (Dm) { // Dao Domains: Sword crits (deterministic), Thunder chains (true damage after the strike)
      if (Dm.crit > 0) { f.domCrit += Dm.crit; if (f.domCrit >= 1) { f.domCrit -= 1; raw *= 2 + Dm.critDmg; } }
      if (Dm.chain > 0 && !burst) { f.domChain += Dm.chain; if (f.domChain >= 1) { f.domChain -= 1; chainHit = raw * (0.5 + Dm.chainPct); } }
    }
    var fxo = fxOut(P.fx, f, raw); raw = fxo.d; // v9.2 realm treasures: Sword pierce / bonus damage, Starfall crits
    if (fxo.crit && P.fx.crit < 1) tribFxLog(f, "fxcrit", "Starfall critical!");
    raw = jhsOut(state, f, raw); // v9.3 Jianghu: Strategist battle plan, Heart-Burning Blood Art
    var total = 0, landed = 0, pierced = 0; // landed = shield + HP actually removed (no overkill), the basis for reflection
    if (f.shield > 0) {
      if (X && X.keys.pierce) { pierced = raw * 0.3; raw -= pierced; } // Separating Pure from Turbid
      if (Dm && Dm.pierce > 0) { var vp = raw * Dm.pierce; pierced += vp; raw -= vp; } // Void Domain
      var m = fightShieldMult(state, f, P, opt), sd = raw * m;
      if (sd < f.shield) { f.shield -= sd; total += sd; landed += sd; raw = 0; }
      else {
        total += f.shield; landed += f.shield;
        raw = (sd - f.shield) / m;
        f.shield = 0;
        f.shieldDown = b.shield.reform;
        var countered = t.attune && COUNTER[f.shieldEl] === t.attune;
        if (countered) f.breaks[f.shieldEl] = true;
        fightLog(f, elementName(f.shieldEl) + " shield shattered" + (countered ? " by " + elementName(t.attune) + "!" : "."), "break");
        if (X) onShieldBreak(state, f, B, P);
      }
      raw += pierced;
    }
    if (raw > 0) {
      if (b.regen && burst && raw >= b.regen.burst * f.bossMax) {
        if (!(f.regenOff > 0)) fightLog(f, "Regeneration withered for " + b.regen.suppress + "s.", "break");
        f.regenOff = b.regen.suppress;
      }
      if (X && X.decrees.regen && burst) { if (!(X.dRegenOff > 0)) fightLog(f, "Undying Heavens withered for 4s.", "break"); X.dRegenOff = 4; }
      var before = Math.max(0, f.bossHp);
      f.bossHp -= raw;
      // deep roots: an un-withered regenerator cannot be cut below its floor
      if (b.regen && b.regen.floor && !(f.regenOff > 0) && f.bossHp < f.bossMax * b.regen.floor) f.bossHp = Math.min(before, f.bossMax * b.regen.floor);
      f.dmg += Math.max(0, before - Math.max(0, f.bossHp));
      landed += Math.max(0, before - Math.max(0, f.bossHp));
      total += raw;
    }
    if (burst) f.burstMark = f.t;
    if (TELF !== null && landed > 0) TELF(f, TEL_K || (burst ? TEL_TS || "skill" : "basic"), landed, "u"); // AAA Phase 5 telemetry (legacy Tribulation strikes; render-only)
    if (landed > 0 && P.fx && P.fx.leech > 0 && !f.done) f.playerHp = fxLeech(P.fx, f, landed / Math.max(1e-300, f.bossMax), f.playerHp, f.playerMax); // Crimson lifesteal
    if (Dm && Dm.execute > 0 && !f.done && f.bossHp > 0 && f.bossHp < f.bossMax * Dm.execute) { f.bossHp = 0; fightLog(f, "Heaven-Severing Verdict — executed!", "skill"); }
    // Resolve the boss first: a killing blow wins even if its reflection would have been lethal
    // (the boss reaching 0 HP in the same tick as, or before, the player's death counts as a clear).
    if (f.bossHp <= 0 && !f.done) bossZero(state, f, B);
    if (!f.done && b.reflect && f.reflectOn > 0 && landed > 0 && !opt.noReflect) {
      var pre = landed * b.reflect.pct * (1 - P.reflectRed);
      var back = pre * guardFactor(state, f, P);
      if (X && X.phys === "stillness") { back *= 0.6; pre *= 0.6; }
      if (Dm && Dm.reversal) { back *= 0.5; pre *= 0.5; }
      f.reflectTaken += back;
      hurtPlayer(state, f, P, back, "reflect");
      if (X && !f.done) {
        if (X.keys.ward && f.guardT > 0 && pre > back) { // Mirror Ward: half the soaked reflection heals
          f.playerHp = Math.min(f.playerMax, f.playerHp + (pre - back) * 0.5);
          ascLog(f, "ward", "Mirror Ward turns the reflection into healing.", "skill", 4);
        }
        if (X.awaken === "heartMirror" && back > 0) { ascTrueDamage(state, f, B, back * 0.4); ascLog(f, "mret", "Mirror Return hurls the reflection back.", "skill", 4); }
      }
    }
    if (chainHit > 0 && !f.done) ascTrueDamage(state, f, B, chainHit);
    return total;
  }
  /* Direct HP damage (bypasses shield & DEF, never reflected). */
  function ascTrueDamage(state, f, B, amount) {
    if (f.done || !(amount > 0)) return;
    var before = Math.max(0, f.bossHp);
    f.bossHp -= amount;
    f.dmg += Math.max(0, before - Math.max(0, f.bossHp));
    if (f.bossHp <= 0) bossZero(state, f, B);
  }
  function ascLog(f, key, msg, type, every) {
    var X = f.asc;
    if (X.logT[key] !== undefined && f.t - X.logT[key] < every) return;
    X.logT[key] = f.t;
    fightLog(f, msg, type);
  }
  function guardFactor(state, f, P) {
    if (!(f.guardT > 0)) return 1;
    var sp = skillSpec("guard", tribEffLv(state, "guard"));
    return 1 - Math.min(0.95, sp.red + (P.guardBonus || 0));
  }
  function hurtPlayer(state, f, P, amount, kind) {
    if (f.done || !(amount > 0)) return;
    if (f.cbk) { amount = slIn(f.cbk, amount, kind, f.playerMax, f.playerHp); if (!(amount > 0)) return; }
    var X = f.asc;
    if (X) amount = ascMitigate(f, amount, kind);
    if (kind !== "reflect") { // v9.3 Jianghu companion: Vanguard takes blows, Sage wards the opening, Healer's emergency heal
      var ji = jhsIn(state, f, amount, f.playerHp, f.playerMax, f.t, kind === "hit");
      if (ji.heal > 0) { f.playerHp = Math.min(f.playerMax, f.playerHp + ji.heal); fightLog(f, f.jhs.n + " heals you (+" + Math.round(ji.heal / f.playerMax * 100) + "% HP).", "skill"); }
      if (ji.absorbed) { tribFxLog(f, "jhabs", f.jhs.n + " takes the blow for you."); return; }
      amount = ji.d;
      if (!(amount > 0)) return;
    }
    if (P && P.fx && P.fx.on && kind !== "reflect") { // v9.2 realm treasures: Mist-Veil evasion / damage reduction, lifesteal shield
      var fi = fxIn(P.fx, f, amount, kind === "hit");
      if (fi.evaded) { tribFxLog(f, "fxev", "Mist-Veil — the blow finds only mist."); return; }
      amount = fi.d;
      if (!(amount > 0)) return;
    }
    if (f.dom && f.dom.ret > 0 && kind !== "reflect") { ascTrueDamage(state, f, getTribBoss(f.n), amount / Math.max(1e-9, f.playerMax) * f.dom.ret * f.bossMax * 0.25); if (f.done) return; } // Karma Domain
    f.playerHp -= amount;
    f.hpLost += amount;
    if (f.playerHp <= 0) {
      if (P.revive > 0 && !f.revived) {
        f.revived = true; f.playerHp = f.playerMax * P.revive;
        fightLog(f, "The Phoenix Plume flares — you cheat death!", "skill");
        if (X && X.awaken === "phoenixPlume") {
          f.playerHp = f.playerMax;
          fightLog(f, "Nirvana Flame — reborn whole, the boss is scorched!", "skill");
          ascTrueDamage(state, f, getTribBoss(f.n), 0.05 * f.bossMax);
        }
        return;
      }
      if (f.dom && f.dom.undying && !f.domRefused) { f.domRefused = true; f.playerHp = f.playerMax * 0.4; fightLog(f, "Undying Spring — death is refused!", "skill"); return; }
      if (X && X.keys.undying && !X.refused) { X.refused = true; f.playerHp = f.playerMax * 0.3; fightLog(f, "Undying Root — death is refused!", "skill"); return; }
      if (X && X.phys === "blood" && X.lv >= 50 && !X.reborn) { X.reborn = true; f.playerHp = f.playerMax * 0.5; fightLog(f, "Blood Rebirth — your blood will not stop!", "skill"); return; }
      f.playerHp = 0;
      endTribFight(state, false, "Struck down by the tribulation.");
    }
  }
  function tribFxLog(f, key, msg) { if (!f.fxl) f.fxl = {}; if (f.fxl[key] !== undefined && f.t - f.fxl[key] < 6) return; f.fxl[key] = f.t; fightLog(f, msg, "skill"); }
  function bossZero(state, f, B) {
    var b = B.def;
    if (b.rebirth && !f.reborn) {
      if (f.t - f.burstMark <= b.rebirth.window) {
        fightLog(f, "Thunder-seared — its ashes cannot rekindle!", "break");
      } else {
        f.reborn = true;
        f.bossHp = f.bossMax * b.rebirth.hp;
        if (b.shield) { f.shield = f.shieldMax; f.shieldDown = 0; }
        fightLog(f, B.name + " is reborn from the ashes!", "boss");
        return;
      }
    }
    f.bossHp = 0;
    endTribFight(state, true, B.name + " is vanquished!");
  }

  /* One sub-step (<= 0.1 s) of the live tribulation fight. */
  function tribStep(state, dt) {
    TEL_TS = null;
    var t = state.trib, f = t.fight;
    if (!f || f.done) return;
    var B = getTribBoss(f.n), b = B.def, P = getTribStats(state), X = f.asc;
    var limit = f.limit || TRIB_TIME_LIMIT, enrageAt = typeof f.enrageAt === "number" ? f.enrageAt : TRIB_ENRAGE_AT;
    f.t += dt;
    if (f.t >= limit) { endTribFight(state, false, "Time ran out — the clouds disperse."); return; }
    var enrage = f.t > enrageAt ? 1 + TRIB_ENRAGE_RAMP * (f.t - enrageAt) : 1;
    // timers
    Object.keys(f.cds).forEach(function (id) { if (f.cds[id] > 0) f.cds[id] = Math.max(0, f.cds[id] - dt); });
    if (f.guardT > 0) f.guardT = Math.max(0, f.guardT - dt);
    if (f.cycleBuff > 0) f.cycleBuff = Math.max(0, f.cycleBuff - dt);
    if (f.regenOff > 0) f.regenOff = Math.max(0, f.regenOff - dt);
    if (f.channel > 0) f.channel = Math.max(0, f.channel - dt);
    if (X) { ascTimers(state, f, P, dt); if (f.done) return; }
    if (f.dom && f.dom.regen > 0 && f.playerHp > 0) f.playerHp = Math.min(f.playerMax, f.playerHp + f.dom.regen * f.playerMax * dt); // Life Domain
    // shield re-forming / element cycle
    if (b.shield && f.shield <= 0) {
      f.shieldDown -= dt;
      if (f.shieldDown <= 0) { f.shield = f.shieldMax; f.shieldDown = 0; fightLog(f, "The " + elementName(f.shieldEl) + " shield re-forms.", "boss"); if (X) ascShieldRise(state, f); }
    }
    if (b.cycle) {
      f.cycleT += dt;
      if (f.cycleT >= b.cycle.every) {
        f.cycleT -= b.cycle.every;
        f.cycleIdx = (f.cycleIdx + 1) % ELEMENT_IDS.length;
        f.shieldEl = ELEMENT_IDS[f.cycleIdx];
        f.shield = f.shieldMax; f.shieldDown = 0;
        fightLog(f, "The Arbiter turns the wheel: a " + elementName(f.shieldEl) + " shield rises.", "boss");
        if (X) ascShieldRise(state, f);
      }
    }
    // reflect phases
    if (b.reflect) {
      if (f.reflectOn > 0) { f.reflectOn -= dt; if (f.reflectOn <= 0) { f.reflectOn = 0; fightLog(f, "The mirror dims.", "info"); } }
      f.reflectT += dt;
      if (f.reflectT >= b.reflect.every) { f.reflectT -= b.reflect.every; f.reflectOn = b.reflect.dur; fightLog(f, "Mirror phase! Damage is reflected.", "boss"); }
    }
    // v9.5: the kernel — native techniques on their smart rules, Book skills off-beat, the companion frame
    f.cbx = { B: B, P: P };
    var K = slGet(state, "trib", f);
    K.foeEl = f.shieldEl;
    slTick(state, f, K, CB_A.trib, dt);
    if (f.done) return;
    // player strikes
    var holding = b.reflect && f.reflectOn > 0 && t.holdBack && (!(f.guardT > 0) || (function () {
      var est = previewStrike(state, f, B, P, X ? ascNextStrikeAtk(f, P) : P.atk, false); // guarded, but would the mirror still kill you? (slashes / sword rain included)
      return !est.kills && est.reflect >= f.playerHp;
    })());
    if (f.channel <= 0 && !holding) {
      var slow = 1 + (b.tidal ? f.tidal * b.tidal.slow * (1 - P.debuffRes) : 0);
      f.pTimer += dt;
      var interval = PLAYER_ATTACK_INTERVAL * slow;
      if (X) interval /= P.haste * (X.keys.rivers ? 1.45 : 1) * (X.hasteBuff > 0 ? 1.3 : 1);
      while (f.pTimer >= interval && !f.done) { f.pTimer -= interval; slBeat(state, f, K, CB_A.trib); }
      if (f.done) return;
    }
    // boss attacks (Earth-Shaking Break stuns them)
    if (!(X && X.stun > 0) && !slFoeStop(f)) {
      f.bTimer += dt;
      while (f.bTimer >= ENEMY_ATTACK_INTERVAL && !f.done) {
        f.bTimer -= ENEMY_ATTACK_INTERVAL;
        var batk = B.atk * enrage;
        if (X && X.decrees.fury) batk *= 1.6;
        hurtPlayer(state, f, P, damage(batk, P.def) * guardFactor(state, f, P), "hit");
        if (b.burn && f.burn < (X ? stackCap(X, b.burn.max) : b.burn.max)) f.burn++;
        if (X && X.keys.thorns && !f.done) { var th = strikeBoss(state, f, B, P, P.atk, false, { noReflect: true }); ascLog(f, "thorn", "Verdant thorns lash back — " + formatNumber(th) + ".", "skill", 5); }
      }
    }
    if (f.done) return;
    // lightning surges (true damage)
    if (b.surge) {
      f.surgeT += dt;
      if (f.surgeT >= b.surge.every) {
        f.surgeT -= b.surge.every;
        if (doSurge(state, f, B, P, B.surgePct, enrage, false)) return;
      }
    }
    if (X && X.decrees.storm) { // Lightning Storm decree: an extra bolt every 8s
      X.stormT += dt;
      if (X.stormT >= 8) { X.stormT -= 8; if (doSurge(state, f, B, P, Math.min(0.45, 0.15 * (1 + 0.1 * (B.tier - 1))), enrage, true)) return; }
    }
    // damage over time / debuffs
    if (b.burn && f.burn > 0) hurtPlayer(state, f, P, f.burn * b.burn.pct * f.playerMax * dt * (1 - P.debuffRes), "dot");
    if (f.done) return;
    if (b.tidal) {
      f.tidalT += dt;
      if (f.tidalT >= b.tidal.every) { f.tidalT -= b.tidal.every; if (f.tidal < (X ? stackCap(X, b.tidal.max) : b.tidal.max)) f.tidal++; }
    }
    if (b.regen && !(f.regenOff > 0) && f.bossHp < f.bossMax) f.bossHp = Math.min(f.bossMax, f.bossHp + b.regen.pct * f.bossMax * dt);
    if (X && X.decrees.regen && !(X.dRegenOff > 0) && f.bossHp < f.bossMax && f.bossHp > 0) f.bossHp = Math.min(f.bossMax, f.bossHp + 0.01 * f.bossMax * dt);
    if (b.will && !X) {
      f.will = Math.min(f.willMax, f.will + P.willRegen * dt - B.willDrain * (1 - P.debuffRes) * dt);
      if (f.will <= 0) { f.will = 0; endTribFight(state, false, "Your Will failed — lost to the heart demon."); return; }
    } else if (X && f.willMax > 0) {
      var drain = b.will ? B.willDrain : X.decrees.devour ? 2 * (1 + 0.25 * (B.tier - 1)) : 0, res = P.debuffRes;
      if (X.decrees.devour) { drain *= 2.5; res = 0; }
      if (X.phys === "stillness") drain *= 0.5;
      var nw = f.will + P.willRegen * dt - drain * (1 - res) * dt;
      if (nw > f.willMax) { if (X.keys.heartfire) X.overflow += nw - f.willMax; nw = f.willMax; }
      f.will = nw;
      if (f.will <= 0) { f.will = 0; endTribFight(state, false, "Your Will failed — lost to the heart demon."); return; }
    }
  }

  // ---- Ascension fight hooks (only reached when f.asc is set)
  function initFightAsc(state, f, B, P) {
    var M = P.mods, b = B.def, dec = {}, ids = decreesApply(state, f.n) ? activeDecrees(state).slice(0, getDecreeSlots(state)) : [];
    ids.forEach(function (id) { dec[id] = true; });
    var X = f.asc = { keys: M.keys, phys: M.phys, lv: M.physLv, awaken: M.awaken, decrees: dec, ids: ids, heat: heatOf(ids),
      stun: 0, crit: 0, chaosBuff: 0, thunder: 0, thunderT: 0, charges: 0, harvest: 0, harvestT: 0, overflow: 0, strikes: 0,
      refused: false, reborn: false, dRegenOff: 0, stormT: 0, hasteBuff: 0, logT: {} };
    if (dec.twin) { if (b.shield) { f.shieldMax *= 2; f.shield = f.shieldMax; } else { f.bossMax *= 1.4; f.bossHp = f.bossMax; } }
    if (dec.iron) { f.bossMax *= 1.3; f.bossHp = f.bossMax; }
    if (dec.hasty) f.limit = 45;
    f.enrageAt = TRIB_ENRAGE_AT - (dec.wrath ? 15 : 0) - (dec.hasty ? 15 : 0);
    if ((dec.devour || X.keys.heartfire) && !f.willMax) { f.willMax = P.willMax; f.will = P.willMax; }
    if (ids.length) fightLog(f, "Heaven decrees: " + ids.map(function (id) { return findDef(DECREES, id).name; }).join(", ") + " (heat " + X.heat + ").", "boss");
    if (X.phys) fightLog(f, findPhysique(X.phys).name + " (Lv " + X.lv + ") hums in your bones.", "skill");
    ascShieldRise(state, f);
  }
  function ascTimers(state, f, P, dt) {
    var X = f.asc;
    ["stun", "crit", "chaosBuff", "dRegenOff", "hasteBuff"].forEach(function (k) { if (X[k] > 0) X[k] = Math.max(0, X[k] - dt); });
    if (X.thunderT > 0) { X.thunderT -= dt; if (X.thunderT <= 0) { X.thunderT = 0; X.thunder = 0; } }
    if (X.keys.harvest) {
      X.harvestT += dt;
      if (X.harvestT >= 6) { X.harvestT -= 6; if (X.harvest < 8) { X.harvest++; ascLog(f, "harvest", "Harvest of the Centre — +" + X.harvest * 10 + "% damage.", "skill", 11.9); } }
    }
    var heal = 0;
    if (X.phys === "blood" && X.lv >= 25) heal += 0.01;
    if (X.awaken === "heartSeed" && f.guardT > 0) heal += 0.015;
    if (heal) f.playerHp = Math.min(f.playerMax, f.playerHp + heal * f.playerMax * dt);
  }
  /* A shield rose: Decisive Turn snaps to the countering element (if learned) and opens a crit window. */
  function ascShieldRise(state, f) {
    var X = f.asc, t = state.trib;
    if (!X || !X.keys.decisive || !(f.shield > 0) || !f.shieldEl) return;
    var want = COUNTER[f.shieldEl];
    if (t.attune !== want && getTribLevel(state, want) > 0) {
      t.attune = want; f.channel = 0; X.crit = 2;
      fightLog(f, "Decisive Turn — snapped to " + elementName(want) + "; crit window!", "skill");
    }
  }
  function onShieldBreak(state, f, B, P) {
    var X = f.asc;
    if (X.keys.quake) { X.stun = 2.5; fightLog(f, "Earth-Shaking Break — the boss reels, stunned!", "break"); }
    if (X.phys === "chaos" && X.lv >= 10) X.chaosBuff = 4;
    if (X.awaken === "arbiterScale") Object.keys(f.cds).forEach(function (id) { f.cds[id] = Math.max(0, f.cds[id] - 2); });
  }
  function stackCap(X, max) {
    if (X.awaken === "dragonPearl") max = Math.min(max, 2);
    if (X.phys === "blood" && X.lv >= 5) max = Math.min(max, 4);
    return max;
  }
  /* Attack value of the next normal strike (sword-bone slash, sword rain, heartfire) without side effects. */
  function ascNextStrikeAtk(f, P) {
    var X = f.asc, atk = P.atk, k = X.strikes + 1;
    if (X.phys === "sword" && k % (X.lv >= 10 ? 4 : 5) === 0) atk *= X.lv >= 5 ? 4 : 3;
    if (X.awaken === "swordTalisman" && k % 6 === 0) atk *= 3;
    if (X.keys.heartfire && X.overflow > 0) atk *= 1 + Math.min(20, X.overflow * 0.02);
    return atk;
  }
  /* One normal strike with physique / keystone / awakening riders. */
  function ascStrike(state, f, B, P) {
    var X = f.asc, atk = P.atk, opt, tag = null;
    X.strikes++;
    if (X.phys === "sword" && X.strikes % (X.lv >= 10 ? 4 : 5) === 0) { atk *= X.lv >= 5 ? 4 : 3; if (X.lv >= 50) opt = { counter: true }; tag = "sword"; }
    if (X.awaken === "swordTalisman" && X.strikes % 6 === 0) { atk *= 3; tag = tag || "rain"; }
    if (X.keys.heartfire && X.overflow > 0) {
      var boost = Math.min(20, X.overflow * 0.02);
      atk *= 1 + boost; X.overflow = 0;
      if (boost >= 1) ascLog(f, "heart", "Overflowing Heart pours out — strike ×" + (1 + boost).toFixed(1) + ".", "skill", 5);
    }
    var d = strikeBoss(state, f, B, P, atk, false, opt);
    if (tag === "sword") ascLog(f, "sword", "Sword-bone slash — " + formatNumber(d) + ".", "skill", 6);
    else if (tag === "rain") ascLog(f, "rain", "Ten Thousand Swords rain down — " + formatNumber(d) + ".", "skill", 6);
    if (X.phys === "blood" && !f.done) f.playerHp = Math.min(f.playerMax, f.playerHp + 0.005 * f.playerMax * (X.lv >= 10 && f.playerHp < 0.3 * f.playerMax ? 2 : 1));
  }
  /* Lightning surge (boss mechanic or Storm decree). Returns true when the fight ended. */
  function doSurge(state, f, B, P, pct, enrage, storm) {
    var X = f.asc;
    var sd = f.playerMax * pct * enrage * (1 - P.lightRes) * guardFactor(state, f, P);
    if (X) { sd *= P.surgeMult; if (X.phys === "thunder") sd *= X.lv >= 50 ? 0 : 0.7; }
    hurtPlayer(state, f, P, sd, "surge");
    if (f.done) return true;
    f.surges++;
    fightLog(f, (storm ? "Storm bolt! −" : "Lightning surge! −") + formatNumber(sd) + " HP" + (f.guardT > 0 ? " (guarded)" : "") + ".", "surge");
    if (X) {
      if (X.phys === "thunder") {
        X.thunder = Math.min(X.lv >= 25 ? 5 : 3, X.thunder + 1); X.thunderT = 6;
        fightLog(f, "Thunder Body drinks the bolt — charged ×" + X.thunder + ".", "skill");
        if (X.lv >= 10) strikeBoss(state, f, B, P, P.atk * 3, false, { noReflect: true });
      }
      if (X.keys.conduit && X.charges < 3) { X.charges++; ascLog(f, "conduit", "Lightning Conduit — Palm charged ×" + X.charges + ".", "skill", 3); }
      if (X.awaken === "thunderPearl" && f.cds.guard > 0) f.cds.guard = Math.max(0, f.cds.guard - 2);
    }
    return f.done;
  }
  function ascMitigate(f, amount, kind) {
    var X = f.asc;
    if (X.phys === "stillness") {
      var calm = !f.willMax || f.will >= 0.7 * f.willMax;
      if (calm) amount *= X.lv >= 25 ? 0.7 : 0.8;
      if (X.lv >= 50 && f.t < 10) amount *= 0.5;
    }
    if (kind === "hit" && X.awaken === "mountainSeal") amount = Math.min(amount, 0.12 * f.playerMax);
    return amount;
  }

  /* Rewards: a loss pays TRIB_LOSS_SHARE × (10% + 90% × progress) of the clear reward; a clear pays it all
     (×3 on the first clear). First clears advance the ladder and drop / refine the boss's artifact. */
  function endTribFight(state, won, reason) {
    var t = state.trib, f = t.fight;
    if (!f || f.done) return;
    var B = getTribBoss(f.n), mult = getEssenceMultiplier(state);
    f.done = true; f.won = won; f.reason = reason;
    var progress = 1 - Math.max(0, f.bossHp) / f.bossMax;
    if (B.def.rebirth && !f.reborn && !won) progress *= 0.6; // the rebirth still lay ahead
    var first = won && f.n === t.ladder, ess, X = f.asc;
    if (won) ess = B.essence * (first ? TRIB_FIRST_CLEAR_MULT : 1) * mult;
    else ess = B.essence * TRIB_LOSS_SHARE * (0.1 + 0.9 * Math.max(0, Math.min(1, progress))) * mult;
    if (X) ess *= decreeEssenceMult(X.heat) * getTribStats(state).essenceMult; // Decree heat & Spleen / engraving essence
    ess = Math.floor(finiteOr(ess, 0));
    f.essence = ess;
    t.essence = safeAdd(t.essence, ess);
    t.stats.essenceEarned = safeAdd(t.stats.essenceEarned, ess);
    t.stats.surges += f.surges;
    var drop = null, ascRes = null;
    // feats (lifetime; they only unlock Dao-Mark achievements, so they never change pre-Tier-XV balance)
    if (won) {
      t.stats.streak = (t.stats.streak | 0) + 1;
      if (t.stats.streak > (t.stats.bestStreak | 0)) t.stats.bestStreak = t.stats.streak;
      if (f.playerHp < 0.05 * f.playerMax) t.stats.lowHp = (t.stats.lowHp | 0) + 1;
      if (f.n >= ASC_FEAT_MIN_N && B.index === 6 && f.noGuard) t.stats.mirrorNoGuard = (t.stats.mirrorNoGuard | 0) + 1;
      if (f.n >= ASC_FEAT_MIN_N && B.index === 7 && f.autoCasts === 0) t.stats.manualArbiter = (t.stats.manualArbiter | 0) + 1;
    } else t.stats.streak = 0;
    if (won && X) ascRes = ascClearRewards(state, f, B, first);
    if (won) earnInsight(state, 1 + (first ? 2 : 0) + Math.floor(B.tier / 5), "Tribulation");
    if (won) {
      t.stats.clears++;
      Object.keys(f.breaks).forEach(function (el) { t.stats.harmonized[el] = true; });
      if (f.hpLost <= 0 && f.reflectTaken <= 0) t.stats.flawless++;
      if (f.t <= TRIB_TIME_LIMIT / 2) t.stats.swift++;
      var tmats = rollTribMaterials(state, B, first);
      if (Object.keys(tmats).length) { f.mats = tmats; addLog(state, "Tribulation relics — " + matsText(tmats) + ".", "alch"); }
      if (first) {
        t.ladder++;
        var art = TRIB_ARTIFACTS[B.index], had = t.artifacts[art.id] | 0;
        if (B.tier > had) {
          t.artifacts[art.id] = B.tier;
          drop = { id: art.id, name: art.name, level: B.tier, refined: had > 0 };
          if (!t.artifact) t.artifact = art.id;
        }
        t.selected = t.ladder; // step up to the next trial
        if (t.ladder % 4 === 0) srGrantKeys(state, 1, "the tribulation's afterglow reveals a realm key");
      }
      fightLog(f, reason + " +" + formatNumber(ess) + " essence" + (first ? " (first clear ×" + TRIB_FIRST_CLEAR_MULT + ")" : "") +
        (ascRes && ascRes.marks ? ", +" + fmtMarks(ascRes.marks) + " Dao Marks" : "") + (ascRes && ascRes.eng ? ", engraving: " + engravingText(ascRes.eng) : "") + ".", "win");
      addLog(state, "Tribulation cleared — " + B.name + " (Tier " + tierNumeral(B.tier) + "): +" + formatNumber(ess) + " Tribulation Essence.", "trib");
      if (drop) addLog(state, (drop.refined ? "Artifact refined — " : "Artifact obtained — ") + drop.name + (drop.level > 1 ? " (level " + drop.level + ")" : "") + "!", "trib");
    } else {
      fightLog(f, reason + " +" + formatNumber(ess) + " essence (" + Math.round(progress * 100) + "% progress).", "loss");
    }
    t.last = { n: f.n, won: won, reason: reason, essence: ess, first: first, drop: drop, time: f.t, progress: progress, mats: f.mats || null };
    if (X) t.last.asc = { heat: X.heat, marks: ascRes ? ascRes.marks : 0, eng: ascRes && ascRes.eng ? engravingText(ascRes.eng) : null, lvUp: ascRes ? ascRes.lvUp : 0, phys: X.phys };
    t.retryTimer = TRIB_RETRY_DELAY;
  }

  function fmtMarks(v) { return (Math.round(v * 100) / 100).toString(); }
  /* Won an Ascension-era trial: Dao Marks, physique XP, heat records, engraving drop. */
  function ascClearRewards(state, f, B, first) {
    var a = state.trib.asc, X = f.asc, res = { marks: 0, eng: null, lvUp: 0 };
    res.marks = marksForClear(B, first, X.heat);
    a.marksEarned = finiteOr(a.marksEarned, 0) + res.marks;
    a.stats.marksFromClears = finiteOr(a.stats.marksFromClears, 0) + res.marks;
    if (X.phys) {
      var lv0 = physLevel(a.physXp[X.phys] || 0);
      a.physXp[X.phys] = finiteOr(a.physXp[X.phys], 0) + 1 + 0.1 * X.heat;
      a.stats.physWins[X.phys] = (a.stats.physWins[X.phys] | 0) + 1;
      var lv1 = physLevel(a.physXp[X.phys]);
      if (lv1 > lv0) {
        res.lvUp = lv1;
        if (ASC_PHYS_MILESTONES.indexOf(lv1) >= 0) addLog(state, findPhysique(X.phys).name + " reaches level " + lv1 + " — " + findPhysique(X.phys).perks[lv1] + ".", "trib");
      }
    }
    if (X.heat > 0) {
      a.stats.heatWins++;
      if (X.heat > (a.bestHeat[B.index] | 0)) a.bestHeat[B.index] = X.heat;
      if (X.heat > a.stats.maxHeat) a.stats.maxHeat = X.heat;
      res.eng = rollEngraving(state, B, X.heat);
      if (res.eng) addLog(state, "Engraving found — " + engravingText(res.eng) + " (heat " + X.heat + ").", "trib");
    }
    return res;
  }

  /* Headless helper for tests/balance: run a whole fight on a scratch copy of the tribulation state. */
  function simulateTribFight(state, n, maxSec) {
    var f = startTribFight(state, n), limit = maxSec || TRIB_TIME_LIMIT + 1;
    for (var s = 0; s < limit && !f.done; s += 0.1) tribStep(state, 0.1);
    return f;
  }

  // ------------------------------------------------------ immortal ascension
  /* Post-Tier-XV layer of the Heavenly Tribulation, unlocked when trib.ladder reaches ASC_UNLOCK_LADDER
     (ladder = trials cleared; index 120 is the first boss of Tier XVI, so 120 clears = Tier XV complete).
     Everything lives in state.trib.asc, survives breakthrough and is inert until unlocked: while
     asc.unlocked is false getAscMods() returns neutral values and live fights carry f.asc = null, so every
     pre-Tier-XV number (main game and tribulation) is bit-identical to v3.
     Four systems: Meridian Map (passive tree + 12 keystones), Divine Physique (1 of 5 constitutions with
     their own level tracks), Heaven's Decrees (opt-in difficulty modifiers → heat → reward multipliers,
     engravings, best-heat records) and Artifact Awakening (second effect + engraving sockets). */
  var ASC_UNLOCK_LADDER = 8 * 15; // 120 clears = all of Tier XV
  var ASC_DECREE_MIN_N = 8 * 14; // Decrees bind trials of Tier XV and above (ladder index >= 112)
  var ASC_FEAT_MIN_N = 8 * 14; // Mirror-without-Guard / manual Arbiter feats count from Tier XV
  var ASC_BASE_DECREE_SLOTS = 3;
  var ASC_RESPEC_MARKS = 6; // Dao Marks per respec (achievements discount it)
  var ASC_PHYS_SWITCH_MARKS = 5, ASC_PHYS_COOLDOWN = 600; // switching is free once 10 min of play passed since the last switch
  var ASC_NODE_MARKS = [1, 1, 2, 2, 3], ASC_KEY_MARKS = 5;
  var ASC_NODE_ESS_BASE = 1e8, ASC_NODE_ESS_GROWTH = 1.08, ASC_KEY_ESS_MULT = 3; // essence cost grows with nodes owned
  var ASC_AWAKEN_MIN_LV = 13, ASC_AWAKEN_ESS = 1e9, ASC_AWAKEN_ESS_GROWTH = 1.6, ASC_AWAKEN_MARKS = 8;
  var ASC_SOCKET2_LV = 16; // second engraving socket once the artifact is refined to 16 (Tier XVI)
  var ASC_ENGRAVING_MAX = 24;
  var ASC_HEAT_ESSENCE = 0.15, ASC_HEAT_MARKS = 0.10; // reward multiplier per point of Decree heat
  var ASC_PHYS_MILESTONES = [5, 10, 25, 50];

  /* 12 meridians: 5 acupoints (small stat bonuses) then a KEYSTONE that changes a fight mechanic.
     node = [stat, value, acupoint name]; excl = the keystone it is mutually exclusive with. */
  var MERIDIANS = [
    { id: "lung", name: "Lung", glyph: "肺", el: "metal", limb: "armL", off: -13,
      nodes: [["atk", 0.04, "LU1 Zhongfu"], ["palm", 0.08, "LU5 Chize"], ["atk", 0.04, "LU6 Kongzui"], ["palm", 0.08, "LU7 Lieque"], ["atk", 0.06, "LU9 Taiyuan"]],
      key: { id: "echo", point: "LU11 Shaoshang", name: "Echoing Thunder", excl: "rivers", desc: "Thunder Palm echoes a second time for 40% of its damage." } },
    { id: "li", name: "Large Intestine", glyph: "腸", el: "metal", limb: "armR", off: -13,
      nodes: [["shieldDmg", 0.06, "LI4 Hegu"], ["atk", 0.03, "LI5 Yangxi"], ["shieldDmg", 0.06, "LI6 Pianli"], ["cdr", 0.03, "LI10 Shousanli"], ["shieldDmg", 0.08, "LI11 Quchi"]],
      key: { id: "rend", point: "LI20 Yingxiang", name: "Cleansing Rend", desc: "Purify also strips a layer (35%) off the boss's shield." } },
    { id: "stomach", name: "Stomach", glyph: "胃", el: "earth", limb: "legL", off: -14,
      nodes: [["hp", 0.06, "ST1 Chengqi"], ["def", 0.06, "ST4 Dicang"], ["hp", 0.06, "ST25 Tianshu"], ["def", 0.08, "ST34 Liangqiu"], ["hp", 0.08, "ST36 Zusanli"]],
      key: { id: "quake", point: "ST45 Lidui", name: "Earth-Shaking Break", desc: "Shattering a shield stuns the boss for 2.5s (no strikes)." } },
    { id: "spleen", name: "Spleen", glyph: "脾", el: "earth", limb: "legL", off: 0,
      nodes: [["hp", 0.05, "SP1 Yinbai"], ["essence", 0.05, "SP4 Gongsun"], ["willRegen", 0.5, "SP6 Sanyinjiao"], ["essence", 0.05, "SP9 Yinlingquan"], ["hp", 0.06, "SP10 Xuehai"]],
      key: { id: "harvest", point: "SP21 Dabao", name: "Harvest of the Centre", desc: "Every 6s in a fight you gain +10% damage (stacks up to 8)." } },
    { id: "heart", name: "Heart", glyph: "心", el: "fire", limb: "armL", off: 13,
      nodes: [["will", 20, "HT1 Jiquan"], ["willRegen", 0.5, "HT3 Shaohai"], ["will", 25, "HT5 Tongli"], ["atk", 0.04, "HT6 Yinxi"], ["willRegen", 0.8, "HT7 Shenmen"]],
      key: { id: "heartfire", point: "HT9 Shaochong", name: "Overflowing Heart", excl: "undying", desc: "Will is active in every trial; Will that would overflow its maximum (regen, Purify) is stored and released as bonus strike damage." } },
    { id: "si", name: "Small Intestine", glyph: "腑", el: "fire", limb: "armR", off: 13,
      nodes: [["atk", 0.04, "SI1 Shaoze"], ["shieldDmg", 0.05, "SI3 Houxi"], ["atk", 0.04, "SI6 Yanglao"], ["shieldDmg", 0.05, "SI8 Xiaohai"], ["atk", 0.06, "SI11 Tianzong"]],
      key: { id: "pierce", point: "SI19 Tinggong", name: "Separating Pure from Turbid", desc: "30% of every strike slips past a standing shield straight into HP." } },
    { id: "bladder", name: "Bladder", glyph: "膀", el: "water", limb: "legR", off: 14,
      nodes: [["haste", 0.04, "BL1 Jingming"], ["def", 0.05, "BL10 Tianzhu"], ["haste", 0.04, "BL13 Feishu"], ["hp", 0.05, "BL23 Shenshu"], ["haste", 0.06, "BL40 Weizhong"]],
      key: { id: "rivers", point: "BL67 Zhiyin", name: "Hundred Rivers", excl: "echo", desc: "Strikes come 45% faster, but Thunder Palm hits for 40% less." } },
    { id: "kidney", name: "Kidney", glyph: "腎", el: "water", limb: "legR", off: 0,
      nodes: [["hp", 0.06, "KI1 Yongquan"], ["surgeRed", 0.05, "KI2 Rangu"], ["hp", 0.06, "KI3 Taixi"], ["surgeRed", 0.05, "KI6 Zhaohai"], ["hp", 0.08, "KI7 Fuliu"]],
      key: { id: "undying", point: "KI27 Shufu", name: "Undying Root", excl: "heartfire", desc: "The first killing blow of each trial is refused: you stand again at 30% HP." } },
    { id: "pc", name: "Pericardium", glyph: "包", el: "fire", limb: "armL", off: 0,
      nodes: [["guardDur", 0.3, "PC1 Tianchi"], ["reflectRed", 0.04, "PC3 Quze"], ["guardDur", 0.3, "PC4 Ximen"], ["reflectRed", 0.04, "PC6 Neiguan"], ["def", 0.06, "PC7 Daling"]],
      key: { id: "ward", point: "PC9 Zhongchong", name: "Mirror Ward", excl: "conduit", desc: "While Guard Stance is up, half of the reflected damage it soaks becomes healing." } },
    { id: "tb", name: "Triple Burner", glyph: "焦", el: "fire", limb: "armR", off: 0,
      nodes: [["surgeRed", 0.05, "TE1 Guanchong"], ["cdr", 0.03, "TE3 Zhongzhu"], ["surgeRed", 0.05, "TE4 Yangchi"], ["cdr", 0.03, "TE5 Waiguan"], ["palm", 0.08, "TE6 Zhigou"]],
      key: { id: "conduit", point: "TE23 Sizhukong", name: "Lightning Conduit", excl: "ward", desc: "Every lightning surge charges your next Thunder Palm: +60% per charge (max 3)." } },
    { id: "gb", name: "Gallbladder", glyph: "膽", el: "wood", limb: "legR", off: -14,
      nodes: [["critDmg", 0.1, "GB1 Tongziliao"], ["atk", 0.03, "GB20 Fengchi"], ["critDmg", 0.1, "GB21 Jianjing"], ["cdr", 0.02, "GB30 Huantiao"], ["atk", 0.05, "GB34 Yanglingquan"]],
      key: { id: "decisive", point: "GB44 Zuqiaoyin", name: "Decisive Turn", excl: "thorns", desc: "Re-attuning is instant (you snap to the countering element whenever a shield rises) and opens a 2s crit window (×2 damage)." } },
    { id: "liver", name: "Liver", glyph: "肝", el: "wood", limb: "legL", off: 14,
      nodes: [["hp", 0.05, "LR1 Dadun"], ["def", 0.05, "LR2 Xingjian"], ["atk", 0.03, "LR3 Taichong"], ["hp", 0.05, "LR8 Ququan"], ["def", 0.06, "LR13 Zhangmen"]],
      key: { id: "thorns", point: "LR14 Qimen", name: "Verdant Retaliation", excl: "decisive", desc: "Every boss strike you take lashes back with thorns for 100% of your attack (never reflected)." } }
  ];
  var ASC_STAT_TEXT = {
    atk: function (v) { return "+" + Math.round(v * 100) + "% attack"; },
    hp: function (v) { return "+" + Math.round(v * 100) + "% max HP"; },
    def: function (v) { return "+" + Math.round(v * 100) + "% DEF"; },
    palm: function (v) { return "+" + Math.round(v * 100) + "% Thunder Palm"; },
    shieldDmg: function (v) { return "+" + Math.round(v * 100) + "% damage to shields"; },
    haste: function (v) { return "+" + Math.round(v * 100) + "% strike speed"; },
    cdr: function (v) { return "−" + Math.round(v * 100) + "% skill cooldowns"; },
    will: function (v) { return "+" + Math.round(v) + " Will"; },
    willRegen: function (v) { return "+" + fmtRate(v) + " Will regen/s"; },
    guardDur: function (v) { return "+" + fmtRate(v) + "s Guard Stance"; },
    reflectRed: function (v) { return "−" + Math.round(v * 100) + "% reflect taken"; },
    surgeRed: function (v) { return "−" + Math.round(v * 100) + "% surge damage"; },
    critDmg: function (v) { return "+" + Math.round(v * 100) + "% crit damage"; },
    essence: function (v) { return "+" + Math.round(v * 100) + "% essence"; }
  };
  function ascStatText(stat, v) { return ASC_STAT_TEXT[stat] ? ASC_STAT_TEXT[stat](v) : stat; }
  var KEYSTONES = {};
  MERIDIANS.forEach(function (m) { KEYSTONES[m.key.id] = m; });
  function findMeridian(id) { for (var i = 0; i < MERIDIANS.length; i++) if (MERIDIANS[i].id === id) return MERIDIANS[i]; return null; }

  /* Divine Physiques: one active at a time. Level = floor(sqrt(xp / 2)) (xp = wins while active, +10% per heat). */
  var PHYSIQUES = [
    { id: "thunder", name: "Thunder Tribulation Body", glyph: "雷", style: "Drinks the lightning",
      desc: "Surges hurt 30% less and each one survived charges you (+15% damage for 6s, 3 stacks). Thunder Palm cooldown −20%. +1% attack per level.",
      perks: { 5: "Thunder Palm cooldown −30% instead", 10: "Each surge you survive strikes the boss back for 300% attack", 25: "Up to 5 surge charges", 50: "Lightning surges no longer harm you" } },
    { id: "chaos", name: "Five-Element Chaos Body", glyph: "混", style: "Every element at once",
      desc: "+2 levels to learned elements; off-element and same-element hits on shields are 2.5–3× stronger. +1% shield damage per level.",
      perks: { 5: "+1 more element level (+3)", 10: "Shattering a shield grants Chaos Surge: +25% damage for 4s", 25: "Re-attuning channels in half the time", 50: "Every attunement counts as the counter element at 70% strength" } },
    { id: "sword", name: "Sword Bone", glyph: "劍", style: "Pure offence",
      desc: "+20% attack, −15% max HP. Strikes pierce 30% of boss DEF; every 5th strike is a sword-qi slash for ×3. +1% attack per level.",
      perks: { 5: "Sword-qi slashes hit for ×4", 10: "Every 4th strike is a slash", 25: "Strikes pierce 50% of boss DEF", 50: "Slashes ignore shield elements (always countering)" } },
    { id: "blood", name: "Undying Blood Body", glyph: "血", style: "Outlast the heavens",
      desc: "+30% max HP; every strike heals 0.5% max HP. +1% max HP per level.",
      perks: { 5: "Burn & tide stacks are capped at 4", 10: "Strike healing doubles below 30% HP", 25: "Regenerate 1% max HP per second", 50: "Blood Rebirth: once per trial, rise at 50% HP" } },
    { id: "stillness", name: "Heart of Stillness", glyph: "靜", style: "Unmoved mind",
      desc: "Will drain −50%, reflect taken −40%, Guard lasts 30% longer; take −20% damage while Will ≥ 70% (or in trials without Will). +1% Will per level.",
      perks: { 5: "Purify cooldown −25%", 10: "+30% max Will", 25: "Calm damage reduction rises to −30%", 50: "The first 10s of every trial: −50% damage taken" } }
  ];
  function findPhysique(id) { for (var i = 0; i < PHYSIQUES.length; i++) if (PHYSIQUES[i].id === id) return PHYSIQUES[i]; return null; }
  function physLevel(xp) { return Math.min(100, Math.floor(Math.sqrt(Math.max(0, finiteOr(xp, 0)) / 2))); }
  function physXpFor(level) { return 2 * level * level; }

  /* Heaven's Decrees: toggled before a fight; bind Tier XV+ trials only. */
  var DECREES = [
    { id: "twin", name: "Twin Shields", glyph: "雙", heat: 3, desc: "Shields hold twice the HP; shieldless bosses gain +40% HP." },
    { id: "sealed", name: "Sealed Purity", glyph: "封", heat: 2, desc: "Purify cannot be cast." },
    { id: "wrath", name: "Early Wrath", glyph: "怒", heat: 2, desc: "Enrage begins 15s earlier." },
    { id: "devour", name: "Devouring Heart", glyph: "噬", heat: 2, desc: "Will drain ×2.5 and ignores debuff resistance; every boss drains Will." },
    { id: "regen", name: "Undying Heavens", glyph: "息", heat: 3, desc: "The boss regenerates 1% max HP/s; a burst (Palm) withers it for 4s." },
    { id: "cursed", name: "Cursed Attunement", glyph: "咒", heat: 3, desc: "Countering shields is half as effective and re-attuning takes 3s." },
    { id: "storm", name: "Lightning Storm", glyph: "暴", heat: 2, desc: "An extra lightning surge strikes every 8s (counts as a surge)." },
    { id: "iron", name: "Iron Heavens", glyph: "鐵", heat: 3, desc: "Boss DEF ×3 and +30% boss HP." },
    { id: "fury", name: "Wrathful Sky", glyph: "霆", heat: 4, desc: "Boss attack ×1.6." },
    { id: "hasty", name: "Hasty Verdict", glyph: "速", heat: 3, desc: "The trial lasts 45s instead of 60s (enrage 15s earlier too)." }
  ];

  /* Artifact awakening: second unique effect while equipped + 1–2 engraving sockets; every awakened artifact
     also resonates (+3% tribulation attack & HP) even when not equipped. */
  var AWAKENINGS = {
    thunderPearl: { name: "Storm Heart", desc: "Each lightning surge you survive cuts Guard Stance's cooldown by 2s." },
    swordTalisman: { name: "Ten Thousand Swords", desc: "Every 6th strike splits into a sword rain for ×3 damage." },
    heartSeed: { name: "Evergreen Seed", desc: "Heal 1.5% max HP per second while Guard Stance is up." },
    dragonPearl: { name: "Tidal Reversal", desc: "Burn & tide stacks never exceed 2; Purify grants +30% strike speed for 4s." },
    phoenixPlume: { name: "Nirvana Flame", desc: "The Plume's revival restores full HP and scorches the boss for 5% of its max HP." },
    mountainSeal: { name: "Immovable Mountain", desc: "No boss strike can deal more than 12% of your max HP." },
    heartMirror: { name: "Mirror Return", desc: "40% of the reflected damage you take is hurled back at the boss." },
    arbiterScale: { name: "Balance of Heaven", desc: "Every shield you shatter cuts all skill cooldowns by 2s." }
  };
  var ENGRAVING_STATS = [
    { stat: "atk", base: 0.04 }, { stat: "hp", base: 0.05 }, { stat: "def", base: 0.05 }, { stat: "palm", base: 0.06 },
    { stat: "shieldDmg", base: 0.05 }, { stat: "haste", base: 0.025 }, { stat: "essence", base: 0.05 }, { stat: "critDmg", base: 0.08 },
    { stat: "guardDur", base: 0.2 }, { stat: "will", base: 15 }
  ];
  var ENGRAVING_GRADES = ["Faint", "Clear", "Profound", "Heavenly"];

  function createAscState() {
    return {
      unlocked: false, unseen: false,
      marksEarned: 0, marksSpent: 0, marksBonus: 0, // available = earned + bonus + achievement grants − spent
      nodes: {}, respecs: 0,
      physique: null, physXp: {}, physSwitchAt: -1e9,
      decrees: {}, bestHeat: {},
      engravings: [], nextEng: 1, seed: 20260925,
      awakened: {}, sockets: {},
      stats: { maxHeat: 0, heatWins: 0, physWins: {}, marksFromClears: 0 }
    };
  }
  function ascOf(state) { return state.trib && state.trib.asc; }
  function ascUnlocked(state) { var a = ascOf(state); return !!(a && a.unlocked); }
  /* Unlock once 120 trials are cleared (Tier XV complete). Returns true exactly once (toast + Chronicle). */
  function checkAscUnlock(state) {
    var t = state.trib, a = t && t.asc;
    if (!a || a.unlocked || !t.unlocked || t.ladder < ASC_UNLOCK_LADDER) return false;
    a.unlocked = true; a.unseen = true;
    addLog(state, "The fifteenth heaven parts — your meridians blaze open. Immortal Ascension awakens. (Tier XV complete)", "trib");
    return true;
  }
  function markAscSeen(state) { var a = ascOf(state); if (a) a.unseen = false; }

  // ---- Dao Marks
  function marksAvailable(state) {
    var a = ascOf(state);
    if (!a) return 0;
    return Math.max(0, finiteOr(a.marksEarned, 0) + finiteOr(a.marksBonus, 0) + getAchievementBonuses(state).marks - finiteOr(a.marksSpent, 0));
  }
  function spendMarks(state, n) {
    if (!(n >= 0) || marksAvailable(state) + 1e-9 < n) return false;
    state.trib.asc.marksSpent = finiteOr(state.trib.asc.marksSpent, 0) + n;
    return true;
  }
  function decreeMarksMult(heat) { return 1 + ASC_HEAT_MARKS * heat; }
  function decreeEssenceMult(heat) { return 1 + ASC_HEAT_ESSENCE * heat; }
  /* Dao Marks for a won trial: first clears of Tier XVI+ pay 3 (+1 per 2 tiers beyond XVI); repeat clears of
     Tier XV+ pay a trickle. Both scale with Decree heat. */
  function marksForClear(B, first, heat) {
    if (B.tier < 15) return 0;
    var base = first ? 3 + Math.floor(Math.max(0, B.tier - 16) / 2) : 0.15 * (1 + 0.15 * (B.tier - 15));
    return Math.round(base * decreeMarksMult(heat || 0) * 100) / 100;
  }

  // ---- Meridian map
  function nodeId(mer, i) { return mer.id + "." + (i === 5 || i === "k" ? "k" : i); }
  function nodeOwned(state, id) { var a = ascOf(state); return !!(a && a.nodes[id]); }
  function nodesOwnedCount(state) { var a = ascOf(state); return a ? Object.keys(a.nodes).filter(function (k) { return a.nodes[k]; }).length : 0; }
  function hasKeystone(state, key) { var m = KEYSTONES[key]; return !!m && nodeOwned(state, m.id + ".k"); }
  function keystonesOwned(state) { var n = 0; MERIDIANS.forEach(function (m) { if (nodeOwned(state, m.id + ".k")) n++; }); return n; }
  function meridiansOpened(state) { var n = 0; MERIDIANS.forEach(function (m) { if (nodeOwned(state, m.id + ".0")) n++; }); return n; }
  function parseNode(id) {
    var p = String(id).split("."), mer = findMeridian(p[0]);
    if (!mer || p.length !== 2) return null;
    if (p[1] === "k") return { mer: mer, i: 5, key: true };
    var i = parseInt(p[1], 10);
    return i >= 0 && i < 5 && String(i) === p[1] ? { mer: mer, i: i, key: false } : null;
  }
  function nodeCost(state, id) {
    var pn = parseNode(id);
    if (!pn) return null;
    // v9: acupoints cost Dao Marks only (essence stays for tribulation trees & artifacts; v8 spending is refunded on load)
    return { marks: pn.key ? ASC_KEY_MARKS : ASC_NODE_MARKS[pn.i], essence: 0 };
  }
  /* What the v8 rules charged in essence for the acupoints and awakenings owned now (used once, for the v9 refund).
     Purchase order is unknown, so keystones are assumed bought last (the dearest order: the refund errs generous). */
  function ascLegacyEssence(state) {
    var a = ascOf(state), tot = 0;
    if (!a) return 0;
    var ids = Object.keys(a.nodes).filter(function (id) { return a.nodes[id] && parseNode(id); });
    var plain = ids.filter(function (id) { return !parseNode(id).key; }).length, keys = ids.length - plain;
    for (var i = 0; i < ids.length; i++) tot += ASC_NODE_ESS_BASE * Math.pow(ASC_NODE_ESS_GROWTH, i) * (i >= plain ? ASC_KEY_ESS_MULT : 1);
    var k = 0;
    TRIB_ARTIFACTS.forEach(function (x) { if (a.awakened[x.id]) { tot += ASC_AWAKEN_ESS * Math.pow(ASC_AWAKEN_ESS_GROWTH, k); k++; } });
    return Math.min(NUM_CAP, Math.ceil(tot));
  }
  /* Why a node cannot be bought right now (null = it can). */
  function nodeBlock(state, id) {
    var pn = parseNode(id), a = ascOf(state);
    if (!pn) return "Unknown acupoint";
    if (!a || !a.unlocked) return "Complete Tier XV";
    if (a.nodes[id]) return "Already open";
    if (pn.key && pn.mer.key.excl && hasKeystone(state, pn.mer.key.excl)) return "Sealed by " + KEYSTONES[pn.mer.key.excl].key.name + " (mutually exclusive)";
    if (pn.i > 0 && !a.nodes[nodeId(pn.mer, pn.i - 1)]) return "Open the previous acupoint first";
    var c = nodeCost(state, id);
    if (marksAvailable(state) + 1e-9 < c.marks) return "Needs " + c.marks + " Dao Marks";
    if (!(state.trib.essence >= c.essence)) return "Needs " + formatNumber(c.essence) + " essence";
    return null;
  }
  function buyAscNode(state, id) {
    if (nodeBlock(state, id)) return false;
    var c = nodeCost(state, id), a = state.trib.asc, pn = parseNode(id);
    if (!spendMarks(state, c.marks)) return false;
    state.trib.essence -= c.essence;
    a.nodes[id] = true;
    if (pn.key) addLog(state, "Keystone opened — " + pn.mer.key.name + " (" + pn.mer.name + " meridian).", "trib");
    return true;
  }
  function nodeMarksInvested(state) {
    var a = ascOf(state), n = 0;
    if (!a) return 0;
    Object.keys(a.nodes).forEach(function (id) { var pn = parseNode(id); if (pn && a.nodes[id]) n += pn.key ? ASC_KEY_MARKS : ASC_NODE_MARKS[pn.i]; });
    return n;
  }
  function respecCost(state) { return Math.ceil(ASC_RESPEC_MARKS * (1 - Math.min(0.9, getAchievementBonuses(state).respecDisc))); }
  /* Close every acupoint: all Dao Marks spent on nodes come back, minus the respec fee (essence is not refunded). */
  function respecMeridians(state) {
    var a = ascOf(state), f = state.trib.fight;
    if (!a || !a.unlocked || (f && !f.done) || !nodesOwnedCount(state)) return false;
    var refund = nodeMarksInvested(state), cost = respecCost(state);
    if (marksAvailable(state) + refund + 1e-9 < cost) return false;
    a.marksSpent = Math.max(0, finiteOr(a.marksSpent, 0) - refund) + cost;
    a.nodes = {};
    a.respecs++;
    addLog(state, "Meridians sealed and re-opened to the flow — " + refund + " Dao Marks returned (fee " + cost + ").", "trib");
    return true;
  }

  // ---- Divine physique
  function physiqueLevel(state, id) { var a = ascOf(state); return a ? physLevel(a.physXp[id] || 0) : 0; }
  function physSwitchInfo(state) {
    var a = ascOf(state);
    if (!a || !a.physique) return { free: true, cost: 0, wait: 0 };
    var since = state.stats.playTime - finiteOr(a.physSwitchAt, -1e9);
    return since >= ASC_PHYS_COOLDOWN ? { free: true, cost: 0, wait: 0 } : { free: false, cost: ASC_PHYS_SWITCH_MARKS, wait: ASC_PHYS_COOLDOWN - since };
  }
  function choosePhysique(state, id) {
    var a = ascOf(state), f = state.trib.fight;
    if (!a || !a.unlocked || !findPhysique(id) || (f && !f.done)) return false;
    if (a.physique === id) return true;
    var sw = physSwitchInfo(state);
    if (!sw.free && !spendMarks(state, sw.cost)) return false;
    a.physique = id;
    a.physSwitchAt = state.stats.playTime;
    addLog(state, "Divine Physique awakened — " + findPhysique(id).name + ".", "trib");
    return true;
  }

  // ---- Heaven's decrees
  function getDecreeSlots(state) { return ASC_BASE_DECREE_SLOTS + getAchievementBonuses(state).decreeSlot; }
  function activeDecrees(state) {
    var a = ascOf(state);
    return a ? DECREES.filter(function (d) { return a.decrees[d.id]; }).map(function (d) { return d.id; }) : [];
  }
  function heatOf(ids) { var h = 0; ids.forEach(function (id) { var d = findDef(DECREES, id); if (d) h += d.heat; }); return h; }
  function getDecreeHeat(state) { return heatOf(activeDecrees(state)); }
  function decreesApply(state, n) { return ascUnlocked(state) && n >= ASC_DECREE_MIN_N; }
  function toggleDecree(state, id) {
    var a = ascOf(state), f = state.trib.fight;
    if (!a || !a.unlocked || !findDef(DECREES, id) || (f && !f.done)) return false;
    if (a.decrees[id]) { delete a.decrees[id]; return true; }
    if (activeDecrees(state).length >= getDecreeSlots(state)) return false;
    a.decrees[id] = true;
    return true;
  }

  // ---- Artifact awakening & engravings
  function awakenedCount(state) { var a = ascOf(state), n = 0; if (a) TRIB_ARTIFACTS.forEach(function (x) { if (a.awakened[x.id]) n++; }); return n; }
  function awakenCost(state) { var k = awakenedCount(state); return { essence: 0, marks: ASC_AWAKEN_MARKS + 2 * k }; } // v9: Marks only
  function awakenBlock(state, id) {
    var a = ascOf(state), art = findArtifact(id);
    if (!art) return "Unknown artifact";
    if (!a || !a.unlocked) return "Complete Tier XV";
    if (a.awakened[id]) return "Awakened";
    if ((state.trib.artifacts[id] | 0) < ASC_AWAKEN_MIN_LV) return "Refine to +" + (ASC_AWAKEN_MIN_LV - 1) + " (level " + ASC_AWAKEN_MIN_LV + ") first";
    var c = awakenCost(state);
    if (marksAvailable(state) + 1e-9 < c.marks) return "Needs " + c.marks + " Dao Marks";
    if (!(state.trib.essence >= c.essence)) return "Needs " + formatNumber(c.essence) + " essence";
    return null;
  }
  function awakenArtifact(state, id) {
    if (awakenBlock(state, id)) return false;
    var c = awakenCost(state), a = state.trib.asc;
    if (!spendMarks(state, c.marks)) return false;
    state.trib.essence -= c.essence;
    a.awakened[id] = true;
    a.sockets[id] = a.sockets[id] || [];
    addLog(state, "Artifact awakened — " + findArtifact(id).name + ": " + AWAKENINGS[id].name + ".", "trib");
    return true;
  }
  function artifactSockets(state, id) {
    var a = ascOf(state);
    if (!a || !a.awakened[id]) return 0;
    return (state.trib.artifacts[id] | 0) >= ASC_SOCKET2_LV ? 2 : 1;
  }
  function findEngraving(state, engId) { var a = ascOf(state); if (!a) return null; for (var i = 0; i < a.engravings.length; i++) if (a.engravings[i].id === engId) return a.engravings[i]; return null; }
  function engravingSocketOf(state, engId) {
    var a = ascOf(state), where = null;
    if (a) Object.keys(a.sockets).forEach(function (art) { (a.sockets[art] || []).forEach(function (e, i) { if (e === engId) where = { art: art, slot: i }; }); });
    return where;
  }
  /* Put an engraving into socket `slot` of an awakened artifact (null engId empties it). */
  function socketEngraving(state, artId, slot, engId) {
    var a = ascOf(state);
    if (!a || !a.unlocked || slot < 0 || slot >= artifactSockets(state, artId)) return false;
    if (engId !== null && !findEngraving(state, engId)) return false;
    if (engId !== null) { var w = engravingSocketOf(state, engId); if (w) a.sockets[w.art][w.slot] = null; }
    var s = a.sockets[artId] = a.sockets[artId] || [];
    while (s.length < slot) s.push(null);
    s[slot] = engId;
    return true;
  }
  function engravingText(e) { return ENGRAVING_GRADES[e.grade] + " " + ascStatText(e.stat, e.value); }
  function dissolveValue(e) { return Math.round(0.2 * (e.grade + 1) * 100) / 100; }
  /* Dissolve an unsocketed engraving back into Dao Marks (0.2 per grade step). */
  function dissolveEngraving(state, engId) {
    var a = ascOf(state), e = findEngraving(state, engId);
    if (!e || engravingSocketOf(state, engId)) return false;
    a.engravings = a.engravings.filter(function (x) { return x.id !== engId; });
    a.marksEarned = finiteOr(a.marksEarned, 0) + dissolveValue(e);
    return true;
  }
  function ascRng(a) { // mulberry32 on the saved seed: engraving rolls are deterministic and survive reloads
    var s = (a.seed | 0) + 0x6D2B79F5 | 0; a.seed = s;
    var t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  /* Decree clears may drop an engraving: chance 20% + 6% per heat (max 90%); value scales with heat and tier. */
  function rollEngraving(state, B, heat) {
    var a = state.trib.asc;
    if (!(heat > 0) || ascRng(a) >= Math.min(0.9, 0.2 + 0.06 * heat)) return null;
    var def = ENGRAVING_STATS[Math.floor(ascRng(a) * ENGRAVING_STATS.length) % ENGRAVING_STATS.length];
    var roll = 0.7 + 0.6 * ascRng(a);
    var grade = roll < 0.85 ? 0 : roll < 1.05 ? 1 : roll < 1.2 ? 2 : 3;
    var value = def.base * (1 + 0.06 * heat + 0.03 * Math.max(0, B.tier - 15)) * roll;
    value = def.stat === "will" ? Math.round(value) : Math.round(value * 1000) / 1000;
    var e = { id: a.nextEng++, stat: def.stat, value: value, grade: grade, heat: heat, tier: B.tier };
    a.engravings.push(e);
    if (a.engravings.length > ASC_ENGRAVING_MAX) { // bag full: dissolve the weakest unsocketed one
      var free = a.engravings.filter(function (x) { return !engravingSocketOf(state, x.id); });
      free.sort(function (x, y) { return (x.value / engBase(x.stat)) - (y.value / engBase(y.stat)); });
      if (free.length) dissolveEngraving(state, free[0].id);
    }
    return e;
  }
  function engBase(stat) { for (var i = 0; i < ENGRAVING_STATS.length; i++) if (ENGRAVING_STATS[i].stat === stat) return ENGRAVING_STATS[i].base; return 1; }

  /* Aggregate every Ascension modifier (neutral while locked). */
  function getAscMods(state) {
    var m = { atk: 0, hp: 0, def: 0, palm: 0, shieldDmg: 0, haste: 0, cdr: 0, will: 0, willRegen: 0, guardDur: 0, reflectRed: 0, surgeRed: 0, critDmg: 0, essence: 0,
      keys: {}, phys: null, physLv: 0, awaken: null, awakened: 0, active: false };
    var a = ascOf(state);
    if (!a || !a.unlocked) return m;
    m.active = true;
    MERIDIANS.forEach(function (mer) {
      mer.nodes.forEach(function (nd, i) { if (a.nodes[mer.id + "." + i]) m[nd[0]] += nd[1]; });
      if (a.nodes[mer.id + ".k"]) m.keys[mer.key.id] = true;
    });
    Object.keys(a.sockets).forEach(function (art) {
      if (!a.awakened[art]) return;
      (a.sockets[art] || []).slice(0, artifactSockets(state, art)).forEach(function (id) { var e = id !== null && findEngraving(state, id); if (e && m[e.stat] !== undefined) m[e.stat] += e.value; });
    });
    m.awakened = awakenedCount(state);
    m.atk += 0.03 * m.awakened; m.hp += 0.03 * m.awakened; // resonance
    var eq = state.trib.artifact;
    if (eq && a.awakened[eq] && state.trib.artifacts[eq] > 0) m.awaken = eq;
    if (a.physique && findPhysique(a.physique)) { m.phys = a.physique; m.physLv = physLevel(a.physXp[a.physique] || 0); }
    return m;
  }

  // ============================================================ Nine Heavens (v7)
  /* Post-10,000-stage layer, unlocked (sticky) once 10,000 stages are cleared (best stage >= 10001).
     Everything lives in state.nh and is inert until unlocked: domain effects only reach Tribulation fights once
     nodes are owned, so every pre-10,000 number is unchanged.
     Dao Power (DP) is the overflow-proof measure of power beyond the soft caps: stages cleared past the stage
     soft cap (1 DP per 400) plus the log10 "excess" of the uncapped ATK / HP products above 1e300 (½ DP per ×10 each).
     All Nine Heavens combat is resolved in relative log terms: a fight only ever sees 10^clamp(rel, ±3), so no
     number can overflow however large the main-game stats grow.
     Systems: Ascent tower (9 floors + a Heaven Lord per Heaven, Heavenly Pressure vs Dao Power & Comprehension),
     Dao Domains (5 paths, Merit-bought nodes + capstone, dual path after Heaven IX), Heavenly Court Raids
     (4 multi-phase bosses on a daily rotation, limited attempts, Celestial Relic drops). */
  var NH_UNLOCK_CLEARED = 10000;
  var NH_DP_STAGE_FROM = 4000, NH_DP_STAGE_PER = 400, NH_DP_STAT_LOG = 300; // + ½ DP per ×10 of uncapped ATK and of HP above 1e300
  var NH_FLOORS = 10; // 9 floors + the Heaven Lord
  var NH_FIGHT_LIMIT = 60, NH_LORD_ENRAGE = 40, NH_RETRY_DELAY = 2;
  var NH_P_BASE = 0.9; // Heavenly Pressure of Heaven h: 1 − 0.9^h
  var NH_RES_K = 40; // resistance = (C + DP) / (C + DP + 40·h)
  var NH_DP_LOG = 0.006, NH_COMP_K = 40; // power log = 0.006·DP + log10(1 + C/40) + domains/relics/achievements
  var NH_FLOOR_LOG = 0.04, NH_LORD_LOG = 0.2, NH_REL_BIAS = 0.7, NH_REL_CLAMP = 3;
  var NH_P_HP = 1000, NH_E_HP = 1000, NH_LORD_HP = 2500, NH_P_DMG = 70, NH_E_DMG = 80, NH_E_INTERVAL = 1.5;
  var NH_MERIT_BASE = 25, NH_MERIT_GROWTH = 1.3, NH_MERIT_LORD = 5, NH_MERIT_FIRST = 3;
  var NH_COMP_FLOOR = 3, NH_COMP_LORD = 15;
  var NH_OFFLINE_EFF = 0.5;
  var NH_NODE_BASE = 100, NH_NODE_GROWTH = 1.9, NH_CAP_MULT = 4, NH_RESPEC_FEE = 0.15;
  var NH_DUAL_HEAVEN = 9, NH_DUAL_SHARE = 0.5;
  var NH_RAID_UNLOCK = 10, NH_RAID_LIMIT = 180; // Court Raids v2: see the RAID block (no attempts, no resets — decisions 2/3)
  var NH_RELIC_MAX = 24, NH_LOG_MAX = 8;
  var NH_CAP = 1e15; // Merit / Comprehension clamp (keeps every derived log small and finite)

  var HEAVENS = [
    { id: "azure", name: "Azure Cloud Heaven", glyph: "青", mech: "shield", lord: "Azure Dragon Lord", foe: "Cloud Sentinel", art: 5, foeArt: "Ghost General",
      text: "Cloud shields: strikes into the shield do half damage until it breaks (it re-forms)." },
    { id: "crimson", name: "Crimson Flame Heaven", glyph: "赤", mech: "burn", lord: "Vermilion Bird Sovereign", foe: "Flame Warden", art: 2, foeArt: "Demonic Cultivator",
      text: "Every hit leaves a burning stack (max 5) that scorches your HP each second." },
    { id: "thunder", name: "Thunder Court Heaven", glyph: "雷", mech: "surge", lord: "Nine-Bolt Thunder Lord", foe: "Lightning Herald", art: 0, foeArt: "Tribulation Thunder Beast",
      text: "Every 8s a heavenly bolt strikes for a share of your max HP." },
    { id: "mirror", name: "Mirror Lake Heaven", glyph: "鏡", mech: "reflect", lord: "Moon-Mirror Empress", foe: "Reflection Shade", art: 6, foeArt: "Heart Demon",
      text: "Every 10s a 3s mirror phase reflects part of your damage back at you." },
    { id: "verdant", name: "Verdant Spring Heaven", glyph: "春", mech: "regen", lord: "Evergreen Sage-King", foe: "Root Guardian", art: 1, foeArt: "Ancient Python King",
      text: "Foes regenerate a share of their HP every second." },
    { id: "demon", name: "Heart Demon Heaven", glyph: "心", mech: "demon", lord: "Thousand-Face Demon Lord", foe: "Doubt Wraith", art: 6, foeArt: "Nine-Tailed Fox",
      text: "Every 12s doubt clouds your heart for 4s: your strikes do nothing." },
    { id: "void", name: "Void Abyss Heaven", glyph: "虛", mech: "spike", lord: "Void-Swallowing Emperor", foe: "Hollow Watcher", art: 3, foeArt: "Corpse Puppet",
      text: "Every 10s the pressure spikes for 3s: you deal half damage and take 50% more." },
    { id: "karma", name: "Karma Wheel Heaven", glyph: "業", mech: "karma", lord: "Wheel-Turning Judge", foe: "Karmic Scribe", art: 7, foeArt: "Blood Sect Elder",
      text: "Every strike you land adds karma: the foe hits 4% harder per stack (clears every 10s)." },
    { id: "primordial", name: "Primordial Chaos Heaven", glyph: "元", mech: "chaos", lord: "Primordial Heavenly Emperor", foe: "Chaos Titan", art: 4, foeArt: "Fallen Immortal",
      text: "Chaos: a cloud shield and heavenly bolts at once." }
  ];
  var NH_ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  function heavenNumeral(h) { h = Math.max(1, Math.floor(finiteOr(h, 1))); return h <= 3999 ? romanRank(h) : formatNumber(h); }

  // ---- Dao Domains: 9 chained nodes + a capstone per path. Effects: might (log10 ATK in the Heavens), vital (log10 HP),
  // comp (flat Comprehension), merit (+%), and each path's own mechanic keys.
  function DN(name, eff) { return { name: name, eff: eff }; }
  var DOMAINS = [
    { id: "sword", name: "Sword Domain", glyph: "劍", mech: "Crit & execute", color: "ink",
      text: "Deterministic critical strikes; the capstone executes foes below 12% HP (Heaven Lords, raid bosses and tribulation bosses alike).",
      nodes: [DN("Edge of Heaven", { might: 0.06, crit: 0.08 }), DN("Piercing Intent", { critDmg: 0.5 }), DN("Sword Heart", { might: 0.06, crit: 0.06 }),
        DN("Ten Thousand Forms", { comp: 10 }), DN("Returning Blade", { critDmg: 0.5, might: 0.045 }), DN("Single Thought", { crit: 0.06 }),
        DN("Severing Clouds", { might: 0.075 }), DN("Star-Splitting Arc", { critDmg: 0.75 }), DN("Sword of No Return", { crit: 0.08, might: 0.075 })],
      cap: DN("Heaven-Severing Verdict", { execute: 0.12, might: 0.12 }) },
    { id: "thunder", name: "Thunder Domain", glyph: "霆", mech: "Chain lightning", color: "gold",
      text: "Every few strikes a chain of lightning deals bonus true damage that ignores shields; the capstone's chains shatter shields and stun.",
      nodes: [DN("Spark of Heaven", { might: 0.06, chain: 0.2 }), DN("Forked Bolt", { chainPct: 0.2 }), DN("Storm Sense", { might: 0.06, chain: 0.05 }),
        DN("Rolling Thunder", { comp: 10 }), DN("Arc Conduit", { chainPct: 0.2, might: 0.045 }), DN("Charged Meridians", { chain: 0.05 }),
        DN("Thunder Seal", { might: 0.075 }), DN("Heavenly Current", { chainPct: 0.3 }), DN("Five-Thunder Rite", { chain: 0.05, might: 0.075 })],
      cap: DN("Nine Heavens Chain", { chainBreak: 1, might: 0.12 }) },
    { id: "void", name: "Void Domain", glyph: "空", mech: "Ignore pressure & shields", color: "slate",
      text: "Ignores part of the Heavenly Pressure and pierces shields; the capstone makes you immune to pressure spikes and halves heavenly bolts.",
      nodes: [DN("Empty Palm", { might: 0.06, pierce: 0.1 }), DN("Weightless Step", { press: 0.08 }), DN("Hollow Blade", { might: 0.06, pierce: 0.08 }),
        DN("Formless Form", { comp: 10 }), DN("Unmoved Mind", { press: 0.08, might: 0.045 }), DN("Through the Veil", { pierce: 0.1 }),
        DN("Vacant Sky", { might: 0.075 }), DN("Nothing Presses", { press: 0.1 }), DN("Void Edge", { pierce: 0.07, might: 0.075 })],
      cap: DN("Emptiness Beyond Heaven", { voidCap: 1, press: 0.1, might: 0.09 }) },
    { id: "life", name: "Life Domain", glyph: "生", mech: "Regeneration & undying", color: "jade",
      text: "Regenerate HP every second and grow a deeper life pool; the capstone refuses death once per fight (revive at 40%).",
      nodes: [DN("Sprouting Qi", { vital: 0.06, regen: 0.004 }), DN("Evergreen Pulse", { regen: 0.004 }), DN("Root and Bark", { vital: 0.06, might: 0.03 }),
        DN("Spring Rain", { comp: 10 }), DN("Blossoming Marrow", { regen: 0.006, vital: 0.04 }), DN("Living Sword", { might: 0.06 }),
        DN("Thousand-Year Pine", { vital: 0.06 }), DN("Phoenix Blood", { regen: 0.006 }), DN("Heart of the Forest", { vital: 0.06, might: 0.06 })],
      cap: DN("Undying Spring", { undying: 1, vital: 0.1 }) },
    { id: "karma", name: "Karma Domain", glyph: "業", mech: "Return boss mechanics", color: "vermilion",
      text: "A share of every blow you suffer returns to its source as true damage; the capstone turns boss mechanics back (no reflection, no clouding, half healing).",
      nodes: [DN("Cause and Effect", { might: 0.045, ret: 0.1 }), DN("Returning Debt", { ret: 0.1 }), DN("Weighed Deeds", { might: 0.06 }),
        DN("Wheel of Rebirth", { comp: 10 }), DN("Bitter Fruit", { ret: 0.1, might: 0.045 }), DN("Merit Ledger", { merit: 0.1 }),
        DN("Scales of Heaven", { might: 0.075 }), DN("Retribution", { ret: 0.15 }), DN("Harvest of Merit", { merit: 0.1, might: 0.075 })],
      cap: DN("Karmic Reversal", { reversal: 1, might: 0.09 }) }
  ];
  var DOMAIN_KEYS = ["might", "vital", "comp", "merit", "crit", "critDmg", "execute", "chain", "chainPct", "chainBreak", "pierce", "press", "voidCap", "regen", "undying", "ret", "reversal"];
  function findDomain(id) { for (var i = 0; i < DOMAINS.length; i++) if (DOMAINS[i].id === id) return DOMAINS[i]; return null; }

  // ---- Celestial Relics (the new gear slot). Affix value = (base + per·DP at roll) × grade mult × roll (0.8–1.2).
  var RELIC_AFFIXES = [
    { id: "might", name: "Heavenly might", base: 0.03, per: 0.0003, log: true },
    { id: "press", name: "Pressure resistance", base: 0.05, per: 0.0002, cap: 0.3 },
    { id: "merit", name: "Merit gain", base: 0.1, per: 0.001 },
    { id: "comp", name: "Comprehension", base: 5, per: 0.1, flat: true },
    { id: "crit", name: "Critical chance", base: 0.03, per: 0.0001, cap: 0.15 },
    { id: "dp", name: "Dao Power", base: 1, per: 0.02, flat: true },
    { id: "raid", name: "Raid damage", base: 0.1, per: 0.001 },
    { id: "trib", name: "Tribulation ATK & HP", base: 0.05, per: 0.0005 }
  ];
  var RELIC_GRADES = [{ name: "Jade", mult: 1 }, { name: "Golden", mult: 1.25 }, { name: "Star", mult: 1.6 }, { name: "Primordial", mult: 2 }];
  var RELIC_NAMES = ["Seal", "Mirror", "Bell", "Pearl", "Crown", "Banner", "Gourd", "Censer"];
  var RELIC_PREFIX = ["Cloud-Court", "Jade Emperor's", "Star-Lord's", "Nine-Heaven", "Thunder Ministry", "Peach Garden", "Purple Star", "Primordial"];

  function createNhState() {
    return {
      unlocked: false, unseen: false, dp: 0, dpBest: 0, dpT: 0,
      merit: 0, comp: 0, best: 0, sel: 1, view: 1, auto: true,
      fight: null, retryT: 0, losses: 0,
      nodes: {}, path: null, path2: null, spent: {}, respecs: 0,
      raid: null, r2: createRaid2State(), // Court Raids v2 (v9.4): the old raidDay / raidUsed / raidResets / raidLv / raidAuto fields are gone (reset, decision 9)
      relics: [], relicEq: null, relicSlots: [null, null, null], nextRelic: 1, seed: 20260925,
      stats: { clears: 0, lordClears: 0, raidClears: 0, raidKinds: {}, relicsFound: 0, meritEarned: 0, dualUsed: false, time: 0, firsts: {} }
    };
  }
  function nhOf(state) { return state.nh; }
  function nhUnlocked(state) { return !!(state.nh && state.nh.unlocked); }
  function nhRng(state) { // mulberry32 on the saved seed (relic rolls)
    var a = state.nh;
    a.seed = (a.seed | 0) + 0x6D2B79F5 | 0;
    var t = Math.imul(a.seed ^ a.seed >>> 15, 1 | a.seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function nhClamp(v) { return Math.max(0, Math.min(NH_CAP, finiteOr(v, 0))); }

  /* Uncapped log10 of the main-game ATK / HP (v9: the full power profile — raw with Heavenly Depth + every foundation source). */
  function getPlayerStatLogs(state) {
    var p = getPowerProfile(state);
    return { atkLog: p.atk, hpLog: p.hp, rawAtkLog: p.raw.atk, rawHpLog: p.raw.hp, foundAtkLog: p.found.atk, foundHpLog: p.found.hp };
  }
  /* Dao Power breakdown. Every part is a small finite number whatever the save holds. */
  function getDaoPowerParts(state) {
    var cleared = Math.max(0, finiteOr(state.combat.maxStage, 1) - 1), L = getPlayerStatLogs(state);
    var stage = Math.max(0, Math.min(1e12, cleared) - NH_DP_STAGE_FROM) / NH_DP_STAGE_PER;
    // v9: DP reads RAW main power (with Heavenly Depth); foundation reaches the Heavens separately (getNhStats, NH_FOUND_K)
    var atk = Math.max(0, Math.min(1e6, finiteOr(L.rawAtkLog, 0)) - NH_DP_STAT_LOG) / 2, hp = Math.max(0, Math.min(1e6, finiteOr(L.rawHpLog, 0)) - NH_DP_STAT_LOG) / 2;
    var relic = state.nh ? relicBonus(state).dp : 0;
    var mand = state.nh && state.nh.r2 ? raidMandateFx(state).dp : 0; // v9.4: the Heavenly Mandate adds +0.25 DP per M
    return { stage: stage, atk: atk, hp: hp, relic: relic, mandate: mand, atkLog: L.rawAtkLog, hpLog: L.rawHpLog, total: stage + atk + hp + relic + mand };
  }
  function computeDaoPower(state) { return finiteOr(getDaoPowerParts(state).total, 0); }
  function updateDaoPower(state) {
    var n = state.nh;
    if (!n) return 0;
    n.dp = computeDaoPower(state);
    if (n.dp > n.dpBest) n.dpBest = n.dp;
    return n.dp;
  }
  /* Sticky unlock at 10,000 stages cleared. Returns true exactly once (toast + Chronicle). */
  function checkNhUnlock(state) {
    var n = state.nh;
    if (!n || n.unlocked || Math.max(0, state.combat.maxStage - 1) < NH_UNLOCK_CLEARED) return false;
    n.unlocked = true; n.unseen = true;
    updateDaoPower(state);
    addLog(state, "Ten thousand stages lie behind you — the Nine Heavens open. Dao Power " + formatNumber(n.dp) + ".", "trib");
    return true;
  }
  function markNhSeen(state) { if (state.nh) state.nh.unseen = false; }
  function nhEvent(state, ev) { var n = state.nh; if (!n.events) n.events = []; n.events.push(ev); if (n.events.length > 20) n.events.shift(); }
  function takeNhEvents(state) { var n = state.nh, e = (n && n.events) || []; if (n) n.events = []; return e; }

  // ---- domains
  function domainNodes(state, id) { var v = state.nh.nodes[id] | 0; return Math.max(0, Math.min(10, v)); }
  function capstonesOwned(state) { var c = 0; DOMAINS.forEach(function (d) { if (domainNodes(state, d.id) >= 10) c++; }); return c; }
  function dualUnlocked(state) { return Math.floor(state.nh.best / NH_FLOORS) >= NH_DUAL_HEAVEN; }
  function domainNodeCost(i, state) { var c = i >= 9 ? Math.round(NH_NODE_BASE * Math.pow(NH_NODE_GROWTH, 8) * NH_CAP_MULT) : Math.round(NH_NODE_BASE * Math.pow(NH_NODE_GROWTH, i)); return state ? Math.ceil(c * raidJadeDiscount(state)) : c; } // v9.4: Court Jade inlay
  function domainNodeBlock(state, id) {
    var n = state.nh, d = findDomain(id);
    if (!d) return "Unknown domain";
    if (!n.unlocked) return "The Nine Heavens are closed";
    var i = domainNodes(state, id);
    if (i >= 10) return "Domain mastered";
    if (n.merit + 1e-9 < domainNodeCost(i, state)) return "Needs " + formatNumber(domainNodeCost(i, state)) + " Heavenly Merit";
    return null;
  }
  function buyDomainNode(state, id) {
    if (domainNodeBlock(state, id)) return false;
    var n = state.nh, i = domainNodes(state, id), c = domainNodeCost(i, state), d = findDomain(id);
    n.merit -= c; n.spent[id] = finiteOr(n.spent[id], 0) + c; n.nodes[id] = i + 1;
    if (!n.path) n.path = id;
    if (i + 1 === 10) { if (!n.stats.firsts.cap) n.stats.firsts.cap = n.stats.time; addLog(state, "Domain mastered — " + d.cap.name + " (" + d.name + ")!", "trib"); nhEvent(state, { kind: "cap", name: d.cap.name, glyph: d.glyph, domain: d.name }); }
    return true;
  }
  function setDomainPath(state, id, second) {
    var n = state.nh;
    if (id !== null && !findDomain(id)) return false;
    if (second) {
      if (id !== null && (!dualUnlocked(state) || id === n.path)) return false;
      n.path2 = id;
      if (id) n.stats.dualUsed = true;
    } else {
      n.path = id;
      if (n.path2 === id) n.path2 = null;
    }
    return true;
  }
  function domainRespecCost(state, id) { return Math.floor(finiteOr(state.nh.spent[id], 0) * NH_RESPEC_FEE); }
  /* Respec a path: refunds every Merit spent on it minus the 15% fee. */
  function respecDomain(state, id) {
    var n = state.nh, spent = finiteOr(n.spent[id], 0);
    if (!findDomain(id) || !(domainNodes(state, id) > 0)) return false;
    n.merit = nhClamp(n.merit + spent - domainRespecCost(state, id));
    n.nodes[id] = 0; n.spent[id] = 0; n.respecs++;
    addLog(state, findDomain(id).name + " unravelled — Merit returned (−" + Math.round(NH_RESPEC_FEE * 100) + "% fee).", "trib");
    return true;
  }
  /* Sum of domain effects: the active path at full strength, the dual path at 50%. */
  function getDomainMods(state) {
    var m = {}, n = state.nh;
    DOMAIN_KEYS.forEach(function (k) { m[k] = 0; });
    m.path = null; m.path2 = null;
    if (!n || !n.unlocked) return m;
    function add(id, share) {
      var d = findDomain(id), c = domainNodes(state, id);
      if (!d || !c) return;
      for (var i = 0; i < c; i++) {
        var eff = i < 9 ? d.nodes[i].eff : d.cap.eff;
        Object.keys(eff).forEach(function (k) {
          var boolKey = k === "chainBreak" || k === "voidCap" || k === "undying" || k === "reversal";
          m[k] += boolKey ? (share >= 1 ? 1 : 0) : eff[k] * share;
        });
      }
    }
    if (n.path) { add(n.path, 1); m.path = n.path; }
    if (n.path2 && dualUnlocked(state) && n.path2 !== n.path) { add(n.path2, NH_DUAL_SHARE); m.path2 = n.path2; }
    m.press = Math.min(0.6, m.press); m.pierce = Math.min(0.6, m.pierce); m.crit = Math.min(0.6, m.crit); m.chain = Math.min(0.5, m.chain);
    return m;
  }

  // ---- ascent math
  function nhFloorInfo(F) {
    F = Math.max(1, Math.floor(finiteOr(F, 1)));
    var h = Math.ceil(F / NH_FLOORS), f = F - NH_FLOORS * (h - 1), th = HEAVENS[(h - 1) % HEAVENS.length], lord = f === NH_FLOORS;
    var cyc = Math.floor((h - 1) / HEAVENS.length);
    return { F: F, h: h, f: f, lord: lord, theme: th, mech: th.mech, heaven: th.name + (cyc ? " · Cycle " + heavenNumeral(cyc + 1) : ""),
      name: lord ? th.lord : th.foe + " · Floor " + f, eLog: NH_FLOOR_LOG * F + (lord ? NH_LORD_LOG : 0), hp: lord ? NH_LORD_HP : NH_E_HP,
      k: lord ? 1 : 0.4 + 0.05 * f, pressure: 1 - Math.pow(NH_P_BASE, h), art: th.art, foeArt: th.foeArt };
  }
  function heavensCleared(state) { return Math.floor(finiteOr(state.nh.best, 0) / NH_FLOORS); }
  /* v9: every insight level bought in the Scroll Pavilion also deepens Comprehension (the Heavens read your insight). */
  var NH_INSIGHT_COMP = 2, NH_SCROLL_FLOOR = 1, NH_SCROLL_LORD = 5;
  function getComprehension(state) {
    var n = state.nh;
    return nhClamp(finiteOr(n.comp, 0) + getDomainMods(state).comp + relicBonus(state).comp + getAchievementBonuses(state).comp + NH_INSIGHT_COMP * insightTotal(state));
  }
  function getMeritMult(state) { return (1 + getDomainMods(state).merit + relicBonus(state).merit + getAchievementBonuses(state).merit) * jhMult(state, "merit") * raidMult(state, "merit"); }
  /* Everything the Heavens need to resolve a fight vs heaven h: logs, pressure, resistance. */
  function getNhStats(state, h) {
    h = Math.max(1, finiteOr(h, 1));
    var n = state.nh, dp = finiteOr(n.dp, 0), C = getComprehension(state), D = getDomainMods(state), R = relicBonus(state), ach = getAchievementBonuses(state);
    var pressure = 1 - Math.pow(NH_P_BASE, h), res = (C + dp) / (C + dp + NH_RES_K * h);
    res = Math.min(0.95, res + R.press);
    var ignore = Math.min(0.75, D.press);
    var fx = srFxCombat(state.equipped); // v9.2 realm treasures: full mechanics in the fight, Void bypass on the Pressure
    var effP0 = Math.max(0, Math.min(0.99, pressure * (1 - res) * (1 - ignore))), effP = effP0 * (1 - Math.min(1, fx.bypass || 0));
    var base = NH_DP_LOG * dp + Math.log10(1 + C / NH_COMP_K);
    // v9: foundation built in other modes at NH_FOUND_K — except the realm treasure effects (v9.2: Void worth at full,
    // the mechanics' half delivered by the fight itself)
    var fo = modeFoundation(getPowerProfile(state), "nh", NH_FOUND_K, { noMech: true });
    var atkLog = base + D.might + R.might + ach.might + fo.atk, hpLog = base + D.vital + R.might * 0.5 + ach.might + fo.hp;
    var pl = Math.log10(1 - effP);
    return { dp: dp, comp: C, pressure: pressure, res: res, ignore: ignore, effP: effP, effP0: effP0, fx: fx, atkLog: atkLog + pl, hpLog: hpLog + pl, rawAtkLog: atkLog, rawHpLog: hpLog, foreign: fo,
      crit: Math.min(0.75, D.crit + R.crit), critMult: 2 + D.critDmg, D: D, raidMult: 1 + R.raid + ach.raid, meritMult: getMeritMult(state) };
  }
  function nhRel(v) { return Math.pow(10, Math.max(-NH_REL_CLAMP, Math.min(NH_REL_CLAMP, finiteOr(v, -NH_REL_CLAMP)))); }
  function meritForClear(state, F, first) {
    var I = nhFloorInfo(F);
    var v = NH_MERIT_BASE * Math.pow(NH_MERIT_GROWTH, Math.min(1000, I.h - 1)) * (I.lord ? NH_MERIT_LORD : 1) * (first ? NH_MERIT_FIRST : 1) * getMeritMult(state);
    return Math.floor(Math.min(NH_CAP, finiteOr(v, 0)));
  }

  /* Shared fighter core for Ascent floors and raids. o: { eLog, hp, k, mechs[], limit, enrageAt, raid } */
  function nhMakeFight(state, o) {
    var S = getNhStats(state, o.h);
    var f = { kind: o.kind, F: o.F, raidId: o.raidId, lv: o.lv, t: 0, limit: o.limit, enrageAt: o.enrageAt,
      eMax: o.hp, eHp: o.hp, pMax: NH_P_HP, pHp: NH_P_HP, pTimer: 0, eTimer: 0,
      dmgMul: nhRel(S.atkLog - o.eLog + NH_REL_BIAS) * (o.kind === "raid" ? S.raidMult : 1), hurtMul: nhRel(-(S.hpLog - o.eLog + NH_REL_BIAS)),
      rel: S.atkLog - o.eLog + NH_REL_BIAS, relHp: S.hpLog - o.eLog + NH_REL_BIAS,
      k: o.k, mechs: o.mechs.slice(), phase: 0, phases: o.phases || null,
      shield: 0, shieldMax: 0, shieldDown: 0, burn: 0, karma: 0, karmaT: 0, mT: {}, reflectOn: 0, spikeOn: 0, demonOn: 0, healOn: 0,
      critAcc: 0, chainAcc: 0, stun: 0, undyingUsed: false, cds: { guard: 0, break: 0, purify: 0 }, guardT: 0,
      done: false, won: false, reason: "", log: [], dealt: 0, taken: 0, merit: 0, S: S };
    if (o.kind === "asc" && !cbParSim) { var pk = nhParK(state, o, S); if (pk.k > 1) { f.eMax *= pk.k; f.eHp = f.eMax; f.par = pk.k; } if (pk.h > 1) { f.hurtMul *= pk.h; f.parH = pk.h; } } // v9.5 par anchors (clear time, survival)
    nhSetupMechs(f);
    var J = jhsInit(state, f); // v9.3 Jianghu companion support / Heart-Burning Blood Art
    if (J && J.cost > 0) f.pHp = Math.max(1, f.pHp - J.cost * f.pMax);
    if (J && J.open > 0) { var jo = Math.min(f.eHp * 0.999, J.open * f.eMax); f.eHp -= jo; f.dealt += jo; nhLog(f, J.n + " opens with a strike (" + Math.round(J.open * 100) + "% of its HP).", "skill"); }
    if (o.kind === "asc" && !cbParSim) slInit(state, "nh", f, { foeEl: CB_NH_EL[(nhFloorInfo(o.F).h - 1) % 5] }); // v9.5: the Combat Book kernel
    return f;
  }
  function nhHas(f, m) { return f.mechs.indexOf(m) >= 0 || (m === "shield" || m === "surge") && f.mechs.indexOf("chaos") >= 0; }
  function nhSetupMechs(f) {
    var raid = f.kind === "raid", chaos = f.mechs.indexOf("chaos") >= 0;
    if (nhHas(f, "shield")) { f.shieldMax = f.eMax * (raid ? 0.25 : 0.4 * f.k * (chaos ? 0.6 : 1)); f.shield = f.shieldMax; f.shieldDown = 0; }
    else { f.shield = 0; f.shieldMax = 0; }
  }
  function nhLog(f, msg, type) { f.log.unshift({ t: Math.round(f.t * 10) / 10, msg: msg, type: type || "info" }); if (f.log.length > NH_LOG_MAX) f.log.length = NH_LOG_MAX; }
  function nhStrike(state, f, mult, opt) {
    var S = f.S, D = S.D, raid = f.kind === "raid";
    opt = opt || {};
    var dmg = NH_P_DMG * f.dmgMul * (mult || 1);
    if (f.spikeOn > 0 && !D.voidCap) dmg *= 0.5;
    var crit = false;
    if (S.crit > 0) { f.critAcc += S.crit; if (f.critAcc >= 1) { f.critAcc -= 1; crit = true; dmg *= S.critMult; } }
    var fxo = fxOut(S.fx, f, dmg); dmg = fxo.d; // v9.2 realm treasures: Sword pierce / bonus damage, Starfall crits
    dmg = jhsOut(state, f, dmg); // v9.3 Jianghu: Strategist battle plan, Heart-Burning Blood Art
    if (fxo.crit && S.fx.crit < 1 && opt.log !== false) nhLogThrottle(f, "fxcrit", "Starfall critical!", "skill", 6);
    var toHp = dmg, landed = 0;
    if (f.shield > 0) {
      var pierce = Math.min(0.9, D.pierce);
      if (S.fx && S.fx.pierce > 0) pierce += (1 - pierce) * Math.min(1, S.fx.pierce); // Sword-Intent Pierce also cuts through shields
      var through = dmg * pierce, rest = dmg - through, sm = opt.breaker ? 1e9 : opt.sm > 0 ? opt.sm : raid ? 0.2 : 0.5;
      if (rest * sm >= f.shield) { landed += f.shield; toHp = through + (rest * sm - f.shield) / sm; f.shield = 0; f.shieldDown = raid ? 15 : 12; nhLog(f, "The shield shatters!", "break"); }
      else { f.shield -= rest * sm; landed += rest * sm; toHp = through; }
    }
    if (f.demonOn > 0 && !raid && !D.reversal) toHp = 0; // clouded strike
    if (toHp > 0) { var b = Math.max(0, f.eHp); f.eHp -= toHp; landed += b - Math.max(0, f.eHp); }
    f.dealt += landed;
    if (landed > 0 && S.fx && S.fx.leech > 0) f.pHp = fxLeech(S.fx, f, landed / Math.max(1, f.eMax), f.pHp, f.pMax); // Crimson lifesteal
    if (crit && opt.log !== false) nhLogThrottle(f, "crit", "Critical strike!", "skill", 6);
    // thunder chains (true damage, ignore shields)
    if (D.chain > 0 && !f.done) {
      f.chainAcc += D.chain;
      if (f.chainAcc >= 1) {
        f.chainAcc -= 1;
        var ch = NH_P_DMG * f.dmgMul * (0.5 + D.chainPct);
        f.eHp -= ch; f.dealt += ch;
        if (D.chainBreak) { if (f.shield > 0) { f.shield = 0; f.shieldDown = raid ? 15 : 12; } f.stun = 1; }
        nhLogThrottle(f, "chain", "Chain lightning arcs" + (D.chainBreak ? " — shield shattered, foe stunned" : "") + ".", "skill", 6);
      }
    }
    if (f.karma !== undefined && nhHas(f, "karma") && !D.reversal) f.karma = Math.min(25, f.karma + 1);
    // reflection
    if (f.reflectOn > 0 && landed > 0) {
      var back = landed * (raid ? 0.4 : 0.3 * f.k) * (f.guardT > 0 ? 0.2 : 1) * (D.reversal ? 0.5 : 1) * NH_P_HP / Math.max(1, f.eMax);
      nhHurt(state, f, back, "reflect");
    }
    // execute
    if (!f.done && D.execute > 0 && f.eHp > 0 && f.eHp < f.eMax * D.execute) { f.eHp = 0; nhLog(f, "Heaven-Severing Verdict — executed!", "skill"); }
    if (!f.done && f.eHp <= 0) nhEnd(state, f, true, (f.kind === "raid" ? findRaid(f.raidId).name : nhFloorInfo(f.F).name) + " falls.");
  }
  function nhLogThrottle(f, key, msg, type, every) { if (!f.lt) f.lt = {}; if (f.lt[key] !== undefined && f.t - f.lt[key] < every) return; f.lt[key] = f.t; nhLog(f, msg, type); }
  function nhHurt(state, f, amount, kind) {
    if (f.done || !(amount > 0)) return;
    if (f.cbk) { amount = slIn(f.cbk, amount, kind, f.pMax, f.pHp); if (!(amount > 0)) return; }
    var D = f.S.D, FX = f.S.fx;
    if (kind !== "reflect") { // v9.3 Jianghu companion: Vanguard / Sage / Healer
      var ji = jhsIn(state, f, amount, f.pHp, f.pMax, f.t, kind === "hit");
      if (ji.heal > 0) { f.pHp = Math.min(f.pMax, f.pHp + ji.heal); nhLog(f, f.jhs.n + " heals you (+" + Math.round(ji.heal / f.pMax * 100) + "% HP).", "skill"); }
      if (ji.absorbed) { nhLogThrottle(f, "jhabs", f.jhs.n + " takes the blow for you.", "skill", 6); return; }
      amount = ji.d;
      if (!(amount > 0)) return;
    }
    if (FX && FX.on && kind !== "reflect") { // v9.2 realm treasures: Mist-Veil evasion / damage reduction, lifesteal shield
      var fi = fxIn(FX, f, amount, kind === "hit");
      if (fi.evaded) { nhLogThrottle(f, "fxev", "Mist-Veil — the blow finds only mist.", "skill", 6); return; }
      amount = fi.d;
      if (!(amount > 0)) return;
    }
    f.pHp -= amount; f.taken += amount;
    if (D.ret > 0 && kind !== "reflect" && f.eHp > 0) { // karma: a share of the blow returns (in proportion to the foe's HP pool)
      var r = amount / NH_P_HP * D.ret * f.eMax * 0.5;
      f.eHp -= r; f.dealt += r;
      if (f.eHp <= 0) { nhEnd(state, f, true, "Karma returns the final blow."); return; }
    }
    if (f.pHp <= 0) {
      if (D.undying && !f.undyingUsed) { f.undyingUsed = true; f.pHp = f.pMax * 0.4; nhLog(f, "Undying Spring — death is refused!", "skill"); return; }
      f.pHp = 0;
      nhEnd(state, f, false, kind === "reflect" ? "Undone by your own reflected force." : "Crushed by the heavens.");
    }
  }
  /* One sub-step (<= 0.1 s) of an Ascent or raid fight. */
  function nhFightStep(state, f, dt) {
    if (!f || f.done) return;
    var raid = f.kind === "raid", D = f.S.D, k = f.k;
    f.t += dt;
    if (f.t >= f.limit) { nhEnd(state, f, false, "Time runs out — the heavens close."); return; }
    ["guard", "break", "purify"].forEach(function (id) { if (f.cds[id] > 0) f.cds[id] = Math.max(0, f.cds[id] - dt); });
    if (f.guardT > 0) f.guardT = Math.max(0, f.guardT - dt);
    if (f.stun > 0) f.stun = Math.max(0, f.stun - dt);
    var K = null;
    if (f.kind === "asc" && !f.noCb) { // v9.5: Ascent fights run the Combat Book kernel (Ascent loadout / Scroll, companion frame)
      K = slGet(state, "nh", f);
      if (!K.foeEl) K.foeEl = CB_NH_EL[(nhFloorInfo(f.F).h - 1) % 5];
      slTick(state, f, K, CB_A.nh, dt);
      if (f.done) return;
    }
    // raid phases (HP thresholds 2/3 and 1/3)
    if (raid && f.phases) {
      var ph = f.eHp <= f.eMax / 3 ? 2 : f.eHp <= f.eMax * 2 / 3 ? 1 : 0;
      if (ph > f.phase) { f.phase = ph; f.mechs = f.phases[ph].slice(); f.mT = {}; f.reflectOn = 0; f.healOn = 0; f.demonOn = 0; nhSetupMechs(f); nhLog(f, "Phase " + (ph + 1) + " — " + f.mechs.map(function (m) { return m; }).join(" + ") + ".", "boss"); }
    }
    // mechanic timers
    function tm(key, every) { f.mT[key] = (f.mT[key] || 0) + dt; if (f.mT[key] >= every) { f.mT[key] -= every; return true; } return false; }
    if (f.shieldMax > 0 && f.shield <= 0) { f.shieldDown -= dt; if (f.shieldDown <= 0) { f.shield = f.shieldMax; nhLog(f, "The shield re-forms.", "boss"); } }
    if (f.reflectOn > 0) f.reflectOn = Math.max(0, f.reflectOn - dt);
    if (nhHas(f, "reflect") && !(D.reversal && !raid) && tm("reflect", 10)) { f.reflectOn = 3; nhLog(f, "Mirror phase — damage reflects.", "boss"); }
    if (f.spikeOn > 0) f.spikeOn = Math.max(0, f.spikeOn - dt);
    if (nhHas(f, "spike") && tm("spike", 10)) { f.spikeOn = 3; if (!D.voidCap) nhLog(f, "The pressure spikes!", "boss"); }
    if (f.demonOn > 0) f.demonOn = Math.max(0, f.demonOn - dt);
    if (nhHas(f, "demon") && tm("demon", raid ? 13 : 12) && !(D.reversal && !raid)) { f.demonOn = raid ? 5 : 4; nhLog(f, raid ? "A heart demon possesses you!" : "Doubt clouds your heart.", "boss"); }
    if (f.healOn > 0) { f.healOn = Math.max(0, f.healOn - dt); f.eHp = Math.min(f.eMax, f.eHp + f.eMax * 0.03 * (D.reversal ? 0.5 : 1) * dt); }
    if (nhHas(f, "heal") && tm("heal", 16)) { f.healOn = 4; nhLog(f, "A peach of immortality — healing channel!", "boss"); }
    if (nhHas(f, "karma") && tm("karmaReset", 10)) f.karma = 0;
    if (f.done) return;
    // player strikes (held during an unguarded mirror phase in raids, and while possessed)
    var hold = (raid && f.reflectOn > 0 && !(f.guardT > 0)) || (raid && f.demonOn > 0);
    if (!hold) {
      f.pTimer += dt;
      while (f.pTimer >= 1 && !f.done) { f.pTimer -= 1; if (K) slBeat(state, f, K, CB_A.nh); else nhStrike(state, f, 1); }
      if (f.done) return;
    }
    // foe attacks
    var enrage = f.t > f.enrageAt ? 1 + 0.1 * (f.t - f.enrageAt) : 1;
    if (!(f.stun > 0) && !slFoeStop(f)) {
      f.eTimer += dt;
      while (f.eTimer >= NH_E_INTERVAL && !f.done) {
        f.eTimer -= NH_E_INTERVAL;
        var hit = NH_E_DMG * (raid ? 0.3 : 1) * f.hurtMul * enrage * (f.spikeOn > 0 && !D.voidCap ? 1.5 : 1) * (1 + 0.04 * k * (f.karma || 0)) * (f.guardT > 0 ? 0.5 : 1);
        nhHurt(state, f, hit, "hit");
        if (nhHas(f, "burn") && f.burn < 5) f.burn++;
      }
      if (f.done) return;
    }
    if (nhHas(f, "surge") && tm("surge", f.mechs.indexOf("fast") >= 0 ? 7 : raid ? 10 : 8)) {
      var sp = (raid ? 0.2 : 0.25 * k * (f.mechs.indexOf("chaos") >= 0 ? 0.6 : 1)) * f.pMax * (f.guardT > 0 ? 0.25 : 1) * (D.voidCap ? 0.5 : 1);
      nhLog(f, "A heavenly bolt strikes for " + Math.round(sp / f.pMax * 100) + "% HP.", "boss");
      nhHurt(state, f, sp, "surge");
      if (f.done) return;
    }
    if (f.burn > 0) { nhHurt(state, f, f.burn * 0.01 * k * f.pMax * dt, "dot"); if (D.reversal && f.eHp > 0) { f.eHp -= f.burn * 0.004 * f.eMax * dt; } if (f.done) return; }
    if (raid && f.demonOn > 0) { nhHurt(state, f, 0.02 * f.pMax * dt, "dot"); if (f.done) return; }
    if (nhHas(f, "regen") && f.eHp > 0) f.eHp = Math.min(f.eMax, f.eHp + 0.02 * k * (D.reversal ? 0.5 : 1) * f.eMax * dt);
    if (D.regen > 0) f.pHp = Math.min(f.pMax, f.pHp + D.regen * (D.undying && f.pHp < 0.3 * f.pMax ? 2 : 1) * f.pMax * dt);
    if (!f.done && f.eHp <= 0) nhEnd(state, f, true, "The foe dissolves into light.");
  }
  function nhEnd(state, f, won, reason) {
    if (f.done) return;
    f.done = true; f.won = won; f.reason = reason; f.eHp = Math.max(0, f.eHp);
    if (f.sim) return;
    if (f.kind === "raid") endRaid(state, f); else endAscent(state, f);
  }

  // ---- Ascent
  function ascentFloorMax(state) { return Math.max(1, finiteOr(state.nh.best, 0) + 1); }
  function selectNhFloor(state, F) { var n = state.nh; n.sel = Math.max(1, Math.min(ascentFloorMax(state), Math.floor(finiteOr(F, 1)))); n.view = nhFloorInfo(n.sel).h; return n.sel; }
  function startAscent(state, F) {
    var n = state.nh;
    if (!n.unlocked) return null;
    if (typeof F === "number") selectNhFloor(state, F);
    if (n.raid && !n.raid.done) return null; // one fight at a time
    var I = nhFloorInfo(n.sel);
    n.fight = nhMakeFight(state, { kind: "asc", F: I.F, h: I.h, eLog: I.eLog, hp: I.hp, k: I.k, mechs: [I.mech], limit: NH_FIGHT_LIMIT, enrageAt: I.lord ? NH_LORD_ENRAGE : NH_FIGHT_LIMIT });
    n.retryT = 0;
    nhLog(n.fight, (I.lord ? "The " + I.name + " descends." : I.name + " bars the way.") + " Pressure " + Math.round(n.fight.S.effP * 100) + "%.", "boss");
    return n.fight;
  }
  function retreatAscent(state) { var f = state.nh.fight; if (!f || f.done) return false; nhEnd(state, f, false, "You withdrew."); return true; }
  function endAscent(state, f) {
    var n = state.nh, I = nhFloorInfo(f.F), first = f.won && f.F > n.best;
    n.last = { F: f.F, won: f.won, reason: f.reason, time: f.t, first: first, merit: 0, comp: 0 };
    if (!f.won) { n.losses++; n.retryT = NH_RETRY_DELAY; nhLog(f, f.reason, "loss"); return; }
    n.losses = 0;
    earnInsight(state, 1 + (I.lord ? 4 : 0) + (first ? 1 : 0), "Ascent");
    var m = meritForClear(state, f.F, first);
    n.merit = nhClamp(n.merit + m); n.stats.meritEarned = nhClamp(n.stats.meritEarned + m);
    n.stats.clears++; if (I.lord) n.stats.lordClears++;
    n.last.merit = m;
    var mats = {};
    if (I.lord) mats.heavenCrystal = first ? 3 : 1;
    if (first) {
      var c = I.lord ? NH_COMP_LORD : NH_COMP_FLOOR;
      n.comp = nhClamp(n.comp + c); n.last.comp = c;
      // v9 cross-feed: first clears also pay Insight Scrolls (Scroll Pavilion: main-game techniques & arts)
      var sc = I.lord ? NH_SCROLL_LORD : NH_SCROLL_FLOOR;
      if (state.sr) { state.sr.scrolls = Math.min(1e9, finiteOr(state.sr.scrolls, 0) + sc); n.last.scrolls = sc; }
      n.best = f.F;
      if (I.lord) {
        var hk = "h" + I.h;
        if (n.stats.firsts[hk] === undefined) n.stats.firsts[hk] = n.stats.time;
        addLog(state, I.heaven + " conquered — the " + I.name + " bows. +" + formatNumber(m) + " Heavenly Merit.", "trib");
        nhEvent(state, { kind: "heaven", h: I.h, name: I.heaven, glyph: I.theme.glyph, lord: I.name, merit: m });
        srGrantKeys(state, 1, "the Heaven Lord's hoard held a realm key");
        if (I.h === 1) addLog(state, "The Heavenly Court takes notice — Court Raids are open.", "trib");
      }
    }
    Object.keys(mats).forEach(function (id) { addMat(state, id, mats[id], true); });
    n.last.mats = mats;
    nhLog(f, f.reason + " +" + formatNumber(m) + " Merit" + (n.last.comp ? ", +" + n.last.comp + " Comprehension" : "") + (n.last.scrolls ? ", +" + n.last.scrolls + " Insight Scroll" + (n.last.scrolls > 1 ? "s" : "") : "") + (mats.heavenCrystal ? ", +" + mats.heavenCrystal + " Dao Crystal" : "") + ".", "win");
    n.retryT = NH_RETRY_DELAY;
    if (n.auto && first) n.sel = Math.min(ascentFloorMax(state), f.F + 1);
  }
  /* Auto-climb: after a win step up; after three straight losses at the frontier drop back one floor to farm Merit,
     then try the frontier again after the next win. */
  function nhAutoNext(state) {
    var n = state.nh;
    if (!n.auto) return;
    if (n.losses >= 3 && n.sel > 1 && n.sel === ascentFloorMax(state)) { n.sel = Math.max(1, n.sel - 1); n.losses = 0; n.farmBack = true; }
    else if (n.farmBack && n.last && n.last.won) { n.farmBack = false; n.sel = ascentFloorMax(state); }
    startAscent(state);
  }
  /* Headless whole-fight sim (tests, offline and pacing). Runs on a scratch fight flagged sim: it pays nothing. */
  function simulateAscent(state, F) {
    var I = nhFloorInfo(F), f = nhMakeFight(state, { kind: "asc", F: I.F, h: I.h, eLog: I.eLog, hp: I.hp, k: I.k, mechs: [I.mech], limit: NH_FIGHT_LIMIT, enrageAt: I.lord ? NH_LORD_ENRAGE : NH_FIGHT_LIMIT });
    f.sim = true;
    for (var s = 0; s < NH_FIGHT_LIMIT * 10 + 10 && !f.done; s++) nhFightStep(state, f, 0.1);
    return { won: f.won, time: f.t, done: f.done, rel: f.rel, effP: f.S.effP };
  }

  // ========================================================== Court Raids v2 (v9.4 — raids plan R1–R6)
  /* The Heavenly Court Raids, rebuilt (RAIDS-PLAN.md §0 decisions final). Everything here is deterministic: a fight is a
     fixed, learnable script per boss (FFXIV-savage style) with 2–3 named pathways chosen by a visible rule (the level),
     and pathways only permute WHICH counter is needed and when — the same events, the same damage windows, so clear time
     does not depend on the pathway. No rng inside a fight (crits use accumulators); loot rolls use the saved nh seed.
     · All 6 bosses and every level are open at any time; no resets, no attempt limits, no offline raids.
     · The player is normalised like the rest of the Nine Heavens (1000 HP; power enters as log-space differences vs the
       foe's log 0.2 + 0.10·(L − 1), clamped to ±3 orders), so nothing can overflow at any level.
     · Heavenly Qi (HQ) + a 1 s global cooldown: every beat either casts a skill or falls back to a basic strike. Skills are
       ~70% of damage for a plain kit; good builds cut downtime with CDR, Qi refunds, reset / chain procs, combo refunds.
     · Rewards: the Heavenly Mandate (foundation part "raidMandate", full strength in every mode), Merit, Court Seals,
       Edict Scrolls (skills), cross-mode materials, 3-slot level-scaled relics, first clear ×3, a weekly chest. */
  var RAID = { HP: 60000, LIMIT: 180, ENRAGE: 150, LOG0: -0.6, LOG_PER: 0.10, CLAMP: 3, B: 100, GCD: 1.0,
    HQ_MAX: 100, HQ_START: 50, HQ_REGEN: 8, HQ_BASIC: 6, HQ_CRIT: 4, P_HP: 1000, HIT: 8, HIT_EVERY: 1.5, CRIT: 0.10, CRIT_MULT: 2,
    POISE: 100, STAGGER: 5, STAGGER_MULT: 2.5, MARK_T: 10, MARK_MAX: 5, AURA_T: 6, REACT_HQ: 10, CYCLE_T: 15, CRIT_RESET: 5,
    ALLY_EVERY: 1.5, ALLY_MULT: 0.6, ALLY_SIG_CD: 12, ALLY_LOG_PER: 0.08, ADD_HP: 1500, STEP_COST: 0.5, PERFECT: 1,
    MERIT: 400, MERIT_G: 1.30, SEALS0: 3, SCROLL_P: 0.10, SCROLL_PER: 0.01, FIRST_MULT: 3, RELIC_MAX: 24, LOG_MAX: 10, HEAL_CH: 0.015, NUKE: 0.6, SPLASH: 0.3 };
  var RAID_MANDATE = { log: 0.01, qi: 0.03, stones: 0.03, essence: 0.02, srLoot: 0.01, merit: 0.02, dp: 0.25, heat: 5 };
  var RAID_WEEKLY = { on: true, bosses: 3 }; // weekly Court chest: the first 3 different bosses beaten each local week (a bonus, never a gate)
  var RAID_BANDS = [
    { id: "audience", name: "Audience", from: 1, speed: 1, text: "3 phases, slow script" },
    { id: "tribunal", name: "Tribunal", from: 10, speed: 1.15, text: "+1 add per summon, script ×1.15" },
    { id: "imperial", name: "Imperial", from: 30, speed: 1.15, text: "4th phase, curses stack ×1.5" },
    { id: "celestial", name: "Celestial", from: 60, speed: 1.25, text: "Judgements chain (two casts back to back)" },
    { id: "primordial", name: "Primordial", from: 100, speed: 1.25, text: "every 10 levels one permanent extra edict (+rewards)" }
  ];
  function raidBand(L) { var b = 0; for (var i = 0; i < RAID_BANDS.length; i++) if (L >= RAID_BANDS[i].from) b = i; return b; }
  var RAID_ELEMS = ["metal", "wood", "water", "fire", "earth"];
  var RAID_EL = { metal: { n: "Metal", g: "金" }, wood: { n: "Wood", g: "木" }, water: { n: "Water", g: "水" }, fire: { n: "Fire", g: "火" }, earth: { n: "Earth", g: "土" } };
  var RAID_COUNTER = { metal: "fire", wood: "metal", water: "earth", fire: "water", earth: "wood" }; // the element that overcomes a shield's element

  /* Script events: k = shield | cast | curse | mirror | burn | align. at / side may be arrays indexed by pathway. Casts:
     c = nuke (pct of max HP to the whole party; unstop = only Guard / shields / control) | heal (channel, 3%/s) |
     summon (adds at the end) | cleave (hits the side named; Step away). Every phase's pathways hold the same events. */
  function EV(o) { return o; }
  var RAIDS = [
    { id: "erlang", name: "Erlang Shen, the Three-Eyed General", short: "Erlang", glyph: "將", elem: "metal", art: 1,
      text: "A disciplined siege: court shields, Heavenly Hounds and the third eye's Judgement.",
      paths: [{ n: "Left Eye", t: "odd levels: the eye opens left first" }, { n: "Right Eye", t: "even levels: the eye opens right first" }],
      phases: [
        { n: "Heavenly Shield", period: 20, ev: [EV({ k: "shield", at: 0, pct: 0.10 }), EV({ k: "cast", c: "nuke", name: "Third-Eye Judgement", at: 7, dur: 4, pct: 0.8 }), EV({ k: "cast", c: "cleave", name: "Crescent Halberd", at: 15, dur: 2.5, pct: 0.6, side: ["L", "R"] })] },
        { n: "The Hounds", period: 20, ev: [EV({ k: "cast", c: "summon", name: "Loose the Hounds", at: [1, 9], dur: 2, adds: ["hound", "hound"] }), EV({ k: "cast", c: "nuke", name: "Third-Eye Judgement", at: [9, 1], dur: 4, pct: 0.8 }), EV({ k: "cast", c: "cleave", name: "Crescent Halberd", at: 16, dur: 2.5, pct: 0.6, side: ["R", "L"] })] },
        { n: "Mirror Stance", period: 20, ev: [EV({ k: "mirror", at: 2, dur: 3 }), EV({ k: "shield", at: 8, pct: 0.08 }), EV({ k: "cast", c: "nuke", name: "Judgement of the Third Eye", at: 11, dur: 4, pct: 0.9, unstop: [false, true] }), EV({ k: "cast", c: "cleave", name: "Crescent Halberd", at: 17, dur: 2.5, pct: 0.6, side: ["L", "R"] })] },
        { n: "Heaven's General", period: 22, ev: [EV({ k: "shield", at: 0, pct: 0.08 }), EV({ k: "cast", c: "summon", name: "Loose the Hounds", at: 2, dur: 2, adds: ["hound", "hound"] }), EV({ k: "cast", c: "nuke", name: "Third-Eye Judgement", at: 8, dur: 4, pct: 0.9 }), EV({ k: "mirror", at: 14, dur: 3 }), EV({ k: "cast", c: "cleave", name: "Crescent Halberd", at: 18, dur: 2.5, pct: 0.6, side: ["R", "L"] })] }
      ] },
    { id: "xiwangmu", name: "Queen Mother of the West", short: "Queen Mother", glyph: "母", elem: "wood", art: 2,
      text: "Peaches of immortality mend her; heart-demon curses gnaw at you.",
      paths: [{ n: "Peach First", t: "odd levels: the peach channel before the curse" }, { n: "Curse First", t: "even levels: the curse before the peach" }],
      phases: [
        { n: "Peach Garden", period: 20, ev: [EV({ k: "cast", c: "heal", name: "Peach of Immortality", at: [3, 11], dur: 4 }), EV({ k: "curse", at: [11, 3], n: 2 }), EV({ k: "cast", c: "nuke", name: "Jade Pool Wave", at: 16, dur: 3.5, pct: 0.6 })] },
        { n: "Heart Demons", period: 20, ev: [EV({ k: "curse", at: 2, n: 2 }), EV({ k: "cast", c: "summon", name: "Peach Spirits", at: [6, 13], dur: 2, adds: ["peach", "peach"] }), EV({ k: "cast", c: "nuke", name: "Jade Pool Wave", at: [13, 6], dur: 3.5, pct: 0.7 }), EV({ k: "curse", at: 18, n: 2 })] },
        { n: "Western Paradise", period: 22, ev: [EV({ k: "cast", c: "heal", name: "Peach of Immortality", at: 2, dur: 4 }), EV({ k: "cast", c: "summon", name: "Peach Spirits", at: [8, 16], dur: 2, adds: ["peach"] }), EV({ k: "curse", at: 12, n: 3 }), EV({ k: "cast", c: "nuke", name: "Jade Pool Wave", at: [16, 8], dur: 3.5, pct: 0.8 })] },
        { n: "Queen of Immortals", period: 22, ev: [EV({ k: "curse", at: 0, n: 2 }), EV({ k: "cast", c: "heal", name: "Peach of Immortality", at: 3, dur: 4 }), EV({ k: "cast", c: "summon", name: "Peach Spirits", at: 9, dur: 2, adds: ["peach", "peach"] }), EV({ k: "cast", c: "nuke", name: "Jade Pool Wave", at: 15, dur: 3.5, pct: 0.9 }), EV({ k: "curse", at: 20, n: 2 })] }
      ] },
    { id: "leigong", name: "Leigong, Duke of Thunder", short: "Leigong", glyph: "雷", elem: "water", art: 0,
      text: "Fast bolts, a thunder mirror and a storm shield. Thunder counts as Water.",
      paths: [{ n: "Left Drum", t: "levels 1, 4, 7 …: the drum strikes left first" }, { n: "Right Drum", t: "levels 2, 5, 8 …: right first" }, { n: "Split Drum", t: "levels 3, 6, 9 …: left, then right" }],
      phases: [
        { n: "Rolling Thunder", period: 20, ev: [EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 3, dur: 1.5, pct: 0.3 }), EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 9, dur: 1.5, pct: 0.3 }), EV({ k: "cast", c: "cleave", name: "Drum of Heaven", at: 14, dur: 2.5, pct: 0.6, side: ["L", "R", "L"] }), EV({ k: "cast", c: "cleave", name: "Drum of Heaven", at: 18, dur: 1.5, pct: 0.5, side: ["L", "R", "R"] })] },
        { n: "Thunder Mirror", period: 20, ev: [EV({ k: "mirror", at: 2, dur: 3 }), EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 7, dur: 1.5, pct: 0.35 }), EV({ k: "cast", c: "cleave", name: "Drum of Heaven", at: 11, dur: 2.5, pct: 0.6, side: ["R", "L", "L"] }), EV({ k: "mirror", at: 15, dur: 2 }), EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 18, dur: 1.5, pct: 0.35 })] },
        { n: "Storm Shield", period: 20, ev: [EV({ k: "shield", at: 0, pct: 0.10 }), EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 4, dur: 1.5, pct: 0.35 }), EV({ k: "cast", c: "nuke", name: "Nine-Bolt Judgement", at: 8, dur: 4, pct: 0.9 }), EV({ k: "cast", c: "cleave", name: "Drum of Heaven", at: 15, dur: 2, pct: 0.6, side: ["L", "R", "R"] })] },
        { n: "Duke of the Storm", period: 20, ev: [EV({ k: "shield", at: 0, pct: 0.08 }), EV({ k: "mirror", at: 3, dur: 2 }), EV({ k: "cast", c: "nuke", name: "Nine-Bolt Judgement", at: 6, dur: 3.5, pct: 0.9 }), EV({ k: "cast", c: "cleave", name: "Drum of Heaven", at: 12, dur: 2, pct: 0.6, side: ["R", "L", "L"] }), EV({ k: "cast", c: "nuke", name: "Thunderbolt", at: 17, dur: 1.5, pct: 0.35 })] }
      ] },
    { id: "ziwei", name: "Ziwei, the Purple Star Emperor", short: "Ziwei", glyph: "紫", elem: "earth", art: 7,
      text: "The Court's master: star alignments (×2 damage both ways) and every mechanic, four phases at any level.",
      paths: [{ n: "Northern Dipper", t: "odd levels: the stars align early" }, { n: "Southern Dipper", t: "even levels: the stars align late" }],
      phases: [
        { n: "Star Court", period: 20, ev: [EV({ k: "shield", at: 0, pct: 0.08 }), EV({ k: "align", at: [4, 14], dur: 4 }), EV({ k: "cast", c: "nuke", name: "Purple Star Verdict", at: [14, 4], dur: 4, pct: 0.8 })] },
        { n: "Heavenly Seals", period: 20, ev: [EV({ k: "curse", at: 1, n: 2 }), EV({ k: "cast", c: "heal", name: "Pole Star Renewal", at: [5, 12], dur: 4 }), EV({ k: "cast", c: "cleave", name: "Dipper's Sweep", at: [12, 5], dur: 2.5, pct: 0.6, side: ["L", "R"] }), EV({ k: "mirror", at: 17, dur: 2 })] },
        { n: "Celestial Host", period: 20, ev: [EV({ k: "cast", c: "summon", name: "Star Generals", at: 1, dur: 2, adds: ["hound", "peach"] }), EV({ k: "align", at: [6, 15], dur: 4 }), EV({ k: "cast", c: "nuke", name: "Purple Star Verdict", at: [15, 6], dur: 4, pct: 0.9 }), EV({ k: "curse", at: 11, n: 2 })] },
        { n: "Emperor of Stars", period: 22, ev: [EV({ k: "shield", at: 0, pct: 0.08 }), EV({ k: "cast", c: "heal", name: "Pole Star Renewal", at: 3, dur: 4 }), EV({ k: "cast", c: "cleave", name: "Dipper's Sweep", at: 9, dur: 2.5, pct: 0.6, side: ["R", "L"] }), EV({ k: "cast", c: "nuke", name: "Purple Star Verdict", at: 14, dur: 4, pct: 1.0 }), EV({ k: "curse", at: 20, n: 2 })] }
      ] },
    { id: "nezha", name: "Nezha, the Lotus Prince", short: "Nezha", glyph: "哪", elem: "fire", art: 4,
      text: "Flaming rings, the Wind-Fire Wheels' burning trail and a heaven-shaking Judgement; fast casts.",
      paths: [{ n: "Clockwise Rings", t: "odd levels: the wheels burn before the spear" }, { n: "Counter Rings", t: "even levels: the spear before the wheels" }],
      phases: [
        { n: "Universe Rings", period: 18, ev: [EV({ k: "cast", c: "summon", name: "Universe Rings", at: 1, dur: 1.5, adds: ["ring", "ring", "ring"] }), EV({ k: "burn", at: [7, 12], pct: 0.012, dur: 6 }), EV({ k: "cast", c: "nuke", name: "Fire-Tipped Spear", at: [12, 7], dur: 3, pct: 0.6 })] },
        { n: "Wind-Fire Wheels", period: 18, ev: [EV({ k: "burn", at: 1, pct: 0.012, dur: 6 }), EV({ k: "cast", c: "cleave", name: "Wheel Charge", at: [5, 11], dur: 2, pct: 0.6, side: ["L", "R"] }), EV({ k: "cast", c: "nuke", name: "Fire-Tipped Spear", at: [11, 5], dur: 3, pct: 0.7 }), EV({ k: "curse", at: 16, n: 1 })] },
        { n: "Heaven-Shaking", period: 20, ev: [EV({ k: "cast", c: "summon", name: "Universe Rings", at: 0, dur: 1.5, adds: ["ring", "ring"] }), EV({ k: "burn", at: [5, 14], pct: 0.015, dur: 6 }), EV({ k: "cast", c: "nuke", name: "Heaven-Shaking Judgement", at: [9, 5], dur: 4, pct: 0.9, unstop: [true, false] }), EV({ k: "cast", c: "cleave", name: "Wheel Charge", at: [16, 16], dur: 2, pct: 0.6, side: ["R", "L"] })] },
        { n: "Lotus Avatar", period: 20, ev: [EV({ k: "cast", c: "summon", name: "Universe Rings", at: 0, dur: 1.5, adds: ["ring", "ring", "ring"] }), EV({ k: "burn", at: 4, pct: 0.015, dur: 6 }), EV({ k: "cast", c: "nuke", name: "Heaven-Shaking Judgement", at: 8, dur: 3.5, pct: 1.0 }), EV({ k: "cast", c: "cleave", name: "Wheel Charge", at: 14, dur: 2, pct: 0.6, side: ["L", "R"] }), EV({ k: "curse", at: 18, n: 2 })] }
      ] },
    { id: "aoguang", name: "Ao Guang, Dragon King of the East Sea", short: "Ao Guang", glyph: "龍", elem: "water", art: 3,
      text: "The tide turns: a shield in high tide, adds in low tide, then the Tsunami Judgement.",
      paths: [{ n: "High Tide First", t: "odd levels: the shield rises before the adds" }, { n: "Low Tide First", t: "even levels: the adds before the shield" }],
      phases: [
        { n: "Tide Cycle", period: 20, ev: [EV({ k: "shield", at: [0, 10], pct: 0.10 }), EV({ k: "cast", c: "summon", name: "Shrimp Soldiers", at: [10, 0], dur: 2, adds: ["wave", "wave"] }), EV({ k: "cast", c: "nuke", name: "Dragon's Breath", at: 15, dur: 3, pct: 0.6 })] },
        { n: "Sea Legions", period: 20, ev: [EV({ k: "cast", c: "summon", name: "Crab Generals", at: [1, 11], dur: 2, adds: ["wave", "hound"] }), EV({ k: "cast", c: "cleave", name: "Tail Sweep", at: [11, 1], dur: 2.5, pct: 0.6, side: ["L", "R"] }), EV({ k: "cast", c: "heal", name: "Pearl of the Deep", at: 15, dur: 4 })] },
        { n: "Tsunami", period: 22, ev: [EV({ k: "shield", at: [0, 8], pct: 0.10 }), EV({ k: "cast", c: "summon", name: "Shrimp Soldiers", at: [8, 0], dur: 2, adds: ["wave", "wave"] }), EV({ k: "cast", c: "nuke", name: "Tsunami Judgement", at: 14, dur: 4.5, pct: 1.0 }), EV({ k: "cast", c: "cleave", name: "Tail Sweep", at: 20, dur: 1.5, pct: 0.5, side: ["R", "L"] })] },
        { n: "Dragon King's Wrath", period: 22, ev: [EV({ k: "shield", at: 0, pct: 0.08 }), EV({ k: "cast", c: "summon", name: "Crab Generals", at: 3, dur: 2, adds: ["wave", "hound"] }), EV({ k: "cast", c: "heal", name: "Pearl of the Deep", at: 8, dur: 3.5 }), EV({ k: "cast", c: "nuke", name: "Tsunami Judgement", at: 14, dur: 4, pct: 1.0 }), EV({ k: "cast", c: "cleave", name: "Tail Sweep", at: 20, dur: 1.5, pct: 0.5, side: ["L", "R"] })] }
      ] }
  ];
  var RAID_ADDS = {
    hound: { n: "Heavenly Hound", g: "犬", text: "+15% boss damage while alive" },
    peach: { n: "Peach Spirit", g: "桃", text: "heals the boss 0.2%/s while alive" },
    ring: { n: "Flaming Ring", g: "環", text: "burns you 0.25% HP/s while alive" },
    wave: { n: "Sea Soldier", g: "蝦", text: "+15% boss damage while alive" }
  };
  var RAID_MECH_TEXT = {
    shield: "Court shield — your damage does 20% until it breaks; Break skills ×4 into it, the counter element ×2.",
    nuke: "Charge-up Judgement — red cast bar. Interrupt it, Guard (−80%), a shield, or Stagger the boss.",
    unstop: "Unstoppable Judgement — gold cast bar: cannot be interrupted. Guard, a shield or Stagger.",
    heal: "Healing channel — green cast bar: heals 3%/s. Interrupt it.",
    summon: "Summon — adds appear when the cast ends. Sweep them; Rootbind stops them.",
    cleave: "Directional cleave — the arrow shows the side. Step to the other side (or Guard).",
    curse: "Curse stacks — +6% damage taken each; 10 stacks silence you for 3 s. Cleanse.",
    mirror: "Mirror stance — 40% of your damage reflects for a few seconds. Guard or Void Step.",
    burn: "Burning trail — you burn for a share of max HP per second. Cleanse.",
    align: "Star alignment — for 4 s both sides deal ×2 damage. Burst, and Guard.",
    enrage: "Soft enrage — from 150 s the boss hits 10% harder every second."
  };
  var RAID_EDICTS = [
    { id: "iron", n: "Iron Court", g: "鐵", t: "shields +50%" }, { id: "swarm", n: "Swarm", g: "群", t: "+2 adds per summon" },
    { id: "haste", n: "Haste", g: "疾", t: "casts 25% shorter" }, { id: "venom", n: "Venom", g: "毒", t: "curse stacks ×2" },
    { id: "mirrorHall", n: "Mirror Hall", g: "鏡", t: "mirrors reflect 60% and last 1 s longer" }, { id: "noRetreat", n: "No Retreat", g: "絕", t: "healing skills heal half" },
    { id: "brutal", n: "Brutal Court", g: "暴", t: "boss blows +50%" }, { id: "fortified", n: "Fortified", g: "固", t: "poise needs +50%" },
    { id: "undying", n: "Undying Court", g: "壽", t: "the boss regenerates 0.3%/s" }, { id: "thunderous", n: "Thunderous", g: "震", t: "Judgements +40%" },
    { id: "fuse", n: "Short Fuse", g: "燃", t: "enrage at 120 s" }, { id: "silence", n: "Stifled Qi", g: "滯", t: "HQ regeneration −25%" }
  ];
  var RAID_EDICT_BY_ID = {}; RAID_EDICTS.forEach(function (e) { RAID_EDICT_BY_ID[e.id] = e; });
  function findRaid(id) { for (var i = 0; i < RAIDS.length; i++) if (RAIDS[i].id === id) return RAIDS[i]; return null; }

  /* 24 skills + 4 ultimates. dmg = × one basic strike; role / element / marks as RAIDS-PLAN §4. */
  function SK(id, n, g, role, el, cost, cd, o) { var s = { id: id, n: n, g: g, role: role, el: el, cost: cost, cd: cd }; Object.keys(o || {}).forEach(function (k) { s[k] = o[k]; }); return s; }
  var RAID_SKILLS = [
    SK("slash", "Sword Qi Slash", "斬", "burst", "metal", 15, 4, { dmg: 4, mark: "sword", t: "×4, applies a Sword Mark" }),
    SK("thousand", "Thousand Swords Descend", "萬", "burst", "metal", 40, 14, { dmg: 3, consume: "sword", per: 3, fin: true, t: "×3, +×3 per Sword Mark consumed (finisher)" }),
    SK("palm", "Palm of the Five Mountains", "掌", "break", "earth", 25, 8, { dmg: 3, shieldX: 4, poise: 25, t: "×3, ×4 into shields, +25 poise" }),
    SK("courtBreak", "Court-Breaking Strike", "破", "break", null, 30, 12, { dmg: 5, breaker: true, poise: 35, intHeal: true, t: "×5, shatters a shield up to 4× its damage, stops healing channels, +35 poise" }),
    SK("needle", "Silencing Needle", "針", "interrupt", "metal", 20, 10, { dmg: 1, interrupt: true, poise: 20, t: "interrupts a cast, +20 poise" }),
    SK("thunderSeal", "Thunder Seal", "雷", "interrupt", "water", 30, 16, { dmg: 1.5, interrupt: true, stun: 2, poise: 15, mark: "thunder", t: "interrupt + 2 s stun, Thunder Mark" }),
    SK("guard", "Heavenly Guard", "護", "defense", null, 15, 9, { guard: 3, t: "3 s: Judgements −80%, reflection −80%, blows −50%" }),
    SK("bell", "Golden Bell Body", "鐘", "defense", "earth", 35, 20, { bell: 0.4, t: "a 6 s shield of 40% max HP" }),
    SK("cloud", "Cloud-Step", "雲", "defense", "wood", 20, 12, { evade: 2, t: "the next 2 blows or cleaves are evaded" }),
    SK("pureHeart", "Pure Heart Mantra", "淨", "heal", "water", 20, 13, { cleanse: 99, heal: 0.15, t: "removes all curses and burns, heals 15%" }),
    SK("springRain", "Spring Rain", "雨", "heal", "wood", 30, 15, { hot: 0.35, hotT: 5, life: true, t: "heals 35% over 5 s, Life Mark" }),
    SK("bloodDrink", "Blood-Drinking Art", "血", "heal", "fire", 25, 10, { dmg: 3, heal: 0.08, t: "×3 and heals 8% (Blood set ×(1 + V/4))" }),
    SK("flameLotus", "Flame Lotus", "焰", "burst", "fire", 20, 6, { dmg: 2, dot: 0.6, dotT: 6, mark: "flame", t: "×2 + burn ×0.6/s for 6 s, Flame Mark" }),
    SK("frostLotus", "Frost Lotus", "霜", "debuff", "water", 20, 8, { dmg: 1, frost: 6, slowCast: 0.5, mark: "frost", t: "boss −20% damage 6 s, current cast +50% longer, Frost Mark" }),
    SK("rootbind", "Rootbind", "縛", "debuff", "wood", 25, 14, { dmg: 1, root: 6, mark: "wood", t: "adds rooted (no effect) 6 s, Wood Mark" }),
    SK("sweep", "Sweeping Moon Blade", "月", "sweep", "metal", 25, 8, { dmg: 2, adds: 6, t: "×2 to the boss, ×6 to every add" }),
    SK("starPluck", "Star-Plucking Hand", "摘", "burst", null, 30, 12, { dmg: 4, consume: "all", per: 0.5, crit3: true, fin: true, t: "×4 (+×0.5 per mark consumed), a sure crit with ≥ 3 marks" }),
    SK("drum", "War Drum of Heaven", "鼓", "buff", "earth", 30, 25, { drum: 8, t: "party +40% damage for 8 s, allies act twice as often" }),
    SK("voidStep", "Void Step", "虛", "utility", null, 25, 18, { voidT: 3, free: true, t: "3 s immune to reflection; your next skill costs no HQ" }),
    SK("gaze", "Heart-Piercing Gaze", "瞳", "debuff", null, 20, 12, { gaze: 8, t: "the boss takes +25% from skills for 8 s (+50% while staggered)" }),
    SK("qiTide", "Qi Tide", "潮", "resource", "water", 0, 20, { hq: 40, cdCut: 2, t: "+40 HQ, all cooldowns −2 s" }),
    SK("wheel", "Five-Element Wheel", "輪", "combo", "cycle", 30, 10, { dmg: 2, t: "×2 with the element that reacts with the boss's aura" }),
    SK("echo", "Karmic Echo", "業", "burst", null, 35, 16, { echo: true, t: "×2 + ×25 per max HP taken in the last 10 s (Karma Domain ×2)" }),
    SK("charge", "Ascendant Charge", "衝", "burst", "fire", 40, 18, { dmg: 6, poise: 50, selfHp: 0.1, t: "×6, +50 poise, costs 10% HP" }),
    SK("heavenSplit", "Heaven-Splitting Sword", "天", "finisher", "metal", 60, 90, { dmg: 12, consume: "all", per: 1, stagX: 1.5, ult: true, fin: true, t: "×12 (+×1 per mark), ×1.5 while staggered" }),
    SK("nineDragon", "Nine-Dragon Seal", "龍", "control", "earth", 60, 90, { stagger: 6, ult: true, t: "instant Stagger for 6 s" }),
    SK("undyingLotus", "Undying Lotus", "蓮", "heal", "wood", 60, 120, { heal: 1, bell: 0.3, refuse: 20, ult: true, t: "full heal + 30% shield; the next lethal blow within 20 s is refused" }),
    SK("cycle", "Five-Element Cycle", "循", "utility", "cycle", 20, 9, { bookOnly: true, t: "Tribulation: turns you to the element that overcomes the boss's shield (+25% for a while); elsewhere applies the element that reacts with the foe's aura" }),
    SK("chaos", "Primordial Chaos", "混", "combo", "all", 60, 120, { dmg: 8, chaos: true, ult: true, t: "×8 and triggers all five generating reactions at once" })
  ];
  var RAID_SK = {}; RAID_SKILLS.forEach(function (s) { RAID_SK[s.id] = s; });
  var RAID_START_KIT = ["guard", "courtBreak", "pureHeart", "slash"];
  var RAID_RARITY = [{ n: "Jade", m: 1 }, { n: "Golden", m: 1.2 }, { n: "Star", m: 1.45 }, { n: "Primordial", m: 1.8 }];
  var RAID_RAR_XP = [0, 3, 8, 20]; // duplicate copies needed for Golden / Star / Primordial
  var RAID_RIDERS = [{ lv: 10, t: "cost −20%" }, { lv: 25, t: "cooldown −15%" }, { lv: 50, t: "effect ×1.25" }, { lv: 100, t: "effect ×1.5 in all, cost −40%" }];
  var RAID_SECT_SKILL = { azure: "thousand", herb: "springRain", sun: "flameLotus", frost: "frostLotus", lotus: "bloodDrink" };
  var RAID_BAND_ULT = ["", "heavenSplit", "nineDragon", "undyingLotus", "chaos"]; // ultimates from band first clears (Tribunal … Primordial)
  var RAID_REACT = {
    "fire|wood": { id: "wildfire", n: "Wildfire", t: "burns ×2 for 6 s, boss healing −50%" },
    "earth|fire": { id: "molten", n: "Molten Ground", t: "adds take 3%/s for 6 s, +15 poise" },
    "earth|metal": { id: "temper", n: "Tempering", t: "your next Burst ×1.6" },
    "metal|water": { id: "resonance", n: "Resonance", t: "+15 HQ, cooldowns −1 s" },
    "water|wood": { id: "renewal", n: "Renewal", t: "heal 10%, cleanse 2 curses" },
    "metal|wood": { id: "splinter", n: "Splinter", t: "boss and shields take ×1.3 for 8 s" },
    "earth|wood": { id: "rootquake", n: "Rootquake", t: "interrupts the current cast, +25 poise" },
    "earth|water": { id: "mire", n: "Mire", t: "casts 50% longer for 8 s" },
    "fire|water": { id: "steam", n: "Steam", t: "boss blows −30% for 8 s" },
    "fire|metal": { id: "meltdown", n: "Meltdown", t: "shields take ×3 for 5 s" }
  };
  var RAID_GEN = { wood: "fire", fire: "earth", earth: "metal", metal: "water", water: "wood" };
  function raidReactKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }
  /* Loadout resonances: 2 / 3 / 4 skills of one element (the ultimate counts) and 3 of one role (Interrupt: 2). */
  var RAID_RES_EL = {
    metal: ["Sword Marks stack to 7", "Metal skills +20% crit", "finishers ×1.5"],
    wood: ["heals +25%", "heals also cleanse 1 curse", "heals-over-time doubled"],
    water: ["HQ regeneration +25%", "interrupts refund 10 HQ", "all cooldowns −15%"],
    fire: ["burns +50%", "Burst skills ×1.15", "Burst skills ×1.3 (total)"],
    earth: ["poise ×1.25", "Stagger +2 s", "shields +50%"]
  };
  var RAID_RES_ROLE = { burst: { n: 3, t: "Burst skills +15%" }, "break": { n: 3, t: "poise ×1.3" }, defense: { n: 3, t: "defensive cooldowns −25%" },
    heal: { n: 3, t: "heals +30%" }, debuff: { n: 3, t: "debuffs last 50% longer" }, interrupt: { n: 2, t: "interrupts refund half their cooldown" } };
  /* Battle Scroll conditions. v = the value box. */
  var RAID_CONDS = [
    { k: "always", n: "always" }, { k: "casting", n: "boss casting", v: ["any", "nuke", "heal", "summon", "cleave"] }, { k: "castLeft", n: "cast ends in ≤ s", v: 1.5 },
    { k: "castOnMe", n: "cleave aimed at my side" }, { k: "shield", n: "shield up" }, { k: "poise", n: "poise ≥ %", v: 70 }, { k: "staggered", n: "boss staggered" },
    { k: "notStaggered", n: "boss not staggered" }, { k: "aura", n: "boss aura is", v: RAID_ELEMS }, { k: "marks", n: "marks on boss ≥", v: 3 }, { k: "adds", n: "adds alive ≥", v: 1 },
    { k: "phase", n: "phase =", v: 1 }, { k: "enrage", n: "enrage active" }, { k: "hp", n: "my HP ≤ %", v: 50 }, { k: "hq", n: "my HQ ≥", v: 60 }, { k: "hqBelow", n: "my HQ ≤", v: 40 },
    { k: "curses", n: "curse stacks ≥", v: 4 }, { k: "burning", n: "I am burning" }, { k: "noBuff", n: "buff missing", v: ["guard", "bell", "drum", "gaze", "evade", "void"] },
    { k: "ready", n: "skill ready", v: "skill" }, { k: "time", n: "fight time ≥ s", v: 10 }, { k: "mirror", n: "mirror active" }, { k: "align", n: "stars aligned" }
  ];
  var RAID_COND_BY_K = {}; RAID_CONDS.forEach(function (c) { RAID_COND_BY_K[c.k] = c; });
  /* Signature skills of the 24 Jianghu allies in the raid (they fight with their OWN realm's power: raid log 0.08 per E). */
  var RAID_SIG = {
    bitterTea: { t: "heal", heal: 0.10, cleanse: 3 }, oxStance: { t: "vanguard", absorb: "nuke" }, fallingRain: { t: "burst", dmg: 3, marks: { sword: 3 } },
    gossip: { t: "strat", slow: 1.5, buff: 0.10 }, cutPurse: { t: "interrupt", hq: 10 }, ironWall: { t: "defense", wall: 4 }, goldenAbacus: { t: "resource", free: true },
    hunterMark: { t: "burst", hunter: 6, dmg: 1 }, fallingLeaf: { t: "burst", dmg: 2, marks: { sword: 2 } }, springDew: { t: "heal", hot: 0.20, hotT: 4, cleanse: 1 },
    sunfireSeal: { t: "interrupt", marks: { flame: 1 }, dmg: 1 }, moonMirror: { t: "defense", absorb: "mirror" }, bloodLotus: { t: "burst", dmg: 6, selfHp: 0.1 },
    foxCharm: { t: "control", charm: 3 }, corpseArmy: { t: "vanguard", guards: 3 }, shieldWall: { t: "defense", absorb: "nuke" },
    brushSeal: { t: "interrupt", seal: 6 }, thirteenth: { t: "burst", consume: "sword", per: 3, dmg: 2 }, ninePulse: { t: "heal", revive: 0.3, heal: 0.10 },
    dragonTide: { t: "burst", dmg: 5, vs: "aoguang" }, leifengTide: { t: "resource", hq: 30, mire: 6 }, gourdElixir: { t: "heal", heal: 0.40, ward: 5 },
    moonPestle: { t: "heal", revive: 0.3, heal: 0.15 }, starDecree: { t: "control", decree: true }
  };

  // ---- raid state (nh.r2) -------------------------------------------------------------------------------------------
  function raidDefaultRules() { // the v1 auto toggles as the default preset (Guard on Judgements / reflect, Break on shields / heals, Purify)
    return [{ s: "step", c: [{ k: "castOnMe" }] }, { s: "courtBreak", c: [{ k: "shield" }] }, { s: "slash", c: [{ k: "always" }] }, { s: "guard", c: [{ k: "casting", v: "nuke" }] }, { s: "pureHeart", c: [{ k: "curses", v: 4 }] }, { s: "pureHeart", c: [{ k: "hp", v: 50 }] }];
  }
  function createRaid2State() {
    var sk = {}; RAID_START_KIT.forEach(function (id) { sk[id] = { lv: 1, rar: 0, xp: 0, m: 0 }; });
    return { v: 2, best: {}, heat: {}, bestT: {}, sel: "erlang", lv: {}, edicts: [], loadout: RAID_START_KIT.slice(), ult: null, party: [],
      presets: [{ n: "Court Standard", rules: raidDefaultRules() }, { n: "Preset II", rules: [] }, { n: "Preset III", rules: [] }], preset: 0, auto: true,
      skills: sk, jade: 0, week: { w: -1, got: {}, paid: false }, last: null,
      stats: { wins: 0, fights: 0, perfect: 0, staggers: 0, reacts: {}, rulesBest: 0, edictBest: 0, kinds: {}, bands: {}, scrolls: 0, chests: 0 } };
  }
  function raid2(state) { var n = state.nh; if (!n.r2 || n.r2.v !== 2) n.r2 = createRaid2State(); return n.r2; }
  function raidsUnlocked(state) { return nhUnlocked(state) && finiteOr(state.nh.best, 0) >= NH_RAID_UNLOCK; }
  function raidBest(state, id) { return Math.max(0, raid2(state).best[id] | 0); }
  function raidLevel(state, id) { var r = raid2(state), v = r.lv[id] | 0; return Math.max(1, v || raidBest(state, id) + 1); }
  function raidSetLevel(state, id, L) { if (!findRaid(id)) return 1; raid2(state).lv[id] = Math.max(1, Math.min(1e6, Math.floor(finiteOr(L, 1)))); return raid2(state).lv[id]; }
  function raidSelect(state, id) { if (!findRaid(id)) return false; raid2(state).sel = id; return true; }
  function raidBandsCleared(state) { var b = raid2(state).stats.bands, c = 0; RAID_BANDS.forEach(function (x) { if (b[x.id]) c++; }); return c; }
  function raidHasBand(state, i) { return !!raid2(state).stats.bands[RAID_BANDS[i].id]; }
  /* Heavenly Mandate M = Σ best level per boss + 5 × Σ best edict heat (as a fraction over 100%) at the frontier. */
  function raidMandate(state) {
    if (!state.nh || !state.nh.r2) return 0;
    var r = state.nh.r2, m = 0;
    RAIDS.forEach(function (R) { m += Math.max(0, r.best[R.id] | 0) + RAID_MANDATE.heat * Math.max(0, Math.min(10, finiteOr(r.heat[R.id], 0))); });
    return finiteOr(m, 0);
  }
  function raidMandateFx(state, Mo) {
    var M = Mo !== undefined ? Math.max(0, finiteOr(Mo, 0)) : raidMandate(state);
    return { M: M, log: RAID_MANDATE.log * M, qi: RAID_MANDATE.qi * M, stones: RAID_MANDATE.stones * M, essence: RAID_MANDATE.essence * M, srLoot: RAID_MANDATE.srLoot * M,
      merit: RAID_MANDATE.merit * M, dp: RAID_MANDATE.dp * M };
  }
  /* Cross-mode multiplier from the Mandate and the relic cross-mode affixes (qi / stones / essence / srLoot). */
  function raidMult(state, key) {
    if (!state.nh || !state.nh.r2) return 1;
    var v = raidMandateFx(state)[key] || 0, R = relicBonus(state);
    if (key !== "merit" && R[key]) v += R[key];
    return 1 + Math.max(0, finiteOr(v, 0));
  }
  function raidLoadoutSlots(state) {
    var r = raid2(state);
    return Math.min(8, 4 + (r.stats.wins > 0 ? 1 : 0) + (isUnlocked(state, "rTact1") ? 1 : 0) + (raidHasBand(state, 1) ? 1 : 0) + (isUnlocked(state, "rTact2") ? 1 : 0));
  }
  function raidUltOpen(state) { return raidHasBand(state, 1); }
  function raidRuleSlots(state) {
    var t = (isUnlocked(state, "rTact1") ? 1 : 0) + (isUnlocked(state, "rTact2") ? 1 : 0) + (isUnlocked(state, "rTact3") ? 1 : 0);
    return 3 + raidBandsCleared(state) + t + Math.floor(raidMandate(state) / 10) + Math.floor(relicBonus(state).rules || 0);
  }
  function raidCondSlots(state) { return Math.min(3, 1 + Math.floor(raidRuleSlots(state) / 4)); }
  function raidPresetSlots(state) { return 3 + (isUnlocked(state, "rTact3") ? 1 : 0); }
  function raidEdictSlots(state) { return 2 + (raidHasBand(state, 1) ? 1 : 0) + (raidHasBand(state, 2) ? 1 : 0) + (isUnlocked(state, "rEdict4") ? 1 : 0); }
  function raidPartySlots(state) { return 2 + (raidHasBand(state, 2) ? 1 : 0); }
  function raidSkill(state, id) { var r = raid2(state); return r.skills[id] || null; }
  function raidSkillMult(st) { return st ? (1 + 0.08 * (Math.max(1, st.lv) - 1)) * RAID_RARITY[Math.max(0, Math.min(3, st.rar | 0))].m * (st.lv >= 100 ? 1.5 : st.lv >= 50 ? 1.25 : 1) : 1; }
  function raidSkillCost(state, id) { return raidSkill(state, id) ? cbSkillCost(state, id) : cbLevelCost(1); } // v9.5: Martial Insight 悟
  function raidSkillMerit() { return 0; } // v9.5: Merit no longer buys skill levels
  /* v9.5: skill levels are bought with Martial Insight 悟 in the shared Combat Book (they used to cost Court Seals + Merit). */
  function raidLevelSkill(state, id) { return cbLevelSkill(state, id); }
  /* A new copy of a skill: learn it, or feed its rarity (duplicates are never wasted). */
  function raidGrantSkill(state, id, why) {
    var r = raid2(state), d = RAID_SK[id]; if (!d) return null;
    var st = r.skills[id];
    if (!st) { r.skills[id] = { lv: 1, rar: 0, xp: 0, m: 0 }; addLog(state, "Court technique learned — " + d.n + (why ? " (" + why + ")" : "") + ".", "trib"); return { id: id, fresh: true }; }
    st.xp = Math.min(1e9, (st.xp | 0) + 1);
    while (st.rar < 3 && st.xp >= RAID_RAR_XP[st.rar + 1]) { st.rar++; addLog(state, d.n + " rises to " + RAID_RARITY[st.rar].n + " rarity.", "trib"); }
    return { id: id, fresh: false, rar: st.rar };
  }
  /* An Imperial Edict Scroll: a random skill (unowned first; ultimates only from band clears / Legendary allies). */
  function raidRollScroll(state, why) {
    var r = raid2(state), pool = RAID_SKILLS.filter(function (s) { return !s.ult && !s.bookOnly; }), un = pool.filter(function (s) { return !r.skills[s.id]; });
    var src = un.length ? un : pool, pick = src[Math.floor(nhRng(state) * src.length) % src.length];
    r.stats.scrolls++;
    return raidGrantSkill(state, pick.id, why || "Imperial Edict Scroll");
  }
  /* Skill sources outside the raid: sect techniques (Honoured rank), Legendary allies at bond 10 (an ultimate), and manuals. */
  function raidCheckSources(state) {
    var r = raid2(state), j = state.jh, got = [];
    if (j && j.unlocked) {
      Object.keys(RAID_SECT_SKILL).forEach(function (f) { var id = RAID_SECT_SKILL[f]; if (!r.skills[id] && jhFacRank(state, f) >= 3) { raidGrantSkill(state, id, "sect technique"); got.push(id); } });
      Object.keys(j.allies).forEach(function (id) {
        var a = j.allies[id], d = JH_ALLY_BY_ID[id];
        if (d && d.rar >= 4 && !a.left && jhBondLv(a) >= 10) { var u = d.role === "healer" ? "undyingLotus" : "heavenSplit"; if (!r.skills[u]) { raidGrantSkill(state, u, d.name + "'s teaching"); got.push(u); } }
      });
    }
    return got;
  }
  function raidStudyManual(state, forbidden) {
    var j = state.jh, key = forbidden ? "forbidden" : "manual";
    if (!j || !(j.items[key] > 0)) return null;
    j.items[key]--;
    if (forbidden) { var dem = ["bloodDrink", "charge", "echo"], un = dem.filter(function (id) { return !raid2(state).skills[id]; }); return raidGrantSkill(state, (un.length ? un : dem)[Math.floor(nhRng(state) * (un.length ? un.length : dem.length))], "Forbidden Manual"); }
    return raidRollScroll(state, "Skill Manual");
  }
  function raidRules(state) { var r = raid2(state); return (r.presets[r.preset] || r.presets[0]).rules; }
  function localDayIndex(now) { var d = new Date(now || Date.now()); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); }
  function raidWeekIdx(now) { return Math.floor((localDayIndex(now) + 3) / 7); } // local weeks start on Monday

  // ---- the build: everything static for one fight ---------------------------------------------------------------------
  function raidBuild(state, o) {
    o = o || {};
    var r = raid2(state), n = state.nh, D = getDomainMods(state), R = relicBonus(state), ach = getAchievementBonuses(state);
    var slots = raidLoadoutSlots(state);
    var load = (o.loadout || r.loadout).filter(function (id, i, a) { return RAID_SK[id] && !RAID_SK[id].ult && !RAID_SK[id].bookOnly && a.indexOf(id) === i && (o.anySkill || r.skills[id]); }).slice(0, o.slots || slots);
    var ult = o.ult !== undefined ? o.ult : r.ult;
    if (ult && (!RAID_SK[ult] || !RAID_SK[ult].ult || !(o.anySkill || r.skills[ult]) || !(o.anySkill || raidUltOpen(state)))) ult = null;
    var all = load.concat(ult ? [ult] : []);
    var RS = cbRes(all), el = RS.el, role = RS.role, res = RS.res, tier = RS.tier, rr = RS.rr; // U0: shared with the Combat Book kernel
    var fx = srFxCombat(state.equipped), V = fx.T.V || {};
    var phys = state.trib && state.trib.asc && state.trib.asc.physique || null;
    var paths = [n.path, n.path2].filter(Boolean);
    var S = getNhStats(state, 1), mast = 0;
    Object.keys(r.skills).forEach(function (id) { mast += Math.max(0, r.skills[id].m | 0); });
    var B = {
      load: load, ult: ult, all: all, el: el, tier: tier, role: role, rr: rr, res: res, fx: fx, V: V, phys: phys, paths: paths, D: D, R: R,
      atkLog: S.rawAtkLog, hpLog: S.rawHpLog, crit: Math.min(0.9, RAID.CRIT + S.crit), critMult: S.critMult,
      raidMult: (1 + (R.raid || 0) + (ach.raid || 0)) * (1 + 0.01 * Math.floor(mast / 10)),
      cdr: 1 + (R.cdr || 0) + (tier.water >= 3 ? 0.15 : 0), stagger: RAID.STAGGER + (tier.earth >= 2 ? 2 : 0) + Math.min(5, R.stagger || 0),
      hqRegen: RAID.HQ_REGEN * (1 + (tier.water >= 1 ? 0.25 : 0) + (phys === "stillness" ? 0.5 : 0)) + (R.hqRegen || 0),
      react: (1 + (R.react || 0)) * (phys === "chaos" ? 1.5 : 1) * (paths.indexOf("thunder") >= 0 ? 1.5 : 1),
      allyMult: 1 + (R.ally || 0), freeInt: !!R.freeInt, markMax: tier.metal >= 1 ? 7 : RAID.MARK_MAX,
      poiseMult: (tier.earth >= 1 ? 1.25 : 1) * (rr["break"] ? 1.3 : 1), healMult: (tier.wood >= 1 ? 1.25 : 1) * (rr.heal ? 1.3 : 1) * (paths.indexOf("life") >= 0 ? 1.5 : 1),
      burstMult: (rr.burst ? 1.15 : 1) * (tier.fire >= 3 ? 1.3 : tier.fire >= 2 ? 1.15 : 1) * (phys === "sword" ? 1.2 : 1),
      critEvery: Math.max(2, RAID.CRIT_RESET - (V.star > 0 ? 1 : 0) - (phys === "sword" ? 1 : 0)), mastery: mast,
      party: []
    };
    if (o.atkLog !== undefined) B.atkLog = o.atkLog; // sims / predictions at a chosen power
    if (o.hpLog !== undefined) B.hpLog = o.hpLog;
    B.sk = {};
    all.forEach(function (id) {
      var s = RAID_SK[id], st = o.anySkill ? { lv: o.skillLv || 1, rar: o.skillRar || 0 } : r.skills[id], lv = st ? st.lv : 1;
      var cost = s.cost * (lv >= 100 ? 0.6 : lv >= 10 ? 0.8 : 1), cd = s.cd * (lv >= 25 ? 0.85 : 1);
      if (s.role === "interrupt" && phys === "thunder") cd *= 0.8;
      if (s.role === "defense" && rr.defense) cd *= 0.75;
      if (id === "qiTide" && tier.water >= 3) cd *= 0.5;
      if (id === "undyingLotus" && paths.indexOf("life") >= 0) cd -= 30;
      if (id === "voidStep" && paths.indexOf("void") >= 0) cost *= 0.5;
      B.sk[id] = { id: id, s: s, cost: Math.round(cost), cd: Math.max(1, cd / B.cdr), mult: raidSkillMult(st) };
    });
    // party: the ally's OWN realm (E) sets its raid power: raid log 0.08 per realm-unit (its realm-treasure worth included)
    var pids = (o.party || r.party).filter(function (id, i, a) { return a.indexOf(id) === i; }).slice(0, o.partySlots || raidPartySlots(state));
    pids.forEach(function (id) {
      if (!state.jh || !state.jh.allies[id] || state.jh.allies[id].left || (state.jh.allies[id].task && !o.anyAlly)) return;
      var p = jhAllyCombat(state, id); if (!p) return;
      var d = JH_ALLY_BY_ID[id], a = state.jh.allies[id];
      B.party.push({ id: id, n: d.name, g: d.glyph, role: d.role, el: d.elem, sig: d.sig, sp: RAID_SIG[d.sig.id] || { t: "burst", dmg: 3 }, E: p.E,
        realm: jhRealmName(a.realm, a.prog), log: RAID.ALLY_LOG_PER * (p.atkLog - 1) / Math.log10(3), hpLog: RAID.ALLY_LOG_PER * (p.hpLog - 1) / Math.log10(3) });
    });
    B.metalCostCut = B.party.some(function (p) { return p.sig.id === "fallingLeaf"; }) ? 5 : 0;
    return B;
  }
  function raidEdictsFor(state, L, chosen) {
    var ch = (chosen || raid2(state).edicts).filter(function (id, i, a) { return RAID_EDICT_BY_ID[id] && a.indexOf(id) === i; }).slice(0, raidEdictSlots(state));
    var forced = [], k = L >= 100 ? Math.min(RAID_EDICTS.length, Math.floor((L - 100) / 10) + 1) : 0;
    RAID_EDICTS.forEach(function (e) { if (forced.length < k && ch.indexOf(e.id) < 0) forced.push(e.id); });
    return { chosen: ch, forced: forced, all: ch.concat(forced), heat: 1 + 0.25 * (ch.length + forced.length) };
  }
  function raidFoeLog(L) { return RAID.LOG0 + RAID.LOG_PER * (Math.max(1, L) - 1); }
  function raidPathIdx(R, L) { return (Math.max(1, L) - 1) % R.paths.length; }
  function raidPhaseCount(R, L) { return R.id === "ziwei" || raidBand(L) >= 2 ? 4 : 3; }
  function raidClampRel(v) { return Math.pow(10, Math.max(-RAID.CLAMP, Math.min(RAID.CLAMP, finiteOr(v, -RAID.CLAMP)))); }
  function raidInfo(state, id, L) {
    var R = findRaid(id); L = L || raidLevel(state, id);
    var E = raidEdictsFor(state, L), band = raidBand(L);
    return { raid: R, lv: L, eLog: raidFoeLog(L), band: band, bandName: RAID_BANDS[band].name, path: raidPathIdx(R, L), pathName: R.paths[raidPathIdx(R, L)].n,
      phases: raidPhaseCount(R, L), edicts: E, heat: E.heat, best: raidBest(state, id), first: L > raidBest(state, id) };
  }

  // ---- the fight ----------------------------------------------------------------------------------------------------
  function raidMakeFight(state, id, L, o) {
    o = o || {};
    var R = findRaid(id); L = Math.max(1, Math.floor(finiteOr(L, 1)));
    var B = o.build || raidBuild(state, o), E = raidEdictsFor(state, L, o.edicts), ed = {};
    E.all.forEach(function (x) { ed[x] = true; });
    var eLog = raidFoeLog(L), band = raidBand(L);
    var f = { kind: "raid", raidId: id, lv: L, t: 0, limit: RAID.LIMIT, enrageAt: ed.fuse ? 120 : RAID.ENRAGE, band: band, speed: RAID_BANDS[band].speed,
      path: o.path !== undefined ? o.path % R.paths.length : raidPathIdx(R, L), nPh: raidPhaseCount(R, L), phase: 0, pt: 0, loop0: 0, evi: 0, evs: null,
      eLog: eLog, eMax: RAID.HP, eHp: RAID.HP, shield: 0, shieldMax: 0, shieldEl: R.elem, poise: 0, poiseNeed: RAID.POISE * (ed.fortified ? 1.5 : 1), stagT: 0,
      cast: null, castQ: [], aura: R.elem, auraT: 0, marks: {}, markT: {}, adds: [], mirrorT: 0, mirrorPct: ed.mirrorHall ? 0.6 : 0.4, alignT: 0,
      frostT: 0, gazeT: 0, splinterT: 0, meltT: 0, mireT: 0, steamT: 0, hunterT: 0, stunT: 0, wildT: 0, charmT: 0, sealT: 0, wallT: 0, moltenT: 0, rootT: 0, stratT: 0,
      bdots: [], temper: false, decree: false, slowNext: 0,
      pMax: RAID.P_HP, pHp: RAID.P_HP, hq: RAID.HQ_START, gcd: 0, cds: {}, side: "L", guardT: 0, bell: 0, bellT: 0, evade: 0, voidT: 0, free: false, chain: false,
      drumT: 0, curses: 0, silenceT: 0, burnT: 0, burnPct: 0, hots: [], lifeT: 0, refuseT: 0, wardT: 0, revive: 0, undyingUsed: false, absorb: null, guards: 0,
      critAcc: 0, critN: 0, cycle: {}, eTimer: 0, taken10: [], queue: [],
      ed: ed, edicts: E.all, heat: E.heat, B: B, allies: [], log: [], done: false, won: false, reason: "",
      beats: 0, skillBeats: 0, dmgSkill: 0, dmgBasic: 0, dmgAlly: 0, dmgOther: 0, taken: 0, perfect: 0, staggers: 0, reacts: {}, casts: {}, rulesUsed: {}, interrupts: 0, cleavesTaken: 0, nukesTaken: 0 };
    f.hurt = raidClampRel(eLog - B.hpLog);
    f.Bdmg = RAID.B * raidClampRel(B.atkLog - eLog) * B.raidMult;
    B.party.forEach(function (p, i) {
      f.allies.push({ id: p.id, n: p.n, g: p.g, role: p.role, el: p.el, sp: p.sp, sigN: p.sig.name, realm: p.realm, hp: 1000, max: 1000, down: false,
        B: RAID.B * raidClampRel(p.log - eLog) * B.allyMult, hurt: raidClampRel(eLog - p.hpLog), timer: 0.3 * i, sigT: 3 + 2 * i, sigs: 0 });
      if (p.sp.revive) f.revive = Math.max(f.revive, 0); // the revive comes with the signature's first use
    });
    raidStartPhase(f, 0);
    raidLog(f, R.name + " (level " + L + ", " + RAID_BANDS[band].name + ", pathway: " + R.paths[f.path].n + ") takes the field.", "boss");
    return f;
  }
  function raidLog(f, msg, type) { if (f.sim) return; f.log.unshift({ t: Math.round(f.t * 10) / 10, msg: msg, type: type || "info" }); if (f.log.length > RAID.LOG_MAX) f.log.length = RAID.LOG_MAX; }
  function raidAt(v, p) { return Array.isArray(v) ? v[p % v.length] : v; }
  function raidStartPhase(f, ph) {
    var R = findRaid(f.raidId), P = R.phases[Math.min(ph, R.phases.length - 1)];
    f.phase = ph; f.pt = 0; f.loop0 = 0; f.evi = 0;
    f.evs = P.ev.map(function (e, i) { return { e: e, at: raidAt(e.at, f.path), i: i }; }).sort(function (a, b) { return a.at - b.at || a.i - b.i; });
    f.period = P.period;
  }
  function raidCastDur(f, e) {
    var d = e.dur / f.speed * (f.ed.haste ? 0.75 : 1) * (f.mireT > 0 ? 1.5 : 1) + f.slowNext;
    f.slowNext = 0;
    return Math.max(0.6, d);
  }
  function raidFire(state, f, e) {
    var R = findRaid(f.raidId);
    if (e.k === "shield") { var sm = e.pct * f.eMax * (f.ed.iron ? 1.5 : 1); f.shield = Math.max(f.shield, sm); f.shieldMax = Math.max(f.shieldMax, f.shield); f.shieldEl = R.elem; raidLog(f, "A court shield rises (" + RAID_EL[R.elem].n + ").", "boss"); }
    else if (e.k === "curse") { var n = e.n * (f.ed.venom ? 2 : 1) * (f.band >= 2 ? 1.5 : 1); raidAddCurse(f, Math.round(n)); raidLog(f, "Heart-demon curse ×" + Math.round(n) + ".", "boss"); }
    else if (e.k === "mirror") { f.mirrorT = e.dur + (f.ed.mirrorHall ? 1 : 0); raidLog(f, "Mirror stance — damage reflects!", "boss"); }
    else if (e.k === "burn") { if (f.wardT > 0) return; f.burnT = e.dur; f.burnPct = e.pct; raidLog(f, "A burning trail — you are on fire.", "boss"); }
    else if (e.k === "align") { f.alignT = e.dur; raidLog(f, "The stars align — ×2 damage both ways!", "boss"); }
    else if (e.k === "cast") {
      var c = { e: e, name: e.name, c: e.c, t: 0, dur: 0, unstop: !!raidAt(e.unstop || false, f.path), side: e.side ? raidAt(e.side, f.path) : null, pct: e.pct || 0 };
      if (f.cast) f.castQ.push(c); else raidBeginCast(f, c);
    }
  }
  function raidBeginCast(f, c) { c.dur = raidCastDur(f, c.e); c.t = 0; f.cast = c; raidLog(f, "Casting " + c.name + (c.side ? " (" + (c.side === "L" ? "left" : "right") + ")" : "") + (c.unstop ? " — unstoppable!" : "") + " · " + c.dur.toFixed(1) + "s", c.c === "heal" ? "heal" : "cast"); }
  function raidNextCast(f) { f.cast = null; if (f.castQ.length) raidBeginCast(f, f.castQ.shift()); }
  function raidAddCurse(f, n) {
    if (f.wardT > 0 || !(n > 0)) return;
    f.curses += n;
    if (f.curses >= 10) { f.curses = 5; f.silenceT = 3; raidLog(f, "Ten curses — you are silenced for 3 s!", "boss"); }
  }
  function raidMarkCount(f) { var c = 0; Object.keys(f.marks).forEach(function (k) { c += f.marks[k] || 0; }); return c; }
  function raidAddMark(f, kind, n) {
    var max = kind === "sword" ? f.B.markMax : RAID.MARK_MAX;
    f.marks[kind] = Math.min(max, (f.marks[kind] || 0) + (n || 1)); f.markT[kind] = RAID.MARK_T;
  }
  function raidConsume(f, kind) {
    var c = 0;
    if (kind === "all") { Object.keys(f.marks).forEach(function (k) { c += f.marks[k] || 0; }); f.marks = {}; }
    else { c = f.marks[kind] || 0; f.marks[kind] = 0; }
    return c;
  }
  /* Damage to the boss (or an add). amt is absolute (already × the attacker's basic-strike value). */
  function raidDamage(state, f, amt, o) {
    o = o || {};
    if (f.done || !(amt > 0)) return 0;
    if (o.add !== undefined) { var a = f.adds[o.add]; if (!a) return 0; var d0 = Math.min(a.hp, amt); a.hp -= amt; if (a.hp <= 0) { f.adds.splice(o.add, 1); raidLog(f, RAID_ADDS[a.kind].n + " falls.", "skill"); } return d0; }
    var m = 1;
    if (f.stagT > 0) m *= RAID.STAGGER_MULT;
    if (f.splinterT > 0) m *= 1.3;
    if (f.hunterT > 0) m *= 1.2;
    if (f.alignT > 0) m *= 2;
    if (f.stratT > 0) m *= 1.1;
    if (o.skill && f.gazeT > 0) m *= f.stagT > 0 ? 1.5 : 1.25;
    if (f.drumT > 0 && !o.dot) m *= 1.4;
    var dmg = amt * m, landed = 0, toHp = dmg;
    if (f.shield > 0) {
      var sm = (o.shieldX || 1) * (o.el && RAID_COUNTER[f.shieldEl] === o.el ? 2 : 1) * (f.meltT > 0 ? 3 : 1) * (f.splinterT > 0 ? 1.3 : 1) * (f.B.paths.indexOf("void") >= 0 ? 1.3 : 1);
      var pierce = Math.min(0.9, (f.B.D.pierce || 0) + (f.B.fx.pierce || 0) * (o.breakRole ? 1 : 0.5));
      var through = dmg * pierce, rest = dmg - through;
      if (o.breaker && f.shield <= dmg * 8) { landed += f.shield; f.shield = 0; toHp = through + rest * 0.5; raidLog(f, "The court shield shatters!", "break"); }
      else if (rest * sm >= f.shield) { landed += f.shield; toHp = through + (rest * sm - f.shield) / sm; f.shield = 0; raidLog(f, "The court shield shatters!", "break"); }
      else { f.shield -= rest * sm; landed += rest * sm; toHp = through; }
    }
    if (toHp > 0) { var b = f.eHp; f.eHp -= toHp; landed += b - Math.max(0, f.eHp); }
    if (o.basic) f.dmgBasic += landed; else if (o.ally) f.dmgAlly += landed; else if (o.skill) f.dmgSkill += landed; else f.dmgOther += landed;
    if (TELF !== null && !f.sim && landed > 0) TELF(f, o.basic ? "basic" : o.ally ? "ally:" + (o.who || "allies") : o.dot ? "dot" : o.id || (o.skill ? "skill" : o.add !== undefined ? "adds" : "other"), landed, "hp");
    // mirror stance: a share of YOUR damage comes back (per basic-strike equivalent: 30 HP × the mirror share)
    if (f.mirrorT > 0 && landed > 0 && !o.ally && !o.dot && !(f.voidT > 0)) {
      var back = landed / Math.max(1e-9, f.Bdmg) * 30 * f.mirrorPct * (f.guardT > 0 ? 0.2 : 1) * (f.B.V.void > 0 ? 0.5 : 1);
      raidHurt(state, f, back, "reflect");
    }
    if (landed > 0 && !o.ally && f.B.fx.leech > 0) f.pHp = fxLeech(f.B.fx, f, landed / f.eMax * 10, f.pHp, f.pMax);
    var ex = (f.B.D.execute || 0) * 0.5;
    if (!f.done && ex > 0 && f.eHp > 0 && f.eHp < f.eMax * ex) { f.eHp = 0; raidLog(f, "Heaven-Severing Verdict — executed!", "skill"); }
    if (!f.done && f.eHp <= 0) raidEnd(state, f, true, findRaid(f.raidId).name + " yields!");
    return landed;
  }
  function raidPoise(state, f, v) {
    if (!(v > 0) || f.stagT > 0 || f.done) return;
    f.poise += v * f.B.poiseMult;
    if (f.poise >= f.poiseNeed) raidStagger(state, f, f.B.stagger);
  }
  function raidStagger(state, f, dur) {
    f.poise = 0; f.stagT = dur; f.staggers++;
    if (VFXQ !== null && !f.sim) vfxEmit(f, { k: "stagger", m: "raid" });
    if (f.cast) { raidLog(f, "Staggered — " + f.cast.name + " is broken!", "skill"); f.cast = null; f.castQ = []; } else raidLog(f, "The boss is staggered!", "skill");
    var mk = raidMarkCount(f);
    if (mk > 0) { f.marks = {}; raidDamage(state, f, 1 * mk * f.Bdmg, { skill: true }); raidLog(f, mk + " marks detonate.", "skill"); }
  }
  function raidInterrupt(state, f, why, perfectable) {
    if (!f.cast || f.cast.unstop) return false;
    var perfect = perfectable && f.cast.dur - f.cast.t <= RAID.PERFECT;
    if (VFXQ !== null && !f.sim) vfxEmit(f, { k: "int", m: "raid", perfect: perfect });
    raidLog(f, (why || "Interrupted") + " — " + f.cast.name + " is cut off" + (perfect ? " (Perfect!)" : "") + ".", "skill");
    f.interrupts++; if (perfect) f.perfect++;
    raidNextCast(f);
    f.chain = true; // chain proc: the next Burst is free and instant
    return perfect ? 1.2 : 1;
  }
  function raidHeal(f, frac, skill) {
    if (!(frac > 0)) return;
    var m = skill ? f.B.healMult * (f.ed.noRetreat ? 0.5 : 1) * (f.B.V.blood > 0 ? Math.min(3, 1 + f.B.V.blood / 4) : 1) : 1;
    var h = frac * m * f.pMax, room = f.pMax - f.pHp;
    f.pHp += Math.min(room, h);
    if (skill && f.B.tier.wood >= 2 && f.curses > 0) f.curses--;
  }
  function raidPartyHeal(f, frac) { raidHeal(f, frac, false); f.allies.forEach(function (a) { if (!a.down) a.hp = Math.min(a.max, a.hp + frac * a.max); }); }
  function raidCleanse(f, n) { f.curses = Math.max(0, f.curses - n); if (n >= 3) f.burnT = 0; }
  /* Incoming damage to the player. kind: hit | cleave | nuke | dot | reflect | self */
  function raidHurt(state, f, amt, kind) {
    if (f.done || !(amt > 0)) return;
    if (kind === "hit" || kind === "cleave") {
      if (f.guards > 0) { f.guards--; raidLog(f, "A corpse guard takes the blow.", "skill"); if (TELF !== null && !f.sim) TELF(f, "block", amt, "block"); return; }
      if (f.evade > 0) { f.evade--; if (TELF !== null && !f.sim) TELF(f, "block", amt, "block"); return; }
    }
    if (kind !== "reflect" && kind !== "self" && kind !== "dot") amt *= 1 + 0.06 * f.curses;
    if (kind !== "self" && kind !== "reflect" && f.wallT > 0) amt *= 0.6;
    if (f.B.fx.on && kind !== "reflect" && kind !== "self") { var fi = fxIn(f.B.fx, f, amt, kind === "hit" || kind === "cleave"); if (fi.evaded) return; amt = fi.d; }
    if (f.bell > 0 && kind !== "self") { var so = Math.min(f.bell, amt); f.bell -= so; amt -= so; if (TELF !== null && !f.sim && so > 0) TELF(f, "block", so, "block"); }
    if (!(amt > 0)) return;
    f.pHp -= amt; f.taken += amt; f.taken10.push([f.t, amt]);
    if (f.pHp <= 0) {
      if (f.refuseT > 0) { f.pHp = 1; f.refuseT = 0; raidLog(f, "Undying Lotus — the lethal blow is refused!", "skill"); return; }
      if (f.revive > 0) { f.pHp = f.revive * f.pMax; f.revive = 0; raidLog(f, "Revived at " + Math.round(f.pHp / f.pMax * 100) + "% HP!", "skill"); return; }
      if (f.B.D.undying && !f.undyingUsed) { f.undyingUsed = true; f.pHp = f.pMax * 0.4; raidLog(f, "Undying Spring — death is refused!", "skill"); return; }
      f.pHp = 0;
      raidEnd(state, f, false, kind === "reflect" ? "Undone by your own reflected force." : "The Court casts you down.");
    }
  }
  function raidHurtAlly(f, a, amt) {
    if (a.down || !(amt > 0)) return;
    if (f.wallT > 0) amt *= 0.6;
    a.hp -= amt * a.hurt;
    if (a.hp <= 0) { a.hp = 0; a.down = true; raidLog(f, a.n + " is struck down.", "loss"); }
  }
  /* Apply an element: reactions with the boss's aura (unordered pair), Qi refund, the five-phase cycle refund. */
  function raidElement(state, f, el, src) {
    if (!el || !RAID_EL[el]) return;
    var au = f.auraT > 0 ? f.aura : findRaid(f.raidId).elem;
    if (au && au !== el) raidReact(state, f, raidReactKey(au, el));
    f.aura = el; f.auraT = RAID.AURA_T;
    f.cycle[el] = f.t;
    var full = RAID_ELEMS.every(function (e) { return f.cycle[e] !== undefined && f.t - f.cycle[e] <= RAID.CYCLE_T; });
    if (full) { f.cycle = {}; Object.keys(f.cds).forEach(function (k) { f.cds[k] = Math.max(0, f.cds[k] - 3); }); f.hq = Math.min(RAID.HQ_MAX, f.hq + 10); raidLog(f, "The five phases complete a cycle — cooldowns −3 s, +10 HQ.", "skill"); }
  }
  function raidReact(state, f, key) {
    var X = RAID_REACT[key]; if (!X) return;
    var k = f.B.react, dt = function (s) { return s * (f.B.rr.debuff ? 1.5 : 1); };
    f.reacts[X.id] = (f.reacts[X.id] || 0) + 1;
    if (VFXQ !== null && !f.sim) vfxEmit(f, { k: "react", m: "raid", id: X.id, n: X.n, key: key });
    f.hq = Math.min(RAID.HQ_MAX, f.hq + RAID.REACT_HQ * k);
    raidDamage(state, f, 1 * k * f.Bdmg, {});
    switch (X.id) {
      case "wildfire": f.wildT = 6; break;
      case "molten": f.moltenT = 6; raidPoise(state, f, 15 * k); break;
      case "temper": f.temper = true; break;
      case "resonance": f.hq = Math.min(RAID.HQ_MAX, f.hq + 15 * k); Object.keys(f.cds).forEach(function (c) { f.cds[c] = Math.max(0, f.cds[c] - 1 * k); }); break;
      case "renewal": raidHeal(f, 0.10 * k, false); raidCleanse(f, 2); break;
      case "splinter": f.splinterT = dt(8); break;
      case "rootquake": raidInterrupt(state, f, "Rootquake", false); raidPoise(state, f, 25 * k); break;
      case "mire": f.mireT = dt(8); if (f.cast) f.cast.dur += (f.cast.dur - f.cast.t) * 0.5; break;
      case "steam": f.steamT = dt(8); break;
      case "meltdown": f.meltT = 5; break;
    }
  }
  function raidCanCast(f, id) {
    var k = f.B.sk[id]; if (!k || f.done) return false;
    if (f.silenceT > 0 || (f.cds[id] || 0) > 0) return false;
    return f.hq >= raidCostNow(f, id);
  }
  function raidCostNow(f, id) {
    var k = f.B.sk[id]; if (!k) return Infinity;
    if (f.free) return 0;
    if (f.chain && k.s.role === "burst") return 0;
    if (f.B.freeInt && k.s.interrupt && !f.intUsedPh) return 0;
    return Math.max(0, k.cost - (k.s.el === "metal" ? f.B.metalCostCut : 0));
  }
  /* Cast a skill (manual or Battle Scroll). Returns true if it went off. */
  function raidCast(state, f, id, instant) {
    if (!raidCanCast(f, id)) return false;
    var k = f.B.sk[id], s = k.s, M = k.mult, cost = raidCostNow(f, id), wasChain = f.chain && s.role === "burst";
    f.hq -= cost;
    if (f.free) f.free = false;
    if (wasChain) f.chain = false;
    if (s.interrupt && f.B.freeInt && !f.intUsedPh) f.intUsedPh = true;
    f.cds[id] = k.cd;
    if (!(instant || wasChain)) { f.gcd = RAID.GCD; f.beats++; f.skillBeats++; }
    f.casts[id] = (f.casts[id] || 0) + 1;
    var B = f.Bdmg, el = s.el;
    if (s.el === "cycle") { var au = f.auraT > 0 ? f.aura : findRaid(f.raidId).elem; el = RAID_GEN[au] || "wood"; }
    // crits: a deterministic accumulator (+20% for Metal skills with Metal 3, +25% with the Sword Domain)
    var cc = f.B.crit + (el === "metal" && f.B.tier.metal >= 2 ? 0.2 : 0) + (el === "metal" && f.B.paths.indexOf("sword") >= 0 ? 0.25 : 0);
    var mult = s.dmg || 0, crit = false, extra = 1;
    if (s.consume) { var used = raidConsume(f, s.consume); mult += s.per * used; if (s.fin && used > 0) f.hq = Math.min(RAID.HQ_MAX, f.hq + 5 * used); }
    if (s.echo) { var tk = 0; f.taken10.forEach(function (x) { if (f.t - x[0] <= 10) tk += x[1]; }); mult = (2 + 25 * tk / f.pMax) * (f.B.paths.indexOf("karma") >= 0 ? 2 : 1); }
    if (mult > 0) {
      if (s.crit3 && raidMarkCount(f) >= 3 || s.fin && f.B.V.star > 0) crit = true;
      else { f.critAcc += Math.min(1, cc); if (f.critAcc >= 1) { f.critAcc -= 1; crit = true; } }
      if (crit) { extra *= f.B.critMult; f.critN++; if (f.B.V.star > 0) raidAddMark(f, "star", 1); if (f.critN % f.B.critEvery === 0) raidResetShortest(f); }
      if (s.role === "burst" || s.fin) { extra *= f.B.burstMult; if (f.temper) { extra *= 1.6; f.temper = false; } }
      if (s.fin && f.B.tier.metal >= 3) extra *= 1.5;
      if (s.role === "break" && f.B.V.sword > 0) extra *= 1 + Math.min(1, f.B.fx.pierce || 0);
      if (s.stagX && f.stagT > 0) extra *= s.stagX;
      if (id === "slash" || id === "thousand" || id === "sweep") { /* metal line */ }
      var fo = fxOut(f.B.fx, f, mult * M * extra * B), d = fo.d;
      if (fo.crit && f.B.V.star > 0) raidAddMark(f, "star", 1);
      raidDamage(state, f, d, { skill: true, el: el, shieldX: s.shieldX, breaker: s.breaker, breakRole: s.role === "break", id: id });
      if (s.adds) f.adds.slice().forEach(function (a) { var i = f.adds.indexOf(a); if (i >= 0) raidDamage(state, f, s.adds * M * B, { add: i }); });
      else if (f.adds.length && !f.done) raidDamage(state, f, RAID.SPLASH * d, { add: 0 }); // every damaging skill splashes the nearest add
      if (f.B.phys === "blood") raidHeal(f, 0.01, false);
    }
    if (s.mark) raidAddMark(f, s.mark, 1);
    var pm = 1;
    if (s.interrupt) { var r = raidInterrupt(state, f, s.n, true); if (r) { pm = r; if (f.B.tier.water >= 2) f.hq = Math.min(RAID.HQ_MAX, f.hq + 10); if (f.B.rr.interrupt) f.cds[id] = k.cd / 2; } if (f.B.V.void > 0) pm += 0.5; }
    if (s.intHeal && f.cast && f.cast.c === "heal") raidInterrupt(state, f, s.n, false);
    if (s.poise) raidPoise(state, f, s.poise * pm * (s.dmg ? 1 : 1));
    if (s.stun) f.stunT = s.stun;
    if (s.guard) f.guardT = s.guard;
    if (s.bell) { f.bell = Math.max(f.bell, s.bell * f.pMax * (f.B.tier.earth >= 3 ? 1.5 : 1)); f.bellT = 6; }
    if (s.evade) f.evade += s.evade + (f.B.V.misty > 0 ? 1 : 0);
    if (s.role === "defense" && f.B.V.misty > 0 && !s.evade) f.evade += 1;
    if (s.cleanse) raidCleanse(f, s.cleanse);
    if (s.heal) raidHeal(f, s.heal * M, true);
    if (s.hot) f.hots.push({ v: s.hot * M * (f.B.tier.wood >= 3 ? 2 : 1) / s.hotT, t: s.hotT, skill: true });
    if (s.life) f.lifeT = 10;
    if (s.dot) f.bdots.push({ v: s.dot * M * B * (f.B.tier.fire >= 1 ? 1.5 : 1), t: s.dotT });
    if (s.frost) { f.frostT = s.frost * (f.B.rr.debuff ? 1.5 : 1); if (f.cast && !f.cast.unstop) f.cast.dur += (f.cast.dur - f.cast.t) * s.slowCast; }
    if (s.root) f.rootT = s.root * (f.B.rr.debuff ? 1.5 : 1);
    if (s.gaze) f.gazeT = s.gaze * (f.B.rr.debuff ? 1.5 : 1);
    if (s.drum) f.drumT = s.drum;
    if (s.voidT) f.voidT = s.voidT;
    if (s.free) f.free = true;
    if (s.hq) f.hq = Math.min(RAID.HQ_MAX, f.hq + s.hq);
    if (s.cdCut) Object.keys(f.cds).forEach(function (c) { if (c !== id) f.cds[c] = Math.max(0, f.cds[c] - s.cdCut); });
    if (s.selfHp) raidHurt(state, f, s.selfHp * f.pMax, "self");
    if (s.stagger) { f.poise = 0; raidStagger(state, f, s.stagger + (f.B.tier.earth >= 2 ? 2 : 0)); }
    if (s.refuse) f.refuseT = s.refuse;
    if (s.chaos) ["wood|fire", "fire|earth", "earth|metal", "metal|water", "water|wood"].forEach(function (p) { var q = p.split("|"); raidReact(state, f, raidReactKey(q[0], q[1])); });
    if (el && RAID_EL[el]) raidElement(state, f, el, "you");
    if (!f.sim && !instant) raidLog(f, s.n + (crit ? " — critical!" : "."), "skill");
    if (VFXQ !== null && !f.sim) vfxEmit(f, { k: "cast", m: "raid", id: id, el: el, role: s.role, crit: crit, ult: !!s.ult, dmg: mult > 0 });
    return true;
  }
  function raidResetShortest(f) {
    var best = null;
    Object.keys(f.cds).forEach(function (k) { if (f.cds[k] > 0 && (best === null || f.cds[k] < f.cds[best])) best = k; });
    if (best) { f.cds[best] = 0; raidLog(f, "Reset proc — " + RAID_SK[best].n + " is ready again.", "skill"); }
  }
  function raidStep(state, f, dir) {
    f.side = dir === "L" || dir === "R" ? dir : f.side === "L" ? "R" : "L";
    f.gcd = Math.max(f.gcd, RAID.STEP_COST);
    raidLog(f, "You step to the " + (f.side === "L" ? "left" : "right") + ".", "info");
    return true;
  }
  function raidBasic(state, f) {
    f.gcd = RAID.GCD; f.beats++;
    var crit = false;
    f.critAcc += f.B.crit; if (f.critAcc >= 1) { f.critAcc -= 1; crit = true; f.critN++; if (f.critN % f.B.critEvery === 0) raidResetShortest(f); }
    var d = f.Bdmg * (crit ? f.B.critMult : 1), fo = fxOut(f.B.fx, f, d);
    f.hq = Math.min(RAID.HQ_MAX, f.hq + RAID.HQ_BASIC + (crit || fo.crit ? RAID.HQ_CRIT : 0));
    if (f.adds.length) raidDamage(state, f, fo.d, { add: 0, basic: true }); else raidDamage(state, f, fo.d, { basic: true });
    if (crit && VFXQ !== null && !f.sim) vfxEmit(f, { k: "crit", m: "raid" });
  }
  /* Battle Scroll: the first rule whose skill is castable and whose conditions hold. */
  function raidCondOk(f, c) {
    var v = c.v, cast = f.cast;
    switch (c.k) {
      case "always": return true;
      case "casting": return !!cast && (v === "any" || !v || cast.c === v);
      case "castLeft": return !!cast && cast.dur - cast.t <= finiteOr(+v, 1.5);
      case "castOnMe": return !!cast && cast.c === "cleave" && cast.side === f.side;
      case "shield": return f.shield > 0;
      case "poise": return f.poise / f.poiseNeed * 100 >= finiteOr(+v, 70);
      case "staggered": return f.stagT > 0;
      case "notStaggered": return !(f.stagT > 0);
      case "aura": return (f.auraT > 0 ? f.aura : findRaid(f.raidId).elem) === v;
      case "marks": return raidMarkCount(f) >= finiteOr(+v, 3);
      case "adds": return f.adds.length >= finiteOr(+v, 1);
      case "phase": return f.phase + 1 === Math.floor(finiteOr(+v, 1));
      case "enrage": return f.t >= f.enrageAt;
      case "hp": return f.pHp / f.pMax * 100 <= finiteOr(+v, 50);
      case "hq": return f.hq >= finiteOr(+v, 60);
      case "hqBelow": return f.hq <= finiteOr(+v, 40);
      case "curses": return f.curses >= finiteOr(+v, 4);
      case "burning": return f.burnT > 0;
      case "noBuff": return v === "guard" ? !(f.guardT > 0) : v === "bell" ? !(f.bell > 0) : v === "drum" ? !(f.drumT > 0) : v === "gaze" ? !(f.gazeT > 0) : v === "evade" ? !(f.evade > 0) : v === "void" ? !(f.voidT > 0) : true;
      case "ready": return !!f.B.sk[v] && raidCanCast(f, v);
      case "time": return f.t >= finiteOr(+v, 10);
      case "mirror": return f.mirrorT > 0;
      case "align": return f.alignT > 0;
    }
    return false;
  }
  function raidPickRule(state, f, rules, onlyBurst) {
    for (var i = 0; i < rules.length && i < f.ruleCap; i++) {
      var ru = rules[i]; if (!ru) continue;
      if (ru.s === "step") { if (onlyBurst) continue; }
      else if (!f.B.sk[ru.s] || !raidCanCast(f, ru.s) || (onlyBurst && RAID_SK[ru.s].role !== "burst")) continue;
      var ok = true, cs = (ru.c || []).slice(0, f.condCap);
      for (var j = 0; j < cs.length; j++) if (!raidCondOk(f, cs[j])) { ok = false; break; }
      if (ok) return i;
    }
    return -1;
  }
  function raidPlayerAct(state, f) {
    if (f.gcd > 0 || f.done) return;
    // manual queue first (hotkeys / clicks), then the Battle Scroll
    while (f.queue.length) {
      var q = f.queue.shift();
      if (q === "step") { raidStep(state, f); return; }
      if (raidCast(state, f, q)) { f.manual = (f.manual || 0) + 1; return; }
    }
    if (f.auto && !(f.silenceT > 0)) {
      var i = raidPickRule(state, f, f.rules, false);
      if (i >= 0) {
        var ru = f.rules[i]; f.rulesUsed[i] = true;
        if (ru.s === "step") { raidStep(state, f); return; }
        raidCast(state, f, ru.s);
        if (f.chain && !f.done) { var k2 = raidPickRule(state, f, f.rules, true); if (k2 >= 0) { f.rulesUsed[k2] = true; raidCast(state, f, f.rules[k2].s, true); } }
        return;
      }
    }
    raidBasic(state, f);
  }
  /* One sub-step (≤ 0.1 s). */
  function raidFightStep(state, f, dt) {
    if (!f || f.done) return;
    var R = findRaid(f.raidId);
    f.t += dt;
    if (f.t >= f.limit) { raidEnd(state, f, false, "Time runs out — the Court closes its gates."); return; }
    function dn(k) { if (f[k] > 0) f[k] = Math.max(0, f[k] - dt); }
    ["gcd", "guardT", "bellT", "voidT", "drumT", "silenceT", "lifeT", "refuseT", "wardT", "stagT", "mirrorT", "alignT", "frostT", "gazeT", "splinterT", "meltT", "mireT", "steamT",
      "hunterT", "stunT", "wildT", "charmT", "sealT", "wallT", "moltenT", "rootT", "stratT", "auraT"].forEach(dn);
    if (!(f.bellT > 0)) f.bell = 0;
    Object.keys(f.cds).forEach(function (k) { if (f.cds[k] > 0) f.cds[k] = Math.max(0, f.cds[k] - dt); });
    Object.keys(f.markT).forEach(function (k) { f.markT[k] -= dt; if (f.markT[k] <= 0) { delete f.markT[k]; f.marks[k] = 0; } });
    if (f.taken10.length && f.t - f.taken10[0][0] > 10) f.taken10 = f.taken10.filter(function (x) { return f.t - x[0] <= 10; });
    // phases at equal HP shares
    var ph = Math.min(f.nPh - 1, Math.floor((1 - Math.max(0, f.eHp) / f.eMax) * f.nPh + 1e-9));
    if (ph > f.phase) { raidStartPhase(f, ph); f.intUsedPh = false; raidLog(f, "Phase " + (ph + 1) + " — " + R.phases[ph].n + ".", "boss"); }
    // the script (paused while staggered)
    if (!(f.stagT > 0)) {
      f.pt += dt * f.speed;
      while (f.evs && f.evi < f.evs.length && f.pt >= f.loop0 + f.evs[f.evi].at) { raidFire(state, f, f.evs[f.evi].e); f.evi++; if (f.done) return; }
      if (f.evi >= f.evs.length && f.pt >= f.loop0 + f.period) { f.loop0 += f.period; f.evi = 0; }
      if (f.cast && !(f.stunT > 0)) {
        f.cast.t += dt;
        if (f.cast.c === "heal") { var hm = (f.wildT > 0 ? 0.5 : 1) * (f.sealT > 0 ? 0.5 : 1); f.eHp = Math.min(f.eMax, f.eHp + RAID.HEAL_CH * f.eMax * hm * dt); }
        if (f.cast.t >= f.cast.dur) raidResolve(state, f);
        if (f.done) return;
      }
    }
    // hazards and ticks
    if (f.burnT > 0) raidHurt(state, f, f.burnPct * f.pMax * dt, "dot");
    if (f.ed.undying && f.eHp > 0) f.eHp = Math.min(f.eMax, f.eHp + 0.003 * f.eMax * dt);
    var rooted = f.rootT > 0;
    f.adds.forEach(function (a) {
      if (rooted) return;
      if (a.kind === "peach") f.eHp = Math.min(f.eMax, f.eHp + 0.002 * f.eMax * dt * (f.wildT > 0 ? 0.5 : 1));
      else if (a.kind === "ring") raidHurt(state, f, 0.0025 * f.pMax * dt, "dot");
    });
    if (f.done) return;
    if (f.moltenT > 0) f.adds.slice().forEach(function (a) { var i = f.adds.indexOf(a); if (i >= 0) raidDamage(state, f, 0.03 * a.max * dt * 10, { add: i }); });
    f.bdots = f.bdots.filter(function (d) { var x = Math.min(dt, d.t); d.t -= dt; raidDamage(state, f, d.v * x * (f.wildT > 0 ? 2 : 1), { dot: true, skill: true }); if (f.B.tier.fire >= 2 && f.adds.length) raidDamage(state, f, d.v * x, { add: 0 }); return d.t > 0; });
    if (f.done) return;
    f.hots = f.hots.filter(function (h) { var x = Math.min(dt, h.t); h.t -= dt; raidHeal(f, h.v * x * (f.lifeT > 0 ? 1.2 : 1), h.skill); return h.t > 0; });
    if (f.B.D.regen > 0) f.pHp = Math.min(f.pMax, f.pHp + f.B.D.regen * 0.5 * f.pMax * dt);
    f.hq = Math.min(RAID.HQ_MAX, f.hq + f.B.hqRegen * (f.ed.silence ? 0.75 : 1) * dt);
    // you act
    raidPlayerAct(state, f);
    if (f.done) return;
    // the boss's blows (none while staggered, stunned or charmed); target: a standing Vanguard ally, else you
    if (!(f.stagT > 0) && !(f.stunT > 0)) {
      f.eTimer += dt;
      while (f.eTimer >= RAID.HIT_EVERY && !f.done) {
        f.eTimer -= RAID.HIT_EVERY;
        if (f.charmT > 0) continue;
        var buff = f.sealT > 0 || rooted ? 0 : f.adds.filter(function (a) { return a.kind === "hound" || a.kind === "wave"; }).length;
        var enr = f.t > f.enrageAt ? 1 + 0.1 * (f.t - f.enrageAt) : 1;
        var hit = RAID.HIT * (1 + 0.15 * buff) * enr * (f.frostT > 0 ? 0.8 : 1) * (f.steamT > 0 ? 0.7 : 1) * (f.guardT > 0 ? 0.5 : 1) * (f.ed.brutal ? 1.5 : 1) * (f.alignT > 0 ? 2 : 1);
        var tank = null; f.allies.forEach(function (a) { if (!tank && !a.down && a.role === "vanguard") tank = a; });
        if (tank) raidHurtAlly(f, tank, hit); else raidHurt(state, f, hit * f.hurt, "hit");
      }
      if (f.done) return;
    }
    // allies
    raidAllies(state, f, dt);
    if (!f.done && f.eHp <= 0) raidEnd(state, f, true, R.name + " yields!");
  }
  function raidResolve(state, f) {
    var c = f.cast, enr = f.t > f.enrageAt ? 1 + 0.1 * (f.t - f.enrageAt) : 1;
    if (c.c === "nuke") {
      if (f.decree) { f.decree = false; raidLog(f, "The Star-Official's Decree rewrites " + c.name + " into nothing.", "skill"); }
      else {
        var m = RAID.NUKE * c.pct * enr * (f.ed.thunderous ? 1.4 : 1) * (f.frostT > 0 ? 0.8 : 1) * (f.alignT > 0 ? 2 : 1);
        if (f.absorb) { raidLog(f, (f.absorb === "mirror" ? "The Frost Moon Mirror turns " : "Your ally takes ") + c.name + (f.absorb === "mirror" ? " into a shield." : " for the party."), "skill"); if (f.absorb === "mirror") { f.bell = Math.max(f.bell, 0.3 * f.pMax); f.bellT = 6; } f.absorb = null; }
        else {
          f.nukesTaken++;
          raidHurt(state, f, m * f.pMax * f.hurt * (f.guardT > 0 ? 0.2 : 1), "nuke");
          f.allies.forEach(function (a) { raidHurtAlly(f, a, m * a.max * 0.6); });
          raidLog(f, c.name + " lands!", "boss");
        }
        if (f.band >= 3 && !c.chained && !f.done) { var cc = { e: c.e, name: c.name + " (chain)", c: "nuke", t: 0, dur: 0, unstop: c.unstop, side: null, pct: c.pct, chained: true }; f.castQ.unshift(cc); }
      }
    } else if (c.c === "cleave") {
      if (f.side === c.side) { f.cleavesTaken++; raidHurt(state, f, c.pct * enr * f.pMax * f.hurt * (f.guardT > 0 ? 0.5 : 1) * (f.charmT > 0 ? 0 : 1), "cleave"); raidLog(f, c.name + " strikes your side!", "boss"); }
      else raidLog(f, c.name + " sweeps the empty side.", "info");
    } else if (c.c === "summon") {
      var list = c.e.adds.slice(), extra = (f.band >= 1 ? 1 : 0) + (f.ed.swarm ? 2 : 0);
      for (var i = 0; i < extra; i++) list.push(c.e.adds[i % c.e.adds.length]);
      list.forEach(function (k) { f.adds.push({ kind: k, hp: RAID.ADD_HP, max: RAID.ADD_HP }); });
      raidLog(f, list.length + " × " + RAID_ADDS[list[0]].n + " join the fight.", "boss");
    } else if (c.c === "heal") raidLog(f, c.name + " completes.", "boss");
    if (!f.done) raidNextCast(f);
  }
  function raidAllies(state, f, dt) {
    f.allies.forEach(function (a) {
      if (a.down || f.done) return;
      a.timer += dt * (f.drumT > 0 ? 2 : 1);
      while (a.timer >= RAID.ALLY_EVERY && !f.done) {
        a.timer -= RAID.ALLY_EVERY;
        var tgtAdd = f.adds.length && (a.role === "vanguard" || a.role === "blade") ? 0 : undefined;
        raidDamage(state, f, RAID.ALLY_MULT * a.B, tgtAdd !== undefined ? { add: 0, ally: true, who: a.n } : { ally: true, who: a.n });
      }
      a.sigT -= dt * (f.drumT > 0 ? 2 : 1);
      if (a.sigT > 0 || f.done) return;
      var sp = a.sp, c = f.cast, low = f.pHp / f.pMax, fire = false;
      f.allies.forEach(function (b) { if (!b.down) low = Math.min(low, b.hp / b.max); });
      if (sp.t === "interrupt") fire = !!c && !c.unstop && c.dur - c.t <= 1.5 && (c.c === "nuke" || c.c === "heal") || a.sigT < -8;
      else if (sp.t === "heal") fire = low < 0.65 || f.curses >= 4 || (sp.revive && !a.sigs);
      else if (sp.t === "defense" || sp.t === "control") fire = !!c && (c.c === "nuke" || c.c === "cleave") && c.dur - c.t <= 2.5;
      else if (sp.t === "vanguard") fire = f.adds.length > 0 || !!c && c.c === "nuke";
      else if (sp.t === "resource") fire = f.hq < 50;
      else fire = true;
      if (!fire) return;
      a.sigT = RAID.ALLY_SIG_CD; a.sigs++;
      var R = findRaid(f.raidId), d = (sp.dmg || 0) * a.B * (sp.vs === R.id ? 1.25 : 1);
      if (sp.consume) d += sp.per * a.B * raidConsume(f, sp.consume);
      if (d > 0) raidDamage(state, f, d, { ally: true, el: a.el, who: a.n });
      if (sp.marks) Object.keys(sp.marks).forEach(function (k) { raidAddMark(f, k, sp.marks[k]); });
      if (sp.t === "interrupt") { if (raidInterrupt(state, f, a.sigN, false)) raidPoise(state, f, 15); }
      if (sp.hq) f.hq = Math.min(RAID.HQ_MAX, f.hq + sp.hq);
      if (sp.heal) raidPartyHeal(f, sp.heal);
      if (sp.hot) f.hots.push({ v: sp.hot / sp.hotT, t: sp.hotT, skill: false });
      if (sp.cleanse) raidCleanse(f, sp.cleanse);
      if (sp.revive) f.revive = Math.max(f.revive, sp.revive);
      if (sp.ward) { f.wardT = sp.ward; f.curses = 0; }
      if (sp.absorb) f.absorb = sp.absorb;
      if (sp.wall) f.wallT = sp.wall;
      if (sp.free) f.free = true;
      if (sp.hunter) f.hunterT = sp.hunter;
      if (sp.slow) { f.slowNext = sp.slow; f.stratT = 6; if (c) c.dur += sp.slow; }
      if (sp.charm) f.charmT = sp.charm;
      if (sp.guards) f.guards = Math.max(f.guards, sp.guards);
      if (sp.seal) f.sealT = sp.seal;
      if (sp.mire) f.mireT = sp.mire;
      if (sp.decree) { if (f.cast && f.cast.c !== "summon") { raidLog(f, "The Star-Official's Decree unwrites " + f.cast.name + ".", "skill"); raidNextCast(f); } else f.decree = true; }
      if (sp.selfHp) a.hp = Math.max(1, a.hp - sp.selfHp * a.max);
      if (a.el) raidElement(state, f, a.el, a.n);
      raidLog(f, a.n + " — " + a.sigN + ".", "ally");
    });
  }
  function raidEnd(state, f, won, reason) {
    if (f.done) return;
    f.done = true; f.won = won; f.reason = reason; f.eHp = Math.max(0, f.eHp);
    if (f.sim) return;
    if (won) earnInsight(state, 2 + (f.lv > raidBest(state, f.raidId) ? 3 : 0) + Math.floor(f.lv / 10), "Court Raid");
    raidPay(state, f);
  }
  /* Rewards (all uncapped, all scale with level and edict heat). First clear of a level ×3; first clear of a band: +1 slot /
     rule and a guaranteed Edict Scroll (and an ultimate from Tribunal on); weekly chest after 3 different bosses. */
  var RAID_BOSS_MAT = { erlang: "heavenIron", xiwangmu: "heavenPeach", leigong: "thunderJade", ziwei: "courtJade", nezha: "heavenIron", aoguang: "thunderJade" };
  function raidRewardPreview(state, id, L, heat, first) {
    L = Math.max(1, Math.floor(finiteOr(L, 1)));
    if (heat === undefined) heat = raidEdictsFor(state, L).heat;
    if (first === undefined) first = L > raidBest(state, id);
    var mm = getMeritMult(state), x = first ? RAID.FIRST_MULT : 1;
    return { merit: Math.floor(Math.min(NH_CAP, RAID.MERIT * Math.pow(RAID.MERIT_G, Math.min(2000, L - 1)) * heat * mm * x)),
      seals: Math.floor(Math.min(1e9, (RAID.SEALS0 + L / 2) * heat * x)), mat: RAID_BOSS_MAT[id], matN: Math.floor((1 + Math.floor(L / 10)) * x), shards: x,
      scrollP: Math.min(1, RAID.SCROLL_P + RAID.SCROLL_PER * L), rolls: x, mandate: first ? L - raidBest(state, id) : 0 };
  }
  function raidPay(state, f) {
    var n = state.nh, r = raid2(state), R = findRaid(f.raidId), L = f.lv, progress = 1 - f.eHp / f.eMax;
    r.stats.fights++;
    r.last = { id: R.id, lv: L, won: f.won, time: f.t, progress: progress, reason: f.reason, merit: 0, seals: 0, mats: {}, skills: [], relic: null, first: false, chest: null,
      downtime: f.beats ? 1 - f.skillBeats / f.beats : 1, skillShare: raidSkillShare(f), path: R.paths[f.path].n };
    if (!f.won) {
      var lm = Math.floor(RAID.MERIT * 0.1 * progress * Math.pow(RAID.MERIT_G, Math.min(2000, L - 1)) * getMeritMult(state));
      n.merit = nhClamp(n.merit + lm); r.last.merit = lm;
      raidLog(f, f.reason + " +" + formatNumber(lm) + " Merit (" + Math.round(progress * 100) + "%).", "loss");
      return;
    }
    var first = L > raidBest(state, R.id), P = raidRewardPreview(state, R.id, L, f.heat, first);
    r.last.first = first;
    n.merit = nhClamp(n.merit + P.merit); n.stats.meritEarned = nhClamp(n.stats.meritEarned + P.merit); r.last.merit = P.merit;
    r.last.seals = addMat(state, "courtSeal", P.seals, true);
    r.last.mats[P.mat] = addMat(state, P.mat, P.matN, true);
    r.last.mats.keyShard = addMat(state, "keyShard", P.shards, true);
    for (var i = 0; i < P.rolls; i++) if (nhRng(state) < P.scrollP) { var g = raidRollScroll(state); if (g) r.last.skills.push(g.id); }
    // bests, Mandate, bands
    var frontier = L >= raidBest(state, R.id);
    if (first) r.best[R.id] = L;
    if (frontier) r.heat[R.id] = Math.max(first ? 0 : finiteOr(r.heat[R.id], 0), f.heat - 1);
    if (!(r.bestT[R.id] > 0) || f.t < r.bestT[R.id]) r.bestT[R.id] = Math.round(f.t * 10) / 10;
    var b = raidBand(L);
    for (var bi = 0; bi <= b; bi++) {
      var B = RAID_BANDS[bi];
      if (r.stats.bands[B.id]) continue;
      r.stats.bands[B.id] = n.stats.time || 1;
      var gs = raidRollScroll(state, B.name + " band first clear"); if (gs) r.last.skills.push(gs.id);
      if (RAID_BAND_ULT[bi]) { raidGrantSkill(state, RAID_BAND_ULT[bi], B.name + " band first clear"); r.last.skills.push(RAID_BAND_ULT[bi]); }
      addLog(state, "Court Raids — first " + B.name + " clear: +1 loadout / rule slot and an Imperial Edict Scroll.", "trib");
    }
    // stats, mastery, relic
    r.stats.wins++; r.stats.kinds[R.id] = true; n.stats.raidClears++; n.stats.raidKinds[R.id] = true;
    if (!n.stats.firsts.raid) n.stats.firsts.raid = n.stats.time;
    r.stats.perfect += f.perfect; r.stats.staggers += f.staggers;
    Object.keys(f.reacts).forEach(function (k) { r.stats.reacts[k] = (r.stats.reacts[k] || 0) + f.reacts[k]; });
    r.stats.rulesBest = Math.max(r.stats.rulesBest, Object.keys(f.rulesUsed).length);
    r.stats.edictBest = Math.max(r.stats.edictBest, f.edicts.length);
    f.B.all.forEach(function (id) { var st = r.skills[id]; if (st) st.m = Math.min(1e9, (st.m | 0) + 1); });
    var relic = rollRelic(state, L, first ? 1 : 0); r.last.relic = relic;
    // the weekly Court chest (a bonus; nothing is gated by it)
    if (RAID_WEEKLY.on) {
      var w = raidWeekIdx(Date.now());
      if (r.week.w !== w) r.week = { w: w, got: {}, paid: false };
      r.week.got[R.id] = true;
      if (!r.week.paid && Object.keys(r.week.got).length >= RAID_WEEKLY.bosses) {
        r.week.paid = true; r.stats.chests++;
        var top = 1; RAIDS.forEach(function (x) { top = Math.max(top, raidBest(state, x.id)); });
        var cm = Math.floor(Math.min(NH_CAP, 10 * RAID.MERIT * Math.pow(RAID.MERIT_G, Math.min(2000, top - 1)) * getMeritMult(state)));
        n.merit = nhClamp(n.merit + cm);
        var cs = addMat(state, "courtSeal", 30 + top, true); addMat(state, "keyShard", 5, true);
        var sk = raidRollScroll(state, "weekly Court chest");
        r.last.chest = { merit: cm, seals: cs, skill: sk && sk.id };
        addLog(state, "The weekly Court chest opens: +" + formatNumber(cm) + " Merit, " + cs + " Court Seals, 5 key shards and an Edict Scroll.", "trib");
      }
    }
    raidLog(f, R.name + " yields! +" + formatNumber(P.merit) + " Merit, " + r.last.seals + " Court Seals" + (first ? " (first clear ×3)" : "") + ", " + relicName(relic) + ".", "win");
    addLog(state, "Court Raid won — " + R.name + " level " + L + " in " + formatDuration(f.t) + (first ? " (first clear: Mandate " + formatNumber(raidMandate(state)) + ")" : "") + ".", "trib");
    nhEvent(state, { kind: "raid", name: R.name, glyph: R.glyph, relic: relicName(relic), time: f.t, lv: L, first: first });
  }
  function raidSkillShare(f) { var p = f.dmgSkill + f.dmgOther + f.dmgBasic; return p > 0 ? (f.dmgSkill + f.dmgOther) / p : 0; }
  function startRaid(state, id, L, o) {
    var n = state.nh, r;
    if (!raidsUnlocked(state) || (n.raid && !n.raid.done)) return null;
    if (!(o && o.sim)) cbCheckSources(state, true); // v9.5: the Court kit is granted to the Book on the first raid
    r = raid2(state);
    id = findRaid(id) ? id : r.sel; L = L || raidLevel(state, id);
    if (n.fight && !n.fight.done) n.fight = null; // the climb pauses (no penalty) and auto-climb resumes after the raid
    var f = raidMakeFight(state, id, L, o);
    f.rules = raidRules(state).slice(); f.ruleCap = raidRuleSlots(state); f.condCap = raidCondSlots(state); f.auto = r.auto;
    n.raid = f; r.sel = id;
    return f;
  }
  function retreatRaid(state) { var f = state.nh.raid; if (!f || f.done) return false; raidEnd(state, f, false, "You withdrew from the Court."); return true; }
  function castRaidSkill(state, id) {
    var f = state.nh.raid; if (!f || f.done) return false;
    if (id === "step" || id === "L" || id === "R") { f.queue.push("step"); return true; }
    if (!f.B.sk[id]) return false;
    if (f.gcd > 0) { if (f.queue.length < 2) f.queue.push(id); return true; }
    return raidCast(state, f, id);
  }
  /* Headless whole fight (tests, predictions, tools/raid-sim.js): side-effect free, pays nothing. */
  function simulateRaid(state, id, L, o) {
    o = o || {};
    var n = state.nh, r = raid2(state); id = findRaid(id) ? id : r.sel; L = L || raidLevel(state, id);
    var seed = n.seed, fxa;
    var f = raidMakeFight(state, id, L, o);
    f.sim = true; f.rules = (o.rules || raidRules(state)).slice(); f.ruleCap = o.ruleCap || raidRuleSlots(state); f.condCap = o.condCap || raidCondSlots(state); f.auto = o.auto !== false;
    for (var s = 0; s < RAID.LIMIT * 10 + 10 && !f.done; s++) raidFightStep(state, f, 0.1);
    n.seed = seed;
    return { won: f.won, time: f.t, progress: 1 - Math.max(0, f.eHp) / f.eMax, downtime: f.beats ? 1 - f.skillBeats / f.beats : 1, skillShare: raidSkillShare(f),
      allyShare: (f.dmgAlly) / Math.max(1, f.dmgSkill + f.dmgOther + f.dmgBasic + f.dmgAlly), beats: f.beats, skillBeats: f.skillBeats, casts: f.casts, reacts: f.reacts,
      staggers: f.staggers, interrupts: f.interrupts, perfect: f.perfect, taken: f.taken, nukesTaken: f.nukesTaken, cleavesTaken: f.cleavesTaken, hpLeft: f.pHp / f.pMax, path: f.path, reason: f.reason };
  }
  /* The highest level a build clears (binary search over the pure-level curve; pathways alternate with the level). */
  function raidMaxLevel(state, id, o) {
    var lo = 0, hi = 1;
    while (hi < 4096 && simulateRaid(state, id, hi, o).won) { lo = hi; hi *= 2; }
    while (hi - lo > 1) { var m = Math.floor((lo + hi) / 2); if (simulateRaid(state, id, m, o).won) lo = m; else hi = m; }
    return lo;
  }
  /* "Suggest Scroll": a sensible priority chain from the loadout, trimmed to the rule and condition slots. */
  function raidSuggest(state, loadout, ult, ruleCap, condCap) {
    var r = raid2(state), L = (loadout || r.loadout).slice(), all = L.concat(ult !== undefined ? (ult ? [ult] : []) : (r.ult ? [r.ult] : [])), has = function (id) { return all.indexOf(id) >= 0; };
    var cap = condCap || raidCondSlots(state), rules = [];
    function add(s, c) { if (s === "step" || has(s)) rules.push({ s: s, c: c.slice(0, cap) }); }
    add("step", [{ k: "castOnMe" }]);
    ["needle", "thunderSeal"].forEach(function (id) { add(id, [{ k: "casting", v: "nuke" }, { k: "castLeft", v: 1 }]); });
    ["needle", "thunderSeal"].forEach(function (id) { add(id, [{ k: "casting", v: "heal" }]); });
    add("nineDragon", [{ k: "casting", v: "nuke" }]);
    add("guard", [{ k: "casting", v: "nuke" }, { k: "castLeft", v: 1 }]);
    add("bell", [{ k: "casting", v: "nuke" }, { k: "castLeft", v: 1.5 }]);
    add("guard", [{ k: "mirror" }]);
    add("voidStep", [{ k: "mirror" }]);
    add("undyingLotus", [{ k: "hp", v: 35 }]);
    add("pureHeart", [{ k: "curses", v: 4 }]);
    add("pureHeart", [{ k: "burning" }]);
    add("springRain", [{ k: "hp", v: 60 }]);
    add("pureHeart", [{ k: "hp", v: 45 }]);
    add("courtBreak", [{ k: "shield" }]);
    add("palm", [{ k: "shield" }]);
    add("courtBreak", [{ k: "casting", v: "heal" }]);
    add("sweep", [{ k: "adds", v: 1 }]);
    add("rootbind", [{ k: "adds", v: 2 }]);
    add("qiTide", [{ k: "hqBelow", v: 40 }]);
    add("drum", [{ k: "staggered" }]);
    add("gaze", [{ k: "staggered" }]);
    add("heavenSplit", [{ k: "staggered" }]);
    add("thousand", [{ k: "marks", v: 3 }]);
    add("starPluck", [{ k: "marks", v: 3 }]);
    add("echo", [{ k: "always" }]);
    add("drum", [{ k: "always" }]);
    add("gaze", [{ k: "always" }]);
    add("frostLotus", [{ k: "casting", v: "any" }]);
    add("heavenSplit", [{ k: "marks", v: 4 }]);
    add("chaos", [{ k: "always" }]);
    ["slash", "flameLotus", "courtBreak", "palm", "charge", "bloodDrink", "wheel", "thousand", "starPluck", "sweep", "frostLotus", "rootbind", "cloud"].forEach(function (id) { add(id, [{ k: "always" }]); });
    var seen = {}, core = [], fill = [], cap2 = ruleCap || raidRuleSlots(state);
    rules.forEach(function (x) {
      var key = x.s + JSON.stringify(x.c); if (seen[key]) return; seen[key] = 1;
      var f = x.c.length === 1 && x.c[0].k === "always" && x.s !== "gaze" && x.s !== "drum" && RAID_SK[x.s] && !RAID_SK[x.s].ult;
      (f ? fill : core).push(x);
    });
    // few rule slots: keep room at the end for the best damage fillers, so the Scroll never idles on basic strikes
    var keep = Math.min(fill.length, cap2 <= 4 ? 1 : 2), out = core.slice(0, Math.max(0, cap2 - keep));
    return out.concat(fill).slice(0, cap2);
  }
  function raidApplySuggest(state) { var r = raid2(state); r.presets[r.preset].rules = raidSuggest(state); return r.presets[r.preset].rules; }
  function raidSetRules(state, rules) {
    var r = raid2(state); r.presets[r.preset].rules = raidCleanRules(rules, raidRuleSlots(state), raidCondSlots(state)); return r.presets[r.preset].rules;
  }
  function raidCleanRules(rules, cap, ccap) {
    return (Array.isArray(rules) ? rules : []).filter(function (x) { return x && (x.s === "step" || RAID_SK[x.s]); }).slice(0, Math.min(64, cap || 64)).map(function (x) {
      return { s: x.s, c: (Array.isArray(x.c) ? x.c : []).filter(function (c) { return c && RAID_COND_BY_K[c.k]; }).slice(0, ccap || 3).map(function (c) {
        var d = RAID_COND_BY_K[c.k], v = c.v;
        if (Array.isArray(d.v)) v = d.v.indexOf(v) >= 0 ? v : d.v[0];
        else if (d.v === "skill") v = RAID_SK[v] ? v : "guard";
        else if (typeof d.v === "number") v = Math.max(0, Math.min(1e6, finiteOr(+v, d.v)));
        else v = undefined;
        return v === undefined ? { k: c.k } : { k: c.k, v: v };
      }) };
    });
  }
  function raidSetLoadout(state, ids, ult) {
    var r = raid2(state), cap = raidLoadoutSlots(state);
    r.loadout = (ids || []).filter(function (id, i, a) { return RAID_SK[id] && !RAID_SK[id].ult && r.skills[id] && a.indexOf(id) === i; }).slice(0, cap);
    if (ult !== undefined) r.ult = ult && RAID_SK[ult] && RAID_SK[ult].ult && r.skills[ult] && raidUltOpen(state) ? ult : null;
    return r.loadout;
  }
  function raidSetParty(state, ids) {
    var r = raid2(state), j = state.jh;
    r.party = (ids || []).filter(function (id, i, a) { return j && j.allies[id] && !j.allies[id].left && a.indexOf(id) === i; }).slice(0, raidPartySlots(state));
    return r.party;
  }
  function raidSetEdicts(state, ids) { var r = raid2(state); r.edicts = (ids || []).filter(function (id, i, a) { return RAID_EDICT_BY_ID[id] && a.indexOf(id) === i; }).slice(0, raidEdictSlots(state)); return r.edicts; }
  /* Build screen read-out: resonances plus a whole-fight prediction (downtime %, skill share, clear time). */
  function raidPredict(state, id, L, o) {
    var B = raidBuild(state, o), s = simulateRaid(state, id, L, Object.assign({ build: B }, o || {}));
    return { B: B, res: B.res, sim: s };
  }

  // ---- materials & the Seal Exchange (raid rewards feed the rest of the game) ----------------------------------------
  var RAID_EXCHANGE = [
    { id: "key", n: "Secret Realm key", g: "鑰", cost: function (s) { return 40; }, t: "1 realm key" },
    { id: "marks", n: "Dao Marks", g: "印", cost: function (s) { return 30; }, t: "+5 Dao Marks (Immortal Ascension)" },
    { id: "forge", n: "Celestial Forge level", g: "爐", cost: function (s) { return Math.ceil(60 * Math.pow(1.15, Math.min(500, raid2(s).stats.forgeBuys || 0))); }, t: "+1 Forge level (within the stage gate), price ×1.15 each" },
    { id: "insight", n: "Insight Scrolls", g: "卷", cost: function (s) { return 25; }, t: "+5 Insight Scrolls (Scroll Pavilion)" }
  ];
  function raidExchange(state, id) {
    var X = null; RAID_EXCHANGE.forEach(function (x) { if (x.id === id) X = x; }); if (!X) return false;
    var c = X.cost(state), have = state.alch.pouch.courtSeal | 0; if (have < c) return false;
    if (id === "marks" && !ascOf(state)) return false;
    if (id === "forge" && (!forgeUnlocked(state) || forgeLevel(state) >= forgeMax(state))) return false;
    if (id === "insight" && !state.sr) return false;
    state.alch.pouch.courtSeal = have - c;
    if (id === "key") srGrantKeys(state, 1, "the Seal Exchange");
    else if (id === "marks") state.trib.asc.marksBonus = finiteOr(state.trib.asc.marksBonus, 0) + 5;
    else if (id === "forge") { powerOf(state).forge = forgeLevel(state) + 1; var r = raid2(state); r.stats.forgeBuys = (r.stats.forgeBuys || 0) + 1; }
    else if (id === "insight") state.sr.scrolls = Math.min(1e9, finiteOr(state.sr.scrolls, 0) + 5);
    return true;
  }
  /* Use a raid material: Heavenly Peach → 30 physique XP (or 2 Dao Marks); Thunder Jade → 3 Dao Marks (awakening);
     Heaven-Forged Iron ×10 → +1 Forge level; Court Jade → permanent inlay (Dao Domain nodes cost ÷(1 + 1% per jade)); 5 shards → a key. */
  function raidUseMat(state, id) {
    var p = state.alch.pouch, have = p[id] | 0, a = ascOf(state);
    if (id === "heavenPeach" && have >= 1) { if (a && a.physique) a.physXp[a.physique] = Math.min(1e9, finiteOr(a.physXp[a.physique], 0) + 30); else if (a) a.marksBonus = finiteOr(a.marksBonus, 0) + 2; else return false; p[id]--; return true; }
    if (id === "thunderJade" && have >= 1 && a) { a.marksBonus = finiteOr(a.marksBonus, 0) + 3; p[id]--; return true; }
    if (id === "heavenIron" && have >= 10 && forgeUnlocked(state) && forgeLevel(state) < forgeMax(state)) { powerOf(state).forge = forgeLevel(state) + 1; p[id] -= 10; return true; }
    if (id === "courtJade" && have >= 1) { raid2(state).jade = Math.min(1e9, raid2(state).jade + 1); p[id]--; return true; }
    if (id === "keyShard" && have >= 5) { p[id] -= 5; srGrantKeys(state, 1, "five realm key shards"); return true; }
    return false;
  }
  function raidJadeDiscount(state) { return state.nh && state.nh.r2 ? 1 / (1 + 0.01 * Math.max(0, state.nh.r2.jade | 0)) : 1; }
  function raidSanitize(n, d) {
    var r = createRaid2State(); n.r2 = r;
    if (!d || typeof d !== "object" || d.v !== 2) return r; // decision 9: pre-v2 raid progress is reset (no credits)
    function num(v, dflt, lo, hi) { return typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt; }
    RAIDS.forEach(function (R) {
      if (d.best && d.best[R.id] !== undefined) { var b = Math.floor(num(d.best[R.id], 0, 0, 1e6)); if (b > 0) r.best[R.id] = b; }
      if (d.heat && d.heat[R.id] !== undefined) { var h = num(d.heat[R.id], 0, 0, 10); if (h > 0) r.heat[R.id] = h; }
      if (d.bestT && d.bestT[R.id] !== undefined) { var t = num(d.bestT[R.id], 0, 0, RAID.LIMIT); if (t > 0) r.bestT[R.id] = t; }
      if (d.lv && d.lv[R.id] !== undefined) { var l = Math.floor(num(d.lv[R.id], 0, 0, 1e6)); if (l >= 1) r.lv[R.id] = l; }
    });
    r.sel = findRaid(d.sel) ? d.sel : "erlang";
    if (d.book === true) r.skills = {}; // v9.5: the Book's store is exactly what was saved
    if (d.skills && typeof d.skills === "object") Object.keys(d.skills).forEach(function (id) {
      var x = d.skills[id]; if (!RAID_SK[id] || !x || typeof x !== "object") return;
      r.skills[id] = { lv: Math.max(1, Math.floor(num(x.lv, 1, 1, 1e6))), rar: Math.floor(num(x.rar, 0, 0, 3)), xp: Math.floor(num(x.xp, 0, 0, 1e9)), m: Math.floor(num(x.m, 0, 0, 1e9)) };
    });
    if (d.book === true) { r.book = true; Object.keys(d.skills || {}).forEach(function (id) { var u = r.skills[id] && d.skills[id] ? Math.floor(num(d.skills[id].u, 0, 0, 1e6)) : 0; if (u > 0) r.skills[id].u = u; }); }
    else RAID_START_KIT.forEach(function (id) { if (!r.skills[id]) r.skills[id] = { lv: 1, rar: 0, xp: 0, m: 0 }; }); // v9.5: the Book owns the store (no free start kit)
    if (Array.isArray(d.loadout)) r.loadout = d.loadout.filter(function (id, i, a) { return RAID_SK[id] && !RAID_SK[id].ult && r.skills[id] && a.indexOf(id) === i; }).slice(0, 8);
    r.ult = RAID_SK[d.ult] && RAID_SK[d.ult].ult && r.skills[d.ult] ? d.ult : null;
    if (Array.isArray(d.party)) r.party = d.party.filter(function (id, i, a) { return typeof id === "string" && JH_ALLY_BY_ID[id] && a.indexOf(id) === i; }).slice(0, 3);
    if (Array.isArray(d.edicts)) r.edicts = d.edicts.filter(function (id, i, a) { return RAID_EDICT_BY_ID[id] && a.indexOf(id) === i; }).slice(0, 12);
    if (Array.isArray(d.presets)) d.presets.slice(0, 8).forEach(function (p, i) {
      if (!p || typeof p !== "object") return;
      r.presets[i] = { n: typeof p.n === "string" && p.n.trim() ? p.n.slice(0, 24) : "Preset " + romanRank(i + 1), rules: raidCleanRules(p.rules, 64, 3) };
    });
    r.preset = Math.max(0, Math.min(r.presets.length - 1, Math.floor(num(d.preset, 0, 0, 7))));
    if (typeof d.auto === "boolean") r.auto = d.auto;
    r.jade = Math.floor(num(d.jade, 0, 0, 1e9));
    if (d.week && typeof d.week === "object") { r.week.w = Math.floor(num(d.week.w, -1, -1, 1e9)); r.week.paid = d.week.paid === true; if (d.week.got && typeof d.week.got === "object") RAIDS.forEach(function (R) { if (d.week.got[R.id] === true) r.week.got[R.id] = true; }); }
    var s = d.stats && typeof d.stats === "object" ? d.stats : {};
    ["wins", "fights", "perfect", "staggers", "rulesBest", "edictBest", "scrolls", "chests", "forgeBuys"].forEach(function (k) { r.stats[k] = Math.floor(num(s[k], 0, 0, 1e15)); });
    if (s.reacts && typeof s.reacts === "object") Object.keys(RAID_REACT).forEach(function (k) { var id = RAID_REACT[k].id, v = Math.floor(num(s.reacts[id], 0, 0, 1e15)); if (v > 0) r.stats.reacts[id] = v; });
    if (s.kinds && typeof s.kinds === "object") RAIDS.forEach(function (R) { if (s.kinds[R.id] === true) r.stats.kinds[R.id] = true; });
    if (s.bands && typeof s.bands === "object") RAID_BANDS.forEach(function (B) { var v = num(s.bands[B.id], 0, 0, 1e15); if (v > 0) r.stats.bands[B.id] = v; });
    if (d.last && typeof d.last === "object" && findRaid(d.last.id)) r.last = { id: d.last.id, lv: Math.floor(num(d.last.lv, 1, 1, 1e6)), won: d.last.won === true, time: num(d.last.time, 0, 0, RAID.LIMIT),
      progress: num(d.last.progress, 0, 0, 1), reason: typeof d.last.reason === "string" ? d.last.reason.slice(0, 80) : "", merit: num(d.last.merit, 0, 0, NH_CAP), seals: Math.floor(num(d.last.seals, 0, 0, 1e9)),
      mats: {}, skills: [], relic: null, first: d.last.first === true, chest: null, downtime: num(d.last.downtime, 1, 0, 1), skillShare: num(d.last.skillShare, 0, 0, 1), path: typeof d.last.path === "string" ? d.last.path.slice(0, 30) : "" };
    return r;
  }

  // ---- Celestial Relics v2: 3 slots (Crown · Seal · Mirror); affixes scale with the raid level the relic dropped at ------
  var RELIC_SLOTS = [{ id: "crown", n: "Crown", g: "冠" }, { id: "seal", n: "Seal", g: "璽" }, { id: "mirror", n: "Mirror", g: "鏡" }];
  var RELIC2_AFFIXES = [
    { id: "allLog", name: "ATK & HP in every mode", base: 0.01, per: 0.005, log: true, cross: true },
    { id: "qi", name: "qi", base: 0.05, per: 0.01, cross: true }, { id: "stones", name: "spirit stones", base: 0.05, per: 0.01, cross: true },
    { id: "essence", name: "Tribulation essence", base: 0.04, per: 0.008, cross: true }, { id: "meritV2", name: "Heavenly Merit", base: 0.05, per: 0.01, cross: true },
    { id: "srLoot", name: "Secret Realm spoils", base: 0.03, per: 0.005, cross: true },
    { id: "rules", name: "Battle Scroll rule", base: 1, per: 0, flat: true, raid: true }, { id: "cdr", name: "raid cooldown reduction", base: 0.05, per: 0.002, raid: true },
    { id: "stagger", name: "s Stagger", base: 0.5, per: 0.02, flat: true, cap: 5, raid: true }, { id: "freeInt", name: "first interrupt each phase costs 0 HQ", base: 1, per: 0, flag: true, raid: true },
    { id: "hqRegen", name: "HQ per second", base: 1, per: 0.05, flat: true, raid: true }, { id: "react", name: "reaction strength", base: 0.1, per: 0.01, raid: true },
    { id: "ally", name: "ally damage in raids", base: 0.1, per: 0.01, raid: true }
  ];
  function findAffix(id) { var i; for (i = 0; i < RELIC_AFFIXES.length; i++) if (RELIC_AFFIXES[i].id === id) return RELIC_AFFIXES[i]; for (i = 0; i < RELIC2_AFFIXES.length; i++) if (RELIC2_AFFIXES[i].id === id) return RELIC2_AFFIXES[i]; return null; }
  function findRelic(state, id) { var r = state.nh.relics; for (var i = 0; i < r.length; i++) if (r[i].id === id) return r[i]; return null; }
  function relicSlotsOf(n) { if (!Array.isArray(n.relicSlots) || n.relicSlots.length !== 3) n.relicSlots = [n.relicEq || null, null, null]; return n.relicSlots; }
  function relicEquipped(state, id) { return relicSlotsOf(state.nh).indexOf(id) >= 0; }
  function relicBonus(state) {
    var b = { might: 0, press: 0, merit: 0, comp: 0, crit: 0, dp: 0, raid: 0, trib: 0, allLog: 0, qi: 0, stones: 0, essence: 0, srLoot: 0, rules: 0, cdr: 0, stagger: 0, freeInt: 0, hqRegen: 0, react: 0, ally: 0 }, n = state.nh;
    if (!n || !n.relics) return b;
    relicSlotsOf(n).forEach(function (id) {
      var r = id && findRelic(state, id); if (!r) return;
      r.affixes.forEach(function (a) { var k = a.stat === "meritV2" ? "merit" : a.stat; if (b[k] !== undefined) b[k] += finiteOr(a.value, 0); });
    });
    b.press = Math.min(0.3, b.press); b.crit = Math.min(0.15, b.crit); b.stagger = Math.min(5, b.stagger);
    return b;
  }
  function relicName(r) { return r ? RELIC_GRADES[r.grade].name + " " + r.name : ""; }
  function affixText(a) {
    var d = findAffix(a.stat);
    if (!d) return "";
    if (d.flag) return d.name;
    if (d.log) return "+" + (a.value > 2 ? "×10^" + a.value.toFixed(2) : Math.round((Math.pow(10, a.value) - 1) * 100) + "%") + " " + d.name;
    if (d.flat) return "+" + formatNumber(Math.round(a.value * 10) / 10) + (d.id === "stagger" ? "" : " ") + d.name + (d.id === "rules" && a.value > 1 ? "s" : "");
    return "+" + (Math.round(a.value * 1000) / 10) + "% " + d.name;
  }
  function relicAffixRoll(state, d, lvl, grade) {
    if (d.flag || d.id === "rules") return 1;
    var v = (d.base + d.per * Math.max(1, lvl)) * RELIC_GRADES[grade].mult * (0.8 + 0.4 * nhRng(state));
    if (d.cap) v = Math.min(d.cap, v);
    return finiteOr(v, d.base);
  }
  function rollRelic(state, lv, bonus) {
    var n = state.nh; lv = Math.max(1, Math.floor(finiteOr(lv, 1)));
    var r = nhRng(state) - Math.min(0.3, 0.004 * (lv - 1)) - 0.1 * (bonus || 0);
    var grade = r < 0.03 ? 3 : r < 0.15 ? 2 : r < 0.45 ? 1 : 0;
    var pool = RELIC2_AFFIXES.map(function (a) { return a.id; }), count = 2 + Math.min(2, grade), aff = [];
    for (var i = 0; i < count && pool.length; i++) {
      var k = Math.floor(nhRng(state) * pool.length) % pool.length, d = findAffix(pool.splice(k, 1)[0]);
      aff.push({ stat: d.id, value: relicAffixRoll(state, d, lv, grade) });
    }
    var name = RELIC_PREFIX[Math.floor(nhRng(state) * RELIC_PREFIX.length) % RELIC_PREFIX.length] + " " + RELIC_NAMES[Math.floor(nhRng(state) * RELIC_NAMES.length) % RELIC_NAMES.length];
    var relic = { id: n.nextRelic++, name: name, grade: grade, affixes: aff, lvl: lv, v: 2 };
    n.stats.relicsFound++;
    if (n.relics.length >= RAID.RELIC_MAX) { // a full pouch salvages the weakest unequipped relic first
      var worst = null;
      n.relics.forEach(function (x) { if (!relicEquipped(state, x.id) && (!worst || relicScore(x) < relicScore(worst))) worst = x; });
      if (worst) salvageRelic(state, worst.id);
    }
    if (n.relics.length < RAID.RELIC_MAX) n.relics.push(relic);
    var sl = relicSlotsOf(n), free = sl.indexOf(null);
    if (free >= 0 && findRelic(state, relic.id)) { sl[free] = relic.id; n.relicEq = sl[0]; }
    return relic;
  }
  function relicScore(r) { return r.affixes.reduce(function (s, a) { var d = findAffix(a.stat); return s + (d ? (d.flag || d.id === "rules" ? 3 : a.value / (d.base || 1)) : 0); }, 0); }
  function relicSalvageValue(state, r) { return Math.floor(50 * Math.pow(1 + r.grade, 2) * (1 + (r.v === 2 ? finiteOr(r.lvl, 1) / 10 : finiteOr(r.dp, 0) / 100))); }
  function relicSalvageSeals(r) { return Math.floor((2 + (r.v === 2 ? finiteOr(r.lvl, 1) : 1) / 5) * (1 + r.grade)); }
  function salvageRelic(state, id) {
    var n = state.nh, r = findRelic(state, id);
    if (!r || relicEquipped(state, id)) return 0;
    var v = relicSalvageValue(state, r);
    n.relics = n.relics.filter(function (x) { return x.id !== id; });
    n.merit = nhClamp(n.merit + v);
    addMat(state, "courtSeal", relicSalvageSeals(r), false);
    return v;
  }
  /* Wear a relic in a slot (default: the first free slot, else the Crown). equipRelic(state, null, slot) empties it. */
  function equipRelic(state, id, slot) {
    var n = state.nh, sl = relicSlotsOf(n);
    if (id !== null && !findRelic(state, id)) return false;
    if (slot === undefined || slot === null) slot = id === null ? 0 : sl.indexOf(id) >= 0 ? sl.indexOf(id) : sl.indexOf(null) >= 0 ? sl.indexOf(null) : 0;
    slot = Math.max(0, Math.min(2, slot | 0));
    if (id !== null) { var at = sl.indexOf(id); if (at >= 0) sl[at] = null; }
    sl[slot] = id; n.relicEq = sl[0];
    return true;
  }
  function relicReforgeCost(r) { return Math.floor(10 + (r.v === 2 ? finiteOr(r.lvl, 1) : 1) / 2); }
  function reforgeRelic(state, id, idx) {
    var r = findRelic(state, id); if (!r || !r.affixes[idx]) return false;
    var c = relicReforgeCost(r), have = state.alch.pouch.courtSeal | 0; if (have < c) return false;
    state.alch.pouch.courtSeal = have - c;
    var taken = r.affixes.map(function (a) { return a.stat; }), pool = RELIC2_AFFIXES.filter(function (a) { return taken.indexOf(a.id) < 0 || a.id === r.affixes[idx].stat; });
    var d = pool[Math.floor(nhRng(state) * pool.length) % pool.length];
    r.affixes[idx] = { stat: d.id, value: relicAffixRoll(state, d, r.v === 2 ? r.lvl : 1, r.grade) };
    if (r.v !== 2) { r.v = 2; r.lvl = 1; }
    return true;
  }

  /* Tick hook: sub-stepped fights, auto-climb, DP refresh (1 s). */
  function nhTick(state, dt) {
    var n = state.nh;
    if (!n || !n.unlocked) return;
    n.stats.time = finiteOr(n.stats.time, 0) + dt;
    n.dpT = finiteOr(n.dpT, 0) + dt;
    if (n.dpT >= 1) { n.dpT = 0; updateDaoPower(state); if (raidsUnlocked(state)) raidCheckSources(state); }
    if (n.fight && n.fight.done && n.auto && !(n.raid && !n.raid.done)) { n.retryT -= dt; if (n.retryT <= 0) nhAutoNext(state); }
    else if (!n.fight && n.auto && !(n.raid && !n.raid.done)) startAscent(state);
  }
  function nhSubStep(state, step) {
    var n = state.nh;
    if (!n || !n.unlocked) return;
    if (n.raid && !n.raid.done) raidFightStep(state, n.raid, step);
    else if (n.fight && !n.fight.done) nhFightStep(state, n.fight, step);
  }
  /* Offline: repeat clears of the highest floor that is reliably won, at 50% efficiency, within the offline cap. */
  function nhOffline(state, capped) {
    var n = state.nh, out = { clears: 0, merit: 0, floor: 0, mats: {} };
    if (!n || !n.unlocked || !(n.best > 0) || !(capped > 0)) return out;
    updateDaoPower(state);
    for (var F = n.best, tries = 0; F >= 1 && tries < 12; F--, tries++) {
      var s = simulateAscent(state, F);
      if (s.won) {
        out.floor = F;
        out.clears = Math.floor(capped / (s.time + NH_RETRY_DELAY) * NH_OFFLINE_EFF);
        out.merit = Math.floor(Math.min(NH_CAP, out.clears * meritForClear(state, F, false)));
        if (nhFloorInfo(F).lord && out.clears > 0) out.mats.heavenCrystal = Math.min(MAT_CAP, out.clears);
        break;
      }
    }
    return out;
  }
  /* Sanitise a saved nh block (v7). Live fights are transient and never restored. */
  function loadNh(s, d) {
    var n = s.nh;
    function num(v, dflt) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : dflt; }
    n.unlocked = d.unlocked === true; n.unseen = d.unseen === true;
    n.merit = nhClamp(num(d.merit, 0)); n.comp = nhClamp(num(d.comp, 0)); n.dpBest = Math.min(1e12, num(d.dpBest, 0));
    n.best = Math.floor(Math.min(1e9, num(d.best, 0)));
    n.sel = Math.max(1, Math.min(n.best + 1, Math.floor(num(d.sel, n.best + 1))));
    n.view = nhFloorInfo(n.sel).h;
    if (typeof d.auto === "boolean") n.auto = d.auto;
    if (d.nodes && typeof d.nodes === "object") DOMAINS.forEach(function (x) { var v = Math.floor(num(d.nodes[x.id], 0)); if (v > 0) n.nodes[x.id] = Math.min(10, v); });
    if (d.spent && typeof d.spent === "object") DOMAINS.forEach(function (x) { if (n.nodes[x.id]) n.spent[x.id] = Math.min(NH_CAP, num(d.spent[x.id], 0)); });
    n.path = findDomain(d.path) ? d.path : null;
    n.path2 = findDomain(d.path2) && d.path2 !== n.path ? d.path2 : null;
    n.respecs = Math.floor(num(d.respecs, 0));
    raidSanitize(n, d.r2); // v9.4: pre-v2 raid fields (raidLv, raidDay, raidUsed, raidResets, raidAuto, raidBest, raidOverride, the live raid) are dropped
    var seen = {}, maxId = 0;
    if (Array.isArray(d.relics)) n.relics = d.relics.filter(function (r) {
      if (!r || typeof r !== "object" || !(r.id > 0) || r.id % 1 || seen[r.id] || !Array.isArray(r.affixes)) return false;
      seen[r.id] = 1; maxId = Math.max(maxId, r.id); return true;
    }).slice(0, RAID.RELIC_MAX).map(function (r) {
      return { id: r.id, name: typeof r.name === "string" ? r.name.slice(0, 40) : "Celestial Relic", grade: Math.max(0, Math.min(3, r.grade | 0)), dp: Math.floor(Math.min(1e9, num(r.dp, 0))),
        v: r.v === 2 ? 2 : undefined, lvl: r.v === 2 ? Math.max(1, Math.floor(Math.min(1e6, num(r.lvl, 1)))) : undefined,
        affixes: r.affixes.filter(function (a) { return a && findAffix(a.stat) && typeof a.value === "number" && isFinite(a.value) && a.value > 0; }).slice(0, 4)
          .map(function (a) { var dd = findAffix(a.stat); return { stat: a.stat, value: Math.min(dd.cap || 1e6, a.value) }; }) };
    });
    n.nextRelic = Math.max(Math.floor(num(d.nextRelic, 1)), maxId + 1);
    n.relicEq = findRelic(s, d.relicEq) ? d.relicEq : null;
    n.relicSlots = [n.relicEq, null, null];
    if (Array.isArray(d.relicSlots)) d.relicSlots.slice(0, 3).forEach(function (id, i) { if (i > 0 && findRelic(s, id) && n.relicSlots.indexOf(id) < 0) n.relicSlots[i] = id; });
    if (typeof d.seed === "number" && isFinite(d.seed)) n.seed = d.seed | 0;
    var ds = d.stats && typeof d.stats === "object" ? d.stats : {};
    ["clears", "lordClears", "raidClears", "relicsFound", "meritEarned", "time"].forEach(function (k) { n.stats[k] = Math.min(NH_CAP, num(ds[k], 0)); });
    n.stats.dualUsed = ds.dualUsed === true;
    if (ds.raidKinds && typeof ds.raidKinds === "object") RAIDS.forEach(function (r) { if (ds.raidKinds[r.id] === true) n.stats.raidKinds[r.id] = true; });
    if (ds.firsts && typeof ds.firsts === "object") Object.keys(ds.firsts).forEach(function (k) { if (/^(h\d{1,4}|cap|raid)$/.test(k) && num(ds.firsts[k], -1) >= 0) n.stats.firsts[k] = ds.firsts[k]; });
    n.stats.lordClears = Math.max(n.stats.lordClears, Math.floor(n.best / NH_FLOORS));
  }

  /* Dev helper (tests / ?dev=1): build a stage-10001 state quickly (never used by the normal game flow). */
  function devNhState(state, stage) {
    stage = Math.max(NH_UNLOCK_CLEARED + 1, Math.floor(finiteOr(stage, NH_UNLOCK_CLEARED + 1)));
    state.combat.maxStage = stage; state.combat.stage = stage;
    SLOTS.forEach(function (sl) { state.equipped[sl] = repairItem({ slot: sl, rarityIdx: 4, level: stage - 1, name: "Heaven-Tested " + sl }, sl); });
    resetFight(state);
    checkNhUnlock(state);
    return state;
  }

  // ========================================================== secret realms (v8)
  /* Long-form dungeon runs in the Cultivate tab, unlocked on reaching Nascent Soul (realm 4). A run is a seeded,
     branching node map (combat / elite / trap / event / treasure / shrine rows, then a boss). HP, miasma and the
     realm's lingering hazard (venom, blood debt) persist from room to room; the player picks the route, answers
     events, spends talismans and decides when to retreat. Fights are normalised like the Nine Heavens: the player
     has 1000 HP, and main-game power enters only as the log-space difference between your uncapped ATK·HP and the
     tier's stage-equivalent (so a stage-10,000 save and a stage-400 save both get a fair, finite fight).
     Everything in state.sr survives breakthrough; runs (including a fight in progress) pause while you are away. */
  var SR_UNLOCK_REALM = 4;
  var SR_KEY_MAX = 5, SR_KEY_BANK = 20, SR_KEY_SEC = 2400, SR_KEY_START = 3;
  var SR_ROWS = 12; // room rows before the boss row
  var SR_TIER_STAGES = 10; // stage-equivalents per difficulty tier (v9; v8 used 2 — saves are renumbered on load)
  var SR_STAGE_LOG = Math.log10(1.17) + Math.log10(1.155); // foe HP × ATK growth per stage-equivalent
  var SR_REL_K = 0.1, SR_REL_CLAMP = 30, SR_ATTUNE = 3, SR_FX_REL = 1 / (2 * 0.1); // damage ×10^(K·rel); the recommended tier is the highest with rel ≥ 3 (Comfortable)
  var SR_ROW_REL = -0.05, SR_ELITE_REL = -0.6, SR_BOSS_REL = -1;
  var SR_P_HP = 1000, SR_P_DMG = 80, SR_P_INT = 1, SR_E_DMG = 9.5, SR_E_INT = 1.5, SR_E_HP = 2000;
  var SR_ELITE_HP = 2.2, SR_BOSS_HP = 4, SR_ELITE_DMG = 1.3, SR_BOSS_DMG = 1.3;
  var SR_ENRAGE = 90, SR_BOSS_ENRAGE = 180, SR_FIGHT_MAX = 360;
  var SR_SHARE = { clear: 1, retreat: 0.6, defeat: 0.3 };
  var SR_TAL_MAX = 3, SR_MASTERY_CAP = 25, SR_INSIGHT_MAX = 10, SR_LOG_MAX = 10;
  var SR_QI_PILL_CAP = 3, SR_QI_PILL_K = 300, SR_ENH_CAP = 2, SR_ENH_K = 200, SR_QI_PILL_SEC = 600;
  var SR_ART = { e: "assets/enemies/", t: "assets/tribulation/", s: "assets/secret/" }; // s: dedicated Realm Lord portraits (own colour, no banner)
  function SF(n, a) { return { n: n, a: a }; }
  var SR_REALMS = [
    { id: "misty", name: "Misty Herb Valley", glyph: "霧", realm: 4, anchor: 440, relOff: 0, reward: 1, mat: "mistcap", miasma: 7,
      hazard: "Poison fog — venom stacks build every few seconds of battle and stay with you between rooms (each stack burns 0.2% HP per second). Purging Breath or a shrine clears it.",
      foes: [SF("Fog-Wreathed Serpent", "e:venom-serpent"), SF("Mist Wolf", "e:wild-wolf"), SF("Moss-Backed Boar", "e:iron-hide-boar")],
      elite: SF("Venom-Crowned Python", "e:ancient-python-king"), eliteText: "bites for +2 venom every 6 s",
      boss: { n: "Thousand-Year Lingzhi Matriarch", a: "s:lingzhi-matriarch", glyph: "芝",
        phases: ["Rooted — spores drift, venom builds.", "Below 60%: regenerates 1.5% HP per second while you carry 4+ venom.", "Below 25%: spore bursts every 10 s (+3 venom, +1 under Guard)."] },
      sig: { id: "purge", name: "Purging Breath", glyph: "淨", cd: 14, text: "Clears all venom and heals 2% HP per stack cleared." } },
    { id: "sword", name: "Sunken Sword Tomb", glyph: "劍", realm: 5, anchor: 900, relOff: -1, reward: 1.25, mat: "tombShard", miasma: 5,
      hazard: "Sword intent — every 9 s the foe takes a 3 s stance; each blow you land in it reflects 2.5% of your HP. Guard blocks the reflection; Returning Sword turns it back.",
      foes: [SF("Tomb Guardian Corpse", "e:corpse-puppet"), SF("Rusted Sword Ghost", "e:ghost-general"), SF("Grave-Robber Disciple", "e:rogue-disciple")],
      elite: SF("Sword-Slave Emperor", "e:jiangshi-emperor"), eliteText: "takes its stance every 7 s",
      boss: { n: "Tomb-Warden Sword Wraith", a: "s:sword-wraith", glyph: "劍",
        phases: ["Sheathed fury — stance 3 s of every 9.", "Below 66%: sword volley every 7 s (12% HP, −75% under Guard).", "Below 33%: the stance lasts 5 s of every 9."] },
      sig: { id: "ret", name: "Returning Sword", glyph: "返", cd: 9, dur: 3, text: "3 s: stance reflection is turned back — the foe takes 150% of each blow instead of you." } },
    { id: "blood", name: "Blood Lotus Cavern", glyph: "血", realm: 6, anchor: 1700, relOff: -2, tune: 0.3, reward: 1.5, mat: "lotusSeed", miasma: 5,
      hazard: "Blood debt — every 10 s of battle adds a stack (+6% damage taken each) that follows you room to room. Foes channel a Blood Bloom (heal 20%); Heaven-Splitting Strike interrupts it.",
      foes: [SF("Blood Bat Swarm", "e:blood-bat-swarm"), SF("Lotus Cult Zealot", "e:rogue-disciple"), SF("Blood-Drinking Corpse", "e:corpse-puppet")],
      elite: SF("Crimson Lotus Enforcer", "e:demonic-cultivator"), eliteText: "its Blood Bloom heals 25%",
      boss: { n: "Blood Lotus Ancestor", a: "s:blood-lotus-ancestor", glyph: "蓮",
        phases: ["The lotus opens — Blood Bloom channels.", "Below 65%: drains 8% of your HP every 8 s (Blood Pact reverses it).", "Below 30%: blood debt counts double."] },
      sig: { id: "pact", name: "Blood Pact", glyph: "契", cd: 15, dur: 6, text: "6 s: +120% damage and drains are reversed — at the price of +1 blood debt." } },
    { id: "star", name: "Starfall Ruins", glyph: "星", realm: 7, anchor: 2600, relOff: -3, tune: -1.2, reward: 1.8, mat: "starIronFrag", miasma: 5,
      hazard: "Star alignment — a 3 s window every 10 s: your blows deal ×2, but foes strike ×1.75 too. Outside the windows starlight armours every foe (−25% damage). Time Starfall Strike for the window.",
      foes: [SF("Star-Scarred Thunder Beast", "e:tribulation-thunder-beast"), SF("Ruin-Haunting Immortal", "e:fallen-immortal"), SF("Astral Fox Spirit", "e:nine-tailed-fox")],
      elite: SF("Fallen Star General", "e:ghost-general"), eliteText: "windows last only 2 s",
      boss: { n: "Fallen Star Sovereign", a: "s:star-sovereign", glyph: "辰",
        phases: ["Constellations turn.", "Below 70%: star shield — only 10% damage lands outside alignment windows.", "Below 30%: a meteor every 12 s (20% HP) unless Guard is up."] },
      sig: { id: "starfall", name: "Starfall Strike", glyph: "隕", cd: 10, text: "A blow ×3 inside an alignment window (on top of the window's ×2; ×1.5 outside)." } },
    { id: "void", name: "Void Palace", glyph: "虛", realm: 8, anchor: 3500, relOff: -4, reward: 2.2, mat: "voidPearl", miasma: 5,
      hazard: "Void phasing — foes slip out of the world 4 s of every 11: your blows miss and their strikes hit 30% harder. Void Sight lets you strike the unseen.",
      foes: [SF("Void Wraith", "e:heart-demon"), SF("Mirror Phantom", "e:nine-tailed-fox"), SF("Hollow Immortal", "e:fallen-immortal")],
      elite: SF("Void Palace Warden", "e:jiangshi-emperor"), eliteText: "phases 5 s of every 11",
      boss: { n: "Void Palace Empress", a: "s:void-empress", glyph: "虛",
        phases: ["The palace breathes.", "Below 65%: phases last 6 s.", "Below 30%: collapse — drains 1.5% HP per second while phased (halved by Guard)."] },
      sig: { id: "sight", name: "Void Sight", glyph: "眼", cd: 12, dur: 5, text: "5 s: strike phased foes, who take +50% damage." } }
  ];
  var SR_BY_ID = {};
  SR_REALMS.forEach(function (R, i) {
    R.index = i; SR_BY_ID[R.id] = R;
    [R.elite, R.boss].concat(R.foes).forEach(function (f) { var p = f.a.split(":"); f.src = SR_ART[p[0]] + p[1] + ".jpg"; f.own = p[0] === "s"; });
  });
  var SR_SKILLS = [
    { id: "guard", name: "Iron Guard", glyph: "護", cd: 10, dur: 3, text: "3 s: incoming damage −60%, blocks stance reflection and meteors, volleys −75%." },
    { id: "strike", name: "Heaven-Splitting Strike", glyph: "斬", cd: 12, text: "A blow ×4 that interrupts channels (Blood Bloom)." }
  ];
  var SR_NODE_TYPES = {
    combat: { name: "Battle", glyph: "戰" }, elite: { name: "Elite", glyph: "將" }, trap: { name: "Trap", glyph: "陷" },
    event: { name: "Encounter", glyph: "緣" }, treasure: { name: "Treasure", glyph: "寶" }, shrine: { name: "Shrine", glyph: "祠" }, boss: { name: "Realm Lord", glyph: "王" }
  };
  var SR_TALISMANS = [
    { id: "heal", name: "Rejuvenation Talisman", glyph: "癒", text: "Heal 30% HP (halved at miasma 50+)." },
    { id: "cleanse", name: "Purifying Talisman", glyph: "淨", text: "Miasma −25 and halves venom / blood debt." },
    { id: "thunder", name: "Five-Thunder Talisman", glyph: "雷", text: "In battle: strike for 15% of the foe's HP (8% vs the realm lord)." },
    { id: "ward", name: "Warding Talisman", glyph: "符", text: "Passes a trap unharmed, or in battle: 4 s of Guard." }
  ];
  var SR_BOONS = [
    { id: "jade", name: "Jade Heart", glyph: "心", text: "Max HP +20%." },
    { id: "fang", name: "Wolf-Fang Pendant", glyph: "牙", text: "Damage +20%." },
    { id: "censer", name: "Miasma-Warding Censer", glyph: "爐", text: "Miasma gains −40%." },
    { id: "lamp", name: "Pilgrim's Lamp", glyph: "燈", text: "Shrines heal / cleanse 50% more." },
    { id: "boots", name: "Swift-Cloud Boots", glyph: "靴", text: "Attack 15% faster." },
    { id: "oath", name: "Blood Oath", glyph: "誓", text: "Damage +35%, max HP −15%." },
    { id: "coin", name: "Lucky Coin", glyph: "錢", text: "Spoils +25%." },
    { id: "gall", name: "Serpent Gall", glyph: "膽", text: "Realm hazards (venom, reflection, debt, volleys, meteors, drains) −30%." },
    { id: "bark", name: "Iron-Bark Bracer", glyph: "樹", text: "Incoming damage −15%." },
    { id: "leech", name: "Leech Jade", glyph: "蛭", text: "Heal 6% HP after every victory." },
    { id: "bell", name: "Echo Bell", glyph: "鐘", text: "Skill cooldowns −25%." }
  ];
  var SR_EVENTS = [
    { id: "wanderer", name: "Wounded Wanderer", glyph: "客", text: "A cultivator lies against a stone, clutching a talisman pouch.", opts: [
      { label: "Tend his wounds", text: "−8% HP, gain a talisman.", def: true },
      { label: "Take his pouch", text: "+3 spoils, +12 miasma (bad karma)." },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "spring", name: "Spirit Spring", glyph: "泉", text: "Clear water bubbles up through the rot, faintly luminous.", opts: [
      { label: "Drink deeply", text: "Heal 25% HP, +8 miasma.", def: true },
      { label: "Bottle it", text: "Gain a Rejuvenation Talisman." },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "stele", name: "Sealed Stele", glyph: "碑", text: "A stele wrapped in rotting seal-paper. Something pushes against the seals.", opts: [
      { label: "Break the seal", text: "50%: a boon. 50%: −15% HP and +10 miasma." },
      { label: "Study the carvings", text: "+1 spoil, +4 mastery.", def: true },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "peddler", name: "Ghost Peddler", glyph: "販", text: "A lantern-faced peddler bows too low. \"Everything has a price, young master.\"", opts: [
      { label: "Buy a boon (3 spoils)", text: "Spend 3 spoils for a random boon." },
      { label: "Sell blood", text: "−12% HP for a random talisman.", def: true },
      { label: "Decline", text: "Nothing happens." }] },
    { id: "eddy", name: "Qi Eddy", glyph: "渦", text: "Wild qi spirals in the air, dense enough to drink.", opts: [
      { label: "Channel it", text: "Next battle: +50% damage. +10 miasma." },
      { label: "Disperse it", text: "Miasma −15.", def: true },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "herbs", realm: "misty", name: "Herb Patch", glyph: "草", text: "Mistcap lingzhi glisten in a ring of fog.", opts: [
      { label: "Harvest", text: "+3 Mistcap Lingzhi, +2 venom.", def: true },
      { label: "Eat one raw", text: "50%: heal 20%. 50%: +4 venom." },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "buried", realm: "sword", name: "Buried Sword", glyph: "劍", text: "A sword juts from a grave mound, humming with old intent.", opts: [
      { label: "Draw it", text: "−15% HP, gain Wolf-Fang or Blood Oath." },
      { label: "Pay respects", text: "Miasma −10, +4 mastery.", def: true },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "pool", realm: "blood", name: "Lotus Pool", glyph: "池", text: "A pool of warm red water; lotus seeds float on it like eyes.", opts: [
      { label: "Drink the blood-water", text: "Heal 40% HP, +2 blood debt." },
      { label: "Offer your blood", text: "−10% HP, blood debt −3, +2 Lotus Seeds.", def: true },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "chart", realm: "star", name: "Star Chart", glyph: "圖", text: "A ceiling of carved constellations still turns, slowly.", opts: [
      { label: "Read the heavens", text: "Alignment windows +1.5 s for the rest of the run.", def: true },
      { label: "Pry out the star-iron", text: "+2 spoils, +2 Fallen Star Iron." },
      { label: "Walk on", text: "Nothing happens." }] },
    { id: "mirror", realm: "void", name: "Mirror Door", glyph: "鏡", text: "A door of black glass shows you, smiling, from the other side.", opts: [
      { label: "Step through", text: "50%: +4 spoils and a boon. 50%: your reflection attacks (elite battle)." },
      { label: "Shatter it", text: "+1 Void Pearl, +6 miasma.", def: true },
      { label: "Walk on", text: "Nothing happens." }] }
  ];
  var SR_EVENT_BY_ID = {};
  SR_EVENTS.forEach(function (e) { SR_EVENT_BY_ID[e.id] = e; });
  /* Realm-exclusive equipment sets (item.set = realm id). 2 / 3 pieces equipped: stat % bonuses (all combat, both
     the main game and the realms) plus a realm effect at 3 pieces. */
  var SR_SETS = {
    misty: { name: "Verdant Mist Regalia", pieces: { weapon: "Mistcap Staff", armor: "Mist-Veil Robe", talisman: "Lingzhi Spore Charm" },
      two: { hp: 0.20 }, three: { qi: 0.15 }, fx: "venom builds half as fast" },
    sword: { name: "Tomb-Warden's Arms", pieces: { weapon: "Tomb-Warden's Blade", armor: "Sealed Sword Cuirass", talisman: "Nine-Sword Seal" },
      two: { atk: 0.20 }, three: { hp: 0.10 }, fx: "stance reflection halved" },
    blood: { name: "Blood Lotus Vestments", pieces: { weapon: "Crimson Lotus Whip", armor: "Blood Lotus Mantle", talisman: "Lotus Seed Rosary" },
      two: { atk: 0.15, hp: 0.15 }, three: { def: 0.15 }, fx: "blood debt counts half" },
    star: { name: "Fallen Star Panoply", pieces: { weapon: "Meteor-Iron Glaive", armor: "Starfall Scale Armour", talisman: "Seven-Star Astrolabe" },
      two: { atk: 0.10, def: 0.10, hp: 0.10 }, three: { atk: 0.25 }, fx: "alignment windows +1.5 s" },
    void: { name: "Void Empress Raiment", pieces: { weapon: "Hollow-Moon Blade", armor: "Void-Silk Gown", talisman: "Empty Mirror Pendant" },
      two: { def: 0.15, hp: 0.15 }, three: { atk: 0.30, def: 0.30, hp: 0.30 }, fx: "phased foes still take 50% damage" }
  };
  var SR_ITEM_NAMES = { weapon: ["Hidden-World Sword", "Mist-Forged Saber", "Relic Spear"], armor: ["Hidden-World Robe", "Relic Mail", "Cloud-Silk Vest"], talisman: ["Hidden-World Jade", "Relic Seal", "Spirit Bell"] };
  /* Alchemy recipes fed by realm spoils (repeatable; the pill's effect is applied when the furnace finishes). */
  var SR_PILLS = [
    { id: "srQi", name: "Qi-Gathering Pill", glyph: "聚", mats: { mistcap: 5 }, stoneMult: 15, dur: 20, give: { qiPills: 1 }, desc: "Refines into 1 Secret Realm qi pill (instant qi + permanent qi rate)." },
    { id: "srMarrow", name: "Marrow-Washing Pill", glyph: "洗", mats: { tombShard: 4, mistcap: 2 }, stoneMult: 25, dur: 30, give: { enhPills: 1 }, desc: "Refines into 1 enhancement pill (permanent ATK / DEF / HP)." },
    { id: "srIncense", name: "Enlightenment Incense", glyph: "香", mats: { lotusSeed: 3, tombShard: 2 }, stoneMult: 30, dur: 30, give: { scrolls: 1 }, desc: "Burns into 1 Insight Scroll for the Scroll Pavilion." },
    { id: "srStar", name: "Star-Gathering Pill", glyph: "辰", mats: { starIronFrag: 3, mistcap: 3 }, stoneMult: 40, dur: 40, give: { qiPills: 3 }, desc: "Refines into 3 qi pills." },
    { id: "srVoid", name: "Void-Marrow Pill", glyph: "淬", mats: { voidPearl: 3, tombShard: 3 }, stoneMult: 60, dur: 50, give: { enhPills: 3 }, desc: "Refines into 3 enhancement pills." },
    // v9 cross-mode recipes: Secret Realm herbs & ores feed breakthroughs, tribulation-grade materials and physiques
    { id: "srDew", name: "Mist-to-Dew Transmutation", glyph: "化", mats: { mistcap: 6 }, stoneMult: 20, dur: 20, give: { mats: { moonDew: 10, voidStone: 10 } }, desc: "Transmutes Mistcaps into 10 Immortal Moon Dew + 10 Void Stones (late breakthrough pills)." },
    { id: "srChaos", name: "Star-Iron Chaos Forging", glyph: "沌", mats: { starIronFrag: 4 }, stoneMult: 50, dur: 40, give: { mats: { chaosStone: 1 } }, desc: "Forges star-iron into 1 Primordial Chaos Stone." },
    { id: "srDao", name: "Void-Pearl Dao Resonance", glyph: "道", mats: { voidPearl: 2 }, stoneMult: 60, dur: 40, give: { mats: { daoFragment: 3 } }, desc: "Resonates void pearls into 3 Dao Fragments." },
    { id: "srBody", name: "Lotus Body-Tempering Draught", glyph: "體", mats: { lotusSeed: 4, mistcap: 2 }, stoneMult: 40, dur: 30, give: { physXp: 40 }, needPhys: true, desc: "+40 XP to your active physique (needs Immortal Ascension and a chosen physique)." }
  ];
  /* Insight (Scroll Pavilion): levels on each technique / art, bought with Insight Scrolls (level L+1 costs L+1).
     Linear upgrades gain +10% of their per-level value per insight level; Dao Heart +1% of its rate, Killing Intent
     +0.25% of its rate (both compound, so they stay small). Level 0 is exactly the old value. */
  function insightStep(def) { return def.kind === "mult" ? 0.01 : def.kind === "power" ? 0.0025 : 0.10; }
  function insightLevel(state, id) { var s = state.sr; return s && s.insight ? Math.max(0, Math.min(SR_INSIGHT_MAX, s.insight[id] | 0)) : 0; }
  function upgradeValue(state, def) { var L = insightLevel(state, def.id); return L ? def.value * (1 + insightStep(def) * L) : def.value; }
  function insightCost(state, id) { return insightLevel(state, id) + 1; }
  function insightTotal(state) { var n = 0; QI_UPGRADES.concat(STONE_UPGRADES).forEach(function (u) { n += insightLevel(state, u.id); }); return n; }
  function buyInsight(state, id) {
    var s = state.sr, def = findDef(QI_UPGRADES, id) || findDef(STONE_UPGRADES, id);
    if (!s || !(s.unlocked || nhUnlocked(state)) || !def) return false; // v9: Nine Heavens first clears pay scrolls too
    var L = insightLevel(state, id);
    if (L >= SR_INSIGHT_MAX || s.scrolls < L + 1) return false;
    s.scrolls -= L + 1; s.insight[id] = L + 1;
    addLog(state, "Insight — " + def.name + " reaches 悟 " + romanRank(L + 1) + ".", "sr");
    return true;
  }
  function createSrState() {
    return { unlocked: false, unseen: false, keys: 0, keyT: 0, seed: 20260926, run: null, claim: null, last: null,
      mastery: {}, best: {}, sel: {}, view: null, scrolls: 0, insight: {}, qiPills: 0, enhPills: 0, qiPot: 0, enhPot: 0,
      auto: { guard: true, strike: true, sig: true },
      stats: { runs: 0, clears: 0, retreats: 0, defeats: 0, elites: 0, bosses: 0, deep: 0, noRest: 0, kinds: {}, pills: 0, time: 0, setMax: 0 } };
  }
  function srUnlocked(state) { return !!(state.sr && state.sr.unlocked); }
  function findSrRealm(id) { return SR_BY_ID[id] || null; }
  function srRealmOpen(state, R) { return state.realm >= R.realm; }
  function srEvent(state, ev) { var s = state.sr; if (!s.events) s.events = []; s.events.push(ev); if (s.events.length > 20) s.events.shift(); }
  function takeSrEvents(state) { var s = state.sr, e = (s && s.events) || []; if (s) s.events = []; return e; }
  function markSrSeen(state) { if (state.sr) state.sr.unseen = false; }
  /* Sticky unlock on reaching Nascent Soul. Returns true exactly once (toast + Chronicle). */
  function checkSrUnlock(state) {
    var s = state.sr;
    if (!s || s.unlocked || state.realm < SR_UNLOCK_REALM) return false;
    s.unlocked = true; s.unseen = true; s.keys = Math.max(s.keys, SR_KEY_START); s.keyT = 0;
    addLog(state, "Your Nascent Soul perceives hidden worlds folded into the mountains — the Secret Realms open. You hold " + s.keys + " realm keys.", "sr");
    return true;
  }
  // ---- keys
  function srKeyMax(state) { return SR_KEY_MAX + Math.floor(getAchievementBonuses(state).keyMax || 0); }
  function srKeySec(state) { return SR_KEY_SEC / (1 + (getAchievementBonuses(state).keyRegen || 0)); }
  /* Regenerate keys over dt seconds up to the cap (bonus keys banked above the cap are kept; regeneration waits). */
  function srKeyRegen(state, dt) {
    var s = state.sr;
    if (!s || !s.unlocked || !(dt > 0)) return 0;
    var max = srKeyMax(state), sec = srKeySec(state), got = 0;
    if (s.keys >= max) { s.keyT = 0; return 0; }
    s.keyT = finiteOr(s.keyT, 0) + dt;
    if (s.keyT >= sec) { got = Math.min(max - s.keys, Math.floor(s.keyT / sec)); s.keys += got; s.keyT -= got * sec; }
    if (s.keys >= max) s.keyT = 0;
    return got;
  }
  function srGrantKeys(state, n, why) {
    var s = state.sr;
    if (!s || !s.unlocked || !(n > 0)) return 0;
    var got = Math.max(0, Math.min(n, SR_KEY_BANK - s.keys));
    if (got > 0) { s.keys += got; addLog(state, "+" + got + " realm key" + (got > 1 ? "s" : "") + " — " + why + ".", "sr"); }
    return got;
  }
  // ---- power & tiers (log space; never overflows)
  /* v9 realm suppression. Each tier's foes sit at a lore ceiling C (the peak of the tier's cultivation realm, in the
     same log10(ATK·HP) units as the power profile; harder tiers raise it by 10 stage-equivalents each, and every
     SR_TIERS_PER_REALM tiers the ceiling climbs one major realm). Raw power above C is compressed:
       Supp(P) = C + pass·(P − C) + (1 − pass)·ln(1 + (P − C))
     where pass depends on how many major realms you stand ABOVE the ceiling realm (SR_GAP_PASS: 0 at the same realm or
     below, 2% one realm above … 100% five or more above — a Dao Immortal walks through a Nascent Soul realm).
     Foundation passes at full strength: rel = Supp(P) − C + F. Damage dealt / taken scale by 10^(0.1·rel) as before. */
  var SR_TIERS_PER_REALM = 40, SR_GAP_PASS = [0, 0.02, 0.12, 0.35, 0.65, 1];
  function srPowerLog(state, prof) { var p = prof || getPowerProfile(state); return Math.max(0, Math.min(1e6, p.raw.atk + p.raw.hp)); } // raw, suppressible
  function srFoundLog(state, prof) { var p = prof || getPowerProfile(state); return Math.max(-1e3, Math.min(1e6, p.found.atk + p.found.hp)); }
  function srTierStage(R, tier) { return R.anchor + SR_TIER_STAGES * (Math.max(1, tier) - 1); }
  function srFoeLog(R, tier) { return 2 + (srTierStage(R, tier) - 1) * SR_STAGE_LOG - 0.176 - R.relOff; }
  function srCeilRealm(R, tier) { return Math.min(REALMS.length - 1, R.realm + Math.floor((Math.max(1, tier) - 1) / SR_TIERS_PER_REALM)); }
  function srGapPass(gap) { return gap <= 0 ? 0 : SR_GAP_PASS[Math.min(SR_GAP_PASS.length - 1, gap)]; }
  function srSuppress(x, C, pass) { if (!(x > C)) return x; var e = x - C; return C + pass * e + (1 - pass) * Math.log(1 + e); }
  /* Everything the suppression readout needs: raw P, foundation F, ceiling C and its realm, realm gap, pass share,
     suppressed power, what the realm withholds, and the resulting rel. */
  function srSuppression(state, R, tier, prof) {
    prof = prof || getPowerProfile(state);
    var P = srPowerLog(state, prof), F = srFoundLog(state, prof), C = srFoeLog(R, tier), cr = srCeilRealm(R, tier), gap = state.realm - cr, pass = srGapPass(gap);
    var fxt = srFxTotals(state.equipped), eff = srSuppress(P, C, pass), by = fxt.bypass; // v9.1 Void: a share of the withheld power slips through
    if (by > 0 && P > eff) eff += by * (P - eff);
    // v9.2: the realm treasure mechanics run inside the fight, where they act on damage directly (not through the
    // 10^(K·rel) damage scale), so the fight rel leaves their stat worth out of F and the judged rel counts them at
    // their true in-fight value: ATK ×a and HP ×h change dealt / taken like a rel of (log a + log h) / (2K).
    var mech = srFxMechLogs(fxt), ml = Math.max(0, mech.atk + mech.hp), fightRel = eff - C + F - ml, mechRel = ml * SR_FX_REL;
    return { raw: P, found: F, ceil: C, ceilRealm: cr, gap: gap, pass: pass, bypass: by, eff: eff, withheld: Math.max(0, P - eff),
      fightRel: fightRel, mechLog: ml, mechRel: mechRel, rel: fightRel + mechRel };
  }
  function srRel(state, R, tier, prof) { return srSuppression(state, R, tier, typeof prof === "object" ? prof : undefined).rel; }
  function srMul(rel) { rel = Math.max(-SR_REL_CLAMP, Math.min(SR_REL_CLAMP, finiteOr(rel, 0))); return Math.pow(10, SR_REL_K * rel); }
  /* Highest tier with rel >= SR_ATTUNE (0 if even Tier 1 is harder): the recommended tier. rel falls monotonically with
     the tier, so a doubling + bisection search finds it. It only suggests a tier: rewards depend on the tier itself. */
  function srRecommended(state, R, prof) {
    prof = typeof prof === "object" ? prof : getPowerProfile(state);
    var ok = function (t) { return srRel(state, R, t, prof) >= SR_ATTUNE; };
    if (!ok(1)) return 0;
    var lo = 1, hi = 2;
    while (hi < 1e7 && ok(hi)) { lo = hi; hi = Math.min(1e7, hi * 2); }
    if (ok(hi)) return hi;
    while (hi - lo > 1) { var m = Math.floor((lo + hi) / 2); if (ok(m)) lo = m; else hi = m; }
    return lo;
  }
  function srAttuned(state, R, prof) { return srRecommended(state, R, prof); } // v8 name, kept for callers
  function srBest(state, id) { return Math.max(0, Math.min(1e7, Math.floor(finiteOr(state.sr.best[id], 0)))); }
  function srTierMax(state, R, prof) { return Math.max(1, srBest(state, R.id) + 1, srRecommended(state, R, prof)); }
  function srSelTier(state, R, prof) {
    var v = Math.floor(finiteOr(state.sr.sel[R.id], 0)), max = srTierMax(state, R, prof);
    return v >= 1 && v <= max ? v : Math.max(1, Math.min(max, srRecommended(state, R, prof)));
  }
  function selectSrTier(state, id, tier) {
    var R = findSrRealm(id);
    if (!R) return false;
    state.sr.sel[id] = Math.max(1, Math.min(srTierMax(state, R), Math.floor(finiteOr(tier, 1))));
    return true;
  }
  /* Loot quality step of a tier (0–20), by its stage-equivalent: rarity shift, gear level bonus, mastery XP. */
  function srLootStep(R, tier) { return Math.min(20, Math.floor(Math.max(0, srTierStage(R, tier) - SR_REALMS[0].anchor) / 250)); }
  function srDanger(state, R, tier) { return srLootStep(R, tier); } // v8 name (the old "danger above attuned" is gone)
  var SR_VERDICTS = [[6, "Trivial", "easy"], [3, "Comfortable", "easy"], [1, "Fair", "fair"], [-1, "Even", "even"], [-3, "Dangerous", "hard"], [-6, "Perilous", "hard"], [-Infinity, "Hopeless", "dire"]];
  function srVerdict(rel) { for (var i = 0; i < SR_VERDICTS.length; i++) if (rel >= SR_VERDICTS[i][0]) return { name: SR_VERDICTS[i][1], cls: SR_VERDICTS[i][2] }; return { name: "Hopeless", cls: "dire" }; }
  function srRealmInfo(state, id) {
    var R = findSrRealm(id), prof = getPowerProfile(state), tier = srSelTier(state, R, prof), S = srSuppression(state, R, tier, prof), rec = srRecommended(state, R, prof);
    return { realm: R, open: srRealmOpen(state, R), tier: tier, tierMax: Math.max(1, srBest(state, R.id) + 1, rec), best: srBest(state, R.id), attuned: rec, recommended: rec,
      rel: S.rel, verdict: srVerdict(S.rel), danger: srLootStep(R, tier), lootStep: srLootStep(R, tier), mastery: srMasteryRank(state, R.id), masteryXp: finiteOr(state.sr.mastery[R.id], 0),
      rewardMult: srRewardMult(state, R, tier, S.rel), tierReward: srTierReward(tier), challenge: srChallenge(S.rel), potency: srPotency(tier), supp: S };
  }
  // ---- mastery (v9: a universal foundation bonus — +0.2% ATK & HP everywhere per rank — instead of realm-only damage/spoils)
  function srMasteryRank(state, id) { var xp = Math.max(0, finiteOr(state.sr.mastery[id], 0)); return Math.min(SR_MASTERY_CAP, Math.floor(Math.sqrt(xp / 20))); }
  function srMasteryTotal(state) { var n = 0; if (state.sr) SR_REALMS.forEach(function (R) { n += srMasteryRank(state, R.id); }); return n; }
  function srMasteryNext(rank) { return rank >= SR_MASTERY_CAP ? null : 20 * (rank + 1) * (rank + 1); }
  function srAddMastery(state, id, xp) {
    var s = state.sr, before = srMasteryRank(state, id);
    s.mastery[id] = Math.min(1e9, Math.max(0, finiteOr(s.mastery[id], 0)) + xp);
    var after = srMasteryRank(state, id);
    if (after > before) { addLog(state, findSrRealm(id).name + " mastery rank " + after + " — +" + (Math.round(MASTERY_FOUND * srMasteryTotal(state) * 1000) / 10) + "% ATK & HP in every mode (all realms' ranks).", "sr"); srEvent(state, { kind: "mastery", realm: id, rank: after }); }
  }
  /* Spoils multiplier (v9.1 rework): realm base × tier depth × challenge ÷ SR_REWARD_NORM × achievement bonuses.
     - tier depth srTierReward = 1 + (tier − 1)/100: linear in the tier, so Tier 561 pays 1.9× Tier 251 per run.
     - challenge srChallenge(rel at entry): ×1 when the realm is trivial for you (rel ≥ 10) rising geometrically to ×25 at the
       recommended tier (rel ≤ 4.5; the recommended tier has rel 3…~4.5). rel is judged once, as you enter (run.rb), so a run cannot be re-judged mid-way; the
       tier you may enter is capped at max(best + 1, recommended), so a low rel always means a genuinely hard fight.
     - pills also carry a potency (srPotency = 1 + tier/250) that multiplies their permanent effect (qiPot / enhPot). */
  var SR_REWARD_NORM = 2.5, SR_CHAL_MAX = 25, SR_CHAL_EASY = 10, SR_CHAL_HARD = 4.5, SR_POT_DIV = 250, SR_POT_K = 0.0005;
  function srTierReward(tier) { return 1 + (Math.max(1, Math.min(1e7, finiteOr(tier, 1))) - 1) / 100; }
  function srChallenge(rel) {
    var x = (SR_CHAL_EASY - finiteOr(rel, SR_CHAL_EASY)) / (SR_CHAL_EASY - SR_CHAL_HARD);
    return Math.pow(SR_CHAL_MAX, Math.max(0, Math.min(1, x)));
  }
  function srPotency(tier) { return 1 + Math.max(1, Math.min(1e7, finiteOr(tier, 1))) / SR_POT_DIV; }
  function srRewardMult(state, R, tier, rel) {
    return R.reward * srTierReward(tier) * srChallenge(rel) / SR_REWARD_NORM * (1 + (getAchievementBonuses(state).srLoot || 0)) * raidMult(state, "srLoot");
  }
  /* Instant qi of n qi pills: linear up to 40 pills, then √-tapered (a frontier claim can hold hundreds). */
  function srPillQiCount(n) { n = Math.max(0, finiteOr(n, 0)); return n <= 40 ? n : 40 * Math.sqrt(n / 40); }
  // ---- permanent pill effects & sets
  /* Permanent pill effects: the old saturating count term (unchanged) × (1 + SR_POT_K · potency points), where each
     pill claimed adds (potency − 1) points — pills from high tiers keep counting after the count term saturates. */
  function srQiPillMult(state) { var s = state.sr, n = s ? Math.max(0, finiteOr(s.qiPills, 0)) : 0, q = s ? Math.max(0, finiteOr(s.qiPot, 0)) : 0; return (n ? 1 + SR_QI_PILL_CAP * (1 - Math.exp(-n / SR_QI_PILL_K)) : 1) * (1 + SR_POT_K * q); }
  function srEnhMult(state) { var s = state.sr, n = s ? Math.max(0, finiteOr(s.enhPills, 0)) : 0, q = s ? Math.max(0, finiteOr(s.enhPot, 0)) : 0; return (n ? 1 + SR_ENH_CAP * (1 - Math.exp(-n / SR_ENH_K)) : 1) * (1 + SR_POT_K * q); }
  function setCountsOf(eq) {
    var c = {};
    SLOTS.forEach(function (sl) { var it = eq[sl]; if (it && it.set && SR_SETS[it.set]) c[it.set] = (c[it.set] || 0) + 1; });
    return c;
  }
  function setCounts(state) { return setCountsOf(state.equipped); }
  /* Mean source tier of each set's equipped pieces (set bonuses scale with it: × (1 + tier/250)). */
  function setTiersOf(eq) {
    var sum = {}, n = {};
    SLOTS.forEach(function (sl) { var it = eq[sl]; if (it && it.set && SR_SETS[it.set]) { sum[it.set] = (sum[it.set] || 0) + itemTier(it); n[it.set] = (n[it.set] || 0) + 1; } });
    Object.keys(sum).forEach(function (k) { sum[k] /= n[k]; });
    return sum;
  }
  function setTierFactor(t) { return 1 + Math.max(0, Math.min(1e5, finiteOr(t, 0))) / SR_POT_DIV; }
  function setMaxCount(state) { var c = setCounts(state), m = 0; Object.keys(c).forEach(function (k) { if (c[k] > m) m = c[k]; }); return m; }
  function setFx(state, id) { return (setCounts(state)[id] || 0) >= 3; }
  /* Stat multipliers from equipped sets: { atk, def, hp, qi } (all exactly 1 with no set pieces). */
  function setBonusOf(counts, tiers) {
    var b = { atk: 1, def: 1, hp: 1, qi: 1 };
    Object.keys(counts).forEach(function (id) {
      var S = SR_SETS[id], n = counts[id], f = setTierFactor(tiers && tiers[id]);
      if (!S || n < 2) return;
      [S.two].concat(n >= 3 ? [S.three] : []).forEach(function (x) { Object.keys(x).forEach(function (k) { b[k] += x[k] * f; }); });
    });
    return b;
  }
  function setBonus(state) { return setBonusOf(setCounts(state), setTiersOf(state.equipped)); }
  /* Main-game stat factors from Secret Realms (enhancement pills × set bonuses); exactly 1 without them. */
  function srStatMult(state) {
    var e = srEnhMult(state), b = setBonus(state);
    return { atk: e * b.atk, def: e * b.def, hp: e * b.hp };
  }
  /* Set factor of an equipment layout (1 without set pieces) for set-aware auto-equip / auto-sell. */
  function equipSetFactor(eq) { var b = setBonusOf(setCountsOf(eq), setTiersOf(eq)); return (b.atk + b.def + b.hp) / 3; }
  // ---- items above Immortal (RARITIES 5–7 have weight 0: they never drop in the main game)
  var SR_BOSS_RARITY = [[4, 55], [5, 35], [6, 9], [7, 1]], SR_ELITE_RARITY = [[3, 40], [4, 45], [5, 14], [6, 1]];
  function srRollRarity(table, shift, rng) {
    var total = 0, w = table.map(function (e, i) { var v = e[1] * (1 + shift * i); total += v; return v; }), roll = rng() * total;
    for (var i = 0; i < w.length; i++) { roll -= w[i]; if (roll <= 0) return table[i][0]; }
    return table[0][0];
  }
  /* Grade odds shift with the tier (v9.1): 3·t/(t + 300) — Tier 100 = 0.75, 251 ≈ 1.37, 561 ≈ 1.95, 1000 ≈ 2.31 (v9 capped at
     1.0 from its 20th loot step, ≈ misty Tier 500). Lord odds Immortal / Primordial / Chaos / Dao at Tier 561: 26 / 49 / 21 / 3.3%. */
  function srGradeShift(tier) { var t = Math.max(1, Math.min(1e7, finiteOr(tier, 1))); return 3 * t / (t + 300); }
  /* A realm treasure (v9.1): level = your frontier stage (+2 per loot step, max +50) like before, plus the source tier
     (item.tier) and realm (item.realm), which give it Realm Temper (stats ×10^(0.005·tier)) and the realm's effect. */
  function srMakeItem(state, rIdx, slot, setId, tier, rng, realmId) {
    var R = findSrRealm(realmId || setId) || SR_REALMS[0];
    tier = Math.max(1, Math.min(1e7, Math.floor(finiteOr(tier, 1))));
    var r = RARITIES[rIdx], level = Math.max(1, Math.floor(finiteOr(state.combat.maxStage, 1)) - 1) + Math.min(50, 2 * srLootStep(R, tier));
    var p = r.mult * Math.pow(1.15, stageExp(level - 1)) * (0.95 + rng() * 0.15);
    var item = { id: state.nextItemId++, slot: slot, rarity: r.id, rarityIdx: rIdx, level: level, atk: 0, def: 0, hp: 0, tier: tier, realm: R.id };
    if (slot === "weapon") item.atk = 2.5 * p;
    else if (slot === "armor") { item.def = 1.2 * p; item.hp = 6 * p; }
    else { item.atk = p; item.hp = 5 * p; item.def = 0.4 * p; }
    if (setId && SR_SETS[setId]) { item.set = setId; item.name = SR_SETS[setId].pieces[slot]; }
    else item.name = SR_ITEM_NAMES[slot][Math.floor(rng() * SR_ITEM_NAMES[slot].length)];
    return item;
  }
  /* Boss set piece: prefers a slot whose piece of this set you do not own yet (equipped, bag or this run). */
  function srSetSlot(state, setId, rng) {
    var have = {};
    SLOTS.forEach(function (sl) { var it = state.equipped[sl]; if (it && it.set === setId) have[sl] = 1; });
    state.inventory.forEach(function (it) { if (it.set === setId) have[it.slot] = 1; });
    ((state.sr.run && state.sr.run.items) || []).forEach(function (it) { if (it.set === setId) have[it.slot] = 1; });
    var missing = SLOTS.filter(function (sl) { return !have[sl]; }), pool = missing.length ? missing : SLOTS;
    return pool[Math.floor(rng() * pool.length)];
  }
  // ---- RNG & map
  function mulberry(seed) {
    var a = seed | 0;
    return function () {
      a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function srRand(run) { // mulberry32 on the run's saved state (run.rs), so a reload continues the same sequence
    run.rs = (run.rs | 0) + 0x6D2B79F5 | 0;
    var t = Math.imul(run.rs ^ run.rs >>> 15, 1 | run.rs);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function srNextSeed(state) { var s = state.sr; s.seed = (Math.imul(s.seed | 0, 1103515245) + 12345) | 0; return s.seed; }
  var SR_TYPE_WEIGHTS = [["combat", 38], ["event", 22], ["elite", 12], ["trap", 12], ["treasure", 8], ["shrine", 8]];
  /* Deterministic map from (realm, tier, seed): rows[r] = [{ t: type, x: 0..1, to: [cols of row r+1], ev }]; last row = boss. */
  function srGenMap(realmId, tier, seed) {
    var R = findSrRealm(realmId) || SR_REALMS[0];
    var rng = mulberry((seed | 0) ^ Math.imul(R.index + 1, 7919) ^ Math.imul(Math.floor(tier) | 0, 104729));
    var evPool = SR_EVENTS.filter(function (e) { return !e.realm || e.realm === R.id; }).map(function (e) { return e.id; });
    var rows = [];
    for (var r = 0; r < SR_ROWS; r++) {
      var w = r === 0 ? 3 : 2 + Math.floor(rng() * 3), row = [];
      for (var c = 0; c < w; c++) {
        var t = null;
        if (r === 0) t = "combat";
        else if (r === SR_ROWS - 1) t = c === 0 && w > 2 ? "treasure" : "shrine";
        else if (r === Math.floor(SR_ROWS / 2) && c === Math.floor(w / 2)) t = "treasure";
        else {
          var tot = 0, ws = SR_TYPE_WEIGHTS.filter(function (x) { return !(x[0] === "elite" && r < 2) && !(x[0] === "shrine" && r < 3) && !(x[0] === "treasure" && r < 2); });
          ws.forEach(function (x) { tot += x[1]; });
          var roll = rng() * tot;
          for (var i = 0; i < ws.length; i++) { roll -= ws[i][1]; if (roll <= 0) { t = ws[i][0]; break; } }
          t = t || "combat";
        }
        var n = { t: t, x: (c + 0.5) / w, to: [] };
        if (t === "event") n.ev = evPool[Math.floor(rng() * evPool.length)];
        row.push(n);
      }
      rows.push(row);
    }
    rows.push([{ t: "boss", x: 0.5, to: [] }]);
    for (r = 0; r < rows.length - 1; r++) {
      var cur = rows[r], nxt = rows[r + 1];
      cur.forEach(function (n) {
        var order = nxt.map(function (m, j) { return { j: j, d: Math.abs(m.x - n.x) }; }).sort(function (a, b) { return a.d - b.d || a.j - b.j; });
        n.to.push(order[0].j);
        if (order.length > 1 && order[1].d < 0.45 && rng() < 0.55) n.to.push(order[1].j);
      });
      nxt.forEach(function (m, j) {
        if (cur.some(function (n) { return n.to.indexOf(j) >= 0; })) return;
        var best = 0, bd = 9;
        cur.forEach(function (n, i) { var d = Math.abs(n.x - m.x); if (d < bd) { bd = d; best = i; } });
        cur[best].to.push(j);
      });
      cur.forEach(function (n) { n.to.sort(function (a, b) { return a - b; }); });
    }
    return rows;
  }
  function srMapOf(run) {
    var key = run.realm + ":" + run.tier + ":" + run.seed;
    if (!run._map || run._mapKey !== key) {
      Object.defineProperty(run, "_map", { value: srGenMap(run.realm, run.tier, run.seed), enumerable: false, writable: true, configurable: true });
      Object.defineProperty(run, "_mapKey", { value: key, enumerable: false, writable: true, configurable: true });
    }
    return run._map;
  }
  /* Columns of the next row the run may move to. */
  function srChoices(run) {
    var map = srMapOf(run);
    if (run.row >= map.length - 1) return [];
    if (run.row < 0) return map[0].map(function (n, i) { return i; });
    return map[run.row][run.col].to.slice();
  }
  // ---- run lifecycle
  function srRunLog(run, msg, type) { run.log.unshift({ msg: msg, type: type || "info" }); if (run.log.length > SR_LOG_MAX) run.log.length = SR_LOG_MAX; }
  function srHas(run, boon) { return run.boons.indexOf(boon) >= 0; }
  function srMaxHp(run) { return SR_P_HP * (1 + (srHas(run, "jade") ? 0.2 : 0) - (srHas(run, "oath") ? 0.15 : 0)); }
  function srHealMul(run) { return run.miasma >= 50 ? 0.5 : 1; }
  function srHeal(run, frac) { var max = srMaxHp(run), before = run.hp; run.hp = Math.min(max, run.hp + frac * max * srHealMul(run)); return run.hp - before; }
  function srHurt(run, frac) { run.hp = Math.max(1, run.hp - frac * srMaxHp(run)); }
  function srAddMiasma(run, n) { if (n > 0 && srHas(run, "censer")) n *= 0.6; run.miasma = Math.max(0, Math.min(100, run.miasma + n)); }
  function srHazMul(run) { return srHas(run, "gall") ? 0.7 : 1; }
  function srGiveTalisman(run, id, rng) {
    if (run.tal.length >= SR_TAL_MAX) return null;
    id = id || SR_TALISMANS[Math.floor(rng() * SR_TALISMANS.length)].id;
    run.tal.push(id);
    return findDef(SR_TALISMANS, id);
  }
  function srTakeBoon(run, id) {
    var before = srMaxHp(run);
    run.boons.push(id);
    var after = srMaxHp(run);
    if (after > before) run.hp += after - before; else run.hp = Math.min(run.hp, after);
  }
  function srGiveBoon(run, rng, pool) {
    var opts = (pool || SR_BOONS.map(function (b) { return b.id; })).filter(function (id) { return !srHas(run, id); });
    if (!opts.length) return null;
    var id = opts[Math.floor(rng() * opts.length)];
    srTakeBoon(run, id);
    return findDef(SR_BOONS, id);
  }
  function srAddSpoils(run, n) { run.spoils = Math.min(1e6, run.spoils + n * (srHas(run, "coin") ? 1.25 : 1)); }
  function srAddRunMat(run, id, n) { if (n > 0 && MAT_BY_ID[id]) run.mats[id] = Math.min(MAT_CAP, (run.mats[id] || 0) + Math.floor(n)); }
  /* Why a run cannot start (null = it can). */
  function srStartBlock(state, id) {
    var s = state.sr, R = findSrRealm(id);
    if (!R) return "Unknown realm";
    if (!s.unlocked) return "Reach Nascent Soul";
    if (!srRealmOpen(state, R)) return "Reach " + REALMS[R.realm].name;
    if (s.run) return "A run is already under way";
    if (s.claim) return "Claim your last spoils first";
    if (s.keys < 1) return "No realm keys";
    return null;
  }
  function startSrRun(state, id, tier) {
    if (srStartBlock(state, id)) return false;
    var s = state.sr, R = findSrRealm(id);
    if (tier !== undefined) selectSrTier(state, id, tier);
    tier = srSelTier(state, R);
    var wasFull = s.keys >= srKeyMax(state);
    s.keys--;
    if (wasFull) s.keyT = 0;
    var seed = srNextSeed(state);
    s.run = { realm: id, tier: tier, seed: seed, rs: seed ^ 0x5bd1e995, row: -1, col: 0, path: [], hp: SR_P_HP, miasma: 0, venom: 0, debt: 0,
      spoils: 0, mats: {}, items: [], boons: [], tal: ["heal"], room: null, fight: null, last: null, lastFight: null, t: 0, rested: false, kills: 0, elites: 0,
      danger: srLootStep(R, tier), buff: 0, chart: 0, log: [], autoT: 0, rb: srRel(state, R, tier), mr: srSuppression(state, R, tier).mechRel }; // rb: suppressed rel at entry (the realm judges you as you enter); mr (v9.2): the part of rb the realm treasure mechanics deliver in the fight
    s.view = id;
    s.stats.runs++;
    srRunLog(s.run, "You enter the " + R.name + " (Tier " + formatNumber(tier) + "). The air is thick with old qi.");
    addLog(state, "Entered the " + R.name + " — Tier " + formatNumber(tier) + ".", "sr");
    return true;
  }
  function srTrapName(R) { return { misty: "a bog of toxic spores", sword: "a corridor of hidden blades", blood: "a pit of clotting blood", star: "a falling-star array", void: "a fold of empty space" }[R.id] || "a formation"; }
  /* Move to a node of the next row. */
  function srChoose(state, col) {
    var s = state.sr, run = s.run;
    if (!run || (run.fight && !run.fight.done) || run.room) return false;
    col = Math.floor(finiteOr(col, -1));
    if (srChoices(run).indexOf(col) < 0) return false;
    var R = findSrRealm(run.realm), map = srMapOf(run), rng = function () { return srRand(run); };
    run.row++; run.col = col; run.path.push(col); run.last = null; run.lastFight = null; run.fight = null;
    var node = map[run.row][col];
    srAddMiasma(run, R.miasma);
    s.stats.kinds[node.t] = (s.stats.kinds[node.t] | 0) + 1;
    if (node.t === "combat" || node.t === "elite" || node.t === "boss") { srStartFight(state, node.t); return true; }
    if (node.t === "trap") {
      run.room = { t: "trap", opts: ["force", "circle"].concat(run.tal.indexOf("ward") >= 0 ? ["ward"] : []) };
      srRunLog(run, "A trap — " + srTrapName(R) + " blocks the way.");
    } else if (node.t === "event") {
      var ev = SR_EVENT_BY_ID[node.ev] || SR_EVENTS[0];
      run.room = { t: "event", ev: ev.id };
      srRunLog(run, "Encounter — " + ev.name + ".");
    } else if (node.t === "treasure") {
      var pool = SR_BOONS.filter(function (b) { return !srHas(run, b.id); }).map(function (b) { return b.id; }), picks = [];
      while (picks.length < 3 && pool.length) picks.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
      run.room = { t: "treasure", boons: picks, loot: 2 + Math.floor(rng() * 3) };
      srRunLog(run, "A treasure cache, sealed by a long-dead cultivator.");
    } else if (node.t === "shrine") {
      run.room = { t: "shrine" };
      srRunLog(run, "A meditation shrine; incense still smoulders.");
    }
    return true;
  }
  /* Resolve the current non-battle room: trap "force" / "circle" / "ward"; shrine "rest" / "cleanse" / "commune";
     treasure boon id or "loot"; event option index. */
  function srResolve(state, opt) {
    var s = state.sr, run = s.run;
    if (!run || !run.room || (run.fight && !run.fight.done)) return false;
    var room = run.room, R = findSrRealm(run.realm), rng = function () { return srRand(run); }, msg = null, lamp = srHas(run, "lamp") ? 1.5 : 1;
    if (room.t === "trap") {
      if (room.opts.indexOf(opt) < 0) return false;
      if (opt === "force") { srHurt(run, 0.14 * srHazMul(run)); msg = "You force your way through (−" + Math.round(14 * srHazMul(run)) + "% HP)."; }
      else if (opt === "circle") { srAddMiasma(run, 12); msg = "You circle around through the rot (+12 miasma)."; }
      else { if (run.tal.indexOf("ward") < 0) return false; run.tal.splice(run.tal.indexOf("ward"), 1); msg = "The Warding Talisman flares — the trap never triggers."; }
    } else if (room.t === "shrine") {
      if (opt === "rest") { var h = srHeal(run, 0.35 * lamp); run.rested = true; msg = "You rest before the shrine (+" + Math.round(h / srMaxHp(run) * 100) + "% HP)."; }
      else if (opt === "cleanse") { srAddMiasma(run, -35 * lamp); run.venom = 0; run.debt = 0; msg = "The shrine's incense burns the miasma out of you (−" + Math.round(35 * lamp) + " miasma; venom and blood debt cleared)."; }
      else if (opt === "commune") { srAddSpoils(run, 2); srAddMastery(state, R.id, 3); msg = "You commune with the shrine's keeper (+2 spoils, +3 mastery)."; }
      else return false;
    } else if (room.t === "treasure") {
      if (opt === "loot") { srAddSpoils(run, room.loot); srAddRunMat(run, R.mat, 1); msg = "You loot the cache (+" + room.loot + " spoils)."; }
      else if (typeof opt === "string" && room.boons.indexOf(opt) >= 0) { srTakeBoon(run, opt); msg = "Boon — " + findDef(SR_BOONS, opt).name + ": " + findDef(SR_BOONS, opt).text; }
      else return false;
    } else if (room.t === "event") {
      var ev = SR_EVENT_BY_ID[room.ev], i = typeof opt === "number" ? opt : parseInt(opt, 10);
      if (!ev || !(i >= 0 && i < ev.opts.length)) return false;
      msg = srEventFx(state, run, R, ev.id, i, rng);
      if (msg === false) return false;
      if (msg === "fight") { run.room = null; srRunLog(run, "Your reflection steps out of the glass!"); srStartFight(state, "elite"); return true; }
    } else return false;
    run.room = null;
    srRunLog(run, msg);
    return true;
  }
  /* Whether an event option can be taken right now. */
  function srEventOptOk(run, evId, i) {
    if (evId === "peddler" && i === 0) return run.spoils >= 3;
    if (evId === "peddler" && i === 1) return run.tal.length < SR_TAL_MAX;
    return true;
  }
  function srEventFx(state, run, R, id, i, rng) {
    var b, t;
    if (!srEventOptOk(run, id, i)) return false;
    if (i === 2) return "You leave it be.";
    switch (id) {
      case "wanderer":
        if (i === 0) { srHurt(run, 0.08); t = srGiveTalisman(run, null, rng); return "You bind his wounds (−8% HP)" + (t ? "; he presses a " + t.name + " into your hand." : "; your talisman pouch is already full."); }
        srAddSpoils(run, 3); srAddMiasma(run, 12); return "You take the pouch (+3 spoils). The mist thickens around you (+12 miasma).";
      case "spring":
        if (i === 0) { srHeal(run, 0.25); srAddMiasma(run, 8); return "You drink (+25% HP, +8 miasma)."; }
        t = srGiveTalisman(run, "heal", rng); return t ? "You bottle the water — a Rejuvenation Talisman." : "Your pouch is full; the water seeps away.";
      case "stele":
        if (i === 0) {
          if (rng() < 0.5) { b = srGiveBoon(run, rng); return b ? "The seal breaks cleanly — boon: " + b.name + "." : "The stele is empty."; }
          srHurt(run, 0.15); srAddMiasma(run, 10); return "Something lashes out of the stele (−15% HP, +10 miasma).";
        }
        srAddSpoils(run, 1); srAddMastery(state, R.id, 4); return "You copy the carvings (+1 spoil, +4 mastery).";
      case "peddler":
        if (i === 0) { run.spoils -= 3; b = srGiveBoon(run, rng); return b ? "The peddler hands you a " + b.name + " (−3 spoils)." : "He has nothing left to sell."; }
        srHurt(run, 0.12); t = srGiveTalisman(run, null, rng); return "He drinks deep (−12% HP) and pays with a " + t.name + ".";
      case "eddy":
        if (i === 0) { run.buff = 1; srAddMiasma(run, 10); return "Wild qi floods your meridians — next battle +50% damage (+10 miasma)."; }
        srAddMiasma(run, -15); return "You scatter the eddy (−15 miasma).";
      case "herbs":
        if (i === 0) { srAddRunMat(run, "mistcap", 3); run.venom = Math.min(12, run.venom + 2); return "+3 Mistcap Lingzhi — the spores sting (+2 venom)."; }
        if (rng() < 0.5) { srHeal(run, 0.2); return "Bitter but potent (+20% HP)."; }
        run.venom = Math.min(12, run.venom + 4); return "Poisonous! (+4 venom)";
      case "buried":
        if (i === 0) { srHurt(run, 0.15); b = srGiveBoon(run, rng, ["fang", "oath"]); return "The sword bites as you draw it (−15% HP)" + (b ? " — boon: " + b.name + "." : "."); }
        srAddMiasma(run, -10); srAddMastery(state, R.id, 4); return "You bow to the fallen swordsman (−10 miasma, +4 mastery).";
      case "pool":
        if (i === 0) { srHeal(run, 0.4); run.debt = Math.min(15, run.debt + 2); return "Warm and sweet (+40% HP, +2 blood debt)."; }
        srHurt(run, 0.10); run.debt = Math.max(0, run.debt - 3); srAddRunMat(run, "lotusSeed", 2); return "The lotus drinks your offering (−10% HP, debt −3, +2 Blood Lotus Seeds).";
      case "chart":
        if (i === 0) { run.chart = 1; return "You memorise the turning of the stars — alignment windows +1.5 s this run."; }
        srAddSpoils(run, 2); srAddRunMat(run, "starIronFrag", 2); return "You pry out the star-iron (+2 spoils, +2 Fallen Star Iron).";
      case "mirror":
        if (i === 0) {
          if (rng() < 0.5) { srAddSpoils(run, 4); b = srGiveBoon(run, rng); return "The other side is a treasury (+4 spoils" + (b ? ", boon: " + b.name : "") + ")."; }
          return "fight";
        }
        srAddRunMat(run, "voidPearl", 1); srAddMiasma(run, 6); return "The glass shatters into a Void Pearl (+6 miasma).";
    }
    return "Nothing happens.";
  }
  /* Talismans: heal / cleanse anywhere in a run; thunder / ward in battle (a ward also waits for traps). */
  function srTalismanOk(run, id) {
    var f = run.fight && !run.fight.done;
    if (id === "thunder" || id === "ward") return !!f;
    return id === "heal" || id === "cleanse";
  }
  function srUseTalisman(state, idx) {
    var run = state.sr.run;
    if (!run) return false;
    idx = Math.floor(finiteOr(idx, -1));
    var id = run.tal[idx], f = run.fight;
    if (!id || !srTalismanOk(run, id)) return false;
    run.tal.splice(idx, 1);
    if (id === "heal") { var h = srHeal(run, 0.3); srRunLog(run, "Rejuvenation Talisman (+" + Math.round(h / srMaxHp(run) * 100) + "% HP)."); if (f && !f.done) srFightLog(f, "Rejuvenation Talisman.", "skill"); }
    else if (id === "cleanse") { srAddMiasma(run, -25); run.venom = Math.floor(run.venom / 2); run.debt = Math.floor(run.debt / 2); srRunLog(run, "Purifying Talisman (−25 miasma)."); }
    else if (id === "thunder") { var d = f.max * (f.kind === "boss" ? 0.08 : 0.15); f.hp -= d; srFightLog(f, "Five-Thunder Talisman strikes for " + formatNumber(d) + ".", "skill"); }
    else if (id === "ward") { f.guard = Math.max(f.guard, 4); srFightLog(f, "Warding Talisman — 4 s of Guard.", "skill"); }
    if (f && !f.done && f.hp <= 0) srEndFight(state, true);
    return true;
  }
  /* Leave with 60% of the spoils (not during a battle). */
  function srRetreat(state) {
    var run = state.sr.run;
    if (!run || (run.fight && !run.fight.done)) return false;
    srEndRun(state, "retreat");
    return true;
  }
  function setSrAuto(state, id, on) { if (["guard", "strike", "sig"].indexOf(id) < 0) return false; state.sr.auto[id] = !!on; return true; }
  // ---- battles
  function srFightLog(f, msg, type) { f.log.unshift({ t: Math.round(f.t * 10) / 10, msg: msg, type: type || "info" }); if (f.log.length > SR_LOG_MAX) f.log.length = SR_LOG_MAX; }
  function srFightLogThrottle(f, key, msg, type, every) { if (!f.lt) f.lt = {}; if (f.lt[key] !== undefined && f.t - f.lt[key] < every) return; f.lt[key] = f.t; srFightLog(f, msg, type); }
  function srStartFight(state, kind) {
    var run = state.sr.run, R = findSrRealm(run.realm), rng = function () { return srRand(run); };
    var foe = kind === "boss" ? R.boss : kind === "elite" ? R.elite : R.foes[Math.floor(rng() * R.foes.length)];
    if (typeof run.rb !== "number" || !isFinite(run.rb)) { var S0 = srSuppression(state, R, run.tier); run.rb = S0.rel; run.mr = S0.mechRel; }
    var rel = run.rb - (run.mr > 0 && isFinite(run.mr) ? run.mr : 0) + SR_ROW_REL * Math.max(0, run.row) + (kind === "elite" ? SR_ELITE_REL : kind === "boss" ? SR_BOSS_REL : 0) + (R.tune || 0);
    var hpK = kind === "boss" ? SR_BOSS_HP : kind === "elite" ? SR_ELITE_HP : 1 + 0.03 * Math.max(0, run.row);
    var pk = cbParSim ? 1 : srParK(state, run, R, kind, rel); // v9.5 par anchor (the standard loadout clears in today's time)
    var f = { kind: kind, name: foe.n, t: 0, rel: rel, max: SR_E_HP * hpK * pk, hp: SR_E_HP * hpK * pk, par: pk, pt: 0, et: 0, phase: 1,
      cd: { guard: 0, strike: 0, sig: 0 }, guard: 0, sig: 0, ch: 0, chT: 6, mt: 0, vt: 0, dt: 0, done: false, won: false, log: [], hp0: run.hp, buff: run.buff ? 1 : 0, taken: 0, manual: 0 };
    run.buff = 0;
    run.fight = f;
    var J = jhsInit(state, f); // v9.3 Jianghu companion support / Heart-Burning Blood Art
    if (J && J.cost > 0) srHurt(run, J.cost);
    if (J && J.open > 0) { f.hp -= Math.min(f.hp * 0.999, J.open * f.max); srFightLog(f, J.n + " opens with a strike (" + Math.round(J.open * 100) + "% of its HP).", "skill"); }
    if (run.miasma >= 75) { srHurt(run, 0.05); srFightLog(f, "The miasma saps you before the fight begins (−5% HP).", "hurt"); }
    srFightLog(f, (kind === "boss" ? "The realm lord awakens — " : kind === "elite" ? "An elite bars the way — " : "") + foe.n + ".", kind === "boss" ? "boss" : "info");
  }
  /* Timed realm states at fight time t: star alignment window, sword stance, void phase. */
  function srFightFlags(run, f, R) {
    var t = f.t, fl = { window: false, stance: false, phased: false, next: null };
    if (R.id === "star") {
      var len = (f.kind === "elite" ? 2 : 3) + (run.chart ? 1.5 : 0) + (f.setFx ? 1.5 : 0);
      fl.window = t >= 4 && ((t - 4) % 10) < len;
      fl.next = t < 4 ? 4 - t : fl.window ? 0 : 10 - ((t - 4) % 10);
    } else if (R.id === "sword") {
      var per = f.kind === "elite" ? 7 : 9, sl = f.kind === "boss" && f.phase >= 3 ? 5 : 3;
      fl.stance = (t % per) >= per - sl;
      fl.next = fl.stance ? 0 : per - sl - (t % per);
    } else if (R.id === "void") {
      var pl = f.kind === "boss" && f.phase >= 2 ? 6 : f.kind === "elite" ? 5 : 4;
      fl.phased = (t % 11) >= 11 - pl;
      fl.next = fl.phased ? 0 : 11 - pl - (t % 11);
    }
    return fl;
  }
  function srSkillReady(run, id) { var f = run.fight; return !!(f && !f.done && !(f.cd[id] > 0)); }
  function srCdMul(run) { return srHas(run, "bell") ? 0.75 : 1; }
  function srDmgMul(run, f, R, fl) {
    var m = srMul(f.rel) * (srHas(run, "fang") ? 1.2 : 1) * (srHas(run, "oath") ? 1.35 : 1) * (f.buff ? 1.5 : 1) * (run.miasma >= 100 ? 0.75 : 1);
    if (R.id === "star") { if (fl.window) m *= 2; else m *= f.kind === "boss" && f.phase >= 2 ? 0.1 : 0.75; }
    if (R.id === "blood" && f.sig > 0) m *= 2.2;
    return m;
  }
  function srPlayerHit(state, run, f, R, fl, mult) {
    if (fl.phased) {
      var sight = f.sig > 0 && R.sig.id === "sight";
      if (!sight && !f.setFx) { srFightLogThrottle(f, "miss", "Your blow passes through empty air — the foe has phased out.", "info", 4); return 0; }
      mult *= sight ? 1.5 : 0.5;
    }
    var d = SR_P_DMG * mult * srDmgMul(run, f, R, fl), C = srFxCombat(state.equipped);
    var fxo = fxOut(C, f, d); d = fxo.d; // v9.2 realm treasures: Sword pierce / bonus damage, Starfall crits
    if (fxo.crit && C.crit < 1) srFightLogThrottle(f, "fxcrit", "Starfall critical!", "skill", 6);
    d = jhsOut(state, f, d); // v9.3 Jianghu: Strategist battle plan, Heart-Burning Blood Art
    var before = Math.max(0, f.hp);
    f.hp -= d;
    if (C.leech > 0) run.hp = fxLeech(C, f, (before - Math.max(0, f.hp)) / Math.max(1e-9, f.max), run.hp, srMaxHp(run)); // Crimson lifesteal
    if (fl.stance) {
      if (f.sig > 0 && R.sig.id === "ret") { f.hp -= d * 1.5; srFightLogThrottle(f, "ret", "Returning Sword turns the sword intent back on its master!", "skill", 2.5); }
      else if (f.guard > 0) srFightLogThrottle(f, "blk", "Iron Guard catches the reflected sword intent.", "info", 3);
      else {
        var r = 0.025 * (f.setFx ? 0.5 : 1) * srHazMul(run) * Math.min(2, mult);
        run.hp -= r * srMaxHp(run); f.taken += r;
        srFightLogThrottle(f, "refl", "Sword intent reflects your blow (−" + (r * 100).toFixed(1) + "% HP).", "hurt", 2.5);
      }
    }
    return d;
  }
  /* Fraction of max HP taken per foe strike. */
  function srFoeDmgFrac(run, f, R, fl) {
    var k = f.kind === "boss" ? SR_BOSS_DMG : f.kind === "elite" ? SR_ELITE_DMG : 1;
    var m = SR_E_DMG / SR_P_HP * k / srMul(f.rel);
    m *= run.miasma >= 75 ? 1.35 : run.miasma >= 25 ? 1.15 : 1;
    if (fl.window) m *= 1.75;
    if (fl.phased) m *= 1.3;
    var debtW = (R.id === "blood" && f.kind === "boss" && f.phase >= 3 ? 2 : 1) * (R.id === "blood" && f.setFx ? 0.5 : 1);
    m *= 1 + 0.06 * run.debt * debtW * srHazMul(run);
    var lim = f.kind === "boss" ? SR_BOSS_ENRAGE : SR_ENRAGE;
    if (f.t > lim) m *= 1 + 0.04 * (f.t - lim);
    if (f.guard > 0) m *= 0.4;
    if (srHas(run, "bark")) m *= 0.85;
    return m * SR_P_HP / srMaxHp(run);
  }
  /* Cast a battle skill: "guard", "strike" or "sig" (the realm's signature). */
  function srCast(state, id, auto) {
    var run = state.sr.run, f = run && run.fight;
    if (!f || f.done || f.cd[id] > 0 || ["guard", "strike", "sig"].indexOf(id) < 0) return false;
    var R = findSrRealm(run.realm), fl = srFightFlags(run, f, R);
    if (!auto) f.manual = (f.manual | 0) + 1;
    if (id === "guard") { f.guard = SR_SKILLS[0].dur; f.cd.guard = SR_SKILLS[0].cd * srCdMul(run); srFightLog(f, "Iron Guard.", "skill"); return true; }
    if (id === "strike") {
      f.cd.strike = SR_SKILLS[1].cd * srCdMul(run);
      var hit = !(fl.phased && !(f.sig > 0 && R.sig.id === "sight") && !f.setFx);
      var d = srPlayerHit(state, run, f, R, fl, 4);
      if (f.ch > 0 && hit) { f.ch = 0; srFightLog(f, "Heaven-Splitting Strike shatters the Blood Bloom! (" + formatNumber(d) + ")", "skill"); }
      else if (d > 0) srFightLog(f, "Heaven-Splitting Strike for " + formatNumber(d) + ".", "skill");
      srCheckEnd(state);
      return true;
    }
    var S = R.sig;
    f.cd.sig = S.cd * srCdMul(run);
    if (S.id === "purge") { var n = run.venom; run.venom = 0; var h = srHeal(run, 0.02 * n); srFightLog(f, "Purging Breath clears " + n + " venom (+" + Math.round(h / srMaxHp(run) * 100) + "% HP).", "skill"); }
    else if (S.id === "starfall") { var d2 = srPlayerHit(state, run, f, R, fl, fl.window ? 3 : 1.5); srFightLog(f, S.name + (fl.window ? " in the alignment window" : "") + " — " + formatNumber(d2) + ".", "skill"); srCheckEnd(state); }
    else {
      f.sig = S.dur;
      if (S.id === "pact") run.debt = Math.min(15, run.debt + 1);
      srFightLog(f, S.name + ".", "skill");
    }
    return true;
  }
  /* Auto toggles: Guard and Strike fire on cooldown (manual timing does better); the signature waits for its moment. */
  function srMaybeAuto(state, run, f) {
    var a = state.sr.auto;
    if (a.guard && !(f.cd.guard > 0)) srCast(state, "guard", true);
    if (!f.done && a.strike && !(f.cd.strike > 0)) srCast(state, "strike", true);
    srMaybeAutoSig(state, run, f);
  }
  function srMaybeAutoSig(state, run, f) {
    var a = state.sr.auto;
    if (!f.done && a.sig && !(f.cd.sig > 0)) { // the signature waits for its moment (venom, stance, window, phase)
      var R = findSrRealm(run.realm), fl = srFightFlags(run, f, R), id = R.sig.id;
      if (id === "purge" ? run.venom >= 3 : id === "ret" ? fl.stance : id === "starfall" ? fl.window : id === "sight" ? fl.phased : true) srCast(state, "sig", true);
    }
  }
  function srFightStep(state, dt) {
    var run = state.sr.run, f = run && run.fight;
    if (!f || f.done) return;
    var R = findSrRealm(run.realm), max = srMaxHp(run);
    f.setFx = setFx(state, R.id);
    f.t += dt;
    ["guard", "strike", "sig"].forEach(function (k) { if (f.cd[k] > 0) f.cd[k] = Math.max(0, f.cd[k] - dt); });
    if (f.guard > 0) f.guard = Math.max(0, f.guard - dt);
    if (f.sig > 0) f.sig = Math.max(0, f.sig - dt);
    if (f.kind === "boss") { // phases: 2 below the first threshold, 3 below the second
      var th = { misty: [0.6, 0.25], sword: [0.66, 0.33], blood: [0.65, 0.3], star: [0.7, 0.3], void: [0.65, 0.3] }[R.id], frac = f.hp / f.max;
      var ph = frac < th[1] ? 3 : frac < th[0] ? 2 : 1;
      if (ph > f.phase) { f.phase = ph; f.mt = 0; srFightLog(f, "Phase " + ph + " — " + R.boss.phases[ph - 1], "boss"); }
    }
    // v9.5: the Combat Book kernel — Iron Guard / Heaven-Splitting Strike are run techniques on their old auto rules,
    // Book skills from the Secret Realm loadout / Scroll, the companion frame; the realm signature stays a run boon
    var fl = srFightFlags(run, f, R);
    f.cbx = { run: run, R: R, fl: fl };
    var K = f.noCb ? null : slGet(state, "sr", f);
    if (K) { K.foeEl = CB_SR_EL[R.id]; slTick(state, f, K, CB_A.sr, dt); if (f.done || run.fight !== f) return; srMaybeAutoSig(state, run, f); }
    else srMaybeAuto(state, run, f);
    if (f.done || run.fight !== f) return;
    f.pt += dt;
    var pint = SR_P_INT * (srHas(run, "boots") ? 0.85 : 1);
    while (f.pt >= pint) { f.pt -= pint; if (K) slBeat(state, f, K, CB_A.sr); else srPlayerHit(state, run, f, R, fl, 1); if (f.hp <= 0) { srEndFight(state, true); return; } if (f.done || run.fight !== f) return; }
    f.et += dt;
    var FX = srFxCombat(state.equipped);
    while (f.et >= SR_E_INT) {
      if (K && slFoeStop(f)) { f.et = 0; break; }
      f.et -= SR_E_INT;
      var d = srFoeDmgFrac(run, f, R, fl), ji = jhsIn(state, f, d, run.hp / max, 1, f.t, true); // v9.3 Jianghu companion: Vanguard / Sage / Healer
      if (ji.heal > 0) { run.hp = Math.min(max, run.hp + ji.heal * max); srFightLogThrottle(f, "jhheal", f.jhs.n + " heals you (+" + Math.round(ji.heal * 100) + "% HP).", "skill", 1); }
      if (ji.absorbed) { srFightLogThrottle(f, "jhabs", f.jhs.n + " takes the blow for you.", "skill", 6); continue; }
      d = ji.d;
      var fi = fxIn(FX, f, d, true); // v9.2: Mist-Veil evasion / damage reduction, lifesteal shield
      if (fi.evaded) srFightLogThrottle(f, "fxev", "Mist-Veil — the blow finds only mist.", "skill", 6);
      d = fi.d; if (K) d = slIn(K, d * max, "hit", max, run.hp) / max; run.hp -= d * max; f.taken += d;
    }
    var hpH = run.hp; // v9.2: realm hazards below (venom, volleys, drains, meteors…) are blunted / soaked like any undodgeable blow
    var haz = srHazMul(run);
    if (R.id === "misty") {
      f.vt += dt;
      var vint = f.setFx ? 8 : 4;
      if (f.vt >= vint) { f.vt -= vint; run.venom = Math.min(12, run.venom + 1); }
      if (f.kind === "elite") { f.mt += dt; if (f.mt >= 6) { f.mt -= 6; var vb = f.guard > 0 ? 1 : 2; run.venom = Math.min(12, run.venom + vb); srFightLog(f, "The python's fangs sink in (+" + vb + " venom).", "hurt"); } }
      if (f.kind === "boss" && f.phase >= 2 && run.venom >= 4) f.hp = Math.min(f.max, f.hp + 0.015 * f.max * dt);
      if (f.kind === "boss" && f.phase >= 3) { f.mt += dt; if (f.mt >= 10) { f.mt -= 10; var sp = f.guard > 0 ? 1 : 3; run.venom = Math.min(12, run.venom + sp); srFightLog(f, "Spore burst! (+" + sp + " venom)", "hurt"); } }
    } else if (R.id === "sword") {
      if (f.kind === "boss" && f.phase >= 2) { f.mt += dt; if (f.mt >= 7) { f.mt -= 7; var v = 0.12 * haz * (f.guard > 0 ? 0.25 : 1); run.hp -= v * max; f.taken += v; srFightLog(f, "Sword volley! (−" + Math.round(v * 100) + "% HP)", "hurt"); } }
    } else if (R.id === "blood") {
      f.dt += dt;
      if (f.dt >= 10) { f.dt -= 10; run.debt = Math.min(15, run.debt + 1); srFightLogThrottle(f, "debt", "The cavern exacts its price — blood debt " + run.debt + ".", "hurt", 9); }
      if (f.ch > 0) {
        f.ch -= dt;
        if (f.ch <= 0) { f.ch = 0; var heal = f.kind === "elite" ? 0.25 : 0.2; f.hp = Math.min(f.max, f.hp + heal * f.max); run.debt = Math.min(15, run.debt + 1); srFightLog(f, "Blood Bloom completes — the foe heals " + Math.round(heal * 100) + "% and your debt grows.", "hurt"); }
      } else { f.chT -= dt; if (f.chT <= 0) { f.chT = 12; f.ch = 3; srFightLog(f, "The foe begins channelling a Blood Bloom — interrupt it!", "boss"); } }
      if (f.kind === "boss" && f.phase >= 2) {
        f.mt += dt;
        if (f.mt >= 8) {
          f.mt -= 8;
          if (f.sig > 0) { srHeal(run, 0.08); f.hp -= 0.08 * f.max; srFightLog(f, "Blood Pact reverses the drain — you drink the Ancestor's blood!", "skill"); }
          else { var dr = 0.08 * haz * (f.guard > 0 ? 0.4 : 1); run.hp -= dr * max; f.taken += dr; f.hp = Math.min(f.max, f.hp + 0.08 * f.max); srFightLog(f, "Blood drain! (−" + Math.round(dr * 100) + "% HP)", "hurt"); }
        }
      }
    } else if (R.id === "star") {
      if (f.kind === "boss" && f.phase >= 3) {
        f.mt += dt;
        if (f.mt >= 12) { f.mt -= 12; if (f.guard > 0) srFightLog(f, "A meteor shatters on your Iron Guard.", "skill"); else { var mt = 0.2 * haz; run.hp -= mt * max; f.taken += mt; srFightLog(f, "Meteor strike! (−" + Math.round(mt * 100) + "% HP)", "hurt"); } }
      }
    } else if (R.id === "void") {
      if (f.kind === "boss" && f.phase >= 3 && fl.phased) { var cd = 0.015 * dt * haz * (f.guard > 0 ? 0.5 : 1); run.hp -= cd * max; f.taken += cd; }
    }
    if (run.venom > 0) { var vd = 0.002 * run.venom * dt * haz; run.hp -= vd * max; f.taken += vd; }
    if (FX.on && run.hp < hpH) { var hl = hpH - run.hp, hk = fxIn(FX, f, hl, false).d; run.hp = hpH - hk; f.taken -= (hl - hk) / max; }
    if (f.t >= SR_FIGHT_MAX && run.hp > 0) { srFightLog(f, "The realm's qi collapses around you.", "loss"); run.hp = 0; }
    srCheckEnd(state);
  }
  function srCheckEnd(state) {
    var run = state.sr.run, f = run && run.fight;
    if (!f || f.done) return;
    if (f.hp <= 0) srEndFight(state, true);
    else if (run.hp <= 0) srEndFight(state, false);
  }
  function srEndFight(state, won) {
    var s = state.sr, run = s.run, f = run && run.fight, R = run && findSrRealm(run.realm), rng = function () { return srRand(run); };
    if (!f || f.done) return;
    if (cbParSim) { f.done = true; f.won = won; return; } // a par-anchor sim: no rewards, no run changes
    f.done = true; f.won = won; f.hp = Math.max(0, f.hp);
    run.last = { name: f.name, kind: f.kind, won: won, t: f.t, lost: Math.max(0, f.hp0 - Math.max(0, run.hp)) / srMaxHp(run), drops: [] };
    run.lastFight = f;
    if (!won) { run.hp = 0; srFightLog(f, "You fall.", "loss"); run.fight = null; srEndRun(state, "defeat"); return; }
    run.hp = Math.max(1, run.hp);
    run.kills++;
    if (f.kind !== "combat") earnInsight(state, f.kind === "boss" ? 3 : 1, "Secret Realm");
    var sp = f.kind === "boss" ? 8 : f.kind === "elite" ? 3 : 1;
    srAddSpoils(run, sp);
    if (srHas(run, "leech")) srHeal(run, 0.06);
    if (f.kind === "elite") {
      run.elites++; s.stats.elites++;
      srAddRunMat(run, R.mat, 1 + Math.floor(rng() * 2));
      if (rng() < 0.3) { var it = srMakeItem(state, srRollRarity(SR_ELITE_RARITY, srGradeShift(run.tier), rng), SLOTS[Math.floor(rng() * 3)], null, run.tier, rng, R.id); run.items.push(it); run.last.drops.push(RARITIES[it.rarityIdx].name + " " + it.name); }
    }
    if (f.kind !== "boss" && rng() < (f.kind === "elite" ? 0.5 : 0.15)) { var tl = srGiveTalisman(run, null, rng); if (tl) run.last.drops.push(tl.name); }
    srFightLog(f, "Victory over " + f.name + " (+" + sp + " spoils).", "win");
    srRunLog(run, "Defeated " + f.name + " in " + Math.round(f.t) + " s (−" + Math.round(run.last.lost * 100) + "% HP)." + (run.last.drops.length ? " Found: " + run.last.drops.join(", ") + "." : ""), "win");
    run.fight = null;
    if (f.kind === "boss") { s.stats.bosses++; srEndRun(state, "clear"); }
  }
  // ---- end of run & rewards
  function srRollInt(x, rng) { x = Math.max(0, finiteOr(x, 0)); var n = Math.floor(x); return n + (rng() < x - n ? 1 : 0); }
  /* Close the run: clear = 100% of the spoils (+ the lord's set pieces), retreat = 60% (treasures kept),
     defeat = 30% (treasures lost, half the materials). The rewards wait in state.sr.claim until claimed. */
  function srEndRun(state, outcome, shareOverride) {
    var s = state.sr, run = s.run, R = findSrRealm(run.realm), rng = function () { return srRand(run); };
    var share = shareOverride || SR_SHARE[outcome] || 0.3, P = Math.floor(run.spoils), clear = outcome === "clear";
    var rel = typeof run.rb === "number" && isFinite(run.rb) ? run.rb : srRel(state, R, run.tier), chal = srChallenge(rel), tq = srTierReward(run.tier);
    var mult = srRewardMult(state, R, run.tier, rel), first = clear && run.tier > srBest(state, R.id), firstBonus = first ? Math.ceil(3 * Math.sqrt(tq)) : 0;
    var c = { realm: R.id, tier: run.tier, outcome: outcome, spoils: P, share: share, mult: mult, tierMult: tq, chal: chal, pot: srPotency(run.tier), first: first, firstBonus: firstBonus,
      time: run.t, miasma: Math.round(run.miasma),
      qiPills: srRollInt((2 + 0.25 * P) * mult * share, rng), enhPills: srRollInt((1 + 0.12 * P) * mult * share, rng),
      scrolls: srRollInt((2 + 0.15 * P) * mult * share, rng) + firstBonus, mats: {}, items: [],
      mastery: clear ? Math.round(Math.min(1e5, 8 * tq * chal)) : outcome === "retreat" ? 3 : 2 };
    c.mats[R.mat] = srRollInt((2 + 0.3 * P) * share * Math.min(3, R.reward) * tq * chal / SR_REWARD_NORM, rng);
    Object.keys(run.mats).forEach(function (id) { var n = outcome === "defeat" ? Math.floor(run.mats[id] / 2) : run.mats[id]; if (n > 0) c.mats[id] = (c.mats[id] || 0) + n; });
    if (outcome !== "defeat") c.items = run.items.slice();
    if (clear) {
      var shift = srGradeShift(run.tier) + (first ? 0.3 : 0);
      for (var i = 0; i < (first ? 2 : 1); i++) {
        var it = srMakeItem(state, srRollRarity(SR_BOSS_RARITY, shift, rng), srSetSlot(state, R.id, rng), R.id, run.tier, rng, R.id);
        run.items.push(it); c.items.push(it);
      }
      s.stats.clears++;
      if (run.miasma >= 75) s.stats.deep++;
      if (!run.rested) s.stats.noRest++;
      if (first) { s.best[R.id] = run.tier; if (!(s.sel[R.id] > run.tier)) s.sel[R.id] = run.tier + 1; }
    } else if (outcome === "retreat") s.stats.retreats++; else s.stats.defeats++;
    Object.keys(c.mats).forEach(function (id) { if (!(c.mats[id] > 0)) delete c.mats[id]; });
    s.stats.time = finiteOr(s.stats.time, 0) + run.t;
    var verb = clear ? "Cleared" : outcome === "retreat" ? "Retreated from" : "Fell in";
    addLog(state, verb + " the " + R.name + " (Tier " + formatNumber(run.tier) + ")" + (first ? " — new best tier!" : ".") + " Spoils await in the Secret Realms.", "sr");
    srEvent(state, { kind: outcome, realm: R.id, name: R.name, glyph: R.glyph, tier: run.tier, first: first, best: c.items.reduce(function (m, x) { return Math.max(m, x.rarityIdx); }, -1) });
    s.claim = c;
    s.run = null;
    return c;
  }
  function srQiPillQi(state) {
    var thr = getBreakthroughThreshold(state);
    if (!isFinite(thr)) thr = REALMS[REALMS.length - 2].threshold;
    return Math.min(NUM_CAP, Math.max(finiteOr(getQiPerSec(state), 0) * SR_QI_PILL_SEC, 0.02 * thr));
  }
  /* Instant qi a claim pays (qi pills × srQiPillQi, √-tapered past 40 pills). */
  function srClaimQi(state, c) { return c && c.qiPills > 0 ? Math.min(NUM_CAP, srQiPillQi(state) * srPillQiCount(c.qiPills)) : 0; }
  /* Apply the pending spoils. Returns the claim (with .qi gained and .gear results) or null. */
  function srClaim(state) {
    var s = state.sr, c = s.claim;
    if (!c) return null;
    s.claim = null;
    var qi = srClaimQi(state, c);
    if (qi > 0) gainQi(state, qi);
    s.qiPills = Math.min(1e9, s.qiPills + c.qiPills); s.enhPills = Math.min(1e9, s.enhPills + c.enhPills); s.scrolls = Math.min(1e9, s.scrolls + c.scrolls);
    var pot = Math.max(1, finiteOr(c.pot, 1)) - 1; // v9.1 potency points (0 for pre-rework claims)
    if (pot > 0) { s.qiPot = Math.min(1e12, finiteOr(s.qiPot, 0) + c.qiPills * pot); s.enhPot = Math.min(1e12, finiteOr(s.enhPot, 0) + c.enhPills * pot); }
    s.stats.pills = finiteOr(s.stats.pills, 0) + c.qiPills + c.enhPills;
    Object.keys(c.mats).forEach(function (id) { addMat(state, id, c.mats[id], true); });
    srAddMastery(state, c.realm, c.mastery);
    c.gear = c.items.map(function (it) { var r = handleDrop(state, it); return { name: it.name, rarity: RARITIES[it.rarityIdx].name, rarityIdx: it.rarityIdx, set: it.set || null, result: r }; });
    s.stats.setMax = Math.max(s.stats.setMax | 0, setMaxCount(state));
    c.qi = qi;
    s.last = c;
    addLog(state, "Secret Realm spoils claimed — " + c.qiPills + " qi pills (+" + formatNumber(qi) + " qi), " + c.enhPills + " enhancement pills, " + c.scrolls + " insight scrolls" + (c.items.length ? ", " + c.items.length + " treasure" + (c.items.length > 1 ? "s" : "") : "") + ".", "sr");
    return c;
  }
  /* Furnace completion of a Secret Realm recipe. */
  function srApplyPill(state, def) {
    var s = state.sr, g = def.give, qi = 0;
    if (g.qiPills) { qi = Math.min(NUM_CAP, srQiPillQi(state) * g.qiPills); gainQi(state, qi); s.qiPills = Math.min(1e9, s.qiPills + g.qiPills); }
    if (g.enhPills) s.enhPills = Math.min(1e9, s.enhPills + g.enhPills);
    if (g.scrolls) s.scrolls = Math.min(1e9, s.scrolls + g.scrolls);
    if (g.mats) Object.keys(g.mats).forEach(function (id) { addMat(state, id, g.mats[id]); });
    if (g.physXp && state.asc && state.asc.physique) { var a = state.asc; a.physXp[a.physique] = Math.min(1e9, finiteOr(a.physXp[a.physique], 0) + g.physXp); }
    s.stats.pills = finiteOr(s.stats.pills, 0) + (g.qiPills || 0) + (g.enhPills || 0);
    return qi;
  }
  // ---- auto-explore (Wayfinder's Compass perk) and the simple default policy
  function srAutoPick(state) {
    var run = state.sr.run;
    if (!run || (run.fight && !run.fight.done)) return false;
    var map = srMapOf(run), hpF = run.hp / srMaxHp(run);
    if (run.room) {
      var room = run.room;
      if (room.t === "trap") return srResolve(state, room.opts.indexOf("ward") >= 0 ? "ward" : hpF > 0.5 ? "force" : "circle");
      if (room.t === "shrine") return srResolve(state, hpF < 0.6 ? "rest" : run.miasma >= 50 || run.venom >= 6 || run.debt >= 5 ? "cleanse" : "commune");
      if (room.t === "treasure") return srResolve(state, room.boons.length ? room.boons[0] : "loot");
      if (room.t === "event") { var ev = SR_EVENT_BY_ID[room.ev], di = 2; ev.opts.forEach(function (o, i) { if (o.def && srEventOptOk(run, ev.id, i)) di = i; }); return srResolve(state, di) || srResolve(state, 2); }
      return false;
    }
    if (hpF < 0.35 && run.tal.indexOf("heal") >= 0) srUseTalisman(state, run.tal.indexOf("heal"));
    var ch = srChoices(run);
    if (!ch.length) return false;
    var nr = map[run.row + 1], score = function (j) {
      var t = nr[j].t;
      if (t === "shrine") return hpF < 0.6 ? 5 : 2;
      if (t === "treasure") return 4;
      if (t === "combat") return hpF > 0.4 ? 3 : 1;
      if (t === "elite") return hpF > 0.75 ? 3.5 : 0;
      if (t === "event") return 2.5;
      if (t === "trap") return 1;
      return 3;
    };
    ch.sort(function (a, b) { return score(b) - score(a) || a - b; });
    return srChoose(state, ch[0]);
  }
  function srSubStep(state, dt) {
    var s = state.sr, run = s.run;
    if (!run) return;
    run.t += dt;
    if (run.fight && !run.fight.done) { srFightStep(state, dt); return; }
    if (perkActive(state, "autoExplore")) {
      run.autoT = finiteOr(run.autoT, 0) + dt;
      if (run.autoT >= 1.5) { run.autoT = 0; srAutoPick(state); }
    }
  }
  function srTick(state, dt) {
    if (!srUnlocked(state)) return;
    srKeyRegen(state, dt);
    var m = setMaxCount(state);
    if (m > (state.sr.stats.setMax | 0)) state.sr.stats.setMax = m;
  }
  /* A competent manual player: saves Guard for stances / volleys / meteors / phases / windows, keeps Strike for
     Blood Bloom channels, times the signature. Used by the pacing sim and tests. */
  function srSmartCast(state, run, f, R) {
    var fl = srFightFlags(run, f, R), g = srSkillReady(run, "guard"), sig = srSkillReady(run, "sig"), st = srSkillReady(run, "strike");
    var soon = fl.next !== null && fl.next < 1.2, boss2 = f.kind === "boss" && f.phase >= 2, boss3 = f.kind === "boss" && f.phase >= 3;
    if (R.id === "misty") {
      if (sig && run.venom >= 3) srCast(state, "sig");
      if (g && !(boss3 && f.mt < 8.5)) srCast(state, "guard");
      if (st) srCast(state, "strike");
    } else if (R.id === "sword") {
      if (fl.stance && sig) srCast(state, "sig");
      else if (fl.stance && g && !(f.sig > 0)) srCast(state, "guard");
      else if (boss2 && f.mt > 6.3 && g) srCast(state, "guard");
      else if (g && !fl.stance && !(fl.next < 3 && !sig) && !(boss2 && f.mt > 3.5)) srCast(state, "guard");
      if (!f.done && st && !fl.stance && !soon) srCast(state, "strike");
    } else if (R.id === "blood") {
      if (f.ch > 0 && st) srCast(state, "strike");
      if (boss2) { if (f.mt > 6.5 && sig) srCast(state, "sig"); }
      else if (sig && run.debt < 8 && f.kind !== "combat") srCast(state, "sig");
      if (!f.done && g) srCast(state, "guard");
    } else if (R.id === "star") {
      if (fl.window && sig) srCast(state, "sig");
      if (boss3) { if (f.mt > 10.5 && g) srCast(state, "guard"); }
      else if ((fl.window || soon) && g) srCast(state, "guard");
      if (!f.done && st && (fl.window || !boss2)) srCast(state, "strike");
    } else if (R.id === "void") {
      if (fl.phased && sig) srCast(state, "sig");
      if (g && (fl.phased || soon || fl.next > 7)) srCast(state, "guard");
      if (!f.done && st && (!fl.phased || f.sig > 0)) srCast(state, "strike");
    }
  }
  /* Headless scripted run for tests / pacing (plays on the given state: pass a copy).
     opts.smart: skills timed by srSmartCast instead of the auto toggles. Returns the claim (not applied) or null. */
  function simulateSrRun(state, id, tier, opts) {
    opts = opts || {};
    var s = state.sr;
    s.keys = Math.max(s.keys, 1); s.claim = null; s.run = null;
    if (!startSrRun(state, id, tier)) return null;
    var R = findSrRealm(id), prev = { guard: s.auto.guard, strike: s.auto.strike, sig: s.auto.sig }, steps = 0, decisions = 0;
    if (opts.smart) { s.auto.guard = false; s.auto.strike = false; s.auto.sig = false; }
    while (s.run && steps < 100000) {
      steps++;
      var r = s.run;
      if (r.fight && !r.fight.done) {
        if (opts.smart) srSmartCast(state, r, r.fight, R);
        if (s.run && s.run.fight && r.hp / srMaxHp(r) < 0.3 && r.tal.indexOf("heal") >= 0) srUseTalisman(state, r.tal.indexOf("heal"));
        if (s.run && s.run.fight && r.fight.kind !== "combat" && r.tal.indexOf("thunder") >= 0) srUseTalisman(state, r.tal.indexOf("thunder"));
        if (s.run && s.run.fight) { r.t += 0.1; srFightStep(state, 0.1); }
      } else if (opts.retreatBelow && r.row === SR_ROWS - 1 && !r.room && r.hp / srMaxHp(r) < opts.retreatBelow) srRetreat(state);
      else { decisions++; r.t += opts.think || 0; if (!srAutoPick(state)) srRetreat(state); }
    }
    var res = s.claim;
    s.auto.guard = prev.guard; s.auto.strike = prev.strike; s.auto.sig = prev.sig;
    if (res) res.decisions = decisions;
    return res;
  }
  /* Offline: keys keep regenerating for the whole absence (not capped by the offline cap); runs simply pause. */
  function srOffline(state, sec) {
    var s = state.sr;
    if (!s || !s.unlocked) return { keys: 0, paused: false };
    var keys = s.keys, keyT = s.keyT, got = srKeyRegen(state, Math.max(0, finiteOr(sec, 0)));
    s.keys = keys; s.keyT = keyT; // side-effect free: applyOffline re-runs the regeneration
    return { keys: got, paused: !!s.run };
  }
  /* v8 block. Numbers are clamped, unknown ids dropped; a run whose path does not fit its regenerated map is
     abandoned (key refunded); a saved fight resumes if it is sane, otherwise the battle restarts from the saved HP. */
  function loadSr(s, d) {
    var a = s.sr;
    function num(v, dflt, max) { return typeof v === "number" && isFinite(v) && v >= 0 ? Math.min(max, v) : dflt; }
    a.unlocked = d.unlocked === true && s.realm >= SR_UNLOCK_REALM;
    a.unseen = a.unlocked && d.unseen === true;
    a.keys = Math.floor(num(d.keys, 0, SR_KEY_BANK)); a.keyT = num(d.keyT, 0, SR_KEY_SEC * 10);
    if (typeof d.seed === "number" && isFinite(d.seed)) a.seed = d.seed | 0;
    a.scrolls = Math.floor(num(d.scrolls, 0, 1e9)); a.qiPills = Math.floor(num(d.qiPills, 0, 1e9)); a.enhPills = Math.floor(num(d.enhPills, 0, 1e9));
    a.qiPot = num(d.qiPot, 0, 1e12); a.enhPot = num(d.enhPot, 0, 1e12); // v9.1 (absent before: 0)
    SR_REALMS.forEach(function (R) {
      if (d.mastery && typeof d.mastery === "object") { var m = num(d.mastery[R.id], 0, 1e9); if (m > 0) a.mastery[R.id] = m; }
      if (d.best && typeof d.best === "object") { var b = Math.floor(num(d.best[R.id], 0, 1e7)); if (b > 0) a.best[R.id] = b; }
      if (d.sel && typeof d.sel === "object") { var v = Math.floor(num(d.sel[R.id], 0, 1e7)); if (v > 0) a.sel[R.id] = v; }
    });
    if (d.insight && typeof d.insight === "object") QI_UPGRADES.concat(STONE_UPGRADES).forEach(function (u) { var L = Math.floor(num(d.insight[u.id], 0, SR_INSIGHT_MAX)); if (L > 0) a.insight[u.id] = L; });
    if (d.auto && typeof d.auto === "object") ["guard", "strike", "sig"].forEach(function (k) { if (typeof d.auto[k] === "boolean") a.auto[k] = d.auto[k]; });
    a.view = typeof d.view === "string" && SR_BY_ID[d.view] ? d.view : null;
    var ds = d.stats && typeof d.stats === "object" ? d.stats : {};
    ["runs", "clears", "retreats", "defeats", "elites", "bosses", "deep", "noRest", "pills", "time"].forEach(function (k) { a.stats[k] = Math.floor(num(ds[k], 0, 1e12)); });
    a.stats.setMax = Math.floor(num(ds.setMax, 0, 3));
    if (ds.kinds && typeof ds.kinds === "object") Object.keys(SR_NODE_TYPES).forEach(function (k) { var v = Math.floor(num(ds.kinds[k], 0, 1e12)); if (v > 0) a.stats.kinds[k] = v; });
    a.claim = srLoadClaim(s, d.claim);
    a.last = srLoadClaim(s, d.last);
    a.run = a.unlocked ? srLoadRun(s, d.run) : null;
    if (a.run && a.claim) { a.claim = a.claim; } // cannot normally coexist; both are kept so nothing is lost
  }
  function srCleanItem(s, it) {
    if (!it || typeof it !== "object") return null;
    var x = repairItem(JSON.parse(JSON.stringify(it)));
    if (!x) return null;
    if (!(typeof x.id === "number" && x.id > 0 && x.id % 1 === 0)) x.id = s.nextItemId++;
    x.rarity = RARITIES[x.rarityIdx].id;
    if (typeof x.name !== "string" || !x.name) x.name = SR_ITEM_NAMES[x.slot][0];
    return x;
  }
  function srLoadClaim(s, c) {
    if (!c || typeof c !== "object" || !SR_BY_ID[c.realm] || !SR_SHARE[c.outcome]) return null;
    function n(v, max) { return typeof v === "number" && isFinite(v) && v >= 0 ? Math.floor(Math.min(max, v)) : 0; }
    var out = { realm: c.realm, tier: Math.max(1, n(c.tier, 1e7)), outcome: c.outcome, spoils: n(c.spoils, 1e6), share: SR_SHARE[c.outcome],
      mult: typeof c.mult === "number" && isFinite(c.mult) ? Math.max(0, Math.min(1e6, c.mult)) : 1, first: c.first === true, time: n(c.time, 1e9), miasma: n(c.miasma, 100),
      qiPills: n(c.qiPills, 1e7), enhPills: n(c.enhPills, 1e7), scrolls: n(c.scrolls, 1e7), mats: {}, items: [], mastery: n(c.mastery, 1e5) };
    ["tierMult", "chal", "pot"].forEach(function (k) { if (typeof c[k] === "number" && isFinite(c[k]) && c[k] > 0) out[k] = Math.min(1e7, c[k]); }); // v9.1
    if (c.firstBonus > 0) out.firstBonus = n(c.firstBonus, 1e5);
    if (c.mats && typeof c.mats === "object") Object.keys(c.mats).forEach(function (id) { var v = n(c.mats[id], MAT_CAP); if (MAT_BY_ID[id] && v > 0) out.mats[id] = v; });
    if (Array.isArray(c.items)) out.items = c.items.slice(0, 20).map(function (it) { return srCleanItem(s, it); }).filter(Boolean);
    if (typeof c.qi === "number" && isFinite(c.qi) && c.qi >= 0) out.qi = Math.min(NUM_CAP, c.qi);
    if (Array.isArray(c.gear)) out.gear = c.gear.slice(0, 20).filter(function (g) { return g && typeof g.name === "string"; }).map(function (g) {
      return { name: g.name, rarity: String(g.rarity || ""), rarityIdx: Math.max(0, Math.min(RARITIES.length - 1, n(g.rarityIdx, RARITIES.length - 1))), set: SR_SETS[g.set] ? g.set : null, result: String(g.result || "") };
    });
    return out;
  }
  function srLoadRun(s, r) {
    if (!r || typeof r !== "object") return null;
    function num(v, dflt, max) { return typeof v === "number" && isFinite(v) && v >= 0 ? Math.min(max, v) : dflt; }
    var refund = function () { s.sr.keys = Math.min(SR_KEY_BANK, s.sr.keys + 1); addLog(s, "A Secret Realm run could not be restored — your key was returned.", "sr"); return null; };
    if (!SR_BY_ID[r.realm]) return refund();
    var tier = Math.floor(num(r.tier, 0, 1e7)), seed = typeof r.seed === "number" && isFinite(r.seed) ? r.seed | 0 : null;
    if (!(tier >= 1) || seed === null || !Array.isArray(r.path)) return refund();
    var map = srGenMap(r.realm, tier, seed), path = [];
    for (var i = 0; i < r.path.length; i++) { // the path must fit the regenerated map
      var c = r.path[i];
      if (typeof c !== "number" || c % 1 || i >= map.length) return refund();
      if (i === 0 ? !(c >= 0 && c < map[0].length) : map[i - 1][path[i - 1]].to.indexOf(c) < 0) return refund();
      path.push(c);
    }
    var run = { realm: r.realm, tier: tier, seed: seed, rs: typeof r.rs === "number" && isFinite(r.rs) ? r.rs | 0 : seed, path: path, row: path.length - 1, col: path.length ? path[path.length - 1] : 0 };
    run.boons = Array.isArray(r.boons) ? r.boons.filter(function (id, j, arr) { return findDef(SR_BOONS, id) && arr.indexOf(id) === j; }) : [];
    run.tal = Array.isArray(r.tal) ? r.tal.filter(function (id) { return !!findDef(SR_TALISMANS, id); }).slice(0, SR_TAL_MAX) : [];
    run.hp = Math.max(1, Math.min(srMaxHp(run), num(r.hp, 1, 1e4)));
    run.miasma = num(r.miasma, 0, 100); run.venom = Math.floor(num(r.venom, 0, 12)); run.debt = Math.floor(num(r.debt, 0, 15));
    run.spoils = num(r.spoils, 0, 1e6); run.t = num(r.t, 0, 1e9); run.kills = Math.floor(num(r.kills, 0, 1e6)); run.elites = Math.floor(num(r.elites, 0, 1e6));
    run.danger = Math.floor(num(r.danger, 0, 1e7)); run.buff = r.buff ? 1 : 0; run.chart = r.chart ? 1 : 0; run.rested = r.rested === true; run.autoT = 0;
    run.rb = typeof r.rb === "number" && isFinite(r.rb) ? Math.max(-1e6, Math.min(1e6, r.rb)) : null;
    run.mr = run.rb !== null && typeof r.mr === "number" && isFinite(r.mr) ? Math.max(0, Math.min(1e6, r.mr)) : 0; // v9.2 (absent: 0) // v8 runs carried pl (raw power): re-judged at the next fight
    run.mats = {};
    if (r.mats && typeof r.mats === "object") Object.keys(r.mats).forEach(function (id) { var v = Math.floor(num(r.mats[id], 0, MAT_CAP)); if (MAT_BY_ID[id] && v > 0) run.mats[id] = v; });
    run.items = Array.isArray(r.items) ? r.items.slice(0, 20).map(function (it) { return srCleanItem(s, it); }).filter(Boolean) : [];
    run.log = Array.isArray(r.log) ? r.log.filter(function (x) { return x && typeof x.msg === "string"; }).slice(0, SR_LOG_MAX).map(function (x) { return { msg: x.msg, type: String(x.type || "info") }; }) : [];
    run.last = null; run.room = null; run.fight = null; run.lastFight = null;
    Object.defineProperty(run, "_map", { value: map, enumerable: false, writable: true, configurable: true });
    Object.defineProperty(run, "_mapKey", { value: run.realm + ":" + run.tier + ":" + run.seed, enumerable: false, writable: true, configurable: true });
    var node = run.row >= 0 ? map[run.row][run.col] : null, rm = r.room, f = r.fight;
    if (node && rm && typeof rm === "object" && rm.t === node.t) { // a room waiting for a choice
      if (node.t === "trap") run.room = { t: "trap", opts: ["force", "circle"].concat(run.tal.indexOf("ward") >= 0 ? ["ward"] : []) };
      else if (node.t === "event" && SR_EVENT_BY_ID[rm.ev]) run.room = { t: "event", ev: rm.ev };
      else if (node.t === "treasure") run.room = { t: "treasure", boons: Array.isArray(rm.boons) ? rm.boons.filter(function (id, j, arr) { return findDef(SR_BOONS, id) && run.boons.indexOf(id) < 0 && arr.indexOf(id) === j; }).slice(0, 3) : [], loot: Math.floor(num(rm.loot, 2, 4)) || 2 };
      else if (node.t === "shrine") run.room = { t: "shrine" };
    }
    var battleNode = node && (node.t === "combat" || node.t === "elite" || node.t === "boss");
    if (node && f && typeof f === "object" && !f.done && (battleNode || node.t === "event")) {
      var kind = ["combat", "elite", "boss"].indexOf(f.kind) >= 0 ? f.kind : null;
      var ok = kind && (node.t === kind || node.t === "event" && kind === "elite") && typeof f.max === "number" && isFinite(f.max) && f.max > 0 && f.max <= SR_E_HP * SR_BOSS_HP &&
        typeof f.hp === "number" && isFinite(f.hp) && f.hp > 0 && f.hp <= f.max && typeof f.rel === "number" && isFinite(f.rel);
      if (ok) {
        var cd = f.cd && typeof f.cd === "object" ? f.cd : {};
        run.fight = { kind: kind, name: typeof f.name === "string" ? f.name.slice(0, 80) : SR_BY_ID[run.realm].elite.n, t: num(f.t, 0, SR_FIGHT_MAX), rel: Math.max(-1e6, Math.min(1e6, f.rel)), max: f.max, hp: f.hp,
          pt: num(f.pt, 0, 2), et: num(f.et, 0, 2), phase: Math.max(1, Math.min(3, Math.floor(num(f.phase, 1, 3)))), cd: { guard: num(cd.guard, 0, 20), strike: num(cd.strike, 0, 20), sig: num(cd.sig, 0, 20) },
          guard: num(f.guard, 0, 5), sig: num(f.sig, 0, 10), ch: num(f.ch, 0, 3), chT: num(f.chT, 6, 12), mt: num(f.mt, 0, 12), vt: num(f.vt, 0, 8), dt: num(f.dt, 0, 10), done: false, won: false,
          log: Array.isArray(f.log) ? f.log.filter(function (x) { return x && typeof x.msg === "string"; }).slice(0, SR_LOG_MAX).map(function (x) { return { t: num(x.t, 0, 1e4), msg: x.msg, type: String(x.type || "info") }; }) : [],
          hp0: num(f.hp0, run.hp, 1e4), buff: f.buff ? 1 : 0, taken: num(f.taken, 0, 1e6), manual: Math.floor(num(f.manual, 0, 1e9)) };
      } else if (battleNode) srStartFightFor(s, run, node.t); // junk fight: restart the battle from the saved HP
    } else if (battleNode && node.t === "boss") srStartFightFor(s, run, "boss"); // a won boss ends the run, so the lord still waits
    return run;
  }
  function srStartFightFor(s, run, kind) { var prev = s.sr.run; s.sr.run = run; srStartFight(s, kind); s.sr.run = prev; }
  function srOf(state) { return state.sr; }

  // ------------------------------------------------ Tribulation-side automation
  /* Perks from the Tribulation automation ladder (tBuy10 … tAutoDom). One throttled pass every TRIB_AUTO_INTERVAL s
     from tick() (and one bounded catch-up pass when offline gains are applied). Every category buys at most
     TRIB_AUTO_PER_PASS things per pass, cheapest first, and nothing here is destructive: no respecs, no dissolving,
     no salvaging, no physique switch, no path change, no raid reset, no learning of new nodes or scrolls.
     Reserves: Dao Marks keep TRIB_AUTO_MARK_RESERVE (a paid physique switch); qi keeps the breakthrough target
     (Qi Condensation only takes the surplus). Essence and Merit gate nothing else, so they are spent freely.
     Ascension purchases (acupoints, awakenings, engraving sockets) wait until no trial is being fought. */
  var TRIB_AUTO_INTERVAL = 1, TRIB_AUTO_PER_PASS = 5, TRIB_AUTO_OFFLINE_PASS = 200, TRIB_AUTO_COND_SEC = 5, TRIB_AUTO_MARK_RESERVE = ASC_PHYS_SWITCH_MARKS;
  var TRIB_AUTO_ACH = ["tBuy10", "tBuyMax", "tAutoTree", "tAutoSkill", "tAutoCond", "tAutoMer", "tAutoEng", "tAutoAwk", "tAutoDom"];
  var TRIB_AUTO_KEYS = ["tree", "skill", "cond", "node", "engrave", "awaken", "domain"];
  function tribAutoOf(state) {
    if (!state.tribAuto || typeof state.tribAuto !== "object") state.tribAuto = { timer: 0, condT: 0, counts: {} };
    if (!state.tribAuto.counts) state.tribAuto.counts = {};
    return state.tribAuto;
  }
  /* Tree nodes whose effect is already at its cap from the tree alone (buying more would be wasted). */
  function tribNodeCapped(state, id) {
    var L = getTribLevel(state, id);
    if (id === "bones") return 1 - Math.pow(0.92, L) >= 0.9;
    if (id === "mind") return 1 - Math.pow(0.9, L) >= 0.9;
    return false;
  }
  /* Bulk buys for the leveled Tribulation sinks (n = number, all-or-nothing, or "max"). Return levels bought. */
  function buyTribUpgradeBulk(state, id, n) {
    var d = findDef(TRIB_UPGRADES, id), t = state.trib;
    if (!d || !t.unlocked) return 0;
    var have = t.levels[id] | 0, budget = finiteOr(t.essence, 0), count, cost;
    if (n === "max") { var m = maxAffordable(d, have, budget, 1000); count = m.count; cost = m.cost; }
    else { count = Math.max(0, Math.min(1000, Math.floor(finiteOr(n, 0)))); cost = bulkCost(d, have, count); if (!(cost <= budget)) return 0; }
    if (!count || !isFinite(cost)) return 0;
    t.essence = Math.max(0, budget - cost);
    t.levels[id] = have + count;
    if (d.element && !t.attune) t.attune = id;
    return count;
  }
  function upgradeTribSkillBulk(state, id, n) {
    var d = findDef(TRIB_SKILLS, id), t = state.trib, b = CB_TRIB_BOOK[id];
    if (!d || !b || !t.unlocked || !skillUnlocked(state, id) || !cbSkills(state)[b]) return 0; // learning stays a single, deliberate click
    var want = n === "max" ? 1000 : Math.max(0, Math.min(1000, Math.floor(finiteOr(n, 0))));
    if (n !== "max") { var st = cbSkills(state)[b], sum = 0; for (var i = 0; i < want; i++) sum += cbLevelCost(st.lv + i); if (!(cbState(state).insight >= sum)) return 0; }
    var count = 0; while (count < want && cbLevelSkill(state, b)) count++;
    return count;
  }
  /* Buy Max on a Dao Domain: its next nodes in order while Merit lasts. */
  function buyDomainMax(state, id) { var k = 0; while (k < 10 && buyDomainNode(state, id)) k++; return k; }
  function tribFightLive(state) { var f = state.trib && state.trib.fight; return !!(f && !f.done); }
  /* Cheapest owned, uncapped tree node ({ id, cost } or null). */
  function autoTreePick(state) {
    var best = null;
    TRIB_UPGRADES.forEach(function (u) {
      if (!(getTribLevel(state, u.id) >= 1) || tribNodeCapped(state, u.id)) return;
      var c = tribUpgradeCost(state, u.id);
      if (isFinite(c) && (!best || c < best.cost)) best = { id: u.id, cost: c };
    });
    return best;
  }
  function autoSkillPick(state) {
    var best = null, t = state.trib;
    TRIB_SKILLS.forEach(function (k) {
      if (!(tribBookLv(state, k.id) >= 1) || !skillUnlocked(state, k.id)) return;
      var c = tribSkillCost(state, k.id);
      if (isFinite(c) && (!best || c < best.cost)) best = { id: k.id, cost: c };
    });
    return best;
  }
  /* Cheapest acupoint that can be opened now without touching the Mark reserve; rival keystones are skipped. */
  function autoNodePick(state) {
    var best = null, avail = marksAvailable(state);
    MERIDIANS.forEach(function (m) {
      for (var i = 0; i <= 5; i++) {
        var id = nodeId(m, i);
        if (nodeOwned(state, id)) continue;
        if (i === 5 && m.key.excl) break; // mutually exclusive keystone: the player's call
        if (nodeBlock(state, id)) break; // chain order: nothing further along this meridian either
        var c = nodeCost(state, id);
        if (avail - c.marks + 1e-9 >= TRIB_AUTO_MARK_RESERVE && (!best || c.marks < best.cost)) best = { id: id, cost: c.marks };
        break; // only the next acupoint of each meridian is open-able
      }
    });
    return best;
  }
  function autoAwakenPick(state) {
    var t = state.trib, list = TRIB_ARTIFACTS.filter(function (x) { return !awakenBlock(state, x.id); });
    if (!list.length || marksAvailable(state) - awakenCost(state).marks + 1e-9 < TRIB_AUTO_MARK_RESERVE) return null;
    list.sort(function (x, y) { return (y.id === t.artifact) - (x.id === t.artifact) || (t.artifacts[y.id] | 0) - (t.artifacts[x.id] | 0); });
    return list[0].id;
  }
  /* Fill empty sockets (equipped artifact first) with the strongest loose engraving. Returns engravings socketed. */
  function autoEngraveFill(state, limit) {
    var a = ascOf(state), t = state.trib, n = 0;
    if (!a || !a.unlocked) return 0;
    var arts = TRIB_ARTIFACTS.filter(function (x) { return a.awakened[x.id]; }).map(function (x) { return x.id; });
    arts.sort(function (x, y) { return (y === t.artifact) - (x === t.artifact); });
    arts.forEach(function (art) {
      for (var slot = 0; slot < artifactSockets(state, art) && n < limit; slot++) {
        var cur = (a.sockets[art] || [])[slot];
        if (cur !== null && cur !== undefined && findEngraving(state, cur)) continue;
        var free = a.engravings.filter(function (e) { return !engravingSocketOf(state, e.id); });
        if (!free.length) return;
        free.sort(function (x, y) { return y.value / engBase(y.stat) - x.value / engBase(x.stat) || y.grade - x.grade || x.id - y.id; });
        if (socketEngraving(state, art, slot, free[0].id)) n++;
      }
    });
    return n;
  }
  function autoDomainPick(state) {
    var n = state.nh, best = null;
    if (!n || !n.unlocked) return null;
    [n.path, n.path2].forEach(function (id) {
      if (!id || !findDomain(id) || domainNodeBlock(state, id)) return;
      var c = domainNodeCost(domainNodes(state, id), state);
      if (!best || c < best.cost) best = { id: id, cost: c };
    });
    return best;
  }
  /* Qi Condensation reserve: the next breakthrough's qi target (with its pill's refining qi) and, while technique
     auto-buy is on, 10× the cheapest technique. */
  function autoCondReserve(state) {
    var thr = state.realm < REALMS.length - 1 ? breakthroughQiTarget(state) : 0, r = isFinite(thr) ? thr : 0;
    if (perkActive(state, "autoBuyQi")) { var c = cheapest(QI_UPGRADES, state.qiUpgrades).cost; if (isFinite(c)) r += 10 * c; }
    return Math.max(0, finiteOr(r, 0));
  }
  /* One automation pass. limit = purchases per category (default TRIB_AUTO_PER_PASS). Returns counts bought. */
  function tribAutoBuy(state, limit, condNow) {
    limit = limit || TRIB_AUTO_PER_PASS;
    var out = { tree: 0, skill: 0, cond: 0, node: 0, engrave: 0, awaken: 0, domain: 0 }, t = state.trib, i, p;
    if (t && t.unlocked) {
      if (perkActive(state, "autoTribTree")) for (i = 0; i < limit; i++) { p = autoTreePick(state); if (!p || !(t.essence >= p.cost) || !buyTribUpgrade(state, p.id)) break; out.tree++; }
      if (perkActive(state, "autoTribSkill")) for (i = 0; i < limit; i++) { p = autoSkillPick(state); if (!p || !(cbState(state).insight >= p.cost) || !upgradeTribSkill(state, p.id)) break; out.skill++; }
      if (ascUnlocked(state) && !tribFightLive(state)) {
        if (perkActive(state, "autoAscNode")) for (i = 0; i < limit; i++) { p = autoNodePick(state); if (!p || !buyAscNode(state, p.id)) break; out.node++; }
        if (perkActive(state, "autoAwaken")) for (i = 0; i < limit; i++) { p = autoAwakenPick(state); if (!p || !awakenArtifact(state, p)) break; out.awaken++; }
        if (perkActive(state, "autoEngrave")) out.engrave = autoEngraveFill(state, limit * 4);
      }
    }
    if (perkActive(state, "autoDomain")) for (i = 0; i < limit; i++) { p = autoDomainPick(state); if (!p || !buyDomainNode(state, p.id)) break; out.domain++; }
    if (condNow && perkActive(state, "autoQiCond") && qiCondUnlocked(state)) {
      var sur = finiteOr(state.qi, 0) - autoCondReserve(state);
      if (sur > 0 && isFinite(sur)) { state.qi = Math.max(0, state.qi - sur); if (condenseQiAmount(state, sur, true) > 0) out.cond = 1; }
    }
    var ta = tribAutoOf(state);
    TRIB_AUTO_KEYS.forEach(function (k) { if (out[k]) ta.counts[k] = Math.min(NUM_CAP, finiteOr(ta.counts[k], 0) + out[k]); });
    return out;
  }
  /* Throttled driver called from tick(). */
  function tribAutoStep(state, dt) {
    var ta = tribAutoOf(state);
    ta.timer = finiteOr(ta.timer, 0) + dt; ta.condT = finiteOr(ta.condT, 0) + dt;
    if (ta.timer < TRIB_AUTO_INTERVAL) return null;
    ta.timer = 0;
    var cond = ta.condT >= TRIB_AUTO_COND_SEC;
    if (cond) ta.condT = 0;
    return tribAutoBuy(state, TRIB_AUTO_PER_PASS, cond);
  }
  /* Load-time recognition of the automation ladder (existing saves see their earned perks at once). */
  function recogniseTribAuto(state, now) {
    var fresh = [];
    ACHIEVEMENTS.forEach(function (a) {
      if (TRIB_AUTO_ACH.indexOf(a.id) < 0 || isUnlocked(state, a.id) || !achievementProgress(state, a).done) return;
      state.achievements[a.id] = now || Date.now();
      if (state.achUnseen.indexOf(a.id) < 0) state.achUnseen.push(a.id);
      var pk = findPerk(a.reward.perk);
      if (pk && pk.toggle && typeof state.perkToggles[pk.id] !== "boolean") state.perkToggles[pk.id] = !!pk.def;
      addLog(state, "Achievement — " + a.name + " recognised! " + rewardText(a.reward) + ".", "ach");
      fresh.push(a);
    });
    return fresh;
  }

  // ========================================================== Unified Combat 武 (v9.5 — UNIFIED-COMBAT-PLAN.md U0–U7)
  /* One shared Combat Book (state.cb) and one skill kernel for every mode. Decisions final (plan §11):
     · The Book's skills are the Court skill store (nh.r2.skills, promoted): levels / rarity / mastery are shared. A Default
       loadout + Battle Scroll is inherited by every mode; Martial Trials / Tribulation / Ascent / Secret Realms may override
       it; raids keep their own loadout + presets (the raid override).
     · Old-kit techniques keep their exact old effects in their home mode ("native" skills: Thunder Palm, Guard Stance, Purify,
       Five-Element Cycle, Heaven-Severing Sword in Tribulation; Iron Guard / Heaven-Splitting Strike in Secret Realms).
     · Balance anchor: a basic strike is always exactly one old strike. A damaging skill beat deals 1 + λ·(m − 1) strikes and
       off-beat damage (burns, reactions, detonations) λ·m, with λ chosen so the loadout's mean per-beat output is
       F = max(1, softcap(Φ_build / Φ_standard)), capped at +0.15 log. Φ = mean strikes per beat on a dummy (the rotation
       table), the standard = the skills your progress grants at Lv 1 with the automatic Scroll. So the standard loadout keeps
       today's clear times, 1-swing farms stay 1 swing, and a good build is worth up to +0.15 log.
     · Stage farming runs the kernel as a stream (HQ / cooldowns carry across foes, never saved); estimators / offline use the
       cached rotation table (offline efficiency stays 50%). */
  var CB = { HQ_MAX: 100, HQ_START: 50, HQ_REGEN: 4, HQ_BASIC: 6, CRIT: 0.1, CRIT_MULT: 2, CRIT_RESET: 5, AURA_T: 6, CYCLE_T: 12, POISE: 100,
    STAGGER: 3, STAG_MULT: 1.5, UCAP_LOG: 0.12, WARM: 40, BEATS: 240, OFFS: 40, SIG_CD: 30, INS_BASE: 5, INS_GROWTH: 1.15, MAST_CASTS: 50,
    NUKE_EVERY: 12, NUKE_CAST: 2.5, NUKE_BLOWS: 2 };
  var CB_MODES = ["def", "main", "trib", "nh", "sr"];
  var CB_MODE_NAME = { def: "Default", main: "Martial Trials", trib: "Tribulation", nh: "Nine Heavens Ascent", sr: "Secret Realms", raid: "Court Raids" };
  var CB_NATIVE = { trib: { palm: "palm", guard: "guard", pureHeart: "purify", cycle: "cycle", heavenSplit: "sever" }, sr: { guard: "guard", courtBreak: "strike" } };
  var CB_TRIB_BOOK = { palm: "palm", guard: "guard", purify: "pureHeart", cycle: "cycle", sever: "heavenSplit" };
  var CB_NH_EL = ["metal", "wood", "water", "fire", "earth"];
  var CB_SR_EL = { misty: "wood", sword: "metal", blood: "fire", star: "water", void: "earth" };
  /* Skills your progress grants (Lv 1): the unlock curve of plan §5. */
  var CB_GRANTS = [
    { id: "slash", r: 0, why: "the stage-10 boss" }, { id: "guard", r: 1 }, { id: "palm", r: 1, stage: 100 }, { id: "thousand", r: 2 },
    { id: "flameLotus", r: 3 }, { id: "pureHeart", r: 3 }, { id: "needle", r: 4 }, { id: "frostLotus", r: 4 }, { id: "courtBreak", r: 5 },
    { id: "bell", r: 5 }, { id: "heavenSplit", r: 6 }, { id: "drum", r: 7 }, { id: "thunderSeal", r: 8 }
  ];
  var CB_CIRCLE = [["slash", "guard", "palm", "thousand", "sweep", "cloud"], ["flameLotus", "frostLotus", "needle", "pureHeart", "courtBreak", "bell", "springRain", "rootbind"],
    ["thunderSeal", "drum", "gaze", "echo", "qiTide", "voidStep", "bloodDrink", "wheel", "starPluck", "charge"]];
  var CB_AUTO_ORDER = ["slash", "guard", "thousand", "flameLotus", "courtBreak", "palm", "needle", "pureHeart", "frostLotus", "bell", "charge", "thunderSeal", "drum", "gaze",
    "starPluck", "bloodDrink", "wheel", "springRain", "sweep", "echo", "qiTide", "rootbind", "voidStep", "cloud", "cycle"];
  var CB_ULT_ORDER = ["heavenSplit", "chaos", "nineDragon", "undyingLotus"];
  var CB_CONDS = { always: 1, casting: 1, castLeft: 1, shield: 1, poise: 1, staggered: 1, notStaggered: 1, aura: 1, marks: 1, adds: 1, enrage: 1, hp: 1, hq: 1, hqBelow: 1,
    curses: 1, burning: 1, noBuff: 1, ready: 1, time: 1, mirror: 1, align: 1, smart: 1, phased: 1 };
  function createCbState() {
    return { v: 1, rev: 0, insight: 0, loadouts: { def: null, main: null, trib: null, nh: null, sr: null }, scrolls: { def: null, main: null, trib: null, nh: null, sr: null },
      auto: { main: true, trib: true, nh: true, sr: true }, bossCtl: false, seen: false, legacy: null,
      grants: { h: 0, trib: 0, nh: 0, sr: 0 }, stats: { casts: 0, insight: 0, levels: 0, granted: 0 } };
  }
  function cbState(state) { if (!state.cb || state.cb.v !== 1) state.cb = createCbState(); return state.cb; }
  function cbSkills(state) { return raid2(state).skills; }
  function cbTouch(state) { cbState(state).rev++; }
  /* The unlock curve (plan §5). */
  function cbFeat(state) {
    var r = state.realm | 0, ms = finiteOr(state.combat && state.combat.maxStage, 1), on = ms > 10 || r > 0;
    var slots = !on ? 0 : r >= 8 ? 8 : r >= 7 ? 7 : r >= 6 ? 6 : r >= 5 ? 5 : r >= 3 ? 4 : r >= 2 ? 3 : r >= 1 ? 2 : 1;
    var edit = r >= 2 || (r >= 1 && ms > 100);
    var extra = state.nh && state.nh.r2 && raidsUnlocked(state) ? Math.max(0, raidRuleSlots(state) - 3) : 0;
    return { on: on, slots: slots, edit: edit, rules: !on ? 0 : edit ? Math.min(16, 2 + Math.max(0, r - 1) + extra) : 12, conds: edit ? (r >= 4 ? 3 : r >= 2 ? 2 : 1) : 3,
      marks: r >= 2, react: r >= 3, res: r >= 4, stag: r >= 5, ult: r >= 6, frame: r >= 3, presets: r >= 5 };
  }
  function cbFeatKey(F) { return [F.slots, F.edit ? 1 : 0, F.rules, F.conds, F.marks ? 1 : 0, F.react ? 1 : 0, F.res ? 1 : 0, F.stag ? 1 : 0, F.ult ? 1 : 0].join(""); }
  function cbUnlockNext(state) {
    var r = state.realm | 0, ms = finiteOr(state.combat.maxStage, 1);
    if (!(ms > 10 || r > 0)) return "Defeat the stage-10 boss to open the Combat Book (Sword Qi Slash, 1 slot).";
    if (r < 1) return "Qi Condensation: a 2nd slot and Heavenly Guard.";
    if (!(r >= 2 || ms > 100)) return "Reach stage 100 in Qi Condensation to edit your Battle Scroll.";
    var nx = [[2, "Foundation: 3 slots, Sword Marks"], [3, "Core Formation: 4 slots, reactions, the companion frame"], [4, "Nascent Soul: resonances, 3 conditions"], [5, "Soul Transformation: 5 slots, stagger, presets"], [6, "Immortal Ascension: 6 slots and the ultimate slot"], [7, "7 slots"], [8, "8 slots"]];
    for (var i = 0; i < nx.length; i++) if (r < nx[i][0]) return nx[i][1] + ".";
    return "All Combat Book features are open.";
  }
  // ---- Insight 悟 (Martial Insight) and mastery
  function cbLevelCost(lv) { return Math.ceil(Math.min(1e15, CB.INS_BASE * Math.pow(CB.INS_GROWTH, Math.min(2000, Math.max(1, lv) - 1)))); }
  function cbSkillCost(state, id) { var st = cbSkills(state)[id]; return st ? cbLevelCost(st.lv) : Infinity; }
  function cbLevelSkill(state, id) {
    var st = cbSkills(state)[id], cb = cbState(state); if (!st || !RAID_SK[id]) return false;
    var c = cbLevelCost(st.lv); if (!(cb.insight >= c)) return false;
    cb.insight -= c; st.lv = Math.min(1e6, st.lv + 1); cb.stats.levels++; cbTouch(state);
    return true;
  }
  function earnInsight(state, n, why) {
    if (!(n > 0) || !cbFeat(state).on) return 0;
    var cb = cbState(state), g = Math.floor(n); if (!(g > 0)) return 0;
    cb.insight = Math.min(1e15, finiteOr(cb.insight, 0) + g); cb.stats.insight = Math.min(1e15, cb.stats.insight + g);
    return g;
  }
  function cbMastery(state, id) {
    var st = cbSkills(state)[id], cb = cbState(state); if (!st) return;
    cb.stats.casts++;
    st.u = (st.u | 0) + 1;
    if (st.u >= CB.MAST_CASTS) { st.u = 0; st.m = Math.min(1e6, (st.m | 0) + 1); }
  }
  // ---- skills: grants and progress
  function cbGrant(state, id, why, quiet) {
    var sk = cbSkills(state), d = RAID_SK[id]; if (!d) return null;
    var cb = cbState(state), st = sk[id];
    if (!st) { sk[id] = { lv: 1, rar: 0, xp: 0, m: 0 }; cb.stats.granted++; cbTouch(state); if (!quiet) addLog(state, "Combat Book — " + d.n + " learned" + (why ? " (" + why + ")" : "") + ".", "info"); return { id: id, fresh: true }; }
    st.xp = Math.min(1e9, (st.xp | 0) + 1);
    while (st.rar < 3 && st.xp >= RAID_RAR_XP[st.rar + 1]) { st.rar++; cbTouch(state); if (!quiet) addLog(state, d.n + " rises to " + RAID_RARITY[st.rar].n + " rarity.", "info"); }
    return { id: id, fresh: false, rar: st.rar };
  }
  function cbProgressSet(state) {
    var r = state.realm | 0, ms = finiteOr(state.combat.maxStage, 1), out = [];
    if (!(ms > 10 || r > 0)) return out;
    CB_GRANTS.forEach(function (g) { if (r >= g.r && (!g.stage || r >= 2 || ms > g.stage)) out.push(g.id); });
    return out;
  }
  function cbCircle(state) { var r = state.realm | 0; return r >= 6 ? 2 : r >= 3 ? 1 : 0; }
  /* A skill from a first clear: the first unowned skill of your circle (deterministic order), else a copy that feeds rarity. */
  function cbRollDrop(state, seed, why, quiet) {
    var sk = cbSkills(state), pool = [];
    for (var c = 0; c <= cbCircle(state); c++) pool = pool.concat(CB_CIRCLE[c]);
    var un = pool.filter(function (id) { return !sk[id]; }), src = un.length ? un : pool;
    var h = Math.abs(Math.floor(seed * 2654435761) % 1000003);
    return cbGrant(state, src[h % src.length], why, quiet);
  }
  /* Called on load and once a second: progress grants (§5) and first-clear drops (every 100 stages past 100, each Tribulation tier,
     each Ascent heaven, Secret Realm best tiers). */
  function cbCheckSources(state, quiet) {
    var cb = cbState(state), F = cbFeat(state), got = [];
    if (!F.on) return got;
    cbProgressSet(state).forEach(function (id) { if (!cbSkills(state)[id]) { cbGrant(state, id, id === "slash" ? "the stage-10 boss" : "your realm", quiet); got.push(id); } });
    if (state.trib.unlocked) ["palm", "guard", "pureHeart"].forEach(function (id) { if (!cbSkills(state)[id]) { cbGrant(state, id, "Tribulation", quiet); got.push(id); } }); // the old starting kit
    if (state.trib.unlocked && state.trib.ladder >= 7 && !cbSkills(state).cycle) { cbGrant(state, "cycle", "Tribulation", quiet); got.push("cycle"); }
    if (raidsUnlocked(state)) RAID_START_KIT.forEach(function (id) { if (!cbSkills(state)[id]) { cbGrant(state, id, "Court Raids", quiet); got.push(id); } });
    var h = Math.floor(Math.max(0, finiteOr(state.combat.maxStage, 1) - 1) / 100);
    if (h - cb.grants.h > 200) { // a huge jump (dev tools, extreme saves): the first-clear drops beyond the last 200 are rolled up into Insight
      var a0 = cb.grants.h, b0 = h - 200; earnInsight(state, Math.min(1e15, 2 * (b0 - a0) + (b0 * b0 - a0 * a0) / 20), "stage"); cb.grants.h = b0;
    }
    while (cb.grants.h < h) { cb.grants.h++; if (cb.grants.h >= 2) { var r = cbRollDrop(state, cb.grants.h, "stage " + cb.grants.h * 100 + " first clear", quiet); if (r) got.push(r.id); earnInsight(state, 2 + Math.floor(cb.grants.h / 10), "stage"); } }
    var tt = state.trib.unlocked ? Math.floor((state.trib.ladder | 0) / 8) : 0; if (tt - cb.grants.trib > 200) cb.grants.trib = tt - 200;
    while (cb.grants.trib < tt) { cb.grants.trib++; var r2 = cbRollDrop(state, 7919 * cb.grants.trib, "Tribulation tier " + cb.grants.trib, quiet); if (r2) got.push(r2.id); }
    var nh = state.nh && state.nh.unlocked ? heavensCleared(state) : 0; if (nh - cb.grants.nh > 200) cb.grants.nh = nh - 200;
    while (cb.grants.nh < nh) { cb.grants.nh++; var r3 = cbRollDrop(state, 104729 * cb.grants.nh, "heaven " + cb.grants.nh, quiet); if (r3) got.push(r3.id); }
    var sb = 0; if (state.sr && state.sr.unlocked) SR_REALMS.forEach(function (R) { sb += Math.floor(srBest(state, R.id) / 5); });
    if (sb - cb.grants.sr > 200) cb.grants.sr = sb - 200;
    while (cb.grants.sr < sb) { cb.grants.sr++; var r4 = cbRollDrop(state, 15485863 * cb.grants.sr, "Secret Realm mastery", quiet); if (r4) got.push(r4.id); }
    return got;
  }
  // ---- loadouts
  function cbNativeOk(state, mode, id) {
    var n = (CB_NATIVE[mode] || {})[id]; if (!n) return true;
    if (mode === "trib") return skillUnlocked(state, n) && (n !== "sever" || true);
    return true;
  }
  /* The automatic loadout: native techniques of the mode first, then the priority list, one ultimate. */
  function cbAutoLoadout(state, mode, owned, slots, ultOk) {
    var nat = CB_NATIVE[mode] || {}, ids = [];
    if (mode === "trib") Object.keys(nat).forEach(function (id) { if (owned[id] && !RAID_SK[id].ult && cbNativeOk(state, mode, id) && ids.length < slots) ids.push(id); });
    CB_AUTO_ORDER.forEach(function (id) { if (owned[id] && ids.indexOf(id) < 0 && ids.length < slots && (id !== "cycle" || mode === "trib")) ids.push(id); });
    var ult = null;
    if (ultOk) CB_ULT_ORDER.forEach(function (id) { if (!ult && owned[id]) ult = id; });
    if (mode === "trib" && !ult && owned.heavenSplit && cbNativeOk(state, mode, "heavenSplit") && ascUnlocked(state)) ult = "heavenSplit";
    return { ids: ids, ult: ult };
  }
  function cbSlotsFor(state, mode) {
    var F = cbFeat(state);
    return mode === "trib" && state.trib.unlocked ? Math.min(8, Math.max(F.slots, getTribSkillSlots(state))) : F.slots;
  }
  function cbUltOk(state, mode) { return cbFeat(state).ult || (mode === "trib" && ascUnlocked(state)); }
  function cbLoadout(state, mode) {
    var cb = cbState(state), L = mode !== "def" && cb.loadouts[mode] || cb.loadouts.def;
    if (L) return L;
    return cbAutoLoadout(state, mode === "def" ? "def" : mode, cbSkills(state), cbSlotsFor(state, mode), cbUltOk(state, mode));
  }
  function cbInherits(state, mode) { return mode !== "def" && !cbState(state).loadouts[mode]; }
  function cbSetLoadout(state, mode, ids, ult) {
    if (CB_MODES.indexOf(mode) < 0) return null;
    var cb = cbState(state), sk = cbSkills(state), slots = cbSlotsFor(state, mode);
    if (ids === null) { cb.loadouts[mode] = null; cbTouch(state); return null; }
    var L = { ids: (ids || []).filter(function (id, i, a) { return RAID_SK[id] && !RAID_SK[id].ult && !RAID_SK[id].bookOnly || id === "cycle"; })
      .filter(function (id, i, a) { return sk[id] && a.indexOf(id) === i; }).slice(0, slots), ult: ult && RAID_SK[ult] && RAID_SK[ult].ult && sk[ult] ? ult : null };
    cb.loadouts[mode] = L; cbTouch(state);
    return L;
  }
  function cbCleanRules(rules, cap, ccap) {
    return (Array.isArray(rules) ? rules : []).filter(function (x) { return x && RAID_SK[x.s]; }).slice(0, Math.min(64, cap || 64)).map(function (x) {
      return { s: x.s, c: (Array.isArray(x.c) ? x.c : []).filter(function (c) { return c && CB_CONDS[c.k]; }).slice(0, ccap || 3).map(function (c) {
        if (c.k === "smart" || c.k === "phased") return { k: c.k };
        var d = RAID_COND_BY_K[c.k], v = c.v;
        if (!d) return { k: c.k };
        if (Array.isArray(d.v)) v = d.v.indexOf(v) >= 0 ? v : d.v[0];
        else if (d.v === "skill") v = RAID_SK[v] ? v : "guard";
        else if (typeof d.v === "number") v = Math.max(0, Math.min(1e6, finiteOr(+v, d.v)));
        else v = undefined;
        return v === undefined ? { k: c.k } : { k: c.k, v: v };
      }) };
    });
  }
  function cbSetRules(state, mode, rules) {
    if (CB_MODES.indexOf(mode) < 0) return null;
    var cb = cbState(state), F = cbFeat(state);
    if (rules === null) { cb.scrolls[mode] = null; cbTouch(state); return null; }
    cb.scrolls[mode] = cbCleanRules(rules, F.rules, F.conds); cbTouch(state);
    return cb.scrolls[mode];
  }
  /* The suggested Scroll: native techniques on their old smart logic, then the Court suggestion for the rest. */
  function cbSuggest(state, mode, ids, ult, cap, ccap) {
    var nat = CB_NATIVE[mode] || {}, out = [], all = ids.concat(ult ? [ult] : []);
    all.forEach(function (id) { if (nat[id]) out.push({ s: id, c: [{ k: "smart" }] }); });
    var gen = ids.filter(function (id) { return !nat[id]; }), gu = ult && !nat[ult] ? ult : null, core = [], fill = [];
    raidSuggest(state, gen, gu, 64, ccap || 3).forEach(function (r) {
      if (r.s === "step" || !RAID_SK[r.s] || nat[r.s]) return;
      if (r.c.some(function (c) { return !CB_CONDS[c.k] || c.k === "adds"; })) return;
      var f = r.c.length === 1 && r.c[0].k === "always" && RAID_SK[r.s].dmg > 0 && !RAID_SK[r.s].ult;
      (f ? fill : core).push(r);
    });
    if (all.indexOf("cycle") >= 0 && !nat.cycle) core.push({ s: "cycle", c: [{ k: "always" }] });
    // few rule slots: keep room for the damage fillers (as the Court suggestion does), natives always first
    var room = Math.max(0, (cap || 64) - out.length), keep = Math.min(fill.length, room <= 4 ? Math.min(2, room) : Math.min(4, Math.ceil(room / 2)));
    return out.concat(core.slice(0, Math.max(0, room - keep))).concat(fill.slice(0, room - Math.min(core.length, Math.max(0, room - keep))));
  }
  function cbRulesFor(state, mode, B) {
    var cb = cbState(state), F = B.F, out = null;
    if (F.edit) { var r = mode !== "def" && cb.scrolls[mode] || cb.scrolls.def; if (r) out = r.slice(0, F.rules); }
    if (!out) return cbSuggest(state, mode, B.load, B.ult, F.edit ? F.rules : 64, F.conds);
    // native techniques never go silent: a missing native gets its smart rule in front (outside the rule cap)
    var add = [];
    B.all.forEach(function (id) { if (B.nat[id] && !out.some(function (x) { return x.s === id; })) add.push({ s: id, c: [{ k: "smart" }] }); });
    return add.length ? add.concat(out) : out;
  }
  // ---- the build: static per fight (U0 shares the resonance helper with raids)
  function cbRes(all) {
    var el = { metal: 0, wood: 0, water: 0, fire: 0, earth: 0 }, role = {};
    all.forEach(function (id) { var s = RAID_SK[id]; if (el[s.el] !== undefined) el[s.el]++; role[s.role] = (role[s.role] || 0) + 1; });
    var res = [], tier = {};
    RAID_ELEMS.forEach(function (e) { var t = el[e] >= 4 ? 3 : el[e] >= 3 ? 2 : el[e] >= 2 ? 1 : 0; tier[e] = t; for (var i = 0; i < t; i++) res.push({ kind: "el", key: e, tier: i + 1, n: RAID_EL[e].n + " " + (i + 2), t: RAID_RES_EL[e][i] }); });
    var rr = {};
    Object.keys(RAID_RES_ROLE).forEach(function (k) { if ((role[k] || 0) >= RAID_RES_ROLE[k].n) { rr[k] = true; res.push({ kind: "role", key: k, n: k.charAt(0).toUpperCase() + k.slice(1) + " " + RAID_RES_ROLE[k].n, t: RAID_RES_ROLE[k].t }); } });
    return { el: el, role: role, tier: tier, rr: rr, res: res };
  }
  function cbBuild(state, mode, o) {
    o = o || {};
    var F = cbFeat(state), sk = cbSkills(state), nat = CB_NATIVE[mode] || {};
    var L = o.loadout ? { ids: o.loadout, ult: o.ult || null } : cbLoadout(state, mode);
    var slots = o.slots || cbSlotsFor(state, mode), has = function (id) { return o.anySkill || !!sk[id]; };
    var ids = (L.ids || []).filter(function (id, i, a) { return RAID_SK[id] && !RAID_SK[id].ult && a.indexOf(id) === i && has(id) && cbNativeOk(state, mode, id) && (id !== "cycle" || mode === "trib" || true); }).slice(0, slots);
    var ult = L.ult && RAID_SK[L.ult] && RAID_SK[L.ult].ult && has(L.ult) && (F.ult || (nat[L.ult] && cbNativeOk(state, mode, L.ult) && ascUnlocked(state))) ? L.ult : null;
    var all = ids.concat(ult ? [ult] : []), extra = [];
    // Secret Realms: Iron Guard / Heaven-Splitting Strike are run techniques, always at hand (outside the slots)
    if (mode === "sr") Object.keys(nat).forEach(function (id) { if (all.indexOf(id) < 0) { all.push(id); extra.push(id); } });
    var R = cbRes(F.res ? all.filter(function (id) { return !nat[id]; }) : []);
    var B = { mode: mode, F: F, load: ids, ult: ult, all: all, nat: nat, el: R.el, tier: R.tier, rr: R.rr, res: R.res,
      crit: CB.CRIT, critMult: CB.CRIT_MULT, critEvery: CB.CRIT_RESET, cdr: 1 + (R.tier.water >= 3 ? 0.15 : 0),
      hqRegen: CB.HQ_REGEN * (R.tier.water >= 1 ? 1.25 : 1), markMax: R.tier.metal >= 1 ? 7 : 5,
      poiseMult: (R.tier.earth >= 1 ? 1.25 : 1) * (R.rr["break"] ? 1.3 : 1), healMult: (R.tier.wood >= 1 ? 1.25 : 1) * (R.rr.heal ? 1.3 : 1),
      burstMult: (R.rr.burst ? 1.15 : 1) * (R.tier.fire >= 3 ? 1.3 : R.tier.fire >= 2 ? 1.15 : 1), stagger: CB.STAGGER + (R.tier.earth >= 2 ? 1 : 0),
      echo: all.indexOf("echo") >= 0, extra: extra, sk: {} };
    all.forEach(function (id) {
      var s = RAID_SK[id], st = o.anySkill ? { lv: o.skillLv || 1, rar: o.skillRar || 0 } : sk[id] || (extra.indexOf(id) >= 0 ? { lv: 1, rar: 0 } : null), lv = st ? st.lv : 1, n = nat[id] || null;
      var cost = n ? 0 : s.cost * (lv >= 100 ? 0.6 : lv >= 10 ? 0.8 : 1), cd = s.cd * (lv >= 25 ? 0.85 : 1);
      if (s.role === "defense" && R.rr.defense) cd *= 0.75;
      B.sk[id] = { id: id, s: s, cost: Math.round(cost), cd: Math.max(1, cd / B.cdr), mult: raidSkillMult(st), lv: lv, rar: st ? st.rar | 0 : 0, nat: n, beat: !n && (s.dmg > 0 || !!s.echo) };
    });
    return B;
  }
  // ---- rotation tables (dummy sims, cached per build signature) and the normalisation λ
  var cbTabCache = {}, cbTabKeys = [];
  function cbBuildKey(mode, B, rules) {
    return mode + "|" + B.all.map(function (id) { var k = B.sk[id]; return id + ":" + k.mult.toFixed(5) + ":" + k.cost + ":" + k.cd.toFixed(3) + (k.nat ? "n" : ""); }).join(",") + "|" +
      JSON.stringify(rules) + "|" + cbFeatKey(B.F) + "|" + B.hqRegen + B.burstMult + B.poiseMult + B.markMax;
  }
  var CB_BEAT_SEC = { main: 0.8, trib: 0.8, nh: 1, sr: 1, def: 0.8 };
  function cbTable(state, mode, B, rules) {
    var key = cbBuildKey(mode, B, rules);
    if (cbTabCache[key]) return cbTabCache[key];
    var f = { kind: "dummy" }, K = slInit(state, mode, f, { build: B, rules: rules, dummy: true, auto: true });
    var n = CB.WARM + CB.BEATS, u = [], steps = Math.round((CB_BEAT_SEC[mode] || 1) / 0.1), sum = 0, skills = 0;
    for (var i = 0; i < n; i++) {
      K.bucket = 0;
      for (var j = 0; j < steps; j++) slTick(state, f, K, CB_A.dummy, 0.1);
      var sb = K.skillBeats;
      slBeat(state, f, K, CB_A.dummy);
      if (i >= CB.WARM) { u.push(K.bucket); sum += K.bucket; if (K.skillBeats > sb) skills++; }
    }
    var T = { key: key, u: u, phi: sum / CB.BEATS, skillShare: skills / CB.BEATS };
    cbTabCache[key] = T; cbTabKeys.push(key);
    if (cbTabKeys.length > 48) delete cbTabCache[cbTabKeys.shift()];
    return T;
  }
  var cbStdCache = {};
  function cbStdPhi(state, mode) {
    var F = cbFeat(state), key = mode + "|" + (state.realm | 0) + "|" + cbFeatKey(F) + "|" + (state.trib.unlocked ? (state.trib.ladder >= 7 ? 2 : 1) : 0) + (ascUnlocked(state) ? 1 : 0);
    if (cbStdCache[key] !== undefined) return cbStdCache[key];
    var own = {}; cbProgressSet(state).forEach(function (id) { own[id] = true; });
    if (mode === "trib" && state.trib.unlocked && state.trib.ladder >= 7) own.cycle = true;
    var L = cbAutoLoadout(state, mode, own, cbSlotsFor(state, mode), cbUltOk(state, mode));
    var B = cbBuild(state, mode, { loadout: L.ids, ult: L.ult, anySkill: true, skillLv: 1, skillRar: 0 });
    var phi = B.all.length ? cbTable(state, mode, B, cbSuggest(state, mode, B.load, B.ult, F.edit ? F.rules : 64, F.conds)).phi : 1;
    cbStdCache[key] = phi;
    return phi;
  }
  /* F = max(1, softcap(Φb / Φs)) with the +0.15 log cap; λ = (F − 1) / (Φb − 1). */
  function cbNorm(state, mode, B, rules) {
    if (!B.all.length) return { phi: 1, std: 1, F: 1, lam: 0, tab: null };
    var T = cbTable(state, mode, B, rules), std = Math.max(1, cbStdPhi(state, mode)), ratio = T.phi / std;
    var F = ratio > 1 ? Math.pow(10, CB.UCAP_LOG * Math.tanh(Math.log10(ratio) / CB.UCAP_LOG)) : 1;
    var lam = T.phi > 1 + 1e-9 ? (F - 1) / (T.phi - 1) : 0;
    return { phi: T.phi, std: std, F: F, lam: finiteOr(lam, 0), tab: T };
  }
  /* Summary for the UI / report: per-mode uplift of the current build. */
  function cbModeSummary(state, mode) {
    var B = cbBuild(state, mode), rules = cbRulesFor(state, mode, B), N = cbNorm(state, mode, B, rules);
    return { mode: mode, build: B, rules: rules, phi: N.phi, std: N.std, F: N.F, log: Math.log10(N.F), lam: N.lam, inherits: cbInherits(state, mode) };
  }
  // ---- the kernel (per fight: f.cbk; stage stream: combat.cbk — never saved)
  /* ---- v9.5 polish: render-only FX events. The UI switches the queue on (vfxOn) with a predicate that accepts only the live fights
     it shows; the engine then pushes small {k, m, …} records here. Nothing reads them back, so results never change; with the
     queue off (Node, offline catch-up, hidden tab) an emit is one null check. */
  var VFXQ = null, VFXF = null;
  function vfxOn(on, pred) { VFXQ = on ? (VFXQ || []) : null; VFXF = on && typeof pred === "function" ? pred : null; return !!VFXQ; }
  function vfxEmit(f, e) { if (VFXQ === null || VFXQ.length >= 128 || (VFXF && !VFXF(f))) return; VFXQ.push(e); }
  function vfxDrain() { var q = VFXQ; if (!q || !q.length) return []; VFXQ = []; return q; }
  /* AAA Phase 5: per-fight combat telemetry for the Combat Breakdown (render-only; never saved). The UI installs one
     callback fn(fightOrKernel, src, amount, unit) and filters to the live fights itself; unit is "u" (kernel strike units),
     "hp" (raid HP landed), "frac" (share of the foe's max HP) or "block" (HP kept off you). Nothing here changes a result. */
  var TELF = null, TEL_TS = null, TEL_K = null;
  function telOn(fn) { TELF = typeof fn === "function" ? fn : null; return !!TELF; }
  function slInit(state, mode, f, o) {
    o = o || {};
    var B = o.build || cbBuild(state, mode), cb = cbState(state);
    var rules = o.rules || cbRulesFor(state, mode, B);
    var K = { mode: mode, t: 0, hq: CB.HQ_START, gcd: 0, cds: {}, marks: {}, markT: {}, poise: 0, stagT: 0, stunT: 0, aura: null, auraT: 0, cyc: {}, critAcc: 0, critN: 0,
      chain: false, free: false, temper: false, bell: 0, bellT: 0, evade: 0, guardT: 0, drumT: 0, gazeT: 0, frostT: 0, steamT: 0, splinterT: 0, rootT: 0, voidT: 0,
      refuseT: 0, wildT: 0, mireT: 0, meltT: 0, hots: [], dots: [], queue: [], taken10: [], casts: {}, beats: 0, skillBeats: 0, reacts: 0, staggers: 0, interrupts: 0,
      sigT: 0, sigN: 0, auto: o.auto !== undefined ? !!o.auto : cb.auto[mode] !== false, rules: rules, lam: 0, F: 1, foeEl: o.foeEl || null, last: null, B: B,
      dummy: !!o.dummy, bucket: 0, rev: cb.rev, dealt: 0 };
    if (!o.dummy) { var N = cbNorm(state, mode, B, rules); K.lam = N.lam; K.F = N.F; }
    f.cbk = K;
    return K;
  }
  function slGet(state, mode, f) { return f.cbk && f.cbk.B ? f.cbk : slInit(state, mode, f); }
  function slMarkCount(K) { var n = 0; for (var k in K.marks) n += K.marks[k] | 0; return n; }
  function slAddMark(K, m) { var B = K.B; if (!B.F.marks) return; K.marks[m] = Math.min(m === "sword" ? B.markMax : 5, (K.marks[m] | 0) + 1); K.markT[m] = 12; }
  function slConsume(K, what) {
    var n = 0;
    if (what === "all") { for (var k in K.marks) n += K.marks[k] | 0; K.marks = {}; K.markT = {}; }
    else { n = K.marks[what] | 0; K.marks[what] = 0; delete K.markT[what]; }
    return n;
  }
  function slOutMul(K, o) {
    var m = 1;
    if (K.stagT > 0 && K.B.F.stag) m *= CB.STAG_MULT;
    if (K.splinterT > 0) m *= 1.3;
    if (K.drumT > 0 && !o.dot) m *= 1.4;
    if (K.gazeT > 0 && o.skill) m *= K.stagT > 0 ? 1.5 : 1.25;
    if (K.wildT > 0 && o.dot) m *= 2;
    return m;
  }
  /* Damage in strike units: a beat deals 1 + λ(u − 1) (never less than a basic strike), anything off-beat λ·u. */
  function slHit(state, f, K, A, units, o) {
    if (!(units > 0)) return;
    var u = units * slOutMul(K, o);
    K.bucket += u;
    if (K.dummy) return;
    var real = o.beat ? 1 + K.lam * (u - 1) : K.lam * u;
    if (!(real > 0)) return;
    K.dealt += real;
    if (TELF !== null) { // AAA Phase 5 telemetry (render-only): Tribulation reports landed damage from strikeBoss
      var tsrc = o.basic ? "basic" : o.id || "skill";
      if (A === CB_A.trib) { TEL_K = tsrc; if (o.basic) A.basic(state, f, real); else A.hit(state, f, real, o); TEL_K = null; return; }
      TELF(f, tsrc, real, "u");
    }
    if (o.basic) A.basic(state, f, real); else A.hit(state, f, real, o);
  }
  function slCost(K, id) {
    var k = K.B.sk[id]; if (!k) return Infinity;
    if (k.nat || K.free) return 0;
    if (K.chain && k.s.role === "burst") return 0;
    return k.cost;
  }
  function slCanCast(state, f, K, A, id) {
    var k = K.B.sk[id]; if (!k) return false;
    if ((K.cds[id] || 0) > 0) return false;
    if (k.nat) return !K.dummy && A.nativeReady(state, f, k.nat);
    return K.hq >= slCost(K, id);
  }
  function slSnap(state, f, K, A) {
    if (K.snapT === K.t && K.snap) return K.snap;
    K.snapT = K.t; K.snap = A.snap(state, f, K);
    return K.snap;
  }
  function slCondOk(state, f, K, A, c, id) {
    var v = c.v, S = slSnap(state, f, K, A), cast = S.cast;
    switch (c.k) {
      case "always": return true;
      case "smart": { var k = K.B.sk[id]; return !!k && (k.nat ? !K.dummy && A.smart(state, f, k.nat) : true); }
      case "casting": return !!cast && (v === "any" || !v || cast.c === v);
      case "castLeft": return !!cast && cast.left <= finiteOr(+v, 1.5);
      case "shield": return !!S.shield;
      case "poise": return K.B.F.stag && K.poise / CB.POISE * 100 >= finiteOr(+v, 70);
      case "staggered": return K.stagT > 0;
      case "notStaggered": return !(K.stagT > 0);
      case "aura": return (K.auraT > 0 ? K.aura : K.foeEl) === v;
      case "marks": return slMarkCount(K) >= finiteOr(+v, 3);
      case "adds": return false;
      case "enrage": return !!S.enrage;
      case "hp": return (S.hp === undefined ? 1 : S.hp) * 100 <= finiteOr(+v, 50);
      case "hq": return K.hq >= finiteOr(+v, 60);
      case "hqBelow": return K.hq <= finiteOr(+v, 40);
      case "curses": return (S.curses || 0) >= finiteOr(+v, 4);
      case "burning": return !!S.burning;
      case "noBuff": return v === "guard" ? !(K.guardT > 0 || S.guard) : v === "bell" ? !(K.bell > 0) : v === "drum" ? !(K.drumT > 0) : v === "gaze" ? !(K.gazeT > 0) : v === "evade" ? !(K.evade > 0) : v === "void" ? !(K.voidT > 0) : true;
      case "ready": return !!K.B.sk[v] && slCanCast(state, f, K, A, v);
      case "time": return K.t >= finiteOr(+v, 10);
      case "mirror": return !!S.mirror;
      case "align": return !!S.window;
      case "phased": return !!S.phased;
    }
    return false;
  }
  function slRuleOk(state, f, K, A, ru) {
    var cs = (ru.c || []).slice(0, K.B.F.conds);
    for (var j = 0; j < cs.length; j++) if (!slCondOk(state, f, K, A, cs[j], ru.s)) return false;
    return true;
  }
  function slResetShortest(K) { var best = null; for (var k in K.cds) if (K.cds[k] > 0 && (best === null || K.cds[k] < K.cds[best])) best = k; if (best) K.cds[best] = 0; }
  function slPoise(state, f, K, A, v) {
    if (!K.B.F.stag || !(v > 0)) return;
    K.poise += v * K.B.poiseMult;
    if (K.poise >= CB.POISE) { K.poise = 0; slStagger(state, f, K, A, K.B.stagger); }
  }
  function slStagger(state, f, K, A, dur) {
    K.stagT = Math.max(K.stagT, dur); K.stunT = Math.max(K.stunT, dur); K.staggers++;
    if (VFXQ !== null && !K.dummy) vfxEmit(f, { k: "stagger", m: K.mode });
    var n = K.B.F.marks ? slConsume(K, "all") : 0;
    if (n > 0) slHit(state, f, K, A, 0.5 * n, { det: true });
    if (!K.dummy && A.log) A.log(state, f, "Stagger! The foe reels for " + dur + " s.");
  }
  function slElement(state, f, K, A, el) {
    var B = K.B;
    if (B.F.react) {
      var au = K.auraT > 0 ? K.aura : K.foeEl;
      if (au && au !== el) slReact(state, f, K, A, raidReactKey(au, el));
    }
    K.aura = el; K.auraT = CB.AURA_T; K.cyc[el] = K.t;
    if (B.F.react && RAID_ELEMS.every(function (e) { return K.cyc[e] !== undefined && K.t - K.cyc[e] <= CB.CYCLE_T; })) {
      K.cyc = {}; for (var k in K.cds) K.cds[k] = Math.max(0, K.cds[k] - 3); K.hq = Math.min(CB.HQ_MAX, K.hq + 10);
    }
    if (!K.dummy && A.onElement) A.onElement(state, f, el);
  }
  function slReact(state, f, K, A, key) {
    var X = RAID_REACT[key]; if (!X) return;
    K.reacts++;
    if (VFXQ !== null && !K.dummy) vfxEmit(f, { k: "react", m: K.mode, id: X.id, n: X.n, key: key });
    K.hq = Math.min(CB.HQ_MAX, K.hq + RAID.REACT_HQ);
    slHit(state, f, K, A, 1, { react: true });
    switch (X.id) {
      case "wildfire": K.wildT = 6; break;
      case "molten": slPoise(state, f, K, A, 15); break;
      case "temper": K.temper = true; break;
      case "resonance": K.hq = Math.min(CB.HQ_MAX, K.hq + 15); for (var c in K.cds) K.cds[c] = Math.max(0, K.cds[c] - 1); break;
      case "renewal": if (!K.dummy) { A.heal(state, f, 0.10); A.cleanse(state, f, 2); } break;
      case "splinter": K.splinterT = 8; break;
      case "rootquake": if (!K.dummy && A.interrupt(state, f, false)) K.interrupts++; slPoise(state, f, K, A, 25); break;
      case "mire": K.mireT = 8; break;
      case "steam": K.steamT = 8; break;
      case "meltdown": K.meltT = 5; break;
    }
    if (!K.dummy && A.log) A.log(state, f, X.n + "!", true);
  }
  function slCast(state, f, K, A, id, instant) {
    if (!slCanCast(state, f, K, A, id)) return false;
    var B = K.B, k = B.sk[id], s = k.s, M = k.mult;
    if (k.nat) {
      if (!A.native(state, f, k.nat)) return false;
      K.casts[id] = (K.casts[id] || 0) + 1; K.last = { id: id, t: K.t };
      cbMastery(state, id);
      if (VFXQ !== null && !K.dummy) vfxEmit(f, { k: "cast", m: K.mode, id: id, el: s.el, role: s.role, nat: true });
      return true;
    }
    var cost = slCost(K, id), wasChain = K.chain && s.role === "burst";
    K.hq -= cost; if (K.free) K.free = false; if (wasChain) K.chain = false;
    K.cds[id] = k.cd;
    var el = s.el;
    if (el === "cycle") el = RAID_GEN[K.auraT > 0 ? K.aura : K.foeEl] || "wood";
    if (el === "all") el = null;
    var mult = s.dmg || 0, crit = false, extra = 1;
    if (s.consume && B.F.marks) { var used = slConsume(K, s.consume); mult += s.per * used; if (s.fin && used > 0) K.hq = Math.min(CB.HQ_MAX, K.hq + 5 * used); }
    if (s.echo) { var tk = 0; K.taken10.forEach(function (x) { if (K.t - x[0] <= 10) tk += x[1]; }); mult = 2 + 25 * tk; }
    if (mult > 0) {
      if (s.crit3 && slMarkCount(K) >= 3) crit = true;
      else { K.critAcc += Math.min(1, B.crit + (el === "metal" && B.tier.metal >= 2 ? 0.2 : 0)); if (K.critAcc >= 1) { K.critAcc -= 1; crit = true; } }
      if (crit) { extra *= B.critMult; K.critN++; if (K.critN % B.critEvery === 0) slResetShortest(K); }
      if (s.role === "burst" || s.fin) { extra *= B.burstMult; if (K.temper) { extra *= 1.6; K.temper = false; } }
      if (s.fin && B.tier.metal >= 3) extra *= 1.5;
      if (s.stagX && K.stagT > 0) extra *= s.stagX;
      slHit(state, f, K, A, mult * M * extra, { skill: true, beat: !instant, el: el, breaker: !!s.breaker, shieldX: K.meltT > 0 ? 3 : s.shieldX || 0, id: id });
    }
    if (s.mark) slAddMark(K, s.mark);
    var pm = 1;
    if (s.interrupt && !K.dummy && A.interrupt(state, f, false)) { K.interrupts++; pm = 1.5; if (VFXQ !== null) vfxEmit(f, { k: "int", m: K.mode }); if (B.rr.interrupt) K.cds[id] = k.cd / 2; }
    if (s.intHeal && !K.dummy && A.interrupt(state, f, true)) K.interrupts++;
    if (s.poise) slPoise(state, f, K, A, s.poise * pm);
    if (s.stun) K.stunT = Math.max(K.stunT, s.stun);
    if (s.guard) K.guardT = s.guard;
    if (s.bell) { K.bell = Math.max(K.bell, s.bell * (B.tier.earth >= 3 ? 1.5 : 1)); K.bellT = 6; }
    if (s.evade) K.evade += s.evade;
    if (!K.dummy) {
      if (s.cleanse) A.cleanse(state, f, s.cleanse);
      if (s.heal) A.heal(state, f, s.heal * M * B.healMult);
      if (s.selfHp) A.selfHurt(state, f, s.selfHp);
    }
    if (s.hot) K.hots.push({ v: s.hot * M * B.healMult * (B.tier.wood >= 3 ? 2 : 1) / s.hotT, t: s.hotT });
    if (s.dot) K.dots.push({ v: s.dot * M * (B.tier.fire >= 1 ? 1.5 : 1), t: s.dotT });
    if (s.frost) K.frostT = s.frost;
    if (s.root) K.rootT = s.root;
    if (s.gaze) K.gazeT = s.gaze;
    if (s.drum) K.drumT = s.drum;
    if (s.voidT) K.voidT = s.voidT;
    if (s.free) K.free = true;
    if (s.hq) K.hq = Math.min(CB.HQ_MAX, K.hq + s.hq);
    if (s.cdCut) for (var c in K.cds) if (c !== id) K.cds[c] = Math.max(0, K.cds[c] - s.cdCut);
    if (s.stagger) { K.poise = 0; slStagger(state, f, K, A, s.stagger); }
    if (s.refuse) K.refuseT = s.refuse;
    if (s.chaos && B.F.react) ["wood|fire", "fire|earth", "earth|metal", "metal|water", "water|wood"].forEach(function (p) { var q = p.split("|"); slReact(state, f, K, A, raidReactKey(q[0], q[1])); });
    if (el && RAID_EL[el]) slElement(state, f, K, A, el);
    K.casts[id] = (K.casts[id] || 0) + 1; K.last = { id: id, t: K.t, crit: crit };
    if (VFXQ !== null && !K.dummy) vfxEmit(f, { k: "cast", m: K.mode, id: id, el: el, role: s.role, crit: crit, ult: !!s.ult, dmg: mult > 0 });
    if (!K.dummy) { cbMastery(state, id); if (A.log) A.log(state, f, s.n + (crit ? " — critical!" : ".")); }
    return true;
  }
  /* Timers only (the stage stream between foes: cooldowns and HQ carry). */
  function slCool(K, dt) {
    K.t += dt;
    if (K.gcd > 0) K.gcd = Math.max(0, K.gcd - dt);
    for (var id in K.cds) if (K.cds[id] > 0) K.cds[id] = Math.max(0, K.cds[id] - dt);
    if (K.guardT > 0) K.guardT = Math.max(0, K.guardT - dt);
    if (K.bellT > 0) { K.bellT = Math.max(0, K.bellT - dt); if (!(K.bellT > 0)) K.bell = 0; }
    var T = ["drumT", "gazeT", "frostT", "steamT", "splinterT", "rootT", "voidT", "refuseT", "wildT", "mireT", "meltT", "stagT", "stunT", "auraT"];
    for (var i = 0; i < T.length; i++) if (K[T[i]] > 0) K[T[i]] = Math.max(0, K[T[i]] - dt);
    for (var m in K.markT) { K.markT[m] -= dt; if (K.markT[m] <= 0) { delete K.markT[m]; K.marks[m] = 0; } }
    K.hq = Math.min(CB.HQ_MAX, K.hq + K.B.hqRegen * dt);
  }
  /* One kernel sub-step (≤ 0.1 s) inside a fight: timers, heals / burns over time, the companion frame, off-beat casts. */
  function slTick(state, f, K, A, dt) {
    if (!K.B.all.length && !f.jhs) { K.t += dt; return; }
    slCool(K, dt);
    if (K.taken10.length && K.t - K.taken10[0][0] > 10) K.taken10 = K.taken10.filter(function (x) { return K.t - x[0] <= 10; });
    if (K.hots.length) { K.hots = K.hots.filter(function (h) { var s = Math.min(dt, h.t); if (!K.dummy) A.heal(state, f, h.v * s); h.t -= dt; return h.t > 1e-9; }); }
    if (K.dots.length) { K.dots = K.dots.filter(function (d) { var s = Math.min(dt, d.t); slHit(state, f, K, A, d.v * s, { dot: true }); d.t -= dt; return d.t > 1e-9; }); }
    if (f.jhs && !K.dummy && K.t - K.sigT >= CB.SIG_CD) { K.sigT = K.t; K.sigN++; jhsRearm(state, f, A); }
    if (!K.B.all.length || A.done(state, f)) return;
    // manual queue (instant skills fire at once; damaging skills wait for the next beat)
    if (K.queue.length) {
      for (var qi = 0; qi < K.queue.length; qi++) { var q = K.queue[qi], kq = K.B.sk[q]; if (kq && !kq.beat && slCast(state, f, K, A, q, true)) { K.queue.splice(qi, 1); qi--; K.manual = (K.manual || 0) + 1; } }
    }
    if (K.auto) {
      var R = K.rules, cap = R.length;
      for (var i = 0; i < cap; i++) {
        var ru = R[i], k = ru && K.B.sk[ru.s];
        if (!k || k.beat || !slCanCast(state, f, K, A, ru.s) || !slRuleOk(state, f, K, A, ru)) continue;
        slCast(state, f, K, A, ru.s, true);
        if (A.done(state, f)) return;
      }
    }
  }
  /* One strike beat: a damaging skill from the queue / Scroll, else a basic strike (+6 HQ). */
  function slBeat(state, f, K, A) {
    var B = K.B; K.beats++;
    if (B.all.length) {
      var id = null;
      for (var qi = 0; qi < K.queue.length; qi++) { var q = K.queue[qi]; if (B.sk[q] && B.sk[q].beat && slCanCast(state, f, K, A, q)) { id = q; K.queue.splice(qi, 1); K.manual = (K.manual || 0) + 1; break; } }
      if (!id && K.auto) {
        var R = K.rules, cap = R.length;
        for (var i = 0; i < cap; i++) { var ru = R[i], k = ru && B.sk[ru.s]; if (k && k.beat && slCanCast(state, f, K, A, ru.s) && slRuleOk(state, f, K, A, ru)) { id = ru.s; break; } }
      }
      if (id) { K.skillBeats++; slCast(state, f, K, A, id, false); return; }
    }
    K.hq = Math.min(CB.HQ_MAX, K.hq + CB.HQ_BASIC);
    var m = slOutMul(K, {});
    if (m === 1 || K.dummy) { K.bucket += m; if (!K.dummy) { K.dealt += 1; A.basic(state, f, 1); } return; }
    slHit(state, f, K, A, 1, { beat: true, basic: true });
  }
  /* Incoming damage through the kernel's defences (Heavenly Guard, Golden Bell, Cloud-Step, Frost / Steam, Undying Lotus). */
  function slIn(K, amt, kind, pmax, cur) {
    if (!K || !(amt > 0) || kind === "reflect" || kind === "self" || !K.B) return amt;
    var a0 = amt;
    if (kind === "hit" && K.evade > 0) { K.evade--; if (TELF !== null && !K.dummy) TELF(K, "block", a0, "block"); return 0; }
    if (K.frostT > 0) amt *= 0.8;
    if (K.steamT > 0 && kind === "hit") amt *= 0.7;
    if (K.guardT > 0 && kind !== "dot") amt *= kind === "hit" ? 0.5 : 0.2;
    if (K.voidT > 0 && kind === "hit") amt *= 0.5;
    if (K.bell > 0 && kind !== "dot" && pmax > 0) { var so = Math.min(K.bell * pmax, amt); K.bell -= so / pmax; amt -= so; }
    if (K.refuseT > 0 && cur !== undefined && amt >= cur) { amt = Math.max(0, cur - Math.max(1e-9, pmax * 0.01)); K.refuseT = 0; }
    if (K.B.echo && pmax > 0) K.taken10.push([K.t, amt / pmax]);
    if (TELF !== null && !K.dummy && a0 > amt) TELF(K, "block", a0 - amt, "block");
    return amt;
  }
  function slFoeStop(f) { return !!(f && f.cbk && f.cbk.stunT > 0); }
  function slQueue(state, mode, id) {
    var f = cbLiveFight(state, mode); if (!f) return false;
    var K = f.cbk; if (!K || !K.B.sk[id]) return false;
    if (K.queue.indexOf(id) < 0) K.queue.push(id);
    if (K.queue.length > 4) K.queue.shift();
    return true;
  }
  function cbLiveFight(state, mode) {
    if (mode === "main") return state.combat.cbk ? state.combat : null;
    if (mode === "trib") return state.trib.fight && !state.trib.fight.done ? state.trib.fight : null;
    if (mode === "nh") return state.nh.fight && !state.nh.fight.done && state.nh.fight.kind === "asc" ? state.nh.fight : null;
    if (mode === "sr") return state.sr.run && state.sr.run.fight && !state.sr.run.fight.done ? state.sr.run.fight : null;
    return null;
  }
  /* UI view of a live kernel: the hotbar (cooldowns, cost, ready, queued), Heavenly Qi, the telegraph and the companion frame. */
  var CB_CAST_NAME = { nuke: "Killing technique", heal: "Healing channel" };
  function cbView(state, mode) {
    var f = cbLiveFight(state, mode); if (!f || !f.cbk) return null;
    var K = f.cbk, A = CB_A[mode], sn = null;
    if (f.cbx) { try { sn = A.snap(state, f); } catch (e) { sn = null; } }
    var tele = null;
    if (mode === "main" && K.bossCast) tele = { c: "nuke", left: Math.max(0, K.bossCast.dur - K.bossCast.t), dur: K.bossCast.dur, unstop: false };
    else if (sn && sn.cast) tele = { c: sn.cast.c, left: Math.max(0, finiteOr(sn.cast.left, 0)), dur: sn.cast.c === "heal" ? 3 : 1.5, unstop: !!sn.cast.unstop };
    if (tele) tele.name = CB_CAST_NAME[tele.c] || tele.c;
    var skills = K.B.all.map(function (id) {
      var k = K.B.sk[id], cd = Math.max(0, K.cds[id] || 0), ready = false;
      if (k.nat) { var nc = mode === "trib" ? f.cds && f.cds[k.nat] : mode === "sr" ? f.cd && f.cd[k.nat] : 0; cd = Math.max(0, finiteOr(nc, 0)); }
      if (f.cbx) { try { ready = slCanCast(state, f, K, A, id); } catch (e) { ready = false; } }
      return { id: id, g: k.s.g, n: k.s.n, el: k.s.el, role: k.s.role, ult: !!k.s.ult, nat: k.nat, extra: K.B.extra.indexOf(id) >= 0, lv: k.lv,
        cd: cd, cdMax: k.cd, cost: k.nat ? 0 : k.cost, ready: ready, queued: K.queue.indexOf(id) >= 0, casts: K.casts[id] | 0 };
    });
    var J = f.jhs || null, st = cbStatusList(K, sn);
    return { mode: mode, skills: skills, me: st.me, foe: st.foe, hq: K.hq, hqMax: CB.HQ_MAX, auto: !!K.auto, F: K.F, lam: K.lam, tele: tele, t: K.t,
      jhs: J ? { n: J.n, sn: J.sn, g: J.g, r: J.r, next: Math.max(0, CB.SIG_CD - ((K.sigT || 0) % CB.SIG_CD)) } : null,
      log: mode === "main" ? (K.log || []) : null, manual: K.manual | 0, bossCtl: mode === "main" ? !!cbState(state).bossCtl : false };
  }
  /* v9.5 polish: buffs on you / debuffs on the foe for the hotbar's status icons (render-only; reads the kernel and the adapter snapshot). */
  function cbStatusList(K, sn) {
    var me = [], foe = [];
    function p(a, k, t, n) { if (t > 0.05) a.push({ k: k, t: Math.round(t * 10) / 10, n: n || 0 }); }
    p(me, "guard", K.guardT); if (K.bell > 0) me.push({ k: "bell", t: Math.round(K.bellT * 10) / 10, n: 0 }); if (K.evade > 0) me.push({ k: "evade", t: 0, n: K.evade | 0 });
    p(me, "drum", K.drumT); p(me, "void", K.voidT); p(me, "refuse", K.refuseT); p(me, "steam", K.steamT);
    if (K.hots.length) me.push({ k: "hot", t: Math.round(Math.max.apply(null, K.hots.map(function (h) { return h.t; })) * 10) / 10, n: K.hots.length });
    if (K.free) me.push({ k: "free", t: 0, n: 0 }); if (K.chain) me.push({ k: "chain", t: 0, n: 0 }); if (K.temper) me.push({ k: "temper", t: 0, n: 0 });
    if (sn) { if (sn.curses > 0) me.push({ k: "curse", t: 0, n: Math.round(sn.curses) }); if (sn.burning) me.push({ k: "burn", t: 0, n: 0 }); }
    if (K.stagT > 0.05) p(foe, "stagger", K.stagT); else p(foe, "stun", K.stunT);
    p(foe, "frost", K.frostT); p(foe, "root", K.rootT); p(foe, "gaze", K.gazeT); p(foe, "splinter", K.splinterT); p(foe, "wild", K.wildT); p(foe, "mire", K.mireT); p(foe, "melt", K.meltT);
    if (K.dots.length) foe.push({ k: "dot", t: Math.round(Math.max.apply(null, K.dots.map(function (d) { return d.t; })) * 10) / 10, n: K.dots.length });
    for (var m in K.marks) if (K.marks[m] > 0) foe.push({ k: "mark", t: 0, n: K.marks[m] | 0, m: m });
    if (sn) { if (sn.shield) foe.push({ k: "shield", t: 0, n: 0 }); if (sn.mirror) foe.push({ k: "mirror", t: 0, n: 0 }); if (sn.enrage) foe.push({ k: "enrage", t: 0, n: 0 }); }
    if (K.auraT > 0 && K.aura) foe.push({ k: "aura", t: Math.round(K.auraT * 10) / 10, n: 0, el: K.aura });
    return { me: me, foe: foe };
  }
  /* Toggle the Scroll (automatic casting) for a mode; stage farming stays Scroll-only (decision 6: "take control" on boss stages). */
  function cbSetAuto(state, mode, on) {
    var cb = cbState(state);
    if (mode === "main") { cb.bossCtl = !on; cbTouch(state); return !!on; }
    if (!cb.auto.hasOwnProperty(mode)) return null;
    cb.auto[mode] = !!on;
    var f = cbLiveFight(state, mode); if (f && f.cbk) f.cbk.auto = !!on;
    return !!on;
  }
  /* The companion party frame (Tribulation / Ascent / Secret Realms): its signature re-arms every 30 s. */
  function jhsRearm(state, f, A) {
    var J = f.jhs; if (!J) return;
    var did = false;
    if (J.r === "blade" && J.open0 > 0 && A.chunk) { A.chunk(state, f, J.open0 * 0.5); did = true; if (TELF !== null && J.n) TELF(f, "ally:" + J.n, J.open0 * 0.5, "frac"); }
    if (J.r === "healer" && J.used) { J.used = false; did = true; }
    if (J.r === "vanguard" && J.abs < J.abs0) { J.abs = J.abs0; did = true; }
    if (J.r === "sage" && J.sage > 0) { J.sageT = (f.cbk ? f.t : 0) + J.sageT0; did = true; }
    if (did && A.log && J.n) A.log(state, f, J.n + " — " + (J.sn || "signature") + ".");
    if (did && VFXQ !== null) vfxEmit(f, { k: "ally", m: f.cbk ? f.cbk.mode : "", r: J.r, n: J.n, sn: J.sn, g: J.g });
  }
  // ---- mode adapters
  var CB_A = {
    dummy: { basic: function () {}, hit: function () {}, heal: function () {}, cleanse: function () {}, interrupt: function () { return false; }, selfHurt: function () {},
      native: function () { return false; }, nativeReady: function () { return false; }, smart: function () { return false; }, done: function () { return false; },
      snap: function () { return { hp: 1 }; } },
    trib: {
      basic: function (state, f, u) {
        var C = f.cbx, X = f.asc;
        if (u === 1) { if (X) ascStrike(state, f, C.B, C.P); else strikeBoss(state, f, C.B, C.P, C.P.atk, false); return; }
        if (X) { var P2 = {}; for (var k in C.P) P2[k] = C.P[k]; P2.atk = C.P.atk * u; ascStrike(state, f, C.B, P2); }
        else strikeBoss(state, f, C.B, C.P, C.P.atk * u, false);
      },
      hit: function (state, f, u, o) {
        var C = f.cbx, opt = {};
        if ((o.el && f.shield > 0 && COUNTER[f.shieldEl] === o.el) || o.shieldX) opt.counter = true;
        if (o.breaker) opt.pierce = 0.5;
        if (o.dot || o.react || o.det) opt.noReflect = true;
        strikeBoss(state, f, C.B, C.P, C.P.atk * u, !!o.skill, opt);
      },
      chunk: function (state, f, frac) { var d = Math.min(f.bossHp * 0.999, frac * f.bossMax); f.bossHp -= d; f.dmg += d; },
      heal: function (state, f, frac) { f.playerHp = Math.min(f.playerMax, f.playerHp + frac * f.playerMax); },
      cleanse: function (state, f, n) { f.burn = Math.max(0, f.burn - n); f.tidal = Math.max(0, f.tidal - n); },
      interrupt: function () { return false; },
      selfHurt: function (state, f, frac) { f.playerHp = Math.max(1e-9 * f.playerMax, f.playerHp - frac * f.playerMax); },
      native: function (state, f, id) { var ok = castTribSkill(state, id); if (ok) f.autoCasts++; return ok; },
      nativeReady: function (state, f, id) { return canCastSkill(state, id); },
      smart: function (state, f, id) { return !!state.trib.autoCast[id] && autoCastWanted(state, id, f, f.cbx.B); },
      done: function (state, f) { return f.done; },
      onElement: function (state, f, el) {
        var t = state.trib;
        if (f.shield > 0 && COUNTER[f.shieldEl] === el && getTribLevel(state, el) > 0 && t.attune !== el) { t.attune = el; f.channel = 0; fightLog(f, "Your technique attunes you to " + elementName(el) + ".", "info"); }
      },
      snap: function (state, f) {
        var b = f.cbx.B.def, S = { hp: f.playerHp / f.playerMax, shield: f.shield > 0, curses: f.burn + f.tidal, burning: f.burn > 0, enrage: f.t > (f.enrageAt || TRIB_ENRAGE_AT),
          mirror: f.reflectOn > 0 || (b.reflect && b.reflect.every - f.reflectT < 0.4), guard: f.guardT > 0, cast: null };
        if (b.surge && b.surge.every - f.surgeT < 1.5) S.cast = { c: "nuke", left: b.surge.every - f.surgeT, unstop: true };
        return S;
      },
      log: function (state, f, msg) { fightLog(f, msg, "skill"); }
    },
    nh: {
      basic: function (state, f, u) { nhStrike(state, f, u); },
      hit: function (state, f, u, o) { nhStrike(state, f, u, { sm: o.breaker ? 2 : o.shieldX ? 1 : 0, log: false }); },
      chunk: function (state, f, frac) { var d = Math.min(f.eHp * 0.999, frac * f.eMax); f.eHp -= d; f.dealt += d; },
      heal: function (state, f, frac) { f.pHp = Math.min(f.pMax, f.pHp + frac * f.pMax); },
      cleanse: function (state, f, n) { f.burn = Math.max(0, f.burn - n); },
      interrupt: function (state, f) { if (f.healOn > 0) { f.healOn = 0; nhLog(f, "The healing channel is broken!", "skill"); return true; } return false; },
      selfHurt: function (state, f, frac) { f.pHp = Math.max(1e-9, f.pHp - frac * f.pMax); },
      native: function () { return false; }, nativeReady: function () { return false; }, smart: function () { return true; },
      done: function (state, f) { return f.done; },
      snap: function (state, f) {
        var S = { hp: f.pHp / f.pMax, shield: f.shield > 0, curses: f.burn, burning: f.burn > 0, mirror: f.reflectOn > 0 || (nhHas(f, "reflect") && 10 - (f.mT.reflect || 0) < 0.4),
          enrage: f.t > f.enrageAt, window: f.spikeOn > 0, guard: f.guardT > 0, cast: null };
        if (f.healOn > 0) S.cast = { c: "heal", left: f.healOn };
        else if (nhHas(f, "surge")) { var ev = f.mechs.indexOf("fast") >= 0 ? 7 : 8, left = ev - (f.mT.surge || 0); if (left < 1.5) S.cast = { c: "nuke", left: left, unstop: true }; }
        return S;
      },
      log: function (state, f, msg, quiet) { if (quiet) nhLogThrottle(f, "cbr", msg, "skill", 3); else nhLog(f, msg, "skill"); }
    },
    sr: {
      basic: function (state, f, u) { var C = f.cbx; srPlayerHit(state, C.run, f, C.R, C.fl, u); },
      hit: function (state, f, u, o) { var C = f.cbx; srPlayerHit(state, C.run, f, C.R, C.fl, u); },
      chunk: function (state, f, frac) { f.hp -= Math.min(f.hp * 0.999, frac * f.max); },
      heal: function (state, f, frac) { srHeal(f.cbx.run, frac); },
      cleanse: function (state, f, n) { var r = f.cbx.run; r.venom = Math.max(0, r.venom - n); },
      interrupt: function (state, f) { if (f.ch > 0) { f.ch = 0; srFightLog(f, "The Blood Bloom is shattered!", "skill"); return true; } return false; },
      selfHurt: function (state, f, frac) { srHurt(f.cbx.run, frac); },
      native: function (state, f, id) { return srCast(state, id, true); },
      nativeReady: function (state, f, id) { return srSkillReady(f.cbx.run, id); },
      smart: function (state, f, id) { return state.sr.auto[id] !== false; },
      done: function (state, f) { return f.done || !state.sr.run || state.sr.run.fight !== f; },
      snap: function (state, f) {
        var C = f.cbx, run = C.run, R = C.R, fl = C.fl, S = { hp: run.hp / srMaxHp(run), curses: run.venom + run.debt, burning: run.venom > 0, mirror: fl.stance, window: fl.window, phased: fl.phased,
          guard: f.guard > 0, enrage: f.t > (f.kind === "boss" ? SR_BOSS_ENRAGE : SR_ENRAGE), cast: null };
        if (f.ch > 0) S.cast = { c: "heal", left: f.ch };
        else if (f.kind === "boss" && R.id === "sword" && f.phase >= 2 && 7 - f.mt < 1.5) S.cast = { c: "nuke", left: 7 - f.mt };
        else if (f.kind === "boss" && R.id === "star" && f.phase >= 3 && 12 - f.mt < 1.5) S.cast = { c: "nuke", left: 12 - f.mt };
        return S;
      },
      log: function (state, f, msg, quiet) { if (quiet) srFightLogThrottle(f, "cbr", msg, "skill", 3); else srFightLog(f, msg, "skill"); }
    },
    main: {
      // off-beat damage (burns, reactions) is banked and lands with the next strike, so kills stay on the strike beat
      // (1-swing farms stay 1 swing; the rotation table counts in beats)
      basic: function (state, f, u) { var C = f.cbx, K = f.cbk, p = K.pend || 0; K.pend = 0; f.enemyHp -= C.dP * (u + p); },
      hit: function (state, f, u, o) { var C = f.cbx, K = f.cbk; if (!o.beat) { K.pend = Math.min(1e6, (K.pend || 0) + u); return; } var p = K.pend || 0; K.pend = 0; f.enemyHp -= C.dP * (u + p); },
      heal: function (state, f, frac) { var C = f.cbx; f.playerHp = Math.min(C.pHp, f.playerHp + frac * C.pHp); },
      cleanse: function () {}, selfHurt: function (state, f, frac) { var C = f.cbx; f.playerHp = Math.max(C.pHp * 1e-9, f.playerHp - frac * C.pHp); },
      interrupt: function (state, f) { var K = f.cbk; if (K && K.bossCast) { K.bossCast = null; K.bossT = 0; K.intN = (K.intN || 0) + 1; mainCbLog(state, "The boss's technique is interrupted!"); return true; } return false; },
      native: function () { return false; }, nativeReady: function () { return false; }, smart: function () { return true; },
      done: function (state, f) { return !(f.enemyHp > 0) || f.respawn > 0 || f.recovering > 0; },
      snap: function (state, f) {
        var C = f.cbx, K = f.cbk, S = { hp: C.pHp > 0 ? f.playerHp / C.pHp : 1, cast: null };
        if (K && K.bossCast) S.cast = { c: "nuke", left: K.bossCast.dur - K.bossCast.t };
        return S;
      },
      log: function (state, f, msg, quiet) { if (!quiet) mainCbLog(state, msg); }
    }
  };
  function mainCbLog(state, msg) { var K = state.combat.cbk; if (!K) return; K.log = K.log || []; K.log.unshift({ t: Math.round(K.t * 10) / 10, msg: msg }); if (K.log.length > 8) K.log.length = 8; }
  // ---- Martial Trials: the stream kernel
  function cbMainKey(state) { var cb = cbState(state), ms = finiteOr(state.combat.maxStage, 1); return cb.rev + "|" + (state.realm | 0) + "|" + (ms > 10 ? 1 : 0) + (ms > 100 ? 1 : 0) + "|" + cb.auto.main + cb.bossCtl; }
  function cbMainK(state) {
    var c = state.combat, key = cbMainKey(state), K = c.cbk;
    if (K && K.key === key) return K;
    var old = K;
    K = slInit(state, "main", c);
    K.key = key; K.bossT = 0; K.bossCast = null;
    if (old) { K.hq = old.hq; K.t = old.t; for (var id in old.cds) if (K.B.sk[id]) K.cds[id] = old.cds[id]; K.log = old.log; }
    return K;
  }
  // ---- save: v9 with a defaulted cb block (decision 8); old skill data kept read-only for one version (cb.legacy)
  function cbPristine(sk) {
    var ids = Object.keys(sk || {});
    return ids.length === RAID_START_KIT.length && ids.every(function (id) { var x = sk[id]; return RAID_START_KIT.indexOf(id) >= 0 && x.lv === 1 && !(x.rar > 0) && !(x.xp > 0) && !(x.m > 0); });
  }
  /* First load of a pre-v9.5 save (or a fresh game): promote the Court store to the Book, grant skills by progress, convert
     Tribulation technique levels (Book = ⌊(lv + 2) / 3⌋, effect level 3·Book − 2, surplus essence refunded), keep the old
     Tribulation kit as the Tribulation override, and seed Insight from progress. Returns a note for the load toast. */
  function cbMigrate(state) {
    var cb = cbState(state), r = raid2(state), t = state.trib, note = { skills: 0, refund: 0, insight: 0, trib: null };
    cb.legacy = { from: "v9.4", r2skills: JSON.parse(JSON.stringify(r.skills || {})),
      trib: t.unlocked ? { skillLv: JSON.parse(JSON.stringify(t.skillLv)), equippedSkills: t.equippedSkills.slice(), autoCast: JSON.parse(JSON.stringify(t.autoCast)), holdBack: t.holdBack } : null };
    if (!raidsUnlocked(state) && cbPristine(r.skills)) r.skills = {};
    r.book = true;
    var sb = 0; if (state.sr && state.sr.unlocked) SR_REALMS.forEach(function (R) { sb += Math.floor(srBest(state, R.id) / 5); });
    cb.grants = { h: Math.floor(Math.max(0, finiteOr(state.combat.maxStage, 1) - 1) / 100), trib: t.unlocked ? Math.floor((t.ladder | 0) / 8) : 0,
      nh: state.nh && state.nh.unlocked ? heavensCleared(state) : 0, sr: sb };
    var before = Object.keys(r.skills).length;
    cbCheckSources(state, true);
    if (t.unlocked) {
      var ids = [], ult = null;
      Object.keys(CB_TRIB_BOOK).forEach(function (tid) {
        var lv = t.skillLv[tid] | 0; if (lv < 1) return;
        var b = CB_TRIB_BOOK[tid], bl = Math.max(1, Math.ceil((lv + 2) / 3)), d = findDef(TRIB_SKILLS, tid); // effect 3·bl − 2 ≥ lv
        if (!r.skills[b]) cbGrant(state, b, "Tribulation", true);
        r.skills[b].lv = Math.max(r.skills[b].lv, bl);
        for (var L = 3 * bl - 2; L < lv; L++) { var c = upgradeCost(d, L - 1); if (isFinite(c)) note.refund += c; }
      });
      if (note.refund > 0) t.essence = Math.min(NUM_CAP, finiteOr(t.essence, 0) + note.refund);
      t.equippedSkills.forEach(function (tid) { var b = CB_TRIB_BOOK[tid]; if (!b || !r.skills[b]) return; if (RAID_SK[b].ult) ult = b; else if (ids.indexOf(b) < 0) ids.push(b); });
      cb.loadouts.trib = { ids: ids, ult: ult };
      note.trib = { ids: ids.slice(), ult: ult };
    }
    note.insight = earnInsight(state, 10 * (state.realm | 0) + Math.floor(finiteOr(state.combat.maxStage, 1) / 50) + (t.unlocked ? Math.floor((t.ladder | 0) / 2) : 0), "migration");
    note.skills = Object.keys(r.skills).length - before;
    cb.migrated = { skills: Object.keys(r.skills).length, refund: note.refund, insight: note.insight };
    cbTouch(state);
    return note;
  }
  function loadCb(s, d) {
    var cb = createCbState(); s.cb = cb;
    function num(v, dflt, lo, hi) { return typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt; }
    cb.insight = Math.floor(num(d.insight, 0, 0, 1e15));
    var ok = function (id) { return !!RAID_SK[id]; };
    CB_MODES.forEach(function (m) {
      var L = d.loadouts && d.loadouts[m];
      if (L && typeof L === "object" && Array.isArray(L.ids)) cb.loadouts[m] = { ids: L.ids.filter(function (id, i, a) { return ok(id) && !RAID_SK[id].ult && a.indexOf(id) === i; }).slice(0, 8), ult: ok(L.ult) && RAID_SK[L.ult].ult ? L.ult : null };
      var R = d.scrolls && d.scrolls[m];
      if (Array.isArray(R)) cb.scrolls[m] = cbCleanRules(R, 64, 3);
      if (d.auto && typeof d.auto[m] === "boolean" && m !== "def") cb.auto[m] = d.auto[m];
    });
    cb.bossCtl = d.bossCtl === true; cb.seen = d.seen === true;
    if (d.grants && typeof d.grants === "object") ["h", "trib", "nh", "sr"].forEach(function (k) { cb.grants[k] = Math.floor(num(d.grants[k], 0, 0, 1e9)); });
    if (d.stats && typeof d.stats === "object") ["casts", "insight", "levels", "granted"].forEach(function (k) { cb.stats[k] = Math.floor(num(d.stats[k], 0, 0, 1e15)); });
    if (d.legacy && typeof d.legacy === "object") cb.legacy = d.legacy; // read-only (dropped in the next version)
    if (d.migrated && typeof d.migrated === "object") cb.migrated = d.migrated;
    return cb;
  }
  // ---- par anchors (Ascent / Secret Realms): mechanic answers (breakers, interrupts, cleanses, Guard) make fights shorter, so
  // the foe's HP is raised until the STANDARD loadout clears in today's time (two cached quick sims: no skills vs the standard
  // loadout, companion left out). Better builds still gain their λ damage and their better answers on top.
  var cbParCache = {}, cbParKeys = [], cbParSim = false;
  function cbParPut(k, v) { cbParCache[k] = v; cbParKeys.push(k); if (cbParKeys.length > 512) delete cbParCache[cbParKeys.shift()]; return v; }
  function cbStdBuild(state, mode) {
    var own = {}; cbProgressSet(state).forEach(function (id) { own[id] = true; });
    var L = cbAutoLoadout(state, mode, own, cbSlotsFor(state, mode), cbUltOk(state, mode)), F = cbFeat(state);
    var B = cbBuild(state, mode, { loadout: L.ids, ult: L.ult, anySkill: true, skillLv: 1, skillRar: 0 });
    return { B: B, rules: cbSuggest(state, mode, B.load, B.ult, F.edit ? F.rules : 64, F.conds) };
  }
  function cbParRatio(a, b) { // a = no skills, b = standard loadout
    var k = 1;
    if (a.won && b.won) k = a.t / Math.max(0.1, b.t);
    else k = (b.dealt / Math.max(0.1, b.t)) / Math.max(1e-12, a.dealt / Math.max(0.1, a.t));
    return Math.max(1, Math.min(3, finiteOr(k, 1)));
  }
  function nhParK(state, o, S) {
    var F = cbFeat(state); if (!F.on || cbParSim) return { k: 1, h: 1 };
    var key = ["nh", o.F, o.mechs.join("+"), o.hp, o.k, cbFeatKey(F), state.realm | 0, Math.round(S.atkLog * 20), Math.round(S.hpLog * 20)].join("|");
    if (cbParCache[key] !== undefined) return cbParCache[key];
    var SB = cbStdBuild(state, "nh"); if (!SB.B.all.length) return cbParPut(key, { k: 1, h: 1 });
    function sim(std, k, h) {
      var f = nhMakeFight(state, o); f.sim = true; f.jhs = 0; f.eMax *= k; f.eHp = f.eMax; f.pHp = f.pMax; f.dealt = 0; f.hurtMul *= h; nhSetupMechs(f);
      if (std) slInit(state, "nh", f, { build: SB.B, rules: SB.rules, auto: true, foeEl: CB_NH_EL[(nhFloorInfo(o.F).h - 1) % 5] }); else { f.cbk = null; f.noCb = true; }
      for (var i = 0; i < (o.limit || NH_FIGHT_LIMIT) * 10 + 10 && !f.done; i++) nhFightStep(state, f, 0.1);
      return { won: f.won, t: f.t, dealt: Math.max(0, f.dealt), loss: f.won ? Math.max(0, f.pMax - f.pHp) / f.pMax : 1, died: !f.won && f.pHp <= 0 };
    }
    var out = { k: 1, h: 1 };
    cbParSim = true;
    try {
      var a = sim(false, 1, 1), b = sim(true, 1, 1);
      out.k = cbParRatio(a, b);
      /* survival anchor: where the fight is dangerous (the old duel dies, or loses ≥ 30% HP), the foe's blows are scaled by the smallest
         h ∈ [1, 3] at which the standard loadout (at par HP) is no safer than the old duel — it dies no later / loses as much HP.
         Guard / Bell / heals above the standard loadout keep their full value. */
      if (a.died || a.loss >= 0.3) {
        var safer = function (r) { return a.died ? !r.died || r.t > a.t + 0.05 : !r.died && r.loss < a.loss - 0.02; };
        var hi = 3, lo = 1, r1 = sim(true, out.k, 1);
        if (safer(r1)) {
          if (safer(sim(true, out.k, hi))) out.h = hi;
          else { for (var it = 0; it < 7; it++) { var mid = (lo + hi) / 2; if (safer(sim(true, out.k, mid))) lo = mid; else hi = mid; } out.h = hi; }
        }
      }
    } finally { cbParSim = false; }
    out.h = Math.max(1, Math.min(3, finiteOr(out.h, 1)));
    return cbParPut(key, out);
  }
  function srParK(state, run, R, kind, rel) {
    var F = cbFeat(state); if (!F.on || cbParSim) return 1;
    var key = ["sr", R.id, kind, Math.round(rel * 10), cbFeatKey(F), state.realm | 0, run.boons.slice().sort().join("+")].join("|");
    if (cbParCache[key] !== undefined) return cbParCache[key];
    var SB = cbStdBuild(state, "sr"), prev = state.sr.run, res = [];
    cbParSim = true;
    try {
      [false, true].forEach(function (std) {
        var rc = JSON.parse(JSON.stringify(run, function (k, v) { return k === "fight" || k === "lastFight" || k === "cbk" || k === "cbx" || k === "jhs" ? undefined : v; }));
        rc.hp = srMaxHp(rc); rc.venom = 0; rc.debt = 0; rc.miasma = Math.min(rc.miasma || 0, 24); rc.buff = 0; rc.log = [];
        state.sr.run = rc;
        srStartFight(state, kind);
        var f = rc.fight; f.jhs = 0; f.hp = f.max; f.log = [];
        if (std) slInit(state, "sr", f, { build: SB.B, rules: SB.rules, auto: true, foeEl: CB_SR_EL[R.id] }); else { f.cbk = null; f.noCb = true; }
        for (var i = 0; i < SR_FIGHT_MAX * 10 && !f.done && rc.fight === f && f.hp > 0 && rc.hp > 0; i++) { rc.t += 0.1; srFightStep(state, 0.1); }
        res.push({ won: f.hp <= 0 || (f.done && f.won), t: f.t, dealt: f.max - Math.max(0, f.hp) });
      });
    } finally { cbParSim = false; state.sr.run = prev; }
    return cbParPut(key, cbParRatio(res[0], res[1]));
  }
  // ---- Martial Trials estimators: the rotation table
  function cbMainTable(state) {
    if (!cbFeat(state).on) return null;
    var B = cbBuild(state, "main"); if (!B.all.length) return null;
    var rules = cbRulesFor(state, "main", B), N = cbNorm(state, "main", B, rules), T = N.tab;
    if (!T || !(N.lam > 0)) return null;
    if (T.mainLam === N.lam && T.real) return T;
    var n = T.u.length, real = new Array(2 * n), pre = new Float64Array(2 * n + 1), mn = Infinity;
    for (var i = 0; i < 2 * n; i++) { real[i] = 1 + N.lam * (T.u[i % n] - 1); pre[i + 1] = pre[i] + real[i]; if (real[i] < mn) mn = real[i]; }
    T.real = real; T.pre = pre; T.minU = mn; T.mainLam = N.lam;
    return T;
  }
  /* Beats to kill a foe of hitsEq strikes from each of CB.OFFS start offsets: [mean, max]. */
  function cbKillBeats(T, H) {
    if (!T || H <= 1) return null;
    if (H <= T.minU) return { mean: 1, max: 1, all: [1] };
    var n = T.u.length, pre = T.pre, sum = 0, mx = 0, all = [], step = Math.max(1, Math.floor(n / CB.OFFS));
    var per = pre[n];
    for (var j = 0; j < n; j += step) {
      var need = H, base = pre[j], extra = 0;
      if (need > per) { var loops = Math.floor((need - 1e-9) / per); extra = loops * n; need -= loops * per; }
      var lo = j + 1, hi = j + n;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (pre[mid] - base >= need - 1e-9) hi = mid; else lo = mid + 1; }
      var k = lo - j + extra;
      sum += k; if (k > mx) mx = k; all.push(k);
    }
    // the stage stream carries the rotation from foe to foe: the mean follows that chain (one full table cycle) rather than
    // uniform offsets, which is what live farming sees (the offsets still give the worst case)
    var pos = 0, kills = 0, beats = 0;
    while (beats < n || kills < 16) {
      var nd = H, b0 = pre[pos], ex = 0;
      if (nd > per) { var lp = Math.floor((nd - 1e-9) / per); ex = lp * n; nd -= lp * per; }
      var a = pos + 1, z = pos + n;
      while (a < z) { var md = (a + z) >> 1; if (pre[md] - b0 >= nd - 1e-9) z = md; else a = md + 1; }
      var kk = a - pos + ex; beats += kk; kills++; pos = (pos + kk) % n;
      if (kills > 4096) break;
    }
    return { mean: beats / kills, max: mx, all: all };
  }

  // --------------------------------------------------------------- offline
  // ------------------------------------------------------------------ Jianghu 江湖 (v9.3, phase J1)
  /* The Jianghu — "rivers and lakes", the martial world below the mountain. Unlocks at Core Formation (realm 3) and
     persists across breakthroughs (state.jh). Deterministic: timers run on jh.clock (seconds of play + offline time),
     rolls use the seeded jhRand (jh.seed).
     - Currencies: Silver Taels (trickle from your stage frontier + bounties/quests/arena), reputation per faction
       (uncapped ranks, closed form jhRank), Renown = sum of positive ranks.
     - Allies (24) have their OWN cultivation realm. Strength E (realm units) = realm + progress + rarity step
       + 0.02·bond + gear (realm treasures: tier/600 per piece at full tier). E never reads your power.
     - Residence (3 slots): each resident's passive is base · rarity · 1.3^E, read everywhere through the shared power
       calculation: ATK/HP as the foundation part "jianghu" (full strength in every mode, like realm gear), qi / stones /
       essence / Merit / taels as multipliers.
     - Companion (1 slot): one support action per fight in the blow-by-blow modes (Tribulation, Nine Heavens Ascent &
       raids, Secret Realms): s = rarity · 1.25^(E − your realm) · the ally's own realm-treasure worth (full effect).
       Support is an in-fight mechanic only (never also added as stats), so nothing is counted twice.
     - Bounties / sect missions / black-market jobs run on timers (offline too); outcomes are shown up front. */
  var JH_UNLOCK_REALM = 3;
  var JH_REGIONS = [
    { id: "qingshi", name: "Qingshi Village", glyph: "村", realm: 3, faction: "common", locs: ["market", "inn", "board", "village"],
      text: "A village of blue-stone lanes at the foot of your mountain. Herb smoke, wolf trouble and gossip." },
    { id: "riverbend", name: "Riverbend Market Town", glyph: "鎮", realm: 4, faction: "merchant", locs: ["market", "inn", "board", "village"],
      text: "Salt barges, money-changers and mercenaries. Everything is for sale, and everyone is watching." },
    { id: "sects", name: "Sect Mountains", glyph: "山", realm: 5, faction: "azure", locs: ["sects", "market", "inn", "board", "black"],
      text: "Five sects share the cloud peaks: four righteous, one that drinks blood in the valley below." },
    { id: "capital", name: "Imperial Capital", glyph: "京", realm: 6, faction: "imperial", locs: ["arena", "market", "inn", "board", "village"],
      text: "Vermilion walls, ministers, assassins and the Grand Arena where champions are made." },
    { id: "isles", name: "Isles of the Immortals", glyph: "島", realm: 7, faction: "hermit", locs: ["market", "inn", "board", "village"],
      text: "Floating isles in the Eastern Sea: hermit caves, a dragon palace and very old friends." },
    { id: "gate", name: "Heavenly Gate Outskirts", glyph: "門", realm: 9, faction: "heaven", nh: true, locs: ["market", "inn", "board", "village"],
      text: "The last village before the Heavenly Court: deserters, star officials and immortals on leave." }
  ];
  var JH_LOCS = {
    market: { name: "Market", glyph: "市" }, inn: { name: "Inn", glyph: "棧" }, board: { name: "Bounty Board", glyph: "榜" }, village: { name: "Streets & Quests", glyph: "巷" },
    sects: { name: "Sects", glyph: "宗" }, black: { name: "Black Market", glyph: "黑" }, arena: { name: "Grand Arena", glyph: "擂" }
  };
  var JH_FACTIONS = [
    { id: "common", name: "Common Folk", glyph: "民" }, { id: "merchant", name: "Merchant Guild", glyph: "商" },
    { id: "azure", name: "Azure Sword Sect", glyph: "劍", sect: true, righteous: true, elem: "metal" },
    { id: "herb", name: "Myriad Herb Valley", glyph: "藥", sect: true, righteous: true, elem: "wood" },
    { id: "sun", name: "Burning Sun Palace", glyph: "陽", sect: true, righteous: true, elem: "fire" },
    { id: "frost", name: "Frost Moon Pavilion", glyph: "霜", sect: true, righteous: true, elem: "water" },
    { id: "lotus", name: "Blood Lotus Cult", glyph: "蓮", sect: true, demonic: true, elem: "earth" },
    { id: "imperial", name: "Imperial Court", glyph: "朝", righteous: true }, { id: "hermit", name: "Isle Hermits", glyph: "隱" },
    { id: "heaven", name: "Heavenly Court", glyph: "天" }
  ];
  var JH_FAC = {}; JH_FACTIONS.forEach(function (f) { JH_FAC[f.id] = f; });
  var JH_RANK_NAMES = ["Stranger", "Known", "Friendly", "Honoured", "Revered", "Exalted"];
  /* Sect membership passives (everywhere), ×(1 + 0.1·rank in that sect), uncapped. */
  var JH_SECT_PERKS = {
    azure: { atk: 0.20, text: "+20% ATK everywhere" },
    herb: { qi: 0.25, train: 0.25, text: "+25% qi, allies train 25% faster" },
    sun: { essence: 0.25, atk: 0.10, text: "+25% essence, +10% ATK everywhere" },
    frost: { hp: 0.20, stones: 0.15, text: "+20% HP everywhere, +15% spirit stones" },
    lotus: { atk: 0.50, train: 0.50, text: "+50% ATK everywhere, allies train 50% faster, the Heart-Burning Blood Art and the black market (with risks)" }
  };
  var JH_RARITY = [
    { id: "common", name: "Common", r: 0, m: 1 }, { id: "rare", name: "Rare", r: 0.3, m: 1.25 }, { id: "epic", name: "Epic", r: 0.6, m: 1.6 },
    { id: "legendary", name: "Legendary", r: 1.0, m: 2.1 }, { id: "immortal", name: "Immortal", r: 1.5, m: 2.8 }
  ];
  var JH_ROLES = {
    blade: { name: "Blade", glyph: "刃", support: "opening strike" }, healer: { name: "Healer", glyph: "醫", support: "emergency heal" },
    vanguard: { name: "Vanguard", glyph: "盾", support: "takes blows for you" }, sage: { name: "Sage", glyph: "賢", support: "wards the opening" },
    strategist: { name: "Strategist", glyph: "謀", support: "battle plan" }
  };
  var JH_ELEMS = { metal: { name: "Metal", glyph: "金" }, wood: { name: "Wood", glyph: "木" }, water: { name: "Water", glyph: "水" }, fire: { name: "Fire", glyph: "火" }, earth: { name: "Earth", glyph: "土" } };
  /* Residence passive bases (per resident, × rarity m × 1.3^E; demonic allies ×1.5). */
  var JH_PASSIVE = {
    atk: { name: "ATK everywhere", b: 0.04 }, hp: { name: "HP everywhere", b: 0.04 }, qi: { name: "qi", b: 0.05 }, stones: { name: "spirit stones", b: 0.05 },
    essence: { name: "Tribulation essence", b: 0.04 }, merit: { name: "Heavenly Merit", b: 0.04 }, taels: { name: "Silver Taels", b: 0.10 }, train: { name: "ally training speed", b: 0.05 }
  };
  var JH_E_BASE = 1.3, JH_S_BASE = 1.25, JH_TRAIN_SEC = 600 /* v9.5 tuning: ~1/3 of 1800 */, JH_TRAIN_GROWTH = 1.45, JH_RES_SLOTS = 3, JH_RENOWN_LOG = 0.005;
  function JA(id, name, title, glyph, rar, role, elem, region, realm, where, req, passive, sig, side, img, trait, bio) {
    return { id: id, name: name, title: title, glyph: glyph, rar: rar, role: role, elem: elem, region: region, realm: realm, where: where, req: req, passive: passive,
      sig: sig, side: side, img: img || null, trait: trait, bio: bio };
  }
  var JH_ALLIES = [
    // Qingshi Village (Core Formation region)
    JA("mo", "Old Man Mo", "Village Herbalist", "藥", 0, "healer", "wood", 0, 2, "village", { quest: "q_mo" }, "qi",
      { id: "bitterTea", name: "Bitter Tea", desc: "cleanses 3 curses and heals 10% (raids: Cleanse/Heal, Wood)" }, "righteous", null, "Grumbles, then heals you anyway.",
      "Forty years of mixing poultices for farmers who never pay. Bandits took him for his recipes; he would rather be back at his herb garden."),
    JA("chen", "Chen Dali", "Woodcutter's Son", "樵", 0, "vanguard", "earth", 0, 3, "inn", { aff: 20, taels: 250 }, "hp",
      { id: "oxStance", name: "Ox-Bearing Stance", desc: "taunts adds and takes the next heavy blow (raids: Vanguard, Earth)" }, "righteous", "assets/enemies/iron-hide-boar.jpg", "Big, slow, loyal.",
      "Carried a fallen oak off his father's legs at twelve. He wants to see the world past the next hill."),
    JA("ling", "Ling Feng", "Wandering Swordsman", "劍", 0, "blade", "metal", 0, 3, "inn", { duel: true, taels: 300 }, "atk",
      { id: "fallingRain", name: "Falling Rain Sword", desc: "three quick cuts, 1 Sword Mark each (raids: Burst, Metal)" }, "righteous", "assets/enemies/rogue-disciple.jpg", "Proud; only follows someone who beats him.",
      "Expelled from a minor sect for duelling his own master, and winning. He sleeps in inn stables and pays in stories."),
    JA("hu", "Granny Hu", "Tea-House Keeper", "茶", 0, "strategist", "water", 0, 2, "inn", { aff: 30, taels: 200 }, "taels",
      { id: "gossip", name: "Tea-House Gossip", desc: "reveals the boss's next cast early (raids: Strategist, Water)" }, "neutral", null, "Knows everything, sells half of it.",
      "Her tea-house has outlived three magistrates. She hears every rumour in the valley before the rumour does."),
    // Riverbend Market Town (Nascent Soul region)
    JA("xiaoyu", "Little Yu", "Pickpocket", "鼠", 0, "sage", "water", 1, 3, "village", { quest: "q_orphan" }, "stones",
      { id: "cutPurse", name: "Cut-Purse Needle", desc: "interrupts a cast and steals 10 HQ (raids: Interrupt, Water)" }, "neutral", null, "Quick hands, quicker tongue.",
      "An orphan of the salt barges. She lifted your purse, then gave it back when she saw how little was in it."),
    JA("guo", "Guo Tiezhu", "Caravan Guard", "鐵", 1, "vanguard", "earth", 1, 4, "inn", { rep: ["merchant", 2], taels: 900 }, "hp",
      { id: "ironWall", name: "Iron Pillar Wall", desc: "the party takes 40% less for 4 s (raids: Defense, Earth)" }, "righteous", "assets/enemies/mountain-bandit.jpg", "Has never lost a crate.",
      "Twenty years walking beside salt wagons. The Guild trusts him more than their own ledgers."),
    JA("su", "Su Wan'er", "Merchant's Daughter", "錢", 1, "strategist", "metal", 1, 4, "market", { rep: ["merchant", 3], taels: 1500 }, "stones",
      { id: "goldenAbacus", name: "Golden Abacus", desc: "your next skill costs no HQ (raids: Resource, Metal)" }, "neutral", null, "Counts everything, including favours.",
      "Heir to the Su trading house, bored of ledgers. She will fund your adventures, for a share."),
    JA("fang", "Fang Hu", "Bounty Hunter", "獵", 1, "blade", "fire", 1, 5, "board", { bounties: 10, duel: true, taels: 1200 }, "atk",
      { id: "hunterMark", name: "Hunter's Mark", desc: "marks the boss: +20% damage from all sources for 6 s (raids: Debuff, Fire)" }, "neutral", "assets/enemies/wild-wolf.jpg", "Works for coin, stays for respect.",
      "Every name on the Riverbend board has been crossed off by him at least once. He wants a partner who can keep up."),
    // Sect Mountains (Spirit Severing region)
    JA("lin", "Lin Qingyi", "Azure Sword Disciple", "青", 1, "blade", "metal", 2, 5, "sects", { rep: ["azure", 2], taels: 2500 }, "atk",
      { id: "fallingLeaf", name: "Falling Leaf Sword", desc: "applies 2 Sword Marks; your Metal skills cost 5 HQ less (raids: Burst, Metal)" }, "righteous", null, "Earnest, fierce, a little vain about her swordwork.",
      "The Azure Sword Sect's most promising outer disciple. She lost her master's sword in a bet and needs a companion to win it back."),
    JA("bai", "Bai Zhi", "Myriad Herb Disciple", "芷", 1, "healer", "wood", 2, 5, "sects", { rep: ["herb", 2], taels: 2500 }, "qi",
      { id: "springDew", name: "Spring Dew Needles", desc: "heals 20% over 4 s, cleanses 1 curse (raids: Heal, Wood)" }, "righteous", null, "Gentle, stubborn about medicine.",
      "Grew up among the Valley's ten thousand herbs. She treats you like a patient who refuses to rest."),
    JA("hua", "Hua Yan", "Burning Sun Elder", "炎", 2, "sage", "fire", 2, 7, "sects", { rep: ["sun", 3], duel: true, taels: 9000 }, "essence",
      { id: "sunfireSeal", name: "Sunfire Seal", desc: "interrupt + Flame Mark (with Wood skills: Wildfire) (raids: Interrupt, Fire)" }, "righteous", "assets/tribulation/vermilion-flame-phoenix.jpg", "Hot-tempered, fair.",
      "The Palace's youngest elder, feared for burning an entire bandit fort to glass. She respects only strength."),
    JA("yue", "Yue Lingshuang", "Frost Moon Elder", "霜", 2, "vanguard", "water", 2, 7, "sects", { rep: ["frost", 3], taels: 9000 }, "hp",
      { id: "moonMirror", name: "Frost Moon Mirror", desc: "reflects the next nuke as a shield for the party (raids: Defense, Water)" }, "righteous", null, "Cold words, warm deeds.",
      "Keeper of the Pavilion's mirror hall. She has not smiled in a century, and she has not lost a disciple in one either."),
    JA("xue", "Xue Wuya", "Blood Lotus Saint", "血", 2, "blade", "earth", 2, 7, "black", { rep: ["lotus", 2], taels: 8000 }, "atk",
      { id: "bloodLotus", name: "Blood Lotus Rend", desc: "×6 damage, costs 10% of his HP (raids: Burst/Sacrifice, Earth)" }, "demonic", "assets/enemies/demonic-cultivator.jpg", "Smiles when he bleeds.",
      "The Cult's executioner. He left a righteous sect after it sacrificed his village to win a war. He trusts no banner."),
    JA("mei", "Mei Ji", "the Crimson Fox", "狐", 2, "strategist", "fire", 2, 7, "black", { rep: ["lotus", 3], taels: 10000 }, "qi",
      { id: "foxCharm", name: "Nine-Tail Charm", desc: "the boss attacks an illusion for 3 s (raids: Control, Fire)" }, "demonic", "assets/enemies/nine-tailed-fox.jpg", "Playful, dangerous, honest in her own way.",
      "A fox spirit who joined the Cult because the righteous sects kept hunting her tails. She has six left."),
    JA("gu", "Gu Hanshan", "Corpse Refiner", "屍", 3, "vanguard", "earth", 2, 8, "black", { rep: ["lotus", 5], renown: 12, taels: 40000 }, "hp",
      { id: "corpseArmy", name: "Hundred-Corpse Wall", desc: "summons 3 corpse guards that absorb blows (raids: Vanguard, Earth)" }, "demonic", "assets/enemies/jiangshi-emperor.jpg", "Speaks rarely, and only to the dead.",
      "An elder of the Cult who refines the bodies of fallen heroes into guardians. Nobody knows whose body he wears."),
    // Imperial Capital (Immortal Ascension region)
    JA("zhao", "Captain Zhao", "of the Border Army", "將", 1, "vanguard", "earth", 3, 6, "village", { quest: "q_general" }, "hp",
      { id: "shieldWall", name: "Shield Wall", desc: "absorbs the next Judgement for the party (raids: Defense, Earth)" }, "righteous", "assets/enemies/ghost-general.jpg", "Soldier first, courtier never.",
      "Framed for losing a border fort he actually saved. The ministry wants him quietly dead."),
    JA("wen", "Scholar Wen", "Hanlin Academician", "文", 1, "sage", "water", 3, 6, "inn", { rep: ["imperial", 2], aff: 40, taels: 4000 }, "merit",
      { id: "brushSeal", name: "Brush-Seal Talisman", desc: "interrupts and seals the boss's buff (raids: Interrupt, Water)" }, "righteous", null, "Quotes the classics mid-battle.",
      "Top of the imperial exam, bottom of every sword class. His talismans are better than his swordsmanship by a mile."),
    JA("yan", "Yan Shisan", "the Nameless Blade", "無", 2, "blade", "metal", 3, 8, "arena", { arena: 10, taels: 20000 }, "atk",
      { id: "thirteenth", name: "Thirteenth Sword", desc: "a finisher: ×3 per Sword Mark consumed (raids: Finisher, Metal)" }, "neutral", "assets/tribulation/myriad-sword-sovereign.jpg", "Bored by anyone he can beat.",
      "The arena's unbeaten champion. He will only walk away with someone who climbs the ladder to him."),
    JA("liu", "Lady Liu", "Court Physician", "醫", 2, "healer", "wood", 3, 7, "village", { rep: ["imperial", 4], taels: 15000 }, "essence",
      { id: "ninePulse", name: "Nine-Pulse Revival", desc: "revives you once at 30% HP (raids: Heal, Wood)" }, "righteous", null, "Diagnoses you on sight; you will not like it.",
      "Physician to three emperors. She has seen every poison in the palace and is tired of cutting them out of princes."),
    // Isles of the Immortals (Dao Seeking region)
    JA("aolie", "Ao Lie", "Third Dragon Prince", "龍", 3, "blade", "water", 4, 9, "village", { quest: "q_dragon" }, "atk",
      { id: "dragonTide", name: "Dragon-Tide Spear", desc: "×5 damage, ×1.25 in the Dragon King's raid (raids: Burst, Water)" }, "righteous", "assets/tribulation/abyssal-flood-dragon.jpg", "Proud, homesick, loyal.",
      "Exiled for burning his father's pearl, he washed up on the isles in human form and cannot find his way home."),
    JA("baisz", "Bai Suzhen", "the White Serpent", "蛇", 3, "strategist", "water", 4, 9, "inn", { rep: ["hermit", 4], renown: 20, aff: 100, taels: 60000 }, "qi",
      { id: "leifengTide", name: "Tide of Leifeng", desc: "+30 HQ to you, the boss is mired for 6 s (raids: Resource/Control, Water)" }, "righteous", null, "Kind, patient, terrifying when angered.",
      "A thousand-year serpent who studied the Dao for love. She tests every friend's heart before she trusts it."),
    JA("tieguai", "Iron-Crutch Li", "Immortal of the Gourd", "葫", 3, "healer", "fire", 4, 9, "inn", { rep: ["hermit", 3], duel: true, taels: 50000 }, "essence",
      { id: "gourdElixir", name: "Gourd Elixir", desc: "heals 40%, the party is immune to curses for 5 s (raids: Heal, Fire)" }, "righteous", null, "Drunk, cheerful, immortal.",
      "Lost his body while his soul was travelling and had to borrow a beggar's. He has not stopped laughing about it since."),
    // Heavenly Gate Outskirts (Dao Ancestor / Nine Heavens region)
    JA("rabbit", "The Jade Rabbit", "of the Moon Palace", "兔", 4, "healer", "wood", 5, 11, "inn", { rep: ["heaven", 3], renown: 30, taels: 500000 }, "hp",
      { id: "moonPestle", name: "Moon-Pestle Elixir", desc: "revive-once aura for the whole party (raids: Heal, Wood)" }, "righteous", null, "Pounds elixirs, hums, bites when bored.",
      "Ran away from the Moon Palace to see what mortals eat. It turns out: everything. She stays for the dumplings."),
    JA("tianshu", "Tianshu", "Fallen Star Official", "星", 4, "sage", "metal", 5, 11, "board", { rep: ["heaven", 4], duel: true, taels: 600000 }, "merit",
      { id: "starDecree", name: "Star-Official's Decree", desc: "rewrites the boss's next cast into a harmless one (raids: Control, Metal)" }, "neutral", "assets/enemies/fallen-immortal.jpg", "Precise, weary, secretly funny.",
      "Keeper of the Big Dipper's ledger, demoted for correcting the Jade Emperor's arithmetic. He is looking for someone worth recording.")
  ];
  var JH_ALLY_BY_ID = {}; JH_ALLIES.forEach(function (a) { JH_ALLY_BY_ID[a.id] = a; });
  /* Village quests & rescues: one-time; a power check (your duel power or your best party must reach lvl), then a choice. */
  function JQ(id, region, name, lvl, text, choices) { return { id: id, region: region, name: name, lvl: lvl, text: text, choices: choices }; }
  var JH_QUESTS = [
    JQ("q_wolves", 0, "Wolves at the Well", 3, "A grey wolf pack circles the village well every night.",
      [{ label: "Drive them off", rew: { taels: 250, rep: { common: 60 } } }, { label: "Demand payment first", rew: { taels: 700, rep: { common: -30 } } }]),
    JQ("q_mo", 0, "The Herbalist Taken", 3.5, "Mountain bandits dragged Old Man Mo off with his recipe book.",
      [{ label: "Storm the bandit camp", rew: { ally: "mo", rep: { common: 50 } } }, { label: "Pay the ransom", cost: 400, rew: { ally: "mo", rep: { common: 20 } } }]),
    JQ("q_shrine", 0, "The Broken Shrine", 3, "Lightning split the old earth-god shrine and the villagers are frightened.",
      [{ label: "Pay to repair it", cost: 300, rew: { rep: { common: 90, heaven: 15 } } }, { label: "Take the offering box", rew: { taels: 600, rep: { lotus: 30, common: -40 } } }]),
    JQ("q_caravan", 1, "The Salt Caravan", 4.5, "A salt caravan needs an escort through Tiger Gorge.",
      [{ label: "Escort it", rew: { taels: 1600, rep: { merchant: 80 } } }, { label: "Rob it", rew: { taels: 4000, rep: { lotus: 50, merchant: -60 } } }]),
    JQ("q_orphan", 1, "The Pickpocket", 4, "A barefoot girl lifted your purse at the fish market, and the guards caught her.",
      [{ label: "Vouch for her (she joins you)", rew: { ally: "xiaoyu", rep: { common: 30 } } }, { label: "Let the guards take her", rew: { rep: { imperial: 40, merchant: 20 } } }]),
    JQ("q_grudge", 2, "Disciples' Grudge", 5.5, "Azure Sword and Burning Sun disciples are about to fight over a spring.",
      [{ label: "Mediate", rew: { rep: { azure: 60, sun: 60 } } }, { label: "Side with the Azure Sword", rew: { rep: { azure: 140, sun: -50 } } }, { label: "Side with the Burning Sun", rew: { rep: { sun: 140, azure: -50 } } }]),
    JQ("q_cave", 2, "The Sealed Cave", 6, "A landslide opened a cave sealed with blood talismans.",
      [{ label: "Report it to the sects", rew: { rep: { herb: 80, frost: 80 } } }, { label: "Take the demonic scroll", rew: { manual: 1, rep: { lotus: 120 } } }]),
    JQ("q_assassin", 3, "Night of the Assassin", 7, "You overhear a plot against the Minister of Rites.",
      [{ label: "Guard the minister", rew: { taels: 9000, rep: { imperial: 140 } } }, { label: "Sell the plot to the Cult", rew: { taels: 15000, rep: { lotus: 140, imperial: -80 } } }]),
    JQ("q_general", 3, "The Framed Captain", 7, "Captain Zhao waits for execution in the Ministry prison.",
      [{ label: "Break him out", rew: { ally: "zhao", rep: { imperial: -60, common: 60 } } }, { label: "Petition the court", cost: 5000, rew: { ally: "zhao", rep: { imperial: 60 } } }]),
    JQ("q_hermit", 4, "The Hermit's Riddle", 8, "A hermit asks: 'What is heavier, a mountain or a promise?'",
      [{ label: "Answer humbly", rew: { rep: { hermit: 160 } } }, { label: "Answer boldly", rew: { manual: 1, rep: { hermit: 60 } } }]),
    JQ("q_dragon", 4, "The Stranded Prince", 8.5, "A young man with sea-green eyes asks the way to the Dragon Palace.",
      [{ label: "Guide him home (he stays with you)", rew: { ally: "aolie", rep: { hermit: 80 } } }, { label: "Sell him his lost pearl", rew: { taels: 60000, rep: { hermit: 20 } } }]),
    JQ("q_deserter", 5, "A Celestial Deserter", 10, "A heavenly soldier hides in a barn, begging you not to report her.",
      [{ label: "Hide her", rew: { rep: { heaven: -40, common: 80 }, taels: 30000 } }, { label: "Report her to the Gate", rew: { rep: { heaven: 180 } } }])
  ];
  var JH_QUEST_BY_ID = {}; JH_QUESTS.forEach(function (q) { JH_QUEST_BY_ID[q.id] = q; });
  /* Market items. price = base × 1.4^(region realm) ÷ (1 + 0.03·Merchant rank); stock resets every 4 h of jh.clock. */
  var JH_ITEMS = {
    wash: { name: "Marrow-Washing Pill", glyph: "洗", base: 45, qty: 3, text: "an ally gains 2 h of training" },
    jade: { name: "Jade Essence Pill", glyph: "玉", base: 160, qty: 2, min: 2, text: "an ally gains 8 h of training" },
    wine: { name: "Peach Blossom Wine", glyph: "酒", base: 25, qty: 5, text: "gift: +15 bond with an ally (or +15 affinity with a hero)" },
    tea: { name: "Cloud-Mist Tea", glyph: "茗", base: 90, qty: 3, min: 1, text: "gift: +50 bond with an ally (or +50 affinity)" },
    mat: { name: "Local materials", glyph: "材", base: 30, qty: 5, text: "5 regional alchemy materials" },
    manual: { name: "Skill Manual", glyph: "冊", base: 500, qty: 1, min: 1, text: "a technique manual, kept for the Court Raids (v2)" },
    rumour: { name: "Rumour", glyph: "聞", base: 120, qty: 1, text: "reveals a hidden hero, who then waits at this region's inn" },
    key: { name: "Realm Key", glyph: "鑰", base: 800, qty: 1, rep: ["merchant", 3], sr: true, text: "+1 Secret Realm key" },
    // black market (Blood Lotus Known+): forbidden goods
    blood: { name: "Blood Essence Pill", glyph: "血", base: 120, qty: 3, black: true, text: "an ally gains 12 h of training; 20% chance of a heart demon (−1 bond level)" },
    soul: { name: "Soul-Devouring Pill", glyph: "魂", base: 700, qty: 1, black: true, text: "an ally breaks through at once (no cost) but loses 1 bond level" },
    forbidden: { name: "Forbidden Manual", glyph: "禁", base: 400, qty: 1, black: true, text: "a demonic technique manual (Court Raids v2)" },
    seal: { name: "Stolen Court Seal", glyph: "璽", base: 300, qty: 2, black: true, text: "2 Celestial Court Seals" },
    demon: { name: "Heart Demon Crystal", glyph: "心", base: 350, qty: 1, black: true, text: "1 Heart Demon Crystal (tribulation material)" }
  };
  var JH_REGION_MATS = [["spiritGrass", "coldIron"], ["bloodGinseng", "jadeMarrow"], ["lingzhi", "starIron"], ["flameLotus", "dragonCrystal"], ["moonDew", "voidStone"], ["moonDew", "voidStone"]];
  var JH_MANUALS = ["swordQiSlash", "thousandSwords", "fiveMountains", "silencingNeedle", "thunderSeal", "goldenBell", "cloudStep", "springRain", "flameLotus", "frostLotus",
    "rootbind", "sweepingMoon", "starPlucking", "warDrum", "voidStep", "heartGaze", "qiTide", "fiveWheel", "karmicEcho", "ascendantCharge"];
  var JH_BOUNTY_NAMES = {
    common: ["Clear the wolf den", "Find the lost ox", "Guard the harvest", "Chase off grave robbers", "Escort the matchmaker"],
    merchant: ["Recover a stolen ledger", "Escort the silk barge", "Collect a bad debt", "Guard the money-changer", "Scout Tiger Gorge"],
    sect: ["Gather spirit herbs", "Patrol the sect border", "Spar with outer disciples", "Hunt a spirit beast", "Retrieve a lost manual"],
    lotus: ["Waylay a sect envoy", "Steal a spirit vein map", "Silence a witness", "Harvest blood lotus", "Raid a righteous caravan"],
    imperial: ["Hunt an assassin", "Guard the tax convoy", "Investigate a haunting", "Escort the princess", "Break a smuggling ring"],
    hermit: ["Ferry a hermit's letter", "Calm a sea beast", "Seek the three-legged toad", "Map a floating isle", "Tend the peach grove"],
    heaven: ["Catch a runaway star", "Guard the Gate's east wing", "Return a fallen treasure", "Hunt a celestial deserter", "Carry a decree"]
  };
  var JH_BOUNTY_DUR = [900, 3600, 14400];
  function jhScale(realm) { return Math.pow(1.4, Math.max(0, Math.min(400, finiteOr(realm, 0)))); }
  function createJhState() {
    return { unlocked: false, unseen: false, seed: 20260926, clock: 0, taels: 0, region: 0, travel: null, visited: [0],
      rep: {}, infamy: 0, member: null, allies: {}, res: [null, null, null], comp: null, aff: {}, talk: {}, duels: {}, rumour: {},
      quests: {}, boards: {}, brank: {}, bounties: [], mkt: {}, items: {}, manuals: {}, arena: 0, devT: 0, news: [], party: [],
      stats: { recruited: 0, bounties: 0, taelsEarned: 0, deviations: 0, ambushes: 0, bestRank: 0, lotusJoined: 0, arena: 0, maxBond: 0, maxRealm: 0 } };
  }
  function jhOn(state) { return !!(state.jh && state.jh.unlocked); }
  function checkJhUnlock(state) {
    var j = state.jh;
    if (!j || j.unlocked || state.realm < JH_UNLOCK_REALM) return false;
    j.unlocked = true; j.unseen = true;
    j.taels = Math.max(j.taels, 500);
    addLog(state, "A wandering swordsman stops at your cave: \"The Jianghu is wide, friend. Come down the mountain.\" The Jianghu 江湖 is open.", "jh");
    return true;
  }
  function markJhSeen(state) { if (state.jh) state.jh.unseen = false; }
  function jhRand(j) { j.seed = (Math.imul(j.seed | 0, 1103515245) + 12345) | 0; return ((j.seed >>> 8) & 0xffffff) / 16777216; }
  function jhHash(a, b, c) { var h = (a | 0) ^ Math.imul(b | 0, 374761393) ^ Math.imul(c | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function jhNews(state, msg, type) {
    var j = state.jh; j.news.unshift({ c: Math.floor(j.clock), msg: msg, type: type || "info" }); if (j.news.length > 40) j.news.length = 40;
    addLog(state, "江湖 · " + msg, "jh");
  }
  // --- reputation
  /* rank(rep) = ⌊log(1 + 0.008·rep) / log 1.8⌋: 100, 280, 604, 1187, 2236, 4125 … (×1.8 per rank, no cap); negative rep = −1 (Hostile). */
  function jhRank(rep) { rep = finiteOr(rep, 0); if (rep < 0) return -1; return Math.max(0, Math.floor(Math.log(1 + 0.008 * rep) / Math.log(1.8) + 1e-9)); }
  function jhRankNeed(k) { return k <= 0 ? 0 : (Math.pow(1.8, k) - 1) / 0.008; }
  function jhRankName(k) { return k < 0 ? "Hostile" : k < JH_RANK_NAMES.length ? JH_RANK_NAMES[k] : "Exalted +" + (k - 5); }
  function jhRep(state, f) { return finiteOr(state.jh.rep[f], 0); }
  function jhFacRank(state, f) { return jhRank(jhRep(state, f)); }
  function jhRenown(state) { var n = 0; if (!state.jh) return 0; JH_FACTIONS.forEach(function (f) { n += Math.max(0, jhFacRank(state, f.id)); }); return n; }
  function jhRepAdd(state, f, n) {
    var j = state.jh; n = finiteOr(n, 0);
    if (!JH_FAC[f] || !n) return;
    var before = jhFacRank(state, "lotus");
    j.rep[f] = Math.max(-1e6, Math.min(1e15, jhRep(state, f) + n));
    if (f === "lotus" && n > 0) { // the righteous remember: every Blood Lotus gain costs each righteous faction half as much
      JH_FACTIONS.forEach(function (x) { if (x.righteous) j.rep[x.id] = Math.max(-1e6, jhRep(state, x.id) - 0.5 * n); });
      j.infamy = Math.min(1e15, j.infamy + 0.5 * n);
      var after = jhFacRank(state, "lotus");
      if (after > before && after >= 2) jhRighteousLeave(state, after);
    }
    var best = 0; JH_FACTIONS.forEach(function (x) { best = Math.max(best, jhFacRank(state, x.id)); }); j.stats.bestRank = Math.max(j.stats.bestRank, best);
  }
  /* Righteous allies whose bond is below your Blood Lotus rank walk away (their gear stays with them until you win them back or take it). */
  function jhRighteousLeave(state, lotusRank) {
    var j = state.jh;
    Object.keys(j.allies).forEach(function (id) {
      var a = j.allies[id], d = JH_ALLY_BY_ID[id];
      if (!d || a.left || d.side !== "righteous" || jhBondLv(a) >= lotusRank) return;
      a.left = true; jhUnassign(state, id);
      jhNews(state, d.name + " will not walk beside a Blood Lotus cultist and leaves you (bond " + jhBondLv(a) + " < Blood Lotus rank " + lotusRank + ").", "loss");
    });
  }
  // --- allies
  function jhBondLv(a) { var x = Math.max(0, finiteOr(a && a.bx, 0)); return Math.max(0, Math.floor(Math.log(1 + x * 0.4 / 30) / Math.log(1.4) + 1e-9)); }
  function jhBondNeed(L) { return 30 * (Math.pow(1.4, L) - 1) / 0.4; }
  function jhOwned(state, id) { var a = state.jh && state.jh.allies[id]; return !!(a && !a.left); }
  function jhGearR(a) {
    var r = 0;
    SLOTS.forEach(function (sl) { var it = a.gear && a.gear[sl]; if (!it) return; var t = itemTier(it); r += t > 0 ? t / 600 : 0.05 * (it.rarityIdx | 0); });
    return r;
  }
  function jhAllyFx(a) { return srFxCombat(a.gear || {}); }
  /* E = the ally's strength in realm units (never reads the player's power). */
  function jhAllyE(state, id) {
    var a = state.jh.allies[id], d = JH_ALLY_BY_ID[id];
    if (!a || !d) return 0;
    return finiteOr(a.realm + Math.min(1, Math.max(0, a.prog)) + JH_RARITY[d.rar].r + 0.02 * jhBondLv(a) + jhGearR(a), 0);
  }
  function jhFxJP(C) { return C && C.on ? 2 * (C.mech.atk + C.mech.hp + C.vd.atk + C.vd.hp) : 0; }
  /* Jianghu combat power (realm units) for duels, bounties, quests and the arena. */
  function jhAllyJP(state, id) { var a = state.jh.allies[id]; return jhAllyE(state, id) + (a ? jhFxJP(jhAllyFx(a)) : 0); }
  function jhHeroJP(d) { return d.realm + JH_RARITY[d.rar].r; } // an unrecruited hero, as met
  function jhPlayerJP(state) { return state.realm + 1 + 0.25 * Math.log10(Math.max(1, state.combat.maxStage)) + 0.02 * jhRenown(state); }
  /* Party power: log2 of Σ 2^JP (two equal allies = +1, three = +1.58). */
  function jhPartyPP(state, ids) {
    if (!ids.length) return 0;
    var s = 0, m = -Infinity, jp = ids.map(function (id) { return jhAllyJP(state, id); });
    jp.forEach(function (v) { m = Math.max(m, v); }); jp.forEach(function (v) { s += Math.pow(2, v - m); });
    return m + Math.log(s) / Math.LN2;
  }
  function jhIdleAllies(state) { var j = state.jh; return Object.keys(j.allies).filter(function (id) { var a = j.allies[id]; return !a.left && !a.task; }); }
  function jhBestParty(state, n) { return jhIdleAllies(state).sort(function (x, y) { return jhAllyJP(state, y) - jhAllyJP(state, x); }).slice(0, n || 3); }
  /* Allies climb the SAME cultivation ladder as the player (REALMS), each realm in four minor stages. Past Dao Origin the
     ladder goes on without cap (Dao Origin II, III …). Progress a.prog runs 0 → 1 across a whole realm (Early 0–¼, Middle
     ¼–½, Late ½–¾, Peak ¾–1); a full Peak waits for the major breakthrough rite. Power E still reads realm + progress. */
  var JH_STAGES = ["Early Stage", "Middle Stage", "Late Stage", "Peak Stage"];
  function jhRealmBase(r) { r = Math.max(0, Math.floor(finiteOr(r, 0))); return r < REALMS.length ? REALMS[r].name : REALMS[REALMS.length - 1].name + " " + romanRank(r - REALMS.length + 2); }
  function jhStageIdx(prog) { return Math.max(0, Math.min(3, Math.floor(Math.max(0, finiteOr(prog, 0)) * 4 + 1e-9))); }
  function jhRealmName(r, prog) { return jhRealmBase(r) + (prog === undefined ? "" : " · " + JH_STAGES[jhStageIdx(prog)]); }
  /* The ally's own qi: the qi a player needs to leave realm r (its breakthrough threshold; extrapolated ×40 per realm past
     the player's ladder), filled by the realm progress. */
  function jhQiNeed(r) {
    r = Math.max(0, Math.floor(finiteOr(r, 0)));
    var last = REALMS.length - 2, t = r <= last ? REALMS[r].threshold : REALMS[last].threshold * Math.pow(40, Math.min(150, r - last));
    return finiteOr(t, 1e300);
  }
  function jhAllyQi(state, id) {
    var a = state.jh.allies[id]; if (!a) return null;
    var p = Math.max(0, Math.min(1, a.prog)), st = jhStageIdx(a.prog), need = jhQiNeed(a.realm);
    return { qi: p * need, need: need, stage: st, stageName: JH_STAGES[st], inStage: a.prog >= 1 ? 1 : Math.max(0, Math.min(1, p * 4 - st)), ready: a.prog >= 1, banked: Math.max(0, a.prog - 1) };
  }
  /* Major breakthrough odds: certain up to Spirit Severing; from Immortal Ascension on (where the player needs tribulation
     materials too) 60% + 5% per bond level + 20% per earlier failure at this realm. */
  function jhBreakChance(state, id) {
    var a = state.jh.allies[id]; if (!a) return 0;
    if (a.realm < ASC_REALM - 1) return 1;
    return Math.min(1, 0.6 + 0.05 * jhBondLv(a) + 0.2 * Math.max(0, a.bf | 0));
  }
  /* Residence passive of one ally: base · rarity · 1.3^E (demonic ×1.5). */
  function jhPassiveVal(state, id) {
    var d = JH_ALLY_BY_ID[id]; if (!d) return 0;
    return JH_PASSIVE[d.passive].b * JH_RARITY[d.rar].m * (d.side === "demonic" ? 1.5 : 1) * Math.pow(JH_E_BASE, Math.min(600, jhAllyE(state, id)));
  }
  /* Everything the Jianghu adds outside itself. atk / hp are log10; the rest are +fractions. */
  function jhBonuses(state) {
    var b = { atk: 0, hp: 0, qi: 0, stones: 0, essence: 0, merit: 0, taels: 0, train: 0, renown: 0, sect: null, dev: false, res: [] };
    var j = state.jh;
    if (!j || !j.unlocked) return b;
    j.res.forEach(function (id) {
      if (!id || !jhOwned(state, id)) return;
      var d = JH_ALLY_BY_ID[id], v = jhPassiveVal(state, id);
      if (d.passive === "atk") b.atk += Math.log10(1 + v); else if (d.passive === "hp") b.hp += Math.log10(1 + v); else b[d.passive] += v;
      b.res.push({ id: id, key: d.passive, v: v });
    });
    if (j.member && JH_SECT_PERKS[j.member]) {
      var P = JH_SECT_PERKS[j.member], k = 1 + 0.1 * Math.max(0, jhFacRank(state, j.member));
      if (P.atk) b.atk += Math.log10(1 + P.atk * k);
      if (P.hp) b.hp += Math.log10(1 + P.hp * k);
      ["qi", "stones", "essence", "train"].forEach(function (x) { if (P[x]) b[x] += P[x] * k; });
      b.sect = j.member;
    }
    b.renown = jhRenown(state);
    b.atk += JH_RENOWN_LOG * b.renown; b.hp += JH_RENOWN_LOG * b.renown;
    if (j.devT > 0) { b.dev = true; b.atk += Math.log10(0.75); b.hp += Math.log10(0.75); } // qi deviation: −25% ATK & HP for 10 min
    Object.keys(b).forEach(function (k) { if (typeof b[k] === "number") b[k] = finiteOr(b[k], 0); });
    return b;
  }
  function jhMult(state, key) { var j = state.jh; if (!j || !j.unlocked) return 1; return 1 + Math.max(0, jhBonuses(state)[key]); }
  /* Seconds of training for a full realm at realm r: 1800 · 1.45^r. */
  function jhTrainSec(r) { return JH_TRAIN_SEC * Math.pow(JH_TRAIN_GROWTH, Math.max(0, Math.min(1000, r))); }
  function jhTrainMult(state, id, B) {
    var a = state.jh.allies[id], inRes = state.jh.res.indexOf(id) >= 0;
    B = B || jhBonuses(state);
    return (1 + 0.05 * jhBondLv(a)) * (inRes ? 1.25 : 1) * (1 + B.train) * (a.task ? 0.5 : 1);
  }
  function jhTrain(state, id, sec, B) {
    var a = state.jh.allies[id]; if (!a || a.left || !(sec > 0)) return;
    a.prog = Math.min(2, a.prog + sec * jhTrainMult(state, id, B) / jhTrainSec(a.realm));
  }
  /* Breakthrough rite at progress ≥ 1: taels 200·1.6^r and 2 + r regional materials (a missing material costs +100·1.6^r taels instead). */
  function jhBreakCost(state, id) {
    var a = state.jh.allies[id], r = a.realm, mats = JH_REGION_MATS[Math.min(JH_REGION_MATS.length - 1, Math.max(0, Math.floor((r - 2) / 2)))];
    var mid = mats[r % 2], need = 2 + r, have = Math.min(need, (state.alch && state.alch.pouch[mid]) | 0), t = 200 * Math.pow(1.6, Math.min(600, r));
    return { taels: Math.ceil(t + (need - have) * 100 * Math.pow(1.6, Math.min(600, r))), mat: mid, need: need, have: have, ready: a.prog >= 1 };
  }
  function jhBreak(state, id, free) {
    var j = state.jh, a = j.allies[id]; if (!a || a.left || !(a.prog >= 1)) return false;
    var c = jhBreakCost(state, id);
    if (!free) { if (j.taels < c.taels) return false; j.taels -= c.taels; if (c.have > 0) state.alch.pouch[c.mat] -= c.have; }
    var ch = free ? 1 : jhBreakChance(state, id);
    if (ch < 1 && jhRand(j) >= ch) { // a failed rite: the materials are spent, half the taels come back, the heart steadies (+20% next time)
      if (!free) j.taels += Math.floor(c.taels / 2);
      a.bf = Math.min(10, (a.bf | 0) + 1); a.prog = 0.9;
      j.lastBreak = { id: id, ok: false, chance: ch };
      jhNews(state, JH_ALLY_BY_ID[id].name + "'s breakthrough to " + jhRealmBase(a.realm + 1) + " fails — back to the Peak Stage's middle (next try +20%).", "loss");
      return false;
    }
    var over = Math.max(0, a.prog - 1) * jhTrainSec(a.realm);
    a.realm += 1; a.prog = Math.min(1, over / jhTrainSec(a.realm)); a.bf = 0;
    j.stats.maxRealm = Math.max(j.stats.maxRealm, a.realm);
    j.lastBreak = { id: id, ok: true, chance: ch };
    jhNews(state, JH_ALLY_BY_ID[id].name + " breaks through to " + jhRealmName(a.realm, a.prog) + "!", "win");
    return true;
  }
  function jhBondAdd(state, id, x) { var a = state.jh.allies[id]; if (!a) return; a.bx = Math.min(1e15, finiteOr(a.bx, 0) + x); state.jh.stats.maxBond = Math.max(state.jh.stats.maxBond, jhBondLv(a)); }
  // --- regions & travel
  function jhRegionOpen(state, i) { var R = JH_REGIONS[i]; return !!R && (state.realm >= R.realm || (!!R.nh && nhUnlocked(state))); }
  function jhHere(state, i) { var j = state.jh; return !j.travel && j.region === i; }
  function jhTravelTime(state, to) { return 40 * (1 + Math.abs(to - state.jh.region)) * (1 + 0.25 * to); }
  function jhTravel(state, to) {
    var j = state.jh;
    if (!j.unlocked || j.travel || to === j.region || !jhRegionOpen(state, to)) return false;
    var t = jhTravelTime(state, to);
    j.travel = { to: to, t: t, total: t };
    return true;
  }
  function jhArrive(state) {
    var j = state.jh, to = j.travel.to; j.travel = null; j.region = to;
    if (j.visited.indexOf(to) < 0) j.visited.push(to);
    jhNews(state, "You arrive at " + JH_REGIONS[to].name + ".", "info");
    jhTravelEvent(state, to);
  }
  /* Seeded travel events. Blood Lotus rank ≥ 1: righteous bounty hunters come first (20% + 5%/rank, max 60%). */
  function jhTravelEvent(state, ri) {
    var j = state.jh, R = JH_REGIONS[ri], sc = jhScale(R.realm), lr = jhFacRank(state, "lotus"), r = jhRand(j);
    if (j.member === "lotus") jhDeviationRoll(state, 0.08);
    if (lr >= 1 && r < Math.min(0.6, 0.2 + 0.05 * lr)) {
      var lvl = R.realm + 1 + 0.5 * lr, pow = Math.max(jhPlayerJP(state), jhPartyPP(state, jhBestParty(state, 3)));
      j.stats.ambushes++;
      if (pow >= lvl) { var g = Math.floor(300 * sc); jhGainTaels(state, g); jhRepAdd(state, "lotus", 20); jhNews(state, "Righteous bounty hunters ambush you on the road. You cut through them (+" + formatNumber(g) + " taels, +20 Blood Lotus).", "win"); }
      else { var l = Math.floor(j.taels * 0.15); j.taels -= l; jhNews(state, "Righteous bounty hunters ambush you (their power " + lvl.toFixed(1) + " vs your " + pow.toFixed(1) + "). You flee, losing " + formatNumber(l) + " taels.", "loss"); }
      return;
    }
    r = jhRand(j);
    if (r < 0.3) { var c = Math.floor(20 * sc); j.taels = Math.max(0, j.taels - c); jhRepAdd(state, "common", 15); jhNews(state, "A stranger on the road needs help; you share your rations and " + formatNumber(c) + " taels (+15 Common Folk).", "info"); }
    else if (r < 0.55) { var mats = JH_REGION_MATS[ri], m = mats[Math.floor(jhRand(j) * 2)]; addMat(state, m, 3); j.items.wash = (j.items.wash | 0) + 1; jhNews(state, "A ruined cave off the path: 3 " + MAT_BY_ID[m].name + " and a Marrow-Washing Pill.", "win"); }
    else if (r < 0.8) {
      var need = R.realm + 0.5;
      if (jhPlayerJP(state) >= need) { var b = Math.floor(150 * sc); jhGainTaels(state, b); jhRepAdd(state, "common", 10); jhNews(state, "Bandits block the pass; you scatter them (+" + formatNumber(b) + " taels).", "win"); }
      else { var lo = Math.floor(j.taels * 0.1); j.taels -= lo; jhNews(state, "Bandits block the pass and you pay the toll (−" + formatNumber(lo) + " taels).", "loss"); }
    } else {
      var pool = JH_ALLIES.filter(function (d) { return d.region === ri && !jhOwned(state, d.id); });
      if (pool.length) { var d = pool[Math.floor(jhRand(j) * pool.length)]; j.aff[d.id] = jhAff(state, d.id) + 15; jhNews(state, "You share a campfire with " + d.name + " (" + d.title + "): affinity +15.", "info"); }
      else jhNews(state, "A quiet road. You meditate by a stream.", "info");
    }
  }
  /* Blood Lotus risk: qi deviation (−25% ATK & HP everywhere for 10 min) or a heart demon (an ally loses 30% of its realm progress). */
  function jhDeviationRoll(state, p) {
    var j = state.jh;
    if (jhRand(j) >= p) return false;
    j.stats.deviations++;
    var ids = Object.keys(j.allies).filter(function (id) { return !j.allies[id].left; });
    if (jhRand(j) < 0.5 || !ids.length) { j.devT = 600; jhNews(state, "Qi deviation! The blood art turns inward: −25% ATK & HP everywhere for 10 minutes.", "loss"); }
    else { var id = ids[Math.floor(jhRand(j) * ids.length)], a = j.allies[id]; a.prog = Math.max(0, a.prog - 0.3); jhNews(state, "A heart demon whispers to " + JH_ALLY_BY_ID[id].name + ", who loses 30% of their realm progress.", "loss"); }
    return true;
  }
  // --- taels
  function jhTaelRate(state) {
    if (!jhOn(state)) return 0;
    return 0.15 * jhScale(state.realm) * (1 + Math.log10(Math.max(1, state.combat.maxStage)) / 3) * jhMult(state, "taels");
  }
  function jhGainTaels(state, n) { var j = state.jh; n = Math.max(0, finiteOr(n, 0)); j.taels = Math.min(NUM_CAP, j.taels + n); j.stats.taelsEarned = Math.min(NUM_CAP, j.stats.taelsEarned + n); }
  // --- market & black market
  function jhMarketWindow(state) { return Math.floor(state.jh.clock / 14400); }
  function jhPrice(state, ri, key) {
    var R = JH_REGIONS[ri], it = JH_ITEMS[key], disc = 1 + 0.03 * Math.max(0, jhFacRank(state, it.black ? "lotus" : "merchant"));
    return Math.ceil(it.base * jhScale(R.realm) * (it.black ? 1.5 : 1) / disc);
  }
  function jhBlackOpen(state) { return state.jh.member === "lotus" || jhFacRank(state, "lotus") >= 1; }
  function jhStock(state, ri, black) {
    var j = state.jh, w = jhMarketWindow(state), key = (black ? "b" : "m") + ri, m = j.mkt[key];
    if (!m || m.w !== w) m = j.mkt[key] = { w: w, b: {} };
    var out = [];
    Object.keys(JH_ITEMS).forEach(function (k) {
      var it = JH_ITEMS[k];
      if (!!it.black !== !!black) return;
      if (it.min && ri < it.min) return;
      if (it.sr && !srUnlocked(state)) return;
      var locked = it.rep && jhFacRank(state, it.rep[0]) < it.rep[1];
      var o = { key: k, name: it.name, glyph: it.glyph, text: it.text, price: jhPrice(state, ri, k), left: Math.max(0, it.qty - (m.b[k] | 0)),
        locked: locked ? JH_FAC[it.rep[0]].name + " " + jhRankName(it.rep[1]) : null };
      if (k === "mat") { var mats = JH_REGION_MATS[ri], mid = mats[Math.floor(jhHash(w, ri, 7) * 2)]; o.mat = mid; o.name = "5 × " + MAT_BY_ID[mid].name; }
      if (k === "manual" || k === "forbidden") { o.manual = JH_MANUALS[Math.floor(jhHash(w, ri, k === "manual" ? 11 : 13) * JH_MANUALS.length)]; o.name = (k === "manual" ? "Manual: " : "Forbidden: ") + jhManualName(o.manual); }
      out.push(o);
    });
    return out;
  }
  function jhManualName(id) { return String(id).replace(/([A-Z])/g, " $1").replace(/^./, function (c) { return c.toUpperCase(); }); }
  function jhBuy(state, key, black) {
    var j = state.jh, ri = j.region;
    if (!j.unlocked || j.travel) return false;
    var R = JH_REGIONS[ri];
    if (black ? R.locs.indexOf("black") < 0 || !jhBlackOpen(state) : R.locs.indexOf("market") < 0) return false;
    var o = null; jhStock(state, ri, black).forEach(function (x) { if (x.key === key) o = x; });
    if (!o || o.locked || o.left <= 0 || j.taels < o.price) return false;
    if (key === "rumour") {
      var shown = jhInnShown(state, ri);
      var hid = JH_ALLIES.filter(function (d) { return d.region === ri && d.where === "inn" && !jhOwned(state, d.id) && !shown[d.id]; });
      if (!hid.length) return false;
      var d = hid[Math.floor(jhHash(jhMarketWindow(state), ri, 17) * hid.length)];
      j.rumour[d.id] = 1; jhNews(state, "Rumour: " + d.name + " (" + d.title + ") drinks at the " + R.name + " inn.", "info");
    } else if (key === "mat") addMat(state, o.mat, 5);
    else if (key === "manual" || key === "forbidden") j.manuals[o.manual] = (j.manuals[o.manual] | 0) + 1;
    else if (key === "key") state.sr.keys = Math.min(SR_KEY_BANK, state.sr.keys + 1);
    else if (key === "seal") addMat(state, "courtSeal", 2);
    else if (key === "demon") addMat(state, "demonCrystal", 1);
    else j.items[key] = (j.items[key] | 0) + 1;
    j.taels -= o.price;
    var mk = j.mkt[(black ? "b" : "m") + ri]; mk.b[key] = (mk.b[key] | 0) + 1;
    return true;
  }
  /* Use an item on an owned ally (pills, gifts). */
  function jhUseItem(state, key, id) {
    var j = state.jh, a = j.allies[id];
    if (!(j.items[key] > 0) || !a || a.left) return false;
    var d = JH_ALLY_BY_ID[id];
    if (key === "wash" || key === "jade" || key === "blood") {
      jhTrain(state, id, (key === "wash" ? 2 : key === "jade" ? 8 : 12) * 3600);
      if (key === "blood" && jhRand(j) < 0.2) { a.bx = jhBondNeed(Math.max(0, jhBondLv(a) - 1)); jhNews(state, "The Blood Essence Pill wakes a heart demon in " + d.name + ": bond falls to " + jhBondLv(a) + ".", "loss"); }
    } else if (key === "soul") { if (!(a.prog >= 1)) a.prog = 1; jhBreak(state, id, true); a.bx = jhBondNeed(Math.max(0, jhBondLv(a) - 1)); }
    else if (key === "wine" || key === "tea") jhBondAdd(state, id, key === "wine" ? 15 : 50);
    else return false;
    j.items[key]--;
    return true;
  }
  // --- inn, affinity, duels, recruitment
  /* The inn shows up to 3 unrecruited inn heroes of the region, rotating every 6 h of jh.clock; a rumour pins a hero there. */
  function jhInnShown(state, ri) {
    var j = state.jh, w = Math.floor(j.clock / 21600), out = {};
    var pool = JH_ALLIES.filter(function (d) { return d.region === ri && d.where === "inn" && !jhOwned(state, d.id); });
    function key(d) { var h = 0; for (var i = 0; i < d.id.length; i++) h = (h * 31 + d.id.charCodeAt(i)) | 0; return jhHash(w, ri, h); }
    pool.sort(function (x, y) { return key(x) - key(y); });
    pool.slice(0, 3).forEach(function (d) { out[d.id] = 1; });
    Object.keys(j.rumour).forEach(function (id) { var d = JH_ALLY_BY_ID[id]; if (d && d.region === ri && !jhOwned(state, id)) out[id] = 1; });
    return out;
  }
  /* Heroes met at a location of a region (inn heroes rotate; the others wait where they live; quest allies come through quests). */
  function jhHeroesAt(state, ri, loc) {
    var shown = loc === "inn" ? jhInnShown(state, ri) : null;
    return JH_ALLIES.filter(function (d) {
      var left = !!(state.jh.allies[d.id] && state.jh.allies[d.id].left);
      return d.region === ri && d.where === loc && !jhOwned(state, d.id) && (left || (!d.req.quest && (!shown || shown[d.id])));
    });
  }
  function jhAff(state, id) { return finiteOr(state.jh.aff[id], 0); }
  function jhTalk(state, id) {
    var j = state.jh, d = JH_ALLY_BY_ID[id];
    if (!d || jhOwned(state, id) || !jhHere(state, d.region) || finiteOr(j.talk[id], -1e9) + 120 > j.clock) return false;
    j.talk[id] = j.clock; j.aff[id] = jhAff(state, id) + 8; return true;
  }
  function jhTalkReady(state, id) { return finiteOr(state.jh.talk[id], -1e9) + 120 <= state.jh.clock; }
  function jhRoundCost(state, id) { return Math.ceil(40 * jhScale(JH_REGIONS[JH_ALLY_BY_ID[id].region].realm)); }
  function jhBuyRound(state, id) {
    var j = state.jh, d = JH_ALLY_BY_ID[id], c = d && jhRoundCost(state, id);
    if (!d || jhOwned(state, id) || !jhHere(state, d.region) || j.taels < c) return false;
    j.taels -= c; j.aff[id] = jhAff(state, id) + 25; return true;
  }
  function jhGiftHero(state, id, key) {
    var j = state.jh, d = JH_ALLY_BY_ID[id];
    if (!d || jhOwned(state, id) || !(j.items[key] > 0) || (key !== "wine" && key !== "tea") || !jhHere(state, d.region)) return false;
    j.items[key]--; j.aff[id] = jhAff(state, id) + (key === "wine" ? 15 : 50); return true;
  }
  function jhDuel(state, id) {
    var j = state.jh, d = JH_ALLY_BY_ID[id];
    if (!d || jhOwned(state, id) || !d.req.duel || !jhHere(state, d.region)) return null;
    var me = jhPlayerJP(state), them = jhHeroJP(d), won = me >= them;
    if (won && !j.duels[id]) { j.duels[id] = 1; j.aff[id] = jhAff(state, id) + 10; jhNews(state, "You best " + d.name + " in a duel (" + me.toFixed(1) + " vs " + them.toFixed(1) + ").", "win"); }
    return { won: won, me: me, them: them };
  }
  function jhRecruitCost(state, id) { return JH_ALLY_BY_ID[id].req.taels || 0; }
  /* Recruitment checklist [{ t, ok }]; righteous heroes refuse a Blood Lotus member, or anyone of Blood Lotus rank Friendly or higher. */
  function jhRecruitReqs(state, id) {
    var j = state.jh, d = JH_ALLY_BY_ID[id], q = d.req, out = [];
    out.push({ t: "Meet them in " + JH_REGIONS[d.region].name, ok: jhHere(state, d.region) && jhRegionOpen(state, d.region) });
    var back = !!(j.allies[id] && j.allies[id].left);
    if (back) { var rf = d.side === "righteous" && (jhFacRank(state, "lotus") >= 2 || j.member === "lotus"); return { list: out, refuse: rf, ok: !rf && out[0].ok }; } // an ally who left comes back once the stain is gone
    if (q.aff) out.push({ t: "Affinity " + Math.floor(jhAff(state, id)) + " / " + q.aff, ok: jhAff(state, id) >= q.aff });
    if (q.duel) out.push({ t: "Win a duel (their power " + jhHeroJP(d).toFixed(1) + ", yours " + jhPlayerJP(state).toFixed(1) + ")", ok: !!j.duels[id] });
    if (q.rep) out.push({ t: JH_FAC[q.rep[0]].name + " " + jhRankName(q.rep[1]) + " (now " + jhRankName(jhFacRank(state, q.rep[0])) + ")", ok: jhFacRank(state, q.rep[0]) >= q.rep[1] });
    if (q.renown) out.push({ t: "Renown " + jhRenown(state) + " / " + q.renown, ok: jhRenown(state) >= q.renown });
    if (q.bounties) out.push({ t: "Bounties completed " + j.stats.bounties + " / " + q.bounties, ok: j.stats.bounties >= q.bounties });
    if (q.arena) out.push({ t: "Arena rank " + j.arena + " / " + q.arena, ok: j.arena >= q.arena });
    if (q.quest && !back) out.push({ t: "Quest: " + JH_QUEST_BY_ID[q.quest].name, ok: false });
    if (q.taels && !back) out.push({ t: "Recruitment gift " + formatNumber(jhRecruitCost(state, id)) + " taels", ok: j.taels >= jhRecruitCost(state, id) });
    var refuse = d.side === "righteous" && (jhFacRank(state, "lotus") >= 2 || j.member === "lotus");
    return { list: out, refuse: refuse, ok: !refuse && out.every(function (x) { return x.ok; }) };
  }
  function jhRecruit(state, id, viaQuest) {
    var j = state.jh, d = JH_ALLY_BY_ID[id];
    if (!d || jhOwned(state, id)) return false;
    var a = j.allies[id];
    if (!viaQuest) { var R = jhRecruitReqs(state, id); if (!R.ok) return false; if (!(a && a.left)) j.taels -= jhRecruitCost(state, id); }
    if (a && a.left) a.left = false; // an ally who walked away can be won back (their gear is still with them)
    else j.allies[id] = { realm: d.realm, prog: 0, bx: Math.max(0, jhAff(state, id)), gear: { weapon: null, armor: null, talisman: null }, task: null, left: false };
    j.stats.recruited = Math.max(j.stats.recruited, Object.keys(j.allies).length);
    j.stats.maxRealm = Math.max(j.stats.maxRealm, j.allies[id].realm);
    delete j.rumour[id];
    jhNews(state, d.name + " (" + JH_RARITY[d.rar].name + " " + JH_ROLES[d.role].name + ", " + jhRealmName(j.allies[id].realm) + ") joins you.", "win");
    return true;
  }
  // --- residence & companion
  function jhUnassign(state, id) { var j = state.jh; j.res = j.res.map(function (x) { return x === id ? null : x; }); if (j.comp === id) j.comp = null; }
  function jhSetRes(state, slot, id) {
    var j = state.jh;
    if (!(slot >= 0 && slot < JH_RES_SLOTS)) return false;
    if (id && !jhOwned(state, id)) return false;
    if (id) j.res = j.res.map(function (x) { return x === id ? null : x; });
    j.res[slot] = id || null; return true;
  }
  function jhSetComp(state, id) { var j = state.jh; if (id && !jhOwned(state, id)) return false; j.comp = id || null; return true; }
  // --- ally gear: any item; realm treasures at full tier strength and full realm effect (no restrictions)
  function jhEquipAlly(state, id, itemId) {
    var a = state.jh.allies[id];
    if (!a || a.left) return false;
    var idx = -1; state.inventory.forEach(function (it, i) { if (String(it.id) === String(itemId)) idx = i; });
    if (idx < 0) return false;
    var it = state.inventory[idx], old = a.gear[it.slot];
    state.inventory.splice(idx, 1);
    if (old) state.inventory.push(old);
    a.gear[it.slot] = it;
    return true;
  }
  function jhUnequipAlly(state, id, slot) {
    var a = state.jh.allies[id];
    if (!a || !a.gear[slot] || state.inventory.length >= getInventoryMax(state)) return false;
    state.inventory.push(a.gear[slot]); a.gear[slot] = null; return true;
  }
  // --- the companion's support action & the demonic technique inside fights
  /* s = rarity · 1.25^(E − your realm) · the ally's own realm-treasure worth (Blade / Strategist: ATK worth; Healer / Vanguard / Sage: HP worth).
       Blade:      opening strike for min(60%, 6%·s) of the foe's max HP
       Healer:     once per fight, when a blow would take you under 50%, first heals min(100%, 25%·s) of max HP
       Vanguard:   takes the first min(12, 1 + ⌊1.5·s⌋) dodgeable blows for you
       Sage:       −min(85%, 30%·s) damage taken for the first 12 s
       Strategist: +25%·s damage for the whole fight (uncapped)
     Blood Lotus members also use the Heart-Burning Blood Art: pay 10% max HP at the start for +(40% + 10%·Blood Lotus rank) damage. */
  function jhSupportSpec(state) {
    var j = state.jh; if (!j || !j.unlocked) return null;
    var o = null;
    if (j.comp && jhOwned(state, j.comp) && !j.allies[j.comp].task) {
      var id = j.comp, d = JH_ALLY_BY_ID[id], a = j.allies[id], E = jhAllyE(state, id), C = jhAllyFx(a);
      var off = d.role === "blade" || d.role === "strategist";
      var fk = C.on ? Math.pow(10, Math.min(30, off ? C.mech.atk + C.vd.atk : C.mech.hp + C.vd.hp)) : 1;
      var s = finiteOr(JH_RARITY[d.rar].m * Math.pow(JH_S_BASE, Math.max(-60, Math.min(200, E - state.realm))) * fk, 1);
      o = { id: id, name: d.name, role: d.role, s: s, E: E, open: 0, heal: 0, absorb: 0, sage: 0, sageT: 12, strat: 0, demon: 0, cost: 0 };
      if (d.role === "blade") o.open = Math.min(0.6, 0.06 * s);
      else if (d.role === "healer") o.heal = Math.min(1, 0.25 * s);
      else if (d.role === "vanguard") o.absorb = Math.min(12, Math.max(2, 1 + Math.floor(1.5 * s))); // v9.5 tuning: at least 2 blocks
      else if (d.role === "sage") o.sage = Math.min(0.85, 0.3 * s);
      else o.strat = finiteOr(0.25 * s, 0);
    }
    if (j.member === "lotus") {
      if (!o) o = { id: null, name: null, role: null, s: 0, E: 0, open: 0, heal: 0, absorb: 0, sage: 0, sageT: 12, strat: 0 };
      o.demon = 0.4 + 0.1 * Math.max(0, jhFacRank(state, "lotus")); o.cost = 0.1;
    }
    return o;
  }
  function jhSupportText(o) {
    if (!o) return "";
    var s = "";
    if (o.name) {
      var t = o.role === "blade" ? "opening strike for " + srFxPct(o.open) + " of the foe's HP" : o.role === "healer" ? "heals " + srFxPct(o.heal) + " once when you drop under 50%" :
        o.role === "vanguard" ? "takes the first " + o.absorb + " blows" : o.role === "sage" ? "−" + srFxPct(o.sage) + " damage taken for the first " + o.sageT + " s" : "+" + srFxPct(o.strat) + " damage";
      s = o.name + " (" + JH_ROLES[o.role].name + "): " + t;
    }
    if (o.demon) s += (s ? " · " : "") + "Heart-Burning Blood Art: −10% HP at the start, +" + srFxPct(o.demon) + " damage";
    return s;
  }
  /* Fight hooks. f.jhs is the per-fight copy (a fight restored from a save recreates it lazily, without the opener / HP cost). */
  function jhsInit(state, f) {
    var o = jhSupportSpec(state);
    var sg = o && o.id && JH_ALLY_BY_ID[o.id] ? JH_ALLY_BY_ID[o.id].sig : null;
    f.jhs = o ? { r: o.role, n: o.name, open: o.open, heal: o.heal, abs: o.absorb, sage: o.sage, sageT: o.sageT, strat: o.strat, demon: o.demon || 0, cost: o.cost || 0, used: false,
      open0: o.open, abs0: o.absorb, sageT0: o.sageT, sn: sg ? sg.name : null, g: o.id ? JH_ALLY_BY_ID[o.id].glyph : null } : 0; // v9.5: party-frame data (re-arms every 30 s)
    return f.jhs;
  }
  function jhsGet(state, f) { if (f.jhs === undefined) { jhsInit(state, f); if (f.jhs) { f.jhs.open = 0; f.jhs.cost = 0; } } return f.jhs || null; }
  function jhsOut(state, f, d) { var J = jhsGet(state, f); if (!J || !(d > 0)) return d; var m = (1 + (J.strat || 0)) * (1 + (J.demon || 0)); return isFinite(d * m) ? d * m : d; }
  /* An incoming blow d (same unit as hp / max): returns { d, heal, absorbed }. */
  function jhsIn(state, f, d, hp, max, t, evadable) {
    var J = jhsGet(state, f); if (!J || !(d > 0)) return { d: d, heal: 0, absorbed: false };
    if (evadable && J.abs > 0) { J.abs--; return { d: 0, heal: 0, absorbed: true }; }
    if (J.sage > 0 && t < J.sageT) d *= 1 - J.sage;
    var heal = 0;
    if (J.heal > 0 && !J.used && hp - d < 0.5 * max) { J.used = true; heal = Math.min(J.heal * max, Math.max(0, max - hp)); }
    return { d: d, heal: heal, absorbed: false };
  }
  // --- bounties, sect missions, black-market jobs
  function jhBoardsHere(state) {
    var j = state.jh, R = JH_REGIONS[j.region], out = [];
    if (R.locs.indexOf("board") >= 0) out.push(R.id);
    if (R.locs.indexOf("sects") >= 0) JH_FACTIONS.forEach(function (f) { if (f.sect && !f.demonic) out.push("sect:" + f.id); });
    if (R.locs.indexOf("black") >= 0 && jhBlackOpen(state)) out.push("black");
    return out;
  }
  function jhBoardInfo(bid) {
    if (bid === "black") return { region: 2, faction: "lotus", names: "lotus", base: 6, black: true };
    if (bid.indexOf("sect:") === 0) return { region: 2, faction: JH_FAC[bid.slice(5)] ? bid.slice(5) : "azure", names: "sect", base: 5, sect: true };
    var ri = 0; JH_REGIONS.forEach(function (R, i) { if (R.id === bid) ri = i; });
    var R = JH_REGIONS[ri]; return { region: ri, faction: R.faction, names: R.faction === "azure" ? "sect" : R.faction, base: R.realm };
  }
  function jhMakeContract(state, bid, k) {
    var j = state.jh, I = jhBoardInfo(bid), names = JH_BOUNTY_NAMES[I.names] || JH_BOUNTY_NAMES.common;
    var lvl = I.base + 0.5 * k + 0.5 * finiteOr(j.brank[bid], 0), dur = JH_BOUNTY_DUR[k], df = Math.pow(dur / 900, 0.85);
    var rew = { taels: Math.floor(40 * Math.pow(1.35, Math.min(800, lvl)) * df), rep: {}, bond: Math.floor(dur / 120) };
    rew.rep[I.faction] = Math.floor(12 * df * (I.sect ? 2 : 1));
    if (k >= 1) { var mats = JH_REGION_MATS[I.region]; rew.mat = mats[Math.floor(jhRand(j) * 2)]; rew.n = 1 + 2 * k; }
    return { bid: bid, k: k, name: names[Math.floor(jhRand(j) * names.length)], lvl: lvl, dur: dur, rew: rew, black: !!I.black };
  }
  function jhBoard(state, bid) {
    var j = state.jh, b = j.boards[bid];
    if (!Array.isArray(b) || b.length !== 3) b = j.boards[bid] = [0, 1, 2].map(function (k) { return jhMakeContract(state, bid, k); });
    return b;
  }
  /* Deterministic odds shown up front: margin m = party power − level. m ≥ 0 succeeds and pays ×(1 + 0.1·m);
     m < 0 is a partial failure paying ×max(0.1, 1 + 0.5·m) (no materials, no bond). */
  function jhBountyOdds(state, c, ids) {
    var pp = jhPartyPP(state, ids), m = pp - c.lvl;
    return { pp: pp, margin: m, ok: m >= 0, mult: m >= 0 ? 1 + 0.1 * m : Math.max(0.1, 1 + 0.5 * m) };
  }
  function jhDispatch(state, bid, k, ids) {
    var j = state.jh;
    if (!j.unlocked || j.travel || jhBoardsHere(state).indexOf(bid) < 0) return false;
    ids = (ids || []).filter(function (id, i, arr) { return arr.indexOf(id) === i && jhOwned(state, id) && !j.allies[id].task; }).slice(0, 3);
    if (!ids.length) return false;
    var b = jhBoard(state, bid), c = b[k]; if (!c) return false;
    var od = jhBountyOdds(state, c, ids);
    j.bounties.push({ bid: bid, k: k, name: c.name, lvl: c.lvl, dur: c.dur, left: c.dur, party: ids, rew: c.rew, black: c.black, mult: od.mult, ok: od.ok });
    ids.forEach(function (id) { j.allies[id].task = { t: "bounty" }; });
    b[k] = jhMakeContract(state, bid, k);
    return true;
  }
  function jhCompleteBounty(state, job) {
    var j = state.jh, m = job.mult, varTxt = "";
    if (job.black) { var V = [0.3, 0.5, 0.8, 1, 1.2, 1.6, 2.2, 3][Math.floor(jhRand(j) * 8)]; m *= V; varTxt = " (black-market payout ×" + V + ")"; }
    var t = Math.floor(job.rew.taels * m); jhGainTaels(state, t);
    Object.keys(job.rew.rep).forEach(function (f) { jhRepAdd(state, f, Math.floor(job.rew.rep[f] * Math.min(m, 1.5))); });
    if (job.rew.mat && job.ok) addMat(state, job.rew.mat, job.rew.n);
    job.party.forEach(function (id) { var a = j.allies[id]; if (a) { a.task = null; if (job.ok) jhBondAdd(state, id, job.rew.bond); } });
    if (job.ok && job.k === 2) j.brank[job.bid] = finiteOr(j.brank[job.bid], 0) + 1; // the board offers harder, richer contracts
    j.stats.bounties++;
    jhNews(state, (job.ok ? "Bounty done: " : "Bounty half-failed: ") + job.name + ", +" + formatNumber(t) + " taels" + varTxt + ".", job.ok ? "win" : "loss");
    if (job.black || j.member === "lotus") jhDeviationRoll(state, job.black ? 0.10 : 0.05);
    return t;
  }
  // --- quests
  function jhQuestState(state, qid) { return state.jh.quests[qid] | 0; }
  function jhQuestPower(state) { return Math.max(jhPlayerJP(state), jhPartyPP(state, jhBestParty(state, 3))); }
  function jhQuestCost(state, q, c) { return c.cost ? Math.ceil(c.cost * jhScale(JH_REGIONS[q.region].realm - 3)) : 0; }
  function jhDoQuest(state, qid, ci) {
    var j = state.jh, q = JH_QUEST_BY_ID[qid];
    if (!q || jhQuestState(state, qid) || !jhHere(state, q.region) || !jhRegionOpen(state, q.region)) return false;
    var c = q.choices[ci]; if (!c) return false;
    if (jhQuestPower(state) < q.lvl) return false;
    if (c.rew.ally && JH_ALLY_BY_ID[c.rew.ally].side === "righteous" && (jhFacRank(state, "lotus") >= 2 || j.member === "lotus")) return false; // refuses a Blood Lotus cultist
    var cost = jhQuestCost(state, q, c), sc = jhScale(JH_REGIONS[q.region].realm - 3);
    if (j.taels < cost) return false;
    j.taels -= cost;
    var R = c.rew;
    if (R.taels) jhGainTaels(state, R.taels * sc);
    if (R.rep) Object.keys(R.rep).forEach(function (f) { jhRepAdd(state, f, R.rep[f]); });
    if (R.manual) { var mid = JH_MANUALS[Math.floor(jhRand(j) * JH_MANUALS.length)]; j.manuals[mid] = (j.manuals[mid] | 0) + 1; }
    j.quests[qid] = ci + 1;
    jhNews(state, "Quest: " + q.name + ", " + c.label.toLowerCase() + ".", "win");
    if (R.ally) jhRecruit(state, R.ally, true);
    return true;
  }
  // --- sects
  function jhJoinReq(f) { return JH_FAC[f] && JH_FAC[f].demonic ? 1 : 2; }
  function jhJoinSect(state, f) {
    var j = state.jh, F = JH_FAC[f];
    if (!F || !F.sect || j.member === f || !jhHere(state, 2) || jhFacRank(state, f) < jhJoinReq(f)) return false;
    j.member = f;
    if (F.demonic) { j.stats.lotusJoined = 1; jhRepAdd(state, "lotus", 60); jhRighteousLeave(state, Math.max(2, jhFacRank(state, "lotus"))); }
    jhNews(state, "You take the robes of the " + F.name + ": " + JH_SECT_PERKS[f].text + ".", F.demonic ? "loss" : "win");
    return true;
  }
  function jhLeaveSect(state) { var j = state.jh; if (!j.member) return false; jhNews(state, "You return the robes of the " + JH_FAC[j.member].name + ".", "info"); j.member = null; return true; }
  /* Atonement: clears Blood Lotus reputation and membership and gives back the righteous reputation it cost.
     Cost: Merit 400·2^rank once the Nine Heavens are open, otherwise taels 2000·1.4^realm·(1 + rank). */
  function jhAtoneCost(state) {
    var r = Math.max(0, jhFacRank(state, "lotus"));
    return nhUnlocked(state) ? { merit: Math.ceil(400 * Math.pow(2, Math.min(900, r))) } : { taels: Math.ceil(2000 * jhScale(state.realm) * (1 + r)) };
  }
  function jhAtone(state) {
    var j = state.jh, c = jhAtoneCost(state);
    if (!(jhRep(state, "lotus") > 0) && !(j.infamy > 0) && j.member !== "lotus") return false;
    if (c.merit) { if (!(state.nh.merit >= c.merit)) return false; state.nh.merit -= c.merit; } else { if (j.taels < c.taels) return false; j.taels -= c.taels; }
    JH_FACTIONS.forEach(function (x) { if (x.righteous) j.rep[x.id] = jhRep(state, x.id) + j.infamy; });
    j.rep.lotus = 0; j.infamy = 0; if (j.member === "lotus") j.member = null;
    jhNews(state, "You atone before the righteous sects. The Blood Lotus stain is washed away.", "win");
    return true;
  }
  // --- arena (Imperial Capital): an uncapped ladder, foe power 5 + 0.4·rank
  function jhArenaFoe(rank) { return 5 + 0.4 * rank; }
  function jhArenaFight(state, ids) {
    var j = state.jh;
    if (!jhHere(state, 3) || !jhRegionOpen(state, 3)) return null;
    ids = (ids && ids.length ? ids : jhBestParty(state, 3)).filter(function (id) { return jhOwned(state, id) && !j.allies[id].task; }).slice(0, 3);
    if (!ids.length) return null;
    var pp = jhPartyPP(state, ids), foe = jhArenaFoe(j.arena), won = pp >= foe;
    if (won) {
      j.arena++; j.stats.arena = Math.max(j.stats.arena, j.arena);
      var t = Math.floor(150 * Math.pow(1.4, Math.min(800, foe))); jhGainTaels(state, t); jhRepAdd(state, "imperial", 15);
      ids.forEach(function (id) { jhBondAdd(state, id, 5); });
      jhNews(state, "Arena: your team takes rank " + j.arena + " (+" + formatNumber(t) + " taels, +15 Imperial Court).", "win");
    }
    return { won: won, pp: pp, foe: foe };
  }
  // --- time (online ticks and offline)
  /* dtEco: seconds for the tael trickle, training and companion bond (the offline cap applies);
     dtTime: seconds for timers (bounties, travel, qi deviation, market / inn rotation). */
  function jhAdvance(state, dtEco, dtTime) {
    var j = state.jh, out = { taels: 0, bounties: 0, bTaels: 0, arrived: false };
    if (!j || !j.unlocked) return out;
    dtEco = Math.max(0, finiteOr(dtEco, 0)); dtTime = Math.max(0, finiteOr(dtTime, 0));
    j.clock = Math.min(1e15, j.clock + dtTime);
    var B = jhBonuses(state);
    var g = 0.15 * jhScale(state.realm) * (1 + Math.log10(Math.max(1, state.combat.maxStage)) / 3) * (1 + Math.max(0, B.taels)) * dtEco;
    jhGainTaels(state, g); out.taels = g;
    Object.keys(j.allies).forEach(function (id) { if (!j.allies[id].left) jhTrain(state, id, dtEco, B); });
    if (j.comp && jhOwned(state, j.comp) && !j.allies[j.comp].task) jhBondAdd(state, j.comp, dtEco / 60);
    if (j.devT > 0) j.devT = Math.max(0, j.devT - dtTime);
    if (j.bounties.length) {
      var keep = [], done = [];
      j.bounties.forEach(function (b) { b.left -= dtTime; if (b.left <= 0) done.push(b); else keep.push(b); });
      j.bounties = keep;
      done.forEach(function (b) { out.bTaels += jhCompleteBounty(state, b); out.bounties++; });
    }
    if (j.travel) { j.travel.t -= dtTime; if (j.travel.t <= 0) { jhArrive(state); out.arrived = true; } }
    return out;
  }
  /* A compact read-out for every mode's stat display. */
  function jhSummary(state) {
    var B = jhBonuses(state), S = jhSupportSpec(state), on = jhOn(state);
    return { on: on && (B.atk !== 0 || B.hp !== 0 || B.res.length > 0 || !!S || !!B.sect), atk: Math.pow(10, B.atk), hp: Math.pow(10, B.hp), B: B, S: S, supText: jhSupportText(S) };
  }
  /* The raid-facing profile of an ally (for Court Raids v2): E, JP, ATK/HP logs (1 + E·log10 3 each: ×3 ATK and ×3 HP per
     realm of the ALLY'S OWN cultivation, plus its realm-treasure worth), the ally's realm-treasure mechanics, signature skill and tags. */
  function jhAllyCombat(state, id) {
    var d = JH_ALLY_BY_ID[id], a = state.jh.allies[id]; if (!d || !a) return null;
    var E = jhAllyE(state, id), C = jhAllyFx(a);
    return { id: id, E: E, JP: jhAllyJP(state, id), atkLog: 1 + E * Math.log10(3) + (C.on ? C.mech.atk + C.vd.atk : 0), hpLog: 1 + E * Math.log10(3) + (C.on ? C.mech.hp + C.vd.hp : 0),
      fx: C, role: d.role, elem: d.elem, sig: d.sig, rar: d.rar };
  }
  /* Sanitise a saved jh block (v9.3; missing in older saves → locked defaults, opened by the first check at Core Formation+). */
  function jhRew(r) {
    var o = { taels: Math.max(0, Math.min(NUM_CAP, finiteOr(r.taels, 0))), rep: {}, bond: Math.max(0, Math.min(1e6, finiteOr(r.bond, 0))) };
    if (r.rep && typeof r.rep === "object") Object.keys(r.rep).forEach(function (f) { if (JH_FAC[f]) o.rep[f] = Math.max(-1e6, Math.min(1e15, finiteOr(r.rep[f], 0))); });
    if (typeof r.mat === "string" && MAT_BY_ID[r.mat]) { o.mat = r.mat; o.n = Math.max(0, Math.min(1e6, r.n | 0)); }
    return o;
  }
  function loadJh(s, d) {
    var j = s.jh;
    function num(v, dflt, lo, hi) { return typeof v === "number" && isFinite(v) ? Math.max(lo === undefined ? 0 : lo, Math.min(hi === undefined ? 1e15 : hi, v)) : dflt; }
    j.unlocked = d.unlocked === true; j.unseen = d.unseen === true;
    if (typeof d.seed === "number" && isFinite(d.seed)) j.seed = d.seed | 0;
    j.clock = num(d.clock, 0); j.taels = num(d.taels, 0, 0, NUM_CAP);
    j.region = Math.max(0, Math.min(JH_REGIONS.length - 1, num(d.region, 0) | 0));
    if (d.travel && typeof d.travel === "object" && JH_REGIONS[d.travel.to | 0]) j.travel = { to: d.travel.to | 0, t: num(d.travel.t, 0, 0, 1e6), total: num(d.travel.total, 1, 1, 1e6) };
    if (Array.isArray(d.visited)) j.visited = d.visited.filter(function (x, i, a) { return typeof x === "number" && JH_REGIONS[x] && a.indexOf(x) === i; });
    if (j.visited.indexOf(j.region) < 0) j.visited.push(j.region);
    if (d.rep && typeof d.rep === "object") JH_FACTIONS.forEach(function (f) { if (typeof d.rep[f.id] === "number") j.rep[f.id] = num(d.rep[f.id], 0, -1e6, 1e15); });
    j.infamy = num(d.infamy, 0);
    j.member = JH_SECT_PERKS[d.member] ? d.member : null;
    if (d.allies && typeof d.allies === "object") Object.keys(d.allies).forEach(function (id) {
      var x = d.allies[id], D = JH_ALLY_BY_ID[id]; if (!D || !x || typeof x !== "object") return;
      var g = { weapon: null, armor: null, talisman: null };
      if (x.gear && typeof x.gear === "object") SLOTS.forEach(function (sl) { var it = repairItem(x.gear[sl], sl); if (it && it.slot === sl) g[sl] = it; });
      j.allies[id] = { realm: Math.floor(num(x.realm, D.realm, 0, 1e6)), prog: num(x.prog, 0, 0, 2), bf: Math.floor(num(x.bf, 0, 0, 10)), bx: num(x.bx, 0), gear: g, task: null, left: x.left === true };
    });
    if (Array.isArray(d.res)) for (var i = 0; i < JH_RES_SLOTS; i++) j.res[i] = typeof d.res[i] === "string" && j.allies[d.res[i]] && !j.allies[d.res[i]].left && j.res.indexOf(d.res[i]) < 0 ? d.res[i] : null;
    j.comp = typeof d.comp === "string" && j.allies[d.comp] && !j.allies[d.comp].left ? d.comp : null;
    ["aff", "talk", "duels", "rumour", "quests", "brank", "items", "manuals"].forEach(function (k) {
      if (!d[k] || typeof d[k] !== "object") return;
      Object.keys(d[k]).forEach(function (id) { var v = d[k][id]; if (typeof v === "number" && isFinite(v)) j[k][id] = Math.max(k === "talk" ? -1e9 : 0, Math.min(1e15, v)); });
    });
    Object.keys(j.items).forEach(function (k) { if (!JH_ITEMS[k]) delete j.items[k]; else j.items[k] = Math.floor(j.items[k]); });
    if (d.boards && typeof d.boards === "object") Object.keys(d.boards).forEach(function (bid) {
      var b = d.boards[bid]; if (!Array.isArray(b) || b.length !== 3) return;
      var ok = b.every(function (c) { return c && typeof c === "object" && typeof c.lvl === "number" && isFinite(c.lvl) && typeof c.dur === "number" && c.dur > 0 && c.rew && typeof c.rew === "object" && typeof c.rew.taels === "number" && isFinite(c.rew.taels); });
      if (ok) j.boards[bid] = b.map(function (c, k) { return { bid: bid, k: k, name: String(c.name || "Contract").slice(0, 60), lvl: num(c.lvl, 3, 0, 1e6), dur: num(c.dur, 900, 1, 1e6), rew: jhRew(c.rew), black: c.black === true }; });
    });
    if (Array.isArray(d.bounties)) d.bounties.forEach(function (b) {
      if (!b || typeof b !== "object" || !Array.isArray(b.party) || !b.rew || typeof b.rew !== "object") return;
      var party = b.party.filter(function (id) { return j.allies[id] && !j.allies[id].left && !j.allies[id].task; }).slice(0, 3);
      if (!party.length) return;
      party.forEach(function (id) { j.allies[id].task = { t: "bounty" }; });
      j.bounties.push({ bid: String(b.bid || ""), k: Math.max(0, Math.min(2, b.k | 0)), name: String(b.name || "Contract").slice(0, 60), lvl: num(b.lvl, 3, 0, 1e6), dur: num(b.dur, 900, 1, 1e6),
        left: num(b.left, 0, 0, 1e6), party: party, rew: jhRew(b.rew), black: b.black === true, mult: num(b.mult, 1, 0, 1e6), ok: b.ok === true });
    });
    if (d.mkt && typeof d.mkt === "object") Object.keys(d.mkt).forEach(function (k) { var m = d.mkt[k]; if (m && typeof m.w === "number" && isFinite(m.w) && m.b && typeof m.b === "object") { var bb = {}; Object.keys(m.b).forEach(function (x) { if (JH_ITEMS[x]) bb[x] = Math.max(0, m.b[x] | 0); }); j.mkt[k] = { w: m.w, b: bb }; } });
    j.arena = Math.floor(num(d.arena, 0, 0, 1e6)); j.devT = num(d.devT, 0, 0, 600);
    if (Array.isArray(d.news)) j.news = d.news.filter(function (n) { return n && typeof n.msg === "string"; }).slice(0, 40).map(function (n) { return { c: num(n.c, 0), msg: n.msg.slice(0, 300), type: String(n.type || "info").slice(0, 12) }; });
    if (d.stats && typeof d.stats === "object") Object.keys(j.stats).forEach(function (k) { j.stats[k] = num(d.stats[k], 0, 0, NUM_CAP); });
    j.stats.recruited = Math.max(j.stats.recruited, Object.keys(j.allies).length);
  }

  function computeOffline(state, elapsedSec) {
    var capSec = getOfflineCapSec(state);
    var capped = Math.max(0, Math.min(elapsedSec, capSec));
    var qi = getQiPerSec(state) * capped;
    // Wind-Chasing boost only covers the part of the absence it still had left
    if (state.alch && state.alch.boostT > 0) qi = qi / AUX_SWIFT_MULT * (1 + (AUX_SWIFT_MULT - 1) * Math.min(1, state.alch.boostT / Math.max(1e-9, capped)));
    // farm the highest stage we can reliably beat (current stage or lower)
    var stage = state.combat.stage, est = estimateFight(state, stage);
    while (!est.win && stage > 1) { stage--; est = estimateFight(state, stage); }
    var stones = 0, kills = 0;
    if (est.win) {
      kills = Math.floor(capped / est.time * 0.5); // 50% efficiency offline
      stones = Math.min(NUM_CAP, kills * getEnemy(stage).stones * getStoneMultiplier(state));
    }
    qi = Math.min(NUM_CAP, finiteOr(qi, 0));
    // tribulation fights never run offline; only the 'Lightning Rod' reward trickles essence
    // (per hour: trickle × the clear reward of your next ladder boss)
    var tr = getAchievementBonuses(state).trickle, essence = 0;
    if (tr > 0 && tribUnlocked(state)) essence = Math.floor(tr * getTribBoss(state.trib.ladder).essence * getEssenceMultiplier(state) * capped / 3600);
    var mats = offlineMaterials(state, stage, kills), nh = nhOffline(state, capped);
    Object.keys(nh.mats).forEach(function (id) { mats[id] = (mats[id] || 0) + nh.mats[id]; });
    return { elapsed: elapsedSec, seconds: capped, capped: elapsedSec > capSec, capSec: capSec, qi: qi, stones: stones, kills: kills, stage: stage, essence: essence,
      mats: mats, nh: nh, sr: srOffline(state, elapsedSec) };
  }
  /* Offline materials: the expected repeat-kill drops of the farmed stage (no first clears happen offline). */
  function offlineMaterials(state, stage, kills) {
    var out = {};
    if (!(kills > 0) || !state.alch) return out;
    var e = getEnemy(stage), band = bandFor(stage), p = matRepeatChance(state);
    function add(id, n) { n = Math.floor(Math.min(MAT_CAP, finiteOr(n, 0))); if (n > 0) out[id] = (out[id] || 0) + n; }
    var favour = BEASTS[e.name] ? band.herb : band.ore, other = favour === band.herb ? band.ore : band.herb;
    if (e.boss) { add(favour, kills * p); if (BOSS_MAT[e.name]) add(BOSS_MAT[e.name], kills); }
    else { add(favour, kills * p * MAT_FAVOUR); add(other, kills * p * (1 - MAT_FAVOUR)); }
    if (e.name === "Ghost General") add("ghostSoul", kills * MAT_BY_ID.ghostSoul.chance);
    return out;
  }
  /* Offline time counts toward lifetime stats (qi earned, stones earned, foes slain); no drops happen offline. */
  function applyOffline(state, off) {
    gainQi(state, off.qi);
    earnStones(state, off.stones);
    state.combat.kills = safeAdd(state.combat.kills, off.kills);
    if (off.essence > 0) { state.trib.essence = safeAdd(state.trib.essence, off.essence); state.trib.stats.essenceEarned = safeAdd(state.trib.stats.essenceEarned, off.essence); }
    if (off.mats) Object.keys(off.mats).forEach(function (id) { addMat(state, id, off.mats[id]); });
    if (off.nh && off.nh.clears > 0 && state.nh) { // Nine Heavens repeat clears while away
      state.nh.merit = nhClamp(state.nh.merit + off.nh.merit); state.nh.stats.meritEarned = nhClamp(state.nh.stats.meritEarned + off.nh.merit);
      state.nh.stats.clears = nhClamp(state.nh.stats.clears + off.nh.clears);
    }
    // realm keys regenerate over the whole absence (runs, and any battle in them, stay paused)
    if (state.sr && state.sr.unlocked) off.srKeys = srKeyRegen(state, Math.max(0, finiteOr(off.elapsed, 0)));
    // the furnace keeps burning while you are away; the Wind-Chasing boost runs out
    off.refined = furnaceStep(state, Math.max(0, finiteOr(off.elapsed, 0)));
    if (state.alch.boostT > 0) state.alch.boostT = Math.max(0, state.alch.boostT - Math.max(0, finiteOr(off.seconds, 0)));
    // Tribulation automation: one bounded catch-up pass on what the absence brought (Merit, trickled essence, qi)
    off.tribAuto = tribAutoBuy(state, TRIB_AUTO_OFFLINE_PASS, true);
    // Jianghu: the tael trickle and ally training within the offline cap; bounties, travel and market timers over the whole absence
    if (jhOn(state)) off.jh = jhAdvance(state, Math.max(0, finiteOr(off.seconds, 0)), Math.max(0, finiteOr(off.elapsed, 0)));
    off.unlocked = checkAchievements(state);
    return off;
  }

  // ------------------------------------------------------------- save/load
  function toBase64(str) {
    if (typeof btoa === "function") return btoa(unescape(encodeURIComponent(str)));
    return Buffer.from(str, "utf8").toString("base64");
  }
  function fromBase64(b64) {
    if (typeof atob === "function") return decodeURIComponent(escape(atob(b64)));
    return Buffer.from(b64, "base64").toString("utf8");
  }
  function serialize(state) { // a live Court Raid is not saved (no offline raids; a reload abandons it without penalty)
    var nh = state.nh;
    // v9.5: the Combat Book kernel state (cbk: the stage stream / per-fight HQ, cooldowns; cbx: per-step context) is never saved
    return JSON.stringify(state, function (k, v) { return k === "raid" && this === nh ? null : k === "cbk" || k === "cbx" ? undefined : v; });
  }
  function deserialize(json, now) {
    var data = typeof json === "string" ? JSON.parse(json) : json;
    if (!data || typeof data !== "object" || typeof data.qi !== "number") throw new Error("Invalid save data");
    var s = createState(now);
    ["qi", "totalQi", "stones", "realm", "nextItemId", "lastSaved"].forEach(function (k) {
      if (typeof data[k] === "number" && isFinite(data[k])) s[k] = data[k];
    });
    s.realm = Math.max(0, Math.min(REALMS.length - 1, Math.floor(s.realm)));
    QI_UPGRADES.forEach(function (u) { s.qiUpgrades[u.id] = (data.qiUpgrades && data.qiUpgrades[u.id]) | 0; });
    STONE_UPGRADES.forEach(function (u) { s.stoneUpgrades[u.id] = (data.stoneUpgrades && data.stoneUpgrades[u.id]) | 0; });
    if (data.equipped) SLOTS.forEach(function (sl) { s.equipped[sl] = repairItem(data.equipped[sl], sl); });
    var refight = false;
    if (data.combat) {
      Object.keys(s.combat).forEach(function (k) {
        var v = data.combat[k];
        if (typeof v === typeof s.combat[k] && (typeof v !== "number" || isFinite(v))) s.combat[k] = v;
      });
      // Infinity / NaN HP was written as null by JSON.stringify (the stage-4031 stall): start a fresh duel
      ["enemyHp", "playerHp"].forEach(function (k) { var v = data.combat[k]; if (typeof v !== "number" || !isFinite(v)) refight = true; });
    }
    s.combat.maxStage = Math.max(1, Math.floor(s.combat.maxStage));
    s.combat.stage = Math.max(1, Math.floor(s.combat.stage));
    s.combat.kills = Math.max(0, s.combat.kills);
    var ds = data.stats || {};
    Object.keys(s.stats).forEach(function (k) { if (typeof ds[k] === "number" && isFinite(ds[k])) s.stats[k] = ds[k]; });
    // v1 saves predate the lifetime stats: backfill conservative lower bounds from what the save does know
    if (typeof ds.bosses !== "number") s.stats.bosses = Math.floor(Math.max(0, s.combat.maxStage - 1) / 10);
    if (typeof ds.itemsFound !== "number") s.stats.itemsFound = Math.max(0, s.nextItemId - 1);
    if (typeof ds.qiBought !== "number") QI_UPGRADES.forEach(function (u) { s.stats.qiBought += s.qiUpgrades[u.id]; });
    if (typeof ds.bestRarity !== "number") {
      SLOTS.forEach(function (sl) { var it = s.equipped[sl]; if (it && it.rarityIdx > s.stats.bestRarity) s.stats.bestRarity = it.rarityIdx; });
      s.inventory.forEach(function (it) { if (it.rarityIdx > s.stats.bestRarity) s.stats.bestRarity = it.rarityIdx; });
    }
    if (data.achievements && typeof data.achievements === "object") {
      ACHIEVEMENTS.forEach(function (a) { var v = data.achievements[a.id]; if (typeof v === "number" && v > 0) s.achievements[a.id] = v; });
    }
    if (data.endless && typeof data.endless === "object") ENDLESS.forEach(function (e) {
      var v = data.endless[e.id];
      if (typeof v === "number" && isFinite(v) && v > 0) s.endless[e.id] = Math.min(e.maxRank, Math.floor(v));
    });
    if (Array.isArray(data.achUnseen)) s.achUnseen = data.achUnseen.filter(function (id) { return isUnlocked(s, id); });
    if (data.perkToggles && typeof data.perkToggles === "object") {
      PERKS.forEach(function (p) { if (p.toggle && typeof data.perkToggles[p.id] === "boolean") s.perkToggles[p.id] = data.perkToggles[p.id]; });
    }
    if (data.trib && typeof data.trib === "object") loadTrib(s, data.trib);
    if (data.alch && typeof data.alch === "object") loadAlch(s, data.alch);
    if (data.nh && typeof data.nh === "object") loadNh(s, data.nh);
    if (Array.isArray(data.log)) s.log = data.log.slice(0, LOG_MAX);
    if (data.power && typeof data.power === "object") { // v9
      var pw = data.power;
      s.power.qiLog = typeof pw.qiLog === "number" && isFinite(pw.qiLog) ? Math.max(0, Math.min(1e6, pw.qiLog)) : 0;
      s.power.forge = typeof pw.forge === "number" && isFinite(pw.forge) ? Math.max(0, Math.min(1e6, Math.floor(pw.forge))) : 0;
    }
    if (data.sr && typeof data.sr === "object") loadSr(s, data.sr); // v8 (older saves: locked defaults, unlocked on the first check at Nascent Soul+); after the log so its notes survive
    if (Array.isArray(data.inventory)) s.inventory = data.inventory.map(function (it) { return repairItem(it); }).filter(Boolean).slice(0, getInventoryMax(s));
    if (data.jh && typeof data.jh === "object") loadJh(s, data.jh); // v9.3 Jianghu
    var cbNote = null; // v9.5 Unified Combat: the Combat Book (older saves migrate once, below, after every block is loaded) (older saves: locked defaults, opened on the first check at Core Formation+)
    srInferItemTiers(s); // v9.1: realm treasures from before the rework get an estimated source tier (never weaker than before)
    var oldVersion = typeof data.version === "number" ? data.version : 1;
    if (oldVersion < 5) {
      // v5 migration: realm kept, empty pouch; past breakthroughs count as pills refined; returning cultivators get a starter bundle
      s.alch.stats.pillsRefined = Math.max(s.alch.stats.pillsRefined, s.stats.breakthroughs | 0, s.realm);
      grantStarterBundle(s);
    }
    // endless ranks can never exceed what the (lifetime) stats earn: junk is clamped down
    ENDLESS.forEach(function (e) { if (s.endless[e.id] > endlessProgress(s, e).rank) s.endless[e.id] = endlessProgress(s, e).rank; });
    {
      // v6 migration + ladder retunes: ranks are re-derived from the stats on every load; any milestone already passed
      // is credited at once (e.g. v5 saves, or a v6 save after the Tribulation ladders were made denser) and the UI
      // announces it with one summary toast
      s.endlessLoaded = syncEndless(s);
      s.endlessLoaded.forEach(function (x) {
        s.achUnseen.push(x.id);
        addLog(s, "Endless achievement — " + x.name + " recognised at rank " + romanRank(x.to) + ". Total " + rewardText(x.reward) + ".", "ach");
      });
      if (!s.endlessLoaded.length) delete s.endlessLoaded;
    }
    // v7: Dao Power is always re-derived from the save's progress (stages past the soft cap + excess stat logs);
    // pre-v7 saves past 10,000 stages unlock the Nine Heavens on the first check (UI init / tick), with this DP
    updateDaoPower(s);
    if (oldVersion < 8 && s.realm >= SR_UNLOCK_REALM) addLog(s, "Hidden worlds stir at the edge of your Nascent Soul's senses — the Secret Realms are about to open.", "sr");
    if (oldVersion < 7 && Math.max(0, s.combat.maxStage - 1) >= NH_UNLOCK_CLEARED) addLog(s, "The Nine Heavens stir — your " + formatNumber(s.combat.maxStage - 1) + " stages cleared carry " + formatNumber(s.nh.dp) + " Dao Power.", "trib");
    if (oldVersion < 9) migrateV9(s);
    if (data.cb && typeof data.cb === "object" && data.cb.v === 1) { loadCb(s, data.cb); cbCheckSources(s, true); }
    else cbNote = cbMigrate(s);
    Object.defineProperty(s, "cbMigrated", { value: cbNote, enumerable: false, writable: true, configurable: true });
    if (data.tribAuto && typeof data.tribAuto === "object" && data.tribAuto.counts && typeof data.tribAuto.counts === "object") TRIB_AUTO_KEYS.forEach(function (k) {
      var v = data.tribAuto.counts[k];
      if (typeof v === "number" && isFinite(v) && v > 0) s.tribAuto.counts[k] = Math.min(NUM_CAP, Math.floor(v));
    });
    // earned automation perks are known at once; the list rides along (not saved) for one summary toast
    Object.defineProperty(s, "tribAutoLoaded", { value: recogniseTribAuto(s, now), enumerable: false, writable: true, configurable: true });
    s.version = SAVE_VERSION;
    s.combat.stage = Math.max(1, Math.min(s.combat.stage, s.combat.maxStage));
    // a foe saved at <= 0 HP between fights (e.g. the stage-10258 save: enemyHp −6.1e303) is simply dead: make sure
    // the respawn timer runs instead of duelling a corpse
    if (!refight && !(s.combat.enemyHp > 0) && !(s.combat.respawn > 0) && !(s.combat.recovering > 0)) s.combat.respawn = 0.5;
    if (refight) resetFight(s);
    else { // v9: bring stored HP into the current combat frame, then keep it within the maxima
      var fr = syncMainFrame(s);
      s.combat.enemyHp = Math.min(s.combat.enemyHp, fr.e.hp);
      s.combat.playerHp = Math.min(s.combat.playerHp, fr.p.hp);
    }
    return s;
  }
  /* v8 → v9 migration. Nothing is lost:
     - Secret Realm tiers are renumbered to the 10-stage scale: new = 1 + ceil(2·(old − 1)/10), which puts every old best at
       or above its stage-equivalent (never lower). A run in progress ends as a retreat paid at full share (as if cleared,
       minus the boss treasure) and its key is returned; a waiting claim is applied first so nothing is overwritten.
     - Essence spent on Ascension acupoints / awakenings (now Marks-only) is refunded (generous estimate).
     s.migrated9 carries a summary for the load toast (not saved). */
  function srRemapTier(t) { return t > 0 ? 1 + Math.ceil(2 * (t - 1) / 10) : 0; }
  function migrateV9(s) {
    var note = { srRuns: 0, essence: 0, tiers: {} }, sr = s.sr;
    if (sr && sr.run) {
      if (sr.claim) srClaim(s);
      srEndRun(s, "retreat", 1);
      sr.keys = Math.min(SR_KEY_BANK, sr.keys + 1);
      note.srRuns = 1;
    }
    if (sr) {
      SR_REALMS.forEach(function (R) {
        var b = sr.best[R.id] | 0;
        if (b > 0) { sr.best[R.id] = srRemapTier(b); note.tiers[R.id] = [b, sr.best[R.id]]; }
        if (sr.sel[R.id] > 0) sr.sel[R.id] = Math.max(1, srRemapTier(sr.sel[R.id]));
      });
      if (sr.claim) sr.claim.tier = Math.max(1, srRemapTier(sr.claim.tier));
      if (sr.last) sr.last.tier = Math.max(1, srRemapTier(sr.last.tier));
    }
    var ess = ascLegacyEssence(s);
    if (ess > 0) { s.trib.essence = safeAdd(s.trib.essence, ess); note.essence = ess; }
    var bits = [];
    if (Object.keys(note.tiers).length) bits.push("Secret Realm tiers renumbered (" + Object.keys(note.tiers).map(function (id) { return SR_BY_ID[id].name + " " + note.tiers[id][0] + "→" + note.tiers[id][1]; }).join(", ") + ")");
    if (note.srRuns) bits.push("your unfinished Secret Realm run was banked at full share and its key returned");
    if (ess > 0) bits.push(formatNumber(ess) + " essence refunded — Ascension acupoints and awakenings now cost Dao Marks only");
    if (bits.length) addLog(s, "The Heavens reshape the Dao (v9): " + bits.join("; ") + ".", "realm");
    Object.defineProperty(s, "migrated9", { value: note, enumerable: false, writable: true, configurable: true }); // not saved
    updateDaoPower(s);
  }
  /* Gear stats that overflowed were saved as null: rebuild them from level & rarity (nominal roll). */
  function repairItem(it, slot) {
    if (!it || typeof it !== "object") return null;
    if (SLOTS.indexOf(it.slot) < 0) { if (slot) it.slot = slot; else return null; }
    it.rarityIdx = Math.max(0, Math.min(RARITIES.length - 1, finiteOr(it.rarityIdx, 0) | 0));
    it.level = Math.max(1, Math.floor(finiteOr(it.level, 1)));
    var p = RARITIES[it.rarityIdx].mult * Math.pow(1.15, stageExp(it.level - 1));
    var nominal = it.slot === "weapon" ? { atk: 2.5 * p, def: 0, hp: 0 } : it.slot === "armor" ? { atk: 0, def: 1.2 * p, hp: 6 * p } : { atk: p, def: 0.4 * p, hp: 5 * p };
    ["atk", "def", "hp"].forEach(function (k) { if (typeof it[k] !== "number" || !isFinite(it[k]) || it[k] < 0) it[k] = nominal[k]; });
    it.rarity = RARITIES[it.rarityIdx].id;
    if (it.set !== undefined && !SR_SETS[it.set]) delete it.set; // v8 set pieces: unknown set ids are dropped
    if (it.tier !== undefined) { if (typeof it.tier === "number" && isFinite(it.tier) && it.tier >= 1) it.tier = Math.min(1e7, Math.floor(it.tier)); else delete it.tier; } // v9.1
    if (it.realm !== undefined && !SR_BY_ID[it.realm]) delete it.realm;
    if (it.tierEst !== undefined && it.tierEst !== true) delete it.tierEst;
    return it;
  }
  /* v2 saves have no trib block: defaults apply and the tab unlocks on load if best stage >= 1000.
     The live fight is not restored (reload = the trial is abandoned, nothing is lost). */
  function loadTrib(s, d) {
    var t = s.trib;
    function num(v, dflt) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : dflt; }
    t.unlocked = d.unlocked === true;
    t.unseen = d.unseen === true;
    t.essence = num(d.essence, 0);
    t.ladder = Math.floor(num(d.ladder, 0));
    t.selected = Math.min(t.ladder, Math.floor(num(d.selected, t.ladder)));
    if (d.levels) TRIB_UPGRADES.forEach(function (u) { t.levels[u.id] = Math.floor(num(d.levels[u.id], 0)); });
    if (d.skillLv) TRIB_SKILLS.forEach(function (k) { t.skillLv[k.id] = Math.floor(num(d.skillLv[k.id], t.skillLv[k.id])); });
    if (Array.isArray(d.equippedSkills)) {
      var seen = {};
      t.equippedSkills = d.equippedSkills.filter(function (id) {
        if (seen[id] || !findDef(TRIB_SKILLS, id)) return false; seen[id] = 1; return true;
      }).slice(0, getTribSkillSlots(s));
    }
    if (d.autoCast) TRIB_SKILLS.forEach(function (k) { if (typeof d.autoCast[k.id] === "boolean") t.autoCast[k.id] = d.autoCast[k.id]; });
    if (d.artifacts) TRIB_ARTIFACTS.forEach(function (a) { var v = Math.floor(num(d.artifacts[a.id], 0)); if (v > 0) t.artifacts[a.id] = v; });
    t.artifact = d.artifact && t.artifacts[d.artifact] > 0 ? d.artifact : null;
    t.attune = ELEMENT_IDS.indexOf(d.attune) >= 0 && t.levels[d.attune] > 0 ? d.attune : null;
    if (typeof d.holdBack === "boolean") t.holdBack = d.holdBack;
    if (typeof d.autoRetry === "boolean") t.autoRetry = d.autoRetry;
    var ds = d.stats || {};
    ["attempts", "clears", "essenceEarned", "surges", "flawless", "swift", "streak", "bestStreak", "lowHp", "mirrorNoGuard", "manualArbiter"].forEach(function (k) { t.stats[k] = num(ds[k], 0); });
    if (ds.harmonized) ELEMENT_IDS.forEach(function (el) { if (ds.harmonized[el] === true) t.stats.harmonized[el] = true; });
    if (d.last && typeof d.last === "object" && typeof d.last.n === "number") t.last = d.last;
    if (d.asc && typeof d.asc === "object") loadAsc(s, d.asc);
  }
  /* v3 saves have no asc block (defaults; unlocks on load once ladder >= 120). Junk is sanitised: node chains
     must be contiguous, exclusive keystones cannot coexist, sockets only hold existing engravings. */
  function loadAsc(s, d) {
    var a = s.trib.asc, t = s.trib;
    function num(v, dflt) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : dflt; }
    a.unlocked = d.unlocked === true;
    a.unseen = d.unseen === true;
    a.marksEarned = num(d.marksEarned, 0); a.marksSpent = num(d.marksSpent, 0); a.marksBonus = num(d.marksBonus, 0);
    if (d.nodes && typeof d.nodes === "object") Object.keys(d.nodes).forEach(function (id) { if (d.nodes[id] === true && parseNode(id)) a.nodes[id] = true; });
    MERIDIANS.forEach(function (mer) {
      var ok = true;
      for (var i = 0; i <= 5; i++) { var id = nodeId(mer, i); if (!ok) delete a.nodes[id]; else if (!a.nodes[id]) ok = false; }
    });
    MERIDIANS.forEach(function (mer) { if (mer.key.excl && a.nodes[mer.id + ".k"] && a.nodes[KEYSTONES[mer.key.excl].id + ".k"]) delete a.nodes[KEYSTONES[mer.key.excl].id + ".k"]; });
    a.respecs = Math.floor(num(d.respecs, 0));
    a.physique = typeof d.physique === "string" && findPhysique(d.physique) ? d.physique : null;
    if (d.physXp && typeof d.physXp === "object") PHYSIQUES.forEach(function (p) { var v = num(d.physXp[p.id], 0); if (v > 0) a.physXp[p.id] = v; });
    if (typeof d.physSwitchAt === "number" && isFinite(d.physSwitchAt)) a.physSwitchAt = d.physSwitchAt;
    if (d.decrees && typeof d.decrees === "object") DECREES.forEach(function (x) { if (d.decrees[x.id] === true && activeDecrees(s).length < getDecreeSlots(s)) a.decrees[x.id] = true; });
    if (d.bestHeat && typeof d.bestHeat === "object") TRIB_BOSSES.forEach(function (b, i) { var v = Math.floor(num(d.bestHeat[i], 0)); if (v > 0) a.bestHeat[i] = v; });
    var seen = {}, maxId = 0;
    if (Array.isArray(d.engravings)) a.engravings = d.engravings.filter(function (e) {
      if (!e || typeof e !== "object" || !(e.id > 0) || e.id % 1 || seen[e.id] || !engBase(e.stat) || engBase(e.stat) === 1 && e.stat !== "will") return false;
      if (!(typeof e.value === "number" && isFinite(e.value) && e.value > 0)) return false;
      seen[e.id] = 1; maxId = Math.max(maxId, e.id);
      return true;
    }).slice(0, ASC_ENGRAVING_MAX).map(function (e) {
      return { id: e.id, stat: e.stat, value: e.value, grade: Math.max(0, Math.min(3, e.grade | 0)), heat: Math.floor(num(e.heat, 0)), tier: Math.floor(num(e.tier, 15)) };
    });
    a.nextEng = Math.max(Math.floor(num(d.nextEng, 1)), maxId + 1);
    if (typeof d.seed === "number" && isFinite(d.seed)) a.seed = d.seed | 0;
    if (d.awakened && typeof d.awakened === "object") TRIB_ARTIFACTS.forEach(function (x) { if (d.awakened[x.id] === true && t.artifacts[x.id] > 0) a.awakened[x.id] = true; });
    var used = {};
    if (d.sockets && typeof d.sockets === "object") Object.keys(a.awakened).forEach(function (art) {
      var arr = Array.isArray(d.sockets[art]) ? d.sockets[art] : [];
      a.sockets[art] = arr.slice(0, 2).map(function (id) { if (id === null || used[id] || !findEngraving(s, id)) return null; used[id] = 1; return id; });
    });
    var ds = d.stats || {};
    a.stats.maxHeat = Math.floor(num(ds.maxHeat, 0)); a.stats.heatWins = Math.floor(num(ds.heatWins, 0)); a.stats.marksFromClears = num(ds.marksFromClears, 0);
    if (ds.physWins && typeof ds.physWins === "object") PHYSIQUES.forEach(function (p) { var v = Math.floor(num(ds.physWins[p.id], 0)); if (v > 0) a.stats.physWins[p.id] = v; });
  }
  /* v5 alchemy block: counts are clamped to whole, finite numbers; unknown ids are dropped; a furnace with an
     unknown pill is refunded rather than lost. */
  function loadAlch(s, d) {
    var a = s.alch;
    function num(v, dflt) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : dflt; }
    if (d.pouch && typeof d.pouch === "object") MATERIALS.forEach(function (m) { var v = Math.floor(Math.min(MAT_CAP, num(d.pouch[m.id], 0))); if (v > 0) a.pouch[m.id] = v; });
    if (d.pills && typeof d.pills === "object") Object.keys(d.pills).forEach(function (id) { if (findPill(id) && num(d.pills[id], 0) >= 1) a.pills[id] = 1; });
    BREAK_REQS.forEach(function (r, i) { if (r && i <= s.realm) delete a.pills[r.id]; }); // pills of realms already reached are spent
    a.empowered = Math.floor(Math.min(REALMS.length, num(d.empowered, 0)));
    a.boostT = Math.min(AUX_SWIFT_SEC, num(d.boostT, 0));
    if (typeof d.seed === "number" && isFinite(d.seed)) a.seed = d.seed | 0;
    if (Array.isArray(d.recent)) a.recent = d.recent.filter(function (x) { return x && MAT_BY_ID[x.id] && num(x.n, 0) > 0; }).slice(0, ALCH_RECENT_MAX).map(function (x) { return { id: x.id, n: Math.floor(x.n) }; });
    var f = d.furnace;
    if (f && typeof f === "object" && findPill(f.pill)) {
      var c = f.cost && typeof f.cost === "object" ? f.cost : {}, mats = {};
      if (c.mats && typeof c.mats === "object") Object.keys(c.mats).forEach(function (id) { var v = Math.floor(num(c.mats[id], 0)); if (MAT_BY_ID[id] && v > 0) mats[id] = v; });
      var dur = Math.max(1, num(f.dur, pillCost(s, f.pill).dur));
      a.furnace = { pill: f.pill, t: Math.min(dur, num(f.t, 0)), dur: dur, cost: { qi: num(c.qi, 0), stones: num(c.stones, 0), mats: mats } };
    }
    var ds = d.stats && typeof d.stats === "object" ? d.stats : {};
    a.stats.matsFound = num(ds.matsFound, 0); a.stats.pillsRefined = Math.floor(num(ds.pillsRefined, 0)); a.stats.starter = ds.starter === true;
    if (ds.seen && typeof ds.seen === "object") MATERIALS.forEach(function (m) { if (ds.seen[m.id] === true) a.stats.seen[m.id] = true; });
    if (ds.aux && typeof ds.aux === "object") AUX_PILLS.forEach(function (p) { if (ds.aux[p.id] === true) a.stats.aux[p.id] = true; });
    Object.keys(a.pouch).forEach(function (id) { a.stats.seen[id] = true; });
  }
  function exportSave(state) { return toBase64(serialize(state)); }
  function importSave(str, now) { return deserialize(fromBase64(String(str).trim()), now); }

  return {
    // v9.5 Unified Combat
    CB: CB, CB_MODES: CB_MODES, CB_MODE_NAME: CB_MODE_NAME, CB_NATIVE: CB_NATIVE, CB_TRIB_BOOK: CB_TRIB_BOOK, CB_GRANTS: CB_GRANTS, CB_CIRCLE: CB_CIRCLE, CB_CONDS: CB_CONDS, CB_NH_EL: CB_NH_EL, CB_SR_EL: CB_SR_EL,
    createCbState: createCbState, cbState: cbState, cbSkills: cbSkills, cbFeat: cbFeat, cbUnlockNext: cbUnlockNext, cbLevelCost: cbLevelCost, cbSkillCost: cbSkillCost, cbLevelSkill: cbLevelSkill,
    earnInsight: earnInsight, cbGrant: cbGrant, cbProgressSet: cbProgressSet, cbCheckSources: cbCheckSources, cbAutoLoadout: cbAutoLoadout, cbSlotsFor: cbSlotsFor, cbLoadout: cbLoadout,
    cbInherits: cbInherits, cbSetLoadout: cbSetLoadout, cbSetRules: cbSetRules, cbCleanRules: cbCleanRules, cbSuggest: cbSuggest, cbRulesFor: cbRulesFor, cbRes: cbRes, cbBuild: cbBuild,
    cbView: cbView, cbSetAuto: cbSetAuto, cbUltOk: cbUltOk, cbTable: cbTable, cbStdPhi: cbStdPhi, cbNorm: cbNorm, cbModeSummary: cbModeSummary, cbMainTable: cbMainTable, cbKillBeats: cbKillBeats, cbMigrate: cbMigrate, loadCb: loadCb,
    cbLiveFight: cbLiveFight, vfxOn: vfxOn, vfxEmit: vfxEmit, vfxDrain: vfxDrain, telOn: telOn, cbMainK: cbMainK, slInit: slInit, slGet: slGet, slTick: slTick, slBeat: slBeat, slIn: slIn, slQueue: slQueue, slCast: slCast, CB_A: CB_A, jhsRearm: jhsRearm,
    tribEffLv: tribEffLv, tribBookLv: tribBookLv, tribEquipped: tribEquipped, srMaybeAutoSig: srMaybeAutoSig,
    // constants
    REALMS: REALMS, QI_UPGRADES: QI_UPGRADES, STONE_UPGRADES: STONE_UPGRADES, SLOTS: SLOTS,
    RARITIES: RARITIES, OFFLINE_CAP_SEC: OFFLINE_CAP_SEC, INVENTORY_MAX: INVENTORY_MAX,
    // v9.3 Jianghu
    srFxPct: srFxPct, checkJhUnlock: checkJhUnlock, JH_STAGES: JH_STAGES, jhRealmBase: jhRealmBase, jhStageIdx: jhStageIdx, jhQiNeed: jhQiNeed, jhAllyQi: jhAllyQi, jhBreakChance: jhBreakChance, createJhState: createJhState, jhAdvance: jhAdvance, jhAff: jhAff, jhAllyCombat: jhAllyCombat, jhAllyE: jhAllyE, jhAllyFx: jhAllyFx, jhAllyJP: jhAllyJP, jhArenaFight: jhArenaFight, jhArenaFoe: jhArenaFoe, jhArrive: jhArrive, jhAtone: jhAtone, jhAtoneCost: jhAtoneCost, jhBestParty: jhBestParty, jhBlackOpen: jhBlackOpen, jhBoard: jhBoard, jhBoardInfo: jhBoardInfo, jhBoardsHere: jhBoardsHere, jhBondAdd: jhBondAdd, jhBondLv: jhBondLv, jhBondNeed: jhBondNeed, jhBonuses: jhBonuses, jhBountyOdds: jhBountyOdds, jhBreak: jhBreak, jhBreakCost: jhBreakCost, jhBuy: jhBuy, jhBuyRound: jhBuyRound, jhCompleteBounty: jhCompleteBounty, jhDeviationRoll: jhDeviationRoll, jhDispatch: jhDispatch, jhDoQuest: jhDoQuest, jhDuel: jhDuel, jhEquipAlly: jhEquipAlly, jhFacRank: jhFacRank, jhFxJP: jhFxJP, jhGainTaels: jhGainTaels, jhGearR: jhGearR, jhGiftHero: jhGiftHero, jhHash: jhHash, jhHere: jhHere, jhHeroJP: jhHeroJP, jhHeroesAt: jhHeroesAt, jhIdleAllies: jhIdleAllies, jhInnShown: jhInnShown, jhJoinReq: jhJoinReq, jhJoinSect: jhJoinSect, jhLeaveSect: jhLeaveSect, jhMakeContract: jhMakeContract, jhManualName: jhManualName, jhMarketWindow: jhMarketWindow, jhMult: jhMult, jhNews: jhNews, jhOn: jhOn, jhOwned: jhOwned, jhPartyPP: jhPartyPP, jhPassiveVal: jhPassiveVal, jhPlayerJP: jhPlayerJP, jhPrice: jhPrice, jhQuestCost: jhQuestCost, jhQuestPower: jhQuestPower, jhQuestState: jhQuestState, jhRand: jhRand, jhRank: jhRank, jhRankName: jhRankName, jhRankNeed: jhRankNeed, jhRealmName: jhRealmName, jhRecruit: jhRecruit, jhRecruitCost: jhRecruitCost, jhRecruitReqs: jhRecruitReqs, jhRegionOpen: jhRegionOpen, jhRenown: jhRenown, jhRep: jhRep, jhRepAdd: jhRepAdd, jhRew: jhRew, jhRighteousLeave: jhRighteousLeave, jhRoundCost: jhRoundCost, jhScale: jhScale, jhSetComp: jhSetComp, jhSetRes: jhSetRes, jhStock: jhStock, jhSummary: jhSummary, jhSupportSpec: jhSupportSpec, jhSupportText: jhSupportText, jhTaelRate: jhTaelRate, jhTalk: jhTalk, jhTalkReady: jhTalkReady, jhTrain: jhTrain, jhTrainMult: jhTrainMult, jhTrainSec: jhTrainSec, jhTravel: jhTravel, jhTravelEvent: jhTravelEvent, jhTravelTime: jhTravelTime, jhUnassign: jhUnassign, jhUnequipAlly: jhUnequipAlly, jhUseItem: jhUseItem, jhsGet: jhsGet, jhsIn: jhsIn, jhsInit: jhsInit, jhsOut: jhsOut, loadJh: loadJh, markJhSeen: markJhSeen, JH_ALLIES: JH_ALLIES, JH_ALLY_BY_ID: JH_ALLY_BY_ID, JH_BOUNTY_DUR: JH_BOUNTY_DUR, JH_BOUNTY_NAMES: JH_BOUNTY_NAMES, JH_ELEMS: JH_ELEMS, JH_E_BASE: JH_E_BASE, JH_FAC: JH_FAC, JH_FACTIONS: JH_FACTIONS, JH_ITEMS: JH_ITEMS, JH_LOCS: JH_LOCS, JH_MANUALS: JH_MANUALS, JH_PASSIVE: JH_PASSIVE, JH_QUESTS: JH_QUESTS, JH_QUEST_BY_ID: JH_QUEST_BY_ID, JH_RANK_NAMES: JH_RANK_NAMES, JH_RARITY: JH_RARITY, JH_REGIONS: JH_REGIONS, JH_REGION_MATS: JH_REGION_MATS, JH_RENOWN_LOG: JH_RENOWN_LOG, JH_RES_SLOTS: JH_RES_SLOTS, JH_ROLES: JH_ROLES, JH_SECT_PERKS: JH_SECT_PERKS, JH_S_BASE: JH_S_BASE, JH_TRAIN_GROWTH: JH_TRAIN_GROWTH, JH_TRAIN_SEC: JH_TRAIN_SEC,
    ACHIEVEMENTS: ACHIEVEMENTS, ACH_CATEGORIES: ACH_CATEGORIES, PERKS: PERKS, AUTO_BUY_INTERVAL: AUTO_BUY_INTERVAL,
    // Tribulation automation (tBuy10 … tAutoDom)
    TRIB_AUTO_ACH: TRIB_AUTO_ACH, TRIB_AUTO_INTERVAL: TRIB_AUTO_INTERVAL, TRIB_AUTO_PER_PASS: TRIB_AUTO_PER_PASS, TRIB_AUTO_OFFLINE_PASS: TRIB_AUTO_OFFLINE_PASS,
    TRIB_AUTO_COND_SEC: TRIB_AUTO_COND_SEC, TRIB_AUTO_MARK_RESERVE: TRIB_AUTO_MARK_RESERVE, tribAutoBuy: tribAutoBuy, tribAutoStep: tribAutoStep,
    recogniseTribAuto: recogniseTribAuto, takeTribAutoLoaded: takeTribAutoLoaded, buyTribUpgradeBulk: buyTribUpgradeBulk, upgradeTribSkillBulk: upgradeTribSkillBulk,
    buyDomainMax: buyDomainMax, tribNodeCapped: tribNodeCapped, autoCondReserve: autoCondReserve, autoNodePick: autoNodePick, autoTreePick: autoTreePick,
    REALM_QI_MULT: REALM_QI_MULT, REALM_COMBAT_MULT: REALM_COMBAT_MULT,
    PLAYER_ATTACK_INTERVAL: PLAYER_ATTACK_INTERVAL, ENEMY_ATTACK_INTERVAL: ENEMY_ATTACK_INTERVAL,
    ENEMY_NAMES: ENEMY_NAMES, BOSS_NAMES: BOSS_NAMES, ENEMY_IMAGES: ENEMY_IMAGES, ENEMY_IMAGE_DIR: ENEMY_IMAGE_DIR,
    ENEMY_IMAGE_FALLBACK: ENEMY_IMAGE_FALLBACK, enemyImage: enemyImage, enemySlug: enemySlug,
    // helpers
    formatNumber: formatNumber, formatDuration: formatDuration, upgradeCost: upgradeCost, findDef: findDef,
    // v9 unified power, Heavenly Depth, sinks, Path of Cultivation
    getPowerProfile: getPowerProfile, modeFoundation: modeFoundation, foundationParts: foundationParts, getPlayerLogs: getPlayerLogs, getMainView: getMainView,
    mainFrame: mainFrame, syncMainFrame: syncMainFrame, formatLog: formatLog, itemStatLogs: itemStatLogs, itemScoreLog: itemScoreLog, depthExp: depthExp, gearDepthLog: gearDepthLog,
    condenseQi: condenseQi, condenseQiAmount: condenseQiAmount, SR_TIER_STAGES: SR_TIER_STAGES, qiCondBonus: qiCondBonus, qiCondPreview: qiCondPreview, qiCondUnlocked: qiCondUnlocked, buyForge: buyForge, buyForgeBulk: buyForgeBulk,
    forgeCost: forgeCost, forgeLevel: forgeLevel, forgeUnlocked: forgeUnlocked, getCultivationPath: getCultivationPath, tribRawLog: tribRawLog,
    srSuppression: srSuppression, srRecommended: srRecommended, srLootStep: srLootStep, srTierReward: srTierReward, srMasteryTotal: srMasteryTotal, srRemapTier: srRemapTier,
    srCeilRealm: srCeilRealm, srGapPass: srGapPass, srFoeLog: srFoeLog, ascLegacyEssence: ascLegacyEssence, migrateV9: migrateV9, 
    SR_GAP_PASS: SR_GAP_PASS, SR_TIERS_PER_REALM: SR_TIERS_PER_REALM, DEPTH_ENEMY: DEPTH_ENEMY, DEPTH_GEAR: DEPTH_GEAR,
    DEPTH_STONES: DEPTH_STONES, LADDER_TEMPER: LADDER_TEMPER, MASTERY_FOUND: MASTERY_FOUND, QI_COND_BASE: QI_COND_BASE, QI_COND_K: QI_COND_K,
    FORGE_BASE: FORGE_BASE, FORGE_STAGES: FORGE_STAGES, forgeMax: forgeMax, FORGE_LOG: FORGE_LOG, NH_FOUND_K: NH_FOUND_K, NH_INSIGHT_COMP: NH_INSIGHT_COMP,
    bulkCost: bulkCost, maxAffordable: maxAffordable,
    // achievements & perks
    achievementProgress: achievementProgress, isUnlocked: isUnlocked, rewardText: rewardText, checkAchievements: checkAchievements,
    getAchievementBonuses: getAchievementBonuses, hasPerk: hasPerk, perkActive: perkActive, setPerkToggle: setPerkToggle,
    perkUnlockedBy: perkUnlockedBy, findPerk: findPerk, markAchievementsSeen: markAchievementsSeen,
    ENDLESS: ENDLESS, ENDLESS_MAX_RANK: ENDLESS_MAX_RANK, endlessMilestone: endlessMilestone, endlessRank: endlessRank, endlessProgress: endlessProgress,
    endlessReward: endlessReward, endlessStoredRank: endlessStoredRank, findEndless: findEndless, romanRank: romanRank, syncEndless: syncEndless, takeEndlessLoaded: takeEndlessLoaded,
    getInventoryMax: getInventoryMax, getOfflineCapSec: getOfflineCapSec, stoneArtLevels: stoneArtLevels,
    // state
    createState: createState, addLog: addLog, tick: tick,
    // qi
    getQiPerSec: getQiPerSec, getClickPower: getClickPower, getQiMultiplier: getQiMultiplier,
    meditate: meditate, buyUpgrade: buyUpgrade, buyStoneUpgrade: buyStoneUpgrade,
    buyUpgradeBulk: buyUpgradeBulk, buyStoneUpgradeBulk: buyStoneUpgradeBulk, autoBuy: autoBuy,
    // realms
    getRealm: getRealm, getBreakthroughThreshold: getBreakthroughThreshold, canBreakthrough: canBreakthrough,
    breakthroughProgress: breakthroughProgress, breakthrough: breakthrough,
    // combat
    getPlayerStats: getPlayerStats, getEnemy: getEnemy, isBoss: isBoss, damage: damage, combatStep: combatStep,
    onEnemyDefeated: onEnemyDefeated, estimateFight: estimateFight, mainStageEstimate: mainStageEstimate, mainStageCtx: mainStageCtx, findEfficientStage: findEfficientStage,
    bestStage: bestStage, goBestStage: goBestStage, goEfficientStage: goEfficientStage, MAIN_REGEN: MAIN_REGEN, RESPAWN_TIME: RESPAWN_TIME, setStage: setStage, resetFight: resetFight,
    getFortune: getFortune, getStoneMultiplier: getStoneMultiplier, earnStones: earnStones,
    gainQi: gainQi, stageExp: stageExp, softCeil: softCeil, repairCombat: repairCombat, previewStrike: previewStrike,
    STAGE_SOFTCAP: STAGE_SOFTCAP, STAGE_SOFTCAP_SPAN: STAGE_SOFTCAP_SPAN, NUM_CAP: NUM_CAP,
    // gear
    generateItem: generateItem, itemScore: itemScore, compareItem: compareItem, equipItem: equipItem,
    sellItem: sellItem, sellWorse: sellWorse, itemSellValue: itemSellValue, addItem: addItem, handleDrop: handleDrop,
    // alchemy (v5)
    MATERIALS: MATERIALS, MAT_BANDS: MAT_BANDS, MAT_KINDS: MAT_KINDS, BREAK_REQS: BREAK_REQS, AUX_PILLS: AUX_PILLS, SOUL_IDS: SOUL_IDS, TRIB_MAT_IDS: TRIB_MAT_IDS,
    SAVE_VERSION: SAVE_VERSION, ASC_REALM: ASC_REALM, POST_REALM_TRIB: POST_REALM_TRIB, AUX_SWIFT_SEC: AUX_SWIFT_SEC, AUX_SWIFT_MULT: AUX_SWIFT_MULT, AUX_EMPOWER: AUX_EMPOWER,
    findMat: findMat, bandFor: bandFor, matCount: matCount, addMat: addMat, hasMats: hasMats, matRepeatChance: matRepeatChance,
    rollEnemyMaterials: rollEnemyMaterials, rollTribMaterials: rollTribMaterials, matsText: matsText, matSource: matSource, matHint: matHint, huntStage: huntStage,
    nextReq: nextReq, findPill: findPill, pillCount: pillCount, pillCost: pillCost, refineBlock: refineBlock, startRefine: startRefine, cancelRefine: cancelRefine,
    furnaceStep: furnaceStep, autoAlchemy: autoAlchemy, breakthroughQiTarget: breakthroughQiTarget, getBreakthroughReqs: getBreakthroughReqs,
    grantStarterBundle: grantStarterBundle, getAlchQiMult: getAlchQiMult, offlineMaterials: offlineMaterials,
    // offline + save
    computeOffline: computeOffline, applyOffline: applyOffline,
    serialize: serialize, deserialize: deserialize, exportSave: exportSave, importSave: importSave,
    // heavenly tribulation
    TRIB_UNLOCK_STAGE: TRIB_UNLOCK_STAGE, TRIB_TIME_LIMIT: TRIB_TIME_LIMIT, TRIB_ENRAGE_AT: TRIB_ENRAGE_AT, TRIB_BOSSES: TRIB_BOSSES,
    TRIB_TREES: TRIB_TREES, TRIB_UPGRADES: TRIB_UPGRADES, TRIB_SKILLS: TRIB_SKILLS, TRIB_ARTIFACTS: TRIB_ARTIFACTS, ELEMENTS: ELEMENTS, COUNTER: COUNTER,
    TRIB_FIRST_CLEAR_MULT: TRIB_FIRST_CLEAR_MULT, TRIB_MAIN_PER_CLEAR: TRIB_MAIN_PER_CLEAR,
    checkTribUnlock: checkTribUnlock, tribUnlocked: tribUnlocked, markTribSeen: markTribSeen, getTribLevel: getTribLevel,
    getTribStats: getTribStats, getTribBoss: getTribBoss, getTribMechanics: getTribMechanics, tierNumeral: tierNumeral, elementName: elementName,
    elementLevel: elementLevel, shieldMultiplier: shieldMultiplier, skillSpec: skillSpec, skillUnlocked: skillUnlocked,
    tribUpgradeCost: tribUpgradeCost, buyTribUpgrade: buyTribUpgrade, tribSkillCost: tribSkillCost, upgradeTribSkill: upgradeTribSkill,
    toggleTribSkill: toggleTribSkill, setTribAutoCast: setTribAutoCast, getTribSkillSlots: getTribSkillSlots, canCastSkill: canCastSkill,
    castTribSkill: castTribSkill, setAttunement: setAttunement, selectTribBoss: selectTribBoss, startTribFight: startTribFight,
    retreatTribFight: retreatTribFight, tribStep: tribStep, simulateTribFight: simulateTribFight, equipArtifact: equipArtifact,
    findArtifact: findArtifact, artifactStats: artifactStats, artifactText: artifactText, artifactsOwned: artifactsOwned,
    getTribMainBonus: getTribMainBonus, getEssenceMultiplier: getEssenceMultiplier,
    // immortal ascension
    ASC_UNLOCK_LADDER: ASC_UNLOCK_LADDER, ASC_DECREE_MIN_N: ASC_DECREE_MIN_N, ASC_FEAT_MIN_N: ASC_FEAT_MIN_N, ASC_PHYS_MILESTONES: ASC_PHYS_MILESTONES,
    ASC_AWAKEN_MIN_LV: ASC_AWAKEN_MIN_LV, ASC_SOCKET2_LV: ASC_SOCKET2_LV, ASC_PHYS_COOLDOWN: ASC_PHYS_COOLDOWN, ASC_ENGRAVING_MAX: ASC_ENGRAVING_MAX,
    MERIDIANS: MERIDIANS, KEYSTONES: KEYSTONES, PHYSIQUES: PHYSIQUES, DECREES: DECREES, AWAKENINGS: AWAKENINGS, ENGRAVING_STATS: ENGRAVING_STATS, ENGRAVING_GRADES: ENGRAVING_GRADES,
    ascUnlocked: ascUnlocked, checkAscUnlock: checkAscUnlock, markAscSeen: markAscSeen, getAscMods: getAscMods, ascStatText: ascStatText,
    marksAvailable: marksAvailable, marksForClear: marksForClear, decreeEssenceMult: decreeEssenceMult, decreeMarksMult: decreeMarksMult,
    nodeId: nodeId, parseNode: parseNode, nodeCost: nodeCost, nodeBlock: nodeBlock, nodeOwned: nodeOwned, buyAscNode: buyAscNode, nodesOwnedCount: nodesOwnedCount,
    hasKeystone: hasKeystone, keystonesOwned: keystonesOwned, meridiansOpened: meridiansOpened, findMeridian: findMeridian,
    respecCost: respecCost, respecMeridians: respecMeridians, nodeMarksInvested: nodeMarksInvested,
    findPhysique: findPhysique, physLevel: physLevel, physXpFor: physXpFor, physiqueLevel: physiqueLevel, physSwitchInfo: physSwitchInfo, choosePhysique: choosePhysique,
    getDecreeSlots: getDecreeSlots, activeDecrees: activeDecrees, getDecreeHeat: getDecreeHeat, decreesApply: decreesApply, toggleDecree: toggleDecree, heatOf: heatOf,
    awakenedCount: awakenedCount, awakenCost: awakenCost, awakenBlock: awakenBlock, awakenArtifact: awakenArtifact, artifactSockets: artifactSockets,
    findEngraving: findEngraving, engravingSocketOf: engravingSocketOf, socketEngraving: socketEngraving, engravingText: engravingText,
    dissolveEngraving: dissolveEngraving, dissolveValue: dissolveValue, rollEngraving: rollEngraving,
    // nine heavens (v7)
    NH_UNLOCK_CLEARED: NH_UNLOCK_CLEARED, NH_FLOORS: NH_FLOORS, NH_FIGHT_LIMIT: NH_FIGHT_LIMIT, NH_RAID_LIMIT: NH_RAID_LIMIT, 
    NH_RAID_UNLOCK: NH_RAID_UNLOCK, NH_DUAL_HEAVEN: NH_DUAL_HEAVEN, NH_DUAL_SHARE: NH_DUAL_SHARE, NH_RESPEC_FEE: NH_RESPEC_FEE, NH_RELIC_MAX: NH_RELIC_MAX, 
    NH_DP_STAGE_FROM: NH_DP_STAGE_FROM, NH_DP_STAGE_PER: NH_DP_STAGE_PER, TRIB_RAW_K: TRIB_RAW_K, tribFrontierLog: tribFrontierLog, tribOverLog: tribOverLog, tribParLog: tribParLog,
    HEAVENS: HEAVENS, DOMAINS: DOMAINS, RAIDS: RAIDS, RAID_SKILLS: RAID_SKILLS, RAID_MECH_TEXT: RAID_MECH_TEXT, RELIC_AFFIXES: RELIC_AFFIXES, RELIC_GRADES: RELIC_GRADES,
    nhUnlocked: nhUnlocked, checkNhUnlock: checkNhUnlock, markNhSeen: markNhSeen, takeNhEvents: takeNhEvents, getPlayerStatLogs: getPlayerStatLogs,
    getDaoPowerParts: getDaoPowerParts, computeDaoPower: computeDaoPower, updateDaoPower: updateDaoPower, heavenNumeral: heavenNumeral,
    nhFloorInfo: nhFloorInfo, heavensCleared: heavensCleared, getComprehension: getComprehension, getMeritMult: getMeritMult, getNhStats: getNhStats, meritForClear: meritForClear,
    ascentFloorMax: ascentFloorMax, selectNhFloor: selectNhFloor, startAscent: startAscent, retreatAscent: retreatAscent, simulateAscent: simulateAscent, nhFightStep: nhFightStep,
    findDomain: findDomain, domainNodes: domainNodes, domainNodeCost: domainNodeCost, domainNodeBlock: domainNodeBlock, buyDomainNode: buyDomainNode, setDomainPath: setDomainPath,
    domainRespecCost: domainRespecCost, respecDomain: respecDomain, getDomainMods: getDomainMods, capstonesOwned: capstonesOwned, dualUnlocked: dualUnlocked,
    RAID: RAID, RAID_MANDATE: RAID_MANDATE, RAID_WEEKLY: RAID_WEEKLY, RAID_BANDS: RAID_BANDS, RAID_ELEMS: RAID_ELEMS, RAID_EL: RAID_EL, RAID_COUNTER: RAID_COUNTER, RAIDS: RAIDS, RAID_ADDS: RAID_ADDS, RAID_MECH_TEXT: RAID_MECH_TEXT, RAID_EDICTS: RAID_EDICTS, RAID_EDICT_BY_ID: RAID_EDICT_BY_ID, RAID_SKILLS: RAID_SKILLS, RAID_SK: RAID_SK, RAID_START_KIT: RAID_START_KIT, RAID_RARITY: RAID_RARITY, RAID_RAR_XP: RAID_RAR_XP, RAID_RIDERS: RAID_RIDERS, RAID_SECT_SKILL: RAID_SECT_SKILL, RAID_BAND_ULT: RAID_BAND_ULT, RAID_REACT: RAID_REACT, RAID_GEN: RAID_GEN, RAID_RES_EL: RAID_RES_EL, RAID_RES_ROLE: RAID_RES_ROLE, RAID_CONDS: RAID_CONDS, RAID_COND_BY_K: RAID_COND_BY_K, RAID_SIG: RAID_SIG, RAID_BOSS_MAT: RAID_BOSS_MAT, RAID_EXCHANGE: RAID_EXCHANGE, RELIC_SLOTS: RELIC_SLOTS, RELIC2_AFFIXES: RELIC2_AFFIXES, raidBand: raidBand, raidReactKey: raidReactKey, createRaid2State: createRaid2State, raid2: raid2, raidBest: raidBest, raidSetLevel: raidSetLevel, raidSelect: raidSelect, raidBandsCleared: raidBandsCleared, raidHasBand: raidHasBand, raidMandate: raidMandate, raidMandateFx: raidMandateFx, raidMult: raidMult, raidLoadoutSlots: raidLoadoutSlots, raidUltOpen: raidUltOpen, raidRuleSlots: raidRuleSlots, raidCondSlots: raidCondSlots, raidPresetSlots: raidPresetSlots, raidEdictSlots: raidEdictSlots, raidPartySlots: raidPartySlots, raidSkill: raidSkill, raidSkillMult: raidSkillMult, raidSkillCost: raidSkillCost, raidSkillMerit: raidSkillMerit, raidLevelSkill: raidLevelSkill, raidGrantSkill: raidGrantSkill, raidRollScroll: raidRollScroll, raidCheckSources: raidCheckSources, raidStudyManual: raidStudyManual, raidRules: raidRules, raidWeekIdx: raidWeekIdx, localDayIndex: localDayIndex, raidBuild: raidBuild, raidEdictsFor: raidEdictsFor, raidFoeLog: raidFoeLog, raidPathIdx: raidPathIdx, raidPhaseCount: raidPhaseCount, raidMakeFight: raidMakeFight, raidFightStep: raidFightStep, raidCast: raidCast, raidCanCast: raidCanCast, raidCostNow: raidCostNow, raidStep: raidStep, raidCondOk: raidCondOk, raidMarkCount: raidMarkCount, raidRewardPreview: raidRewardPreview, raidSkillShare: raidSkillShare, raidMaxLevel: raidMaxLevel, raidSuggest: raidSuggest, raidApplySuggest: raidApplySuggest, raidSetRules: raidSetRules, raidCleanRules: raidCleanRules, raidSetLoadout: raidSetLoadout, raidSetParty: raidSetParty, raidSetEdicts: raidSetEdicts, raidPredict: raidPredict, raidExchange: raidExchange, raidUseMat: raidUseMat, raidJadeDiscount: raidJadeDiscount, raidSanitize: raidSanitize, relicSlotsOf: relicSlotsOf, relicEquipped: relicEquipped, relicSalvageSeals: relicSalvageSeals, relicReforgeCost: relicReforgeCost, reforgeRelic: reforgeRelic, findAffix: findAffix, domainNodeCost: domainNodeCost, findRaid: findRaid, raidsUnlocked: raidsUnlocked, 
    raidLevel: raidLevel, raidInfo: raidInfo, startRaid: startRaid, retreatRaid: retreatRaid, castRaidSkill: castRaidSkill, simulateRaid: simulateRaid,
    findRelic: findRelic, relicBonus: relicBonus, relicName: relicName, affixText: affixText, rollRelic: rollRelic, salvageRelic: salvageRelic, relicSalvageValue: relicSalvageValue, equipRelic: equipRelic,
    nhOffline: nhOffline, devNhState: devNhState, raidsUnlocked: raidsUnlocked,  raidInfo: raidInfo, domainNodeCost: domainNodeCost, domainRespecCost: domainRespecCost, dualUnlocked: dualUnlocked, capstonesOwned: capstonesOwned, heavensMet: heavensMet,
    // secret realms (v8)
    SR_REALMS: SR_REALMS, SR_BY_ID: SR_BY_ID, SR_SKILLS: SR_SKILLS, SR_NODE_TYPES: SR_NODE_TYPES, SR_TALISMANS: SR_TALISMANS, SR_BOONS: SR_BOONS, SR_EVENTS: SR_EVENTS, SR_SETS: SR_SETS, SR_PILLS: SR_PILLS,
    SR_UNLOCK_REALM: SR_UNLOCK_REALM, SR_KEY_MAX: SR_KEY_MAX, SR_KEY_SEC: SR_KEY_SEC, SR_KEY_BANK: SR_KEY_BANK, SR_ROWS: SR_ROWS, SR_TAL_MAX: SR_TAL_MAX, SR_INSIGHT_MAX: SR_INSIGHT_MAX,
    SR_MASTERY_CAP: SR_MASTERY_CAP, SR_SHARE: SR_SHARE, SR_FIGHT_MAX: SR_FIGHT_MAX,
    srUnlocked: srUnlocked, checkSrUnlock: checkSrUnlock, markSrSeen: markSrSeen, takeSrEvents: takeSrEvents, findSrRealm: findSrRealm, srRealmOpen: srRealmOpen,
    srKeyMax: srKeyMax, srKeySec: srKeySec, srKeyRegen: srKeyRegen, srGrantKeys: srGrantKeys, srPowerLog: srPowerLog, srRel: srRel, srMul: srMul, srAttuned: srAttuned,
    srTierMax: srTierMax, srSelTier: srSelTier, selectSrTier: selectSrTier, srDanger: srDanger, srVerdict: srVerdict, srRealmInfo: srRealmInfo, srBest: srBest,
    srMasteryRank: srMasteryRank, srMasteryNext: srMasteryNext, srRewardMult: srRewardMult, srQiPillMult: srQiPillMult, srEnhMult: srEnhMult, srQiPillQi: srQiPillQi,
    setCounts: setCounts, setBonus: setBonus, setFx: setFx, setMaxCount: setMaxCount, srStatMult: srStatMult, getSrQiMult: getSrQiMult, srMakeItem: srMakeItem, srChallenge: srChallenge, srPotency: srPotency, srGradeShift: srGradeShift, srClaimQi: srClaimQi, srPillQiCount: srPillQiCount,
    itemFx: itemFx, srFxPiece: srFxPiece, srFxDerive: srFxDerive, SR_FX_SET: SR_FX_SET, itemTier: itemTier, itemTemperLog: itemTemperLog, srFxTotals: srFxTotals, srFxLogs: srFxLogs, srFxMechLogs: srFxMechLogs, srFxVoidLogs: srFxVoidLogs, srFxCombat: srFxCombat, srFxSummary: srFxSummary, fxOut: fxOut, fxIn: fxIn, fxLeech: fxLeech, SR_FX_REL: SR_FX_REL, isSrItem: isSrItem, SR_FX: SR_FX, setTiersOf: setTiersOf, srInferItemTiers: srInferItemTiers,
    SR_REWARD_NORM: SR_REWARD_NORM, SR_CHAL_MAX: SR_CHAL_MAX, SR_TEMPER_K: SR_TEMPER_K,
    srGenMap: srGenMap, srMapOf: srMapOf, srChoices: srChoices, srStartBlock: srStartBlock, startSrRun: startSrRun, srChoose: srChoose, srResolve: srResolve,
    srEventOptOk: srEventOptOk, srTalismanOk: srTalismanOk, srUseTalisman: srUseTalisman, srRetreat: srRetreat, setSrAuto: setSrAuto, srCast: srCast, srFightStep: srFightStep,
    srFightFlags: srFightFlags, srMaxHp: srMaxHp, srHas: srHas, srClaim: srClaim, srAutoPick: srAutoPick, srSmartCast: srSmartCast, simulateSrRun: simulateSrRun, srOffline: srOffline, srEndRun: srEndRun,
    upgradeValue: upgradeValue, insightLevel: insightLevel, insightCost: insightCost, insightTotal: insightTotal, buyInsight: buyInsight, insightStep: insightStep, equipSetFactor: equipSetFactor
  };
});
