#!/usr/bin/env node
/* Optional headless-browser check: loads index.html, reports console errors, saves screenshot*.png
   (incl. the Heavenly Tribulation tab: screenshot-tribulation.png / -trees.png / -1024.png / -toast.png, and
   Immortal Ascension: screenshot-ascension-meridians / -physique / -decrees / -awaken / -locked / -1024 / -toast.png,
   Endless achievements on the real save: screenshot-endless-achievements.png;
   Nine Heavens on the real stage-10258 save: screenshot-nine-heavens.png / -domains.png / -raid.png;
   docked tabs in the sticky header: screenshot-docked-tabs.png).
   Requires playwright-core (or playwright) + a Chrome/Chromium binary. Skips gracefully otherwise. */
"use strict";
var path = require("path"), fs = require("fs");
var pw = null;
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core", "/usr/local/lib/node_modules/@playwright/test/node_modules/playwright-core"].some(function (m) {
  try { pw = require(m); return true; } catch (e) { return false; }
});
var exe = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(function (p) { return fs.existsSync(p); })[0];
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }

var ACH_TOTAL = require("./game.js").ACHIEVEMENTS.length + require("./game.js").ENDLESS.length; // + 3 endless cards

(async function () {
  var browser;
  try { browser = await pw.chromium.launch({ headless: true, executablePath: exe, args: ["--no-sandbox"] }); }
  catch (e) { console.log("SKIP: could not launch browser: " + e.message); process.exit(0); }
  var errors = [];
  var ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  var page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  var url = "file://" + path.join(__dirname, "index.html");
  await page.goto(url);
  await page.waitForTimeout(500);
  for (var i = 0; i < 20; i++) await page.click("#meditate");
  var qi = await page.evaluate(function () { return window.__idleState().qi; });
  console.log("qi after 20 meditations: " + qi.toFixed(1));

  // Seed a mid-game save 2 hours in the past to exercise offline summary + a busy screenshot.
  await page.evaluate(function () {
    var G = window.IdleGame, s = G.createState(Date.now() - 2 * 3600 * 1000);
    s.realm = 1; s.qi = 1.2e6; s.stones = 4200;
    s.qiUpgrades = { breath: 25, mat: 18, herb: 20, slip: 14, array: 9, furnace: 3, vein: 0, dao: 4 };
    s.stoneUpgrades = { sword: 22, skin: 15, meridian: 20, intent: 4, fortune: 3 };
    s.combat.maxStage = 24; s.combat.stage = 23;
    s.stats.clicks = 1200; s.stats.itemsSold = 18; s.stats.itemsFound = 30; s.stats.bosses = 2; s.stats.bestRarity = 2; s.combat.kills = 60;
    var rng = (function () { var x = 7; return function () { x = (x * 16807) % 2147483647; return x / 2147483647; }; })();
    function gen(slot, lvl) { var it; do { it = G.generateItem(s, lvl, rng); } while (it.slot !== slot); return it; }
    s.equipped.weapon = gen("weapon", 20); s.equipped.armor = gen("armor", 18); s.equipped.talisman = gen("talisman", 15);
    for (var i = 0; i < 5; i++) G.addItem(s, G.generateItem(s, 22, rng));
    ["Found Spirit Azure Jian.", "Slew boss Ancient Python King (stage 20) for 1.2K stones!", "Breakthrough! You have reached Qi Condensation."].forEach(function (m, i) { G.addLog(s, m, ["loot-uncommon", "boss", "realm"][i]); });
    localStorage.setItem("idleCultivation.save.v1", G.serialize(s));
  });
  var page2 = await ctx.newPage();
  page2.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page2.on("pageerror", function (e) { errors.push(String(e)); });
  // Close first page after grabbing the seeded save so its unload save cannot clobber it
  var seeded = await page.evaluate(function () { return localStorage.getItem("idleCultivation.save.v1"); });
  await page.close({ runBeforeUnload: false });
  await page2.addInitScript(function (s) { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("idleCultivation.save.v1", s); sessionStorage.setItem("seeded", "1"); } }, seeded);
  await page2.goto(url);
  await page2.waitForTimeout(800);
  var modalVisible = await page2.evaluate(function () { return !document.getElementById("modal").classList.contains("hidden") && document.getElementById("modal-title").textContent; });
  console.log("offline modal: " + modalVisible);
  await page2.screenshot({ path: path.join(__dirname, "screenshot-offline.png") });
  await page2.click("#modal-ok");
  var toastCount = await page2.evaluate(function () { return document.querySelectorAll("#toasts .toast").length; });
  console.log("achievement toasts on load (retroactive unlocks): " + toastCount);
  if (!toastCount) errors.push("no achievement toast for retroactive unlocks");
  await page2.waitForTimeout(6000); // let the toasts fade before the main screenshot
  await page2.screenshot({ path: path.join(__dirname, "screenshot.png"), });

  // Achievements: badge, perks UI, toggles, tab view, screenshot
  var ach = await page2.evaluate(function () {
    var s = window.__idleState(), badge = document.getElementById("ach-badge");
    return { unseen: s.achUnseen.length, badge: !badge.classList.contains("hidden") && badge.textContent,
      ringPerks: !document.getElementById("ring-perks").classList.contains("hidden"),
      x10: !document.querySelector("#qi-upgrades .bulk").classList.contains("hidden"),
      bag: document.getElementById("inv-count").textContent };
  });
  console.log("achievements before opening tab: " + JSON.stringify(ach));
  if (!ach.badge || !ach.unseen) errors.push("unseen badge not shown: " + JSON.stringify(ach));
  if (!ach.ringPerks || !ach.x10 || !/\/16$/.test(ach.bag)) errors.push("perk UI (ring switches / ×10 / 16-slot ring) missing: " + JSON.stringify(ach));
  // toggle auto-sell from the Spatial Ring switch
  await page2.click('#ring-perks .switch[data-perk="autoSell"]');
  var tog = await page2.evaluate(function () { return window.IdleGame.perkActive(window.__idleState(), "autoSell"); });
  if (tog !== false) errors.push("auto-sell switch did not turn the perk off");
  await page2.click('#ring-perks .switch[data-perk="autoSell"]');
  // ×10 on the first technique
  var x10 = await page2.evaluate(function () {
    var s = window.__idleState(); s.qi = 1e7; var before = s.qiUpgrades.breath;
    document.querySelector("#qi-upgrades .bulk-btn.x10").click();
    return s.qiUpgrades.breath - before;
  });
  if (x10 !== 10) errors.push("×10 button bought " + x10);
  // earn a new one live (sold25) so a seal toast shows, then open the tab
  await page2.evaluate(function () { window.__idleState().stats.itemsSold = 25; });
  await page2.waitForTimeout(900);
  var toast = await page2.$("#toasts .toast:last-child");
  if (!toast) errors.push("no toast for live unlock");
  else await page2.screenshot({ path: path.join(__dirname, "screenshot-toast.png"), clip: await (async function () { var b = await toast.boundingBox(); return { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 }; })() });
  await page2.evaluate(function () { document.getElementById("toasts").innerHTML = ""; }); // keep the full-page capture clean
  await page2.click("#tab-achievements");
  await page2.waitForTimeout(500);
  var achView = await page2.evaluate(function () {
    var s = window.__idleState();
    return { visible: !document.getElementById("view-achievements").classList.contains("hidden"),
      cultivateHidden: document.getElementById("view-cultivate").classList.contains("hidden"),
      cards: document.querySelectorAll(".ach-card").length, done: document.querySelectorAll(".ach-card.done").length,
      fresh: document.querySelectorAll(".ach-card.fresh").length, perks: document.querySelectorAll(".perk-card").length,
      unseen: s.achUnseen.length, badgeHidden: document.getElementById("ach-badge").classList.contains("hidden"),
      selected: document.getElementById("tab-achievements").getAttribute("aria-selected"),
      perkSwitchSynced: document.querySelector('#perk-grid .switch[data-perk="autoSell"] input').checked === window.IdleGame.perkActive(s, "autoSell") };
  });
  console.log("achievements tab: " + JSON.stringify(achView));
  if (!achView.visible || !achView.cultivateHidden || achView.cards !== ACH_TOTAL || !achView.done || achView.unseen || !achView.badgeHidden || achView.selected !== "true" || !achView.perkSwitchSynced)
    errors.push("achievements tab state wrong: " + JSON.stringify(achView));
  await page2.screenshot({ path: path.join(__dirname, "screenshot-achievements.png"), fullPage: true });
  await page2.setViewportSize({ width: 1024, height: 900 });
  await page2.waitForTimeout(300);
  if (await page2.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 1024px (achievements tab)");
  await page2.keyboard.press("Escape");
  await page2.focus("#tab-achievements");
  await page2.keyboard.press("ArrowLeft"); // keyboard tab switching: Achievements -> Alchemy -> Cultivate
  var mid = await page2.evaluate(function () { return !document.getElementById("view-alchemy").classList.contains("hidden") && document.activeElement.id; });
  if (mid !== "tab-alchemy") errors.push("arrow-key tab switch to alchemy failed: " + mid);
  await page2.keyboard.press("ArrowLeft");
  var back = await page2.evaluate(function () { return !document.getElementById("view-cultivate").classList.contains("hidden") && document.activeElement.id; });
  if (back !== "tab-cultivate") errors.push("arrow-key tab switch failed: " + back);
  await page2.evaluate(function () { document.activeElement.blur(); });
  await page2.setViewportSize({ width: 1440, height: 1000 });

  // Enemy portrait checks: image loaded, src only changes when the enemy's art changes.
  async function portraitInfo(pg) {
    return pg.evaluate(function () {
      var img = document.getElementById("enemy-portrait-img"), fig = document.getElementById("enemy-portrait");
      return { src: img.getAttribute("src"), loaded: img.complete && img.naturalWidth > 0, boss: fig.classList.contains("boss"), noArt: fig.classList.contains("no-art"), name: document.getElementById("enemy-name").textContent };
    });
  }
  var pi = await portraitInfo(page2);
  console.log("portrait: " + JSON.stringify(pi));
  if (!pi.loaded || pi.noArt) errors.push("enemy portrait did not load: " + JSON.stringify(pi));
  var srcChanges = await page2.evaluate(function () {
    return new Promise(function (res) {
      var img = document.getElementById("enemy-portrait-img"), n = 0, names = {};
      var mo = new MutationObserver(function () { n++; });
      mo.observe(img, { attributes: true, attributeFilter: ["src"] });
      var iv = setInterval(function () { names[document.getElementById("enemy-name").textContent] = 1; }, 50);
      setTimeout(function () { mo.disconnect(); clearInterval(iv); res({ changes: n, enemies: Object.keys(names).length }); }, 2000);
    });
  });
  console.log("src mutations over 2s: " + srcChanges.changes + " (distinct enemies seen: " + srcChanges.enemies + ")");
  if (srcChanges.changes > srcChanges.enemies) errors.push("portrait src churned: " + JSON.stringify(srcChanges));

  // Boss view at ~1024px wide
  await page2.setViewportSize({ width: 1024, height: 900 });
  await page2.evaluate(function () { var s = window.__idleState(); s.combat.autoPush = false; window.IdleGame.setStage(s, 20); });
  await page2.waitForTimeout(700);
  pi = await portraitInfo(page2);
  console.log("boss portrait @1024: " + JSON.stringify(pi));
  if (!pi.boss || !pi.loaded) errors.push("boss portrait not shown: " + JSON.stringify(pi));
  var overflow = await page2.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
  if (overflow) errors.push("horizontal overflow at 1024px");
  var card = await page2.$("#enemy-card");
  await card.scrollIntoViewIfNeeded();
  await page2.screenshot({ path: path.join(__dirname, "screenshot-boss.png") });

  // Missing image -> graceful ink placeholder (only the 404 it triggers is ignored)
  var errBefore = errors.length;
  await page2.evaluate(function () { document.getElementById("enemy-portrait-img").src = "assets/enemies/does-not-exist.jpg"; });
  await page2.waitForTimeout(300);
  pi = await portraitInfo(page2);
  console.log("missing-image fallback active: " + pi.noArt);
  if (!pi.noArt) errors.push("missing image fallback did not activate");
  errors = errors.slice(0, errBefore).concat(errors.slice(errBefore).filter(function (e) { return !/does-not-exist|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e); }));

  // ---------------------------------------------------------------- Heavenly Tribulation
  // Old-style save (no trib block) already at best stage 1000 -> unlock on load: lightning toast, tab + badge, Chronicle line.
  var tribSave = await page2.evaluate(function () {
    var G = window.IdleGame, s = G.createState();
    s.realm = 6; s.qi = 5e13; s.stones = 1e40; s.combat.maxStage = 1000; s.combat.stage = 1000; s.combat.kills = 12000; s.stats.bosses = 100;
    s.stoneUpgrades = { sword: 400, skin: 300, meridian: 400, intent: 180, fortune: 60 };
    var o = JSON.parse(G.serialize(s)); delete o.trib; o.version = 2;
    return JSON.stringify(o);
  });
  var page3 = await ctx.newPage();
  page3.on("console", function (m) { if (m.type() === "error") errors.push("[trib] " + m.text()); });
  page3.on("pageerror", function (e) { errors.push("[trib] " + String(e)); });
  await page2.close({ runBeforeUnload: false });
  await page3.addInitScript(function (s) { if (!sessionStorage.getItem("seededTrib")) { localStorage.setItem("idleCultivation.save.v1", s); sessionStorage.setItem("seededTrib", "1"); } }, tribSave);
  await page3.setViewportSize({ width: 1440, height: 1000 });
  await page3.goto(url);
  await page3.waitForTimeout(700);
  var unlock = await page3.evaluate(function () {
    var s = window.__idleState();
    return { unlocked: s.trib.unlocked, tabVisible: !document.getElementById("tab-tribulation").classList.contains("hidden"),
      badge: !document.getElementById("trib-badge").classList.contains("hidden"),
      lightningToast: !!document.querySelector("#toasts .toast-lightning"), chronicle: s.log.some(function (l) { return l.type === "trib"; }),
      essenceTag: !document.getElementById("res-essence").classList.contains("hidden"),
      devHidden: document.getElementById("dev-tools").classList.contains("hidden") };
  });
  console.log("tribulation unlock on load: " + JSON.stringify(unlock));
  if (!unlock.unlocked || !unlock.tabVisible || !unlock.badge || !unlock.lightningToast || !unlock.chronicle || !unlock.essenceTag || !unlock.devHidden) errors.push("tribulation unlock UI wrong: " + JSON.stringify(unlock));
  var lt = await page3.$("#toasts .toast-lightning");
  if (lt) await page3.screenshot({ path: path.join(__dirname, "screenshot-tribulation-toast.png"), clip: await (async function () { var b = await lt.boundingBox(); return { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 }; })() });
  await page3.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });

  // Open the tab, invest a little essence through the UI, pick the Metal-shielded Sovereign, attune Fire, fight.
  await page3.click("#tab-tribulation");
  await page3.waitForTimeout(300);
  await page3.evaluate(function () { var s = window.__idleState(); s.trib.essence = 900; s.trib.ladder = 1; s.trib.artifacts.thunderPearl = 1; s.trib.artifact = "thunderPearl"; });
  await page3.waitForTimeout(200);
  async function clickUpgrade(name, times) {
    for (var i = 0; i < times; i++) await page3.evaluate(function (n) {
      var b = Array.prototype.find.call(document.querySelectorAll("#trib-trees .upgrade"), function (x) { return x.querySelector(".u-name").textContent.indexOf(n) >= 0; });
      b.click();
    }, name);
  }
  await clickUpgrade("Fire Attunement", 3); await clickUpgrade("Heaven-Defying Fist", 4); await clickUpgrade("Jade Marrow", 3);
  await clickUpgrade("Thunder-Forged Bones", 2); await clickUpgrade("Water Attunement", 1); await clickUpgrade("Sea of Consciousness", 1);
  await page3.click(".trib-ladder .ladder-seal:nth-child(2)");
  // v9.5: the attunement picker is retired (counter-element skills + Five-Element Cycle); the Fire tree still powers Fire damage
  var pre = await page3.evaluate(function () {
    var s = window.__idleState();
    return { essence: s.trib.essence, fire: s.trib.levels.fire, fist: s.trib.levels.fist, attune: s.trib.attune, selected: s.trib.selected, badgeHidden: document.getElementById("trib-badge").classList.contains("hidden"),
      view: !document.getElementById("view-tribulation").classList.contains("hidden"), seals: document.querySelectorAll(".ladder-seal").length };
  });
  console.log("tribulation tab before fight: " + JSON.stringify(pre));
  if (!pre.view || pre.fire !== 3 || pre.fist !== 4 || pre.selected !== 1 || !pre.badgeHidden || pre.seals !== 8) errors.push("tribulation tab setup wrong: " + JSON.stringify(pre));
  await page3.click("#trib-start");
  await page3.waitForTimeout(4200);
  var mid = await page3.evaluate(function () {
    var s = window.__idleState(), f = s.trib.fight;
    return { live: !!f && !f.done, t: f && +f.t.toFixed(1), mechs: Array.prototype.map.call(document.querySelectorAll("#trib-mechs .mech-tag"), function (m) { return m.textContent; }),
      shieldW: parseFloat(document.getElementById("trib-shield-bar").style.width), shieldVisible: !document.getElementById("trib-shield-wrap").classList.contains("hidden"),
      timerW: parseFloat(document.getElementById("trib-timer-bar").style.width), skills: document.querySelectorAll("#cb-bar-trib button[data-cbq]").length, picker: document.getElementById("trib-attune").offsetParent !== null,
      log: document.querySelectorAll("#trib-log li").length, portrait: (function () { var i = document.getElementById("trib-portrait-img"); return i.complete && i.naturalWidth > 0; })(),
      button: document.getElementById("trib-start").textContent, tip: document.querySelector("#trib-mechs .mech-tag").dataset.tip.length };
  });
  console.log("mid-fight: " + JSON.stringify(mid));
  if (!mid.live || !(mid.t > 3) || mid.mechs.indexOf("Metal Shield — needs Fire") < 0 || !mid.mechs.some(function (m) { return /Enrage 45s/.test(m); }) || !mid.shieldVisible ||
    !(mid.shieldW > 0 && mid.shieldW < 90) || !(mid.timerW < 100) || mid.skills < 2 || mid.picker || mid.log < 2 || !mid.portrait || !/Retreat/.test(mid.button) || !mid.tip)
    errors.push("tribulation fight UI wrong: " + JSON.stringify(mid));
  await page3.screenshot({ path: path.join(__dirname, "screenshot-tribulation.png"), fullPage: true });
  var growth = await page3.$("#trib-growth"), arsenal = await page3.$("#trib-arsenal");
  var gb = await growth.boundingBox(), abx = await arsenal.boundingBox();
  await page3.screenshot({ path: path.join(__dirname, "screenshot-tribulation-trees.png"), fullPage: true,
    clip: { x: gb.x - 8, y: Math.min(gb.y, abx.y) - 8, width: abx.x + abx.width - gb.x + 16, height: Math.max(gb.height, abx.height) + 16 } });
  // 1024px: no horizontal scroll, still mid-fight
  await page3.setViewportSize({ width: 1024, height: 900 });
  await page3.waitForTimeout(400);
  var tribOverflow = await page3.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
  if (tribOverflow) errors.push("horizontal overflow at 1024px (tribulation tab)");
  await page3.screenshot({ path: path.join(__dirname, "screenshot-tribulation-1024.png") });
  // let the fight finish (or time out) and check the result + essence
  var ended = await page3.evaluate(function () {
    return new Promise(function (res) {
      var iv = setInterval(function () { var s = window.__idleState(), f = s.trib.fight; if (f && f.done) { clearInterval(iv); res({ won: f.won, essence: f.essence, total: s.trib.essence, result: !document.getElementById("trib-result").classList.contains("hidden") }); } }, 200);
      setTimeout(function () { clearInterval(iv); res(null); }, 70000);
    });
  });
  console.log("fight ended: " + JSON.stringify(ended));
  if (!ended || !(ended.essence > 0) || !ended.result) errors.push("tribulation fight did not end with essence + result: " + JSON.stringify(ended));
  // artifact slot in the Equipment panel
  await page3.click("#tab-cultivate");
  var artSlot = await page3.evaluate(function () { var a = document.querySelector("#equipped .artifact-slot .item-name"); return a && a.textContent; });
  console.log("equipment artifact slot: " + artSlot);
  if (!artSlot || !/Thunder-Cloud Pearl/.test(artSlot)) errors.push("artifact slot missing in equipment panel");

  // ?dev=1 exposes the debug unlock
  var page4 = await ctx.newPage();
  page4.on("pageerror", function (e) { errors.push("[dev] " + String(e)); });
  await page3.close({ runBeforeUnload: false });
  await page4.addInitScript(function () { if (!sessionStorage.getItem("fresh")) { localStorage.clear(); sessionStorage.setItem("fresh", "1"); } });
  await page4.goto(url + "?dev=1");
  await page4.waitForTimeout(400);
  var dev = await page4.evaluate(function () { return { shown: !document.getElementById("dev-tools").classList.contains("hidden"), tabHidden: document.getElementById("tab-tribulation").classList.contains("hidden") }; });
  await page4.click("#dev-stage");
  await page4.waitForTimeout(200);
  dev.after = await page4.evaluate(function () { return !document.getElementById("tab-tribulation").classList.contains("hidden") && window.__idleState().combat.maxStage; });
  console.log("dev unlock: " + JSON.stringify(dev));
  if (!dev.shown || !dev.tabHidden || dev.after !== 1000) errors.push("dev unlock wrong: " + JSON.stringify(dev));
  await page4.click("#dev-ladder");
  await page4.waitForTimeout(200);
  var m0 = await page4.evaluate(function () { return window.IdleGame.marksAvailable(window.__idleState()); });
  await page4.click("#dev-marks");
  await page4.waitForTimeout(150);
  var devAsc = await page4.evaluate(function (m0) { var s = window.__idleState(); return { ladder: s.trib.ladder, asc: window.IdleGame.ascUnlocked(s), marks: window.IdleGame.marksAvailable(s) - m0, toast: !!document.querySelector("#toasts .toast-lightning") }; }, m0);
  console.log("dev ascension buttons: " + JSON.stringify(devAsc));
  if (devAsc.ladder !== 120 || !devAsc.asc || devAsc.marks !== 100 || !devAsc.toast) errors.push("dev ascension buttons wrong: " + JSON.stringify(devAsc));

  // the reported stage-4031 save (combat HP overflowed to null): must load, show finite numbers and progress
  var page5 = await ctx.newPage();
  page5.on("pageerror", function (e) { errors.push("[4031] " + String(e)); });
  await page4.close({ runBeforeUnload: false });
  var save4031 = Buffer.from(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-4031.txt"), "utf8").trim(), "base64").toString("utf8");
  await page5.addInitScript(function (s) {
    if (!sessionStorage.getItem("s4031")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("s4031", "1"); }
  }, save4031);
  await page5.goto(url);
  await page5.waitForTimeout(4000);
  var late = await page5.evaluate(function () {
    var st = window.__idleState();
    return { stage: st.combat.stage, maxStage: st.combat.maxStage, enemyHp: st.combat.enemyHp, playerHp: st.combat.playerHp,
      enemy: document.getElementById("enemy-stats").textContent, player: document.getElementById("player-stats").textContent, stones: document.getElementById("stones").textContent };
  });
  console.log("stage-4031 save: " + JSON.stringify(late));
  if (!(late.maxStage > 4031) || !isFinite(late.enemyHp) || !isFinite(late.playerHp) || /NaN|∞|Infinity/.test(late.enemy + late.player + late.stones))
    errors.push("stage-4031 save does not progress / shows non-finite numbers: " + JSON.stringify(late));

  // Immortal Ascension stays locked for the real save (ladder 102): visible teaser, no badge
  await page5.click("#tab-tribulation");
  await page5.waitForTimeout(200);
  await page5.click("#sub-asc");
  await page5.waitForTimeout(300);
  var lockedAsc = await page5.evaluate(function () {
    var s = window.__idleState();
    return { ladder: s.trib.ladder, unlocked: window.IdleGame.ascUnlocked(s), teaser: !document.getElementById("asc-locked").classList.contains("hidden") && document.querySelector("#asc-locked .asc-lock-title").textContent,
      prog: document.getElementById("asc-lock-prog").textContent, lockTag: !document.getElementById("asc-lock").classList.contains("hidden"), badge: !document.getElementById("asc-badge").classList.contains("hidden"),
      open: !document.getElementById("asc-open").classList.contains("hidden") };
  });
  console.log("ascension (user save, ladder 102): " + JSON.stringify(lockedAsc));
  if (lockedAsc.unlocked || lockedAsc.teaser !== "Complete Tier XV" || lockedAsc.prog !== "102 / 120" || !lockedAsc.lockTag || lockedAsc.badge || lockedAsc.open) errors.push("ascension should be locked for the user save: " + JSON.stringify(lockedAsc));
  await page5.screenshot({ path: path.join(__dirname, "screenshot-ascension-locked.png") });

  // Alchemy on the real save: realm 6 kept, Dao Seeking checklist, starter pouch, auto-break waits for the pill
  await page5.click("#tab-alchemy");
  await page5.waitForTimeout(400);
  var userAlch = await page5.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame, r = G.getBreakthroughReqs(s);
    return { realm: s.realm, name: G.getRealm(s).name, next: r.max ? null : G.REALMS[s.realm + 1].name, met: r.met, total: r.total, ready: r.ready,
      rows: document.querySelectorAll("#alch-checklist .ck-row").length, miss: document.querySelectorAll("#alch-checklist .ck-row.miss").length,
      moonDew: s.alch.pouch.moonDew || 0, tiles: document.querySelectorAll("#mat-pouch .mat-tile").length, road: document.querySelectorAll("#realm-road .rr-realm").length,
      newRealms: document.querySelectorAll("#realm-road .rr-new").length, autoAlch: G.perkActive(s, "autoAlch"), autoBreak: G.perkActive(s, "autoBreak"),
      head: document.getElementById("alch-bt-head").textContent };
  });
  console.log("alchemy (user save): " + JSON.stringify(userAlch));
  if (userAlch.realm !== 6 || userAlch.next !== "Dao Seeking" || userAlch.ready || !userAlch.miss || userAlch.rows < 8 || userAlch.moonDew !== 20 || userAlch.tiles !== 36 || userAlch.road !== 11 || userAlch.newRealms !== 5 || !userAlch.autoAlch || !userAlch.autoBreak)
    errors.push("user-save alchemy state wrong: " + JSON.stringify(userAlch));
  await page5.setViewportSize({ width: 1440, height: 1000 });
  await page5.waitForTimeout(300);
  var pouchEl = await page5.$(".alch-pouch-panel"), pb = await pouchEl.boundingBox();
  await page5.screenshot({ path: path.join(__dirname, "screenshot-materials.png"), fullPage: true, clip: { x: pb.x - 6, y: pb.y - 6, width: pb.width + 12, height: pb.height + 12 } });
  await page5.setViewportSize({ width: 1024, height: 900 });
  await page5.waitForTimeout(300);
  if (await page5.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 1024px (alchemy, user save)");

  // ---------------------------------------------------------------- Immortal Ascension (seeded ladder-120 save)
  var page6 = await ctx.newPage();
  page6.on("console", function (m) { if (m.type() === "error") errors.push("[asc] " + m.text()); });
  page6.on("pageerror", function (e) { errors.push("[asc] " + String(e)); });
  await page5.close({ runBeforeUnload: false });
  await page6.addInitScript(function (s) {
    if (!sessionStorage.getItem("sAsc")) { var d = JSON.parse(s); d.lastSaved = Date.now(); d.trib.ladder = 120; d.trib.selected = 112; d.trib.essence = 6e10; d.trib.autoRetry = false; localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sAsc", "1"); }
  }, save4031);
  await page6.setViewportSize({ width: 1440, height: 1000 });
  await page6.goto(url);
  await page6.waitForTimeout(800);
  var ascUnlock = await page6.evaluate(function () {
    var s = window.__idleState();
    return { unlocked: window.IdleGame.ascUnlocked(s), toast: Array.prototype.some.call(document.querySelectorAll("#toasts .toast-lightning .toast-name"), function (t) { return /Immortal Ascension/.test(t.textContent); }),
      chronicle: s.log.some(function (l) { return /Immortal Ascension awakens/.test(l.msg); }), tabBadge: !document.getElementById("trib-badge").classList.contains("hidden") };
  });
  console.log("ascension unlock on load (ladder 120): " + JSON.stringify(ascUnlock));
  if (!ascUnlock.unlocked || !ascUnlock.toast || !ascUnlock.chronicle || !ascUnlock.tabBadge) errors.push("ascension unlock UI wrong: " + JSON.stringify(ascUnlock));
  var at = await page6.$("#toasts .toast-lightning");
  if (at) await page6.screenshot({ path: path.join(__dirname, "screenshot-ascension-toast.png"), clip: await (async function () { var b = await at.boundingBox(); return { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 }; })() });
  await page6.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  await page6.click("#tab-tribulation");
  await page6.waitForTimeout(200);
  var subBadge = await page6.evaluate(function () { return !document.getElementById("asc-badge").classList.contains("hidden"); });
  await page6.click("#sub-asc");
  await page6.waitForTimeout(300);
  // Meridian Map: select Lung (row) and open its first acupoint through the UI
  await page6.click("#mer-list .mer-row:nth-child(1)");
  await page6.waitForTimeout(100);
  var marks0 = await page6.evaluate(function () { return window.IdleGame.marksAvailable(window.__idleState()); });
  await page6.click("#mer-buy");
  await page6.waitForTimeout(150);
  await page6.click("#mer-buy"); // second acupoint (selection advances)
  await page6.waitForTimeout(150);
  await page6.click(".mer-node[data-node='lung.k']"); // inspect the keystone (shows the exclusive rival)
  await page6.waitForTimeout(150);
  var mer = await page6.evaluate(function (m0) {
    var s = window.__idleState(), G = window.IdleGame;
    return { subBadgeCleared: document.getElementById("asc-badge").classList.contains("hidden"), lung0: G.nodeOwned(s, "lung.0"), lung1: G.nodeOwned(s, "lung.1"), marksSpent: m0 - G.marksAvailable(s),
      nodes: document.querySelectorAll("#mer-map .mer-node").length, owned: document.querySelectorAll("#mer-map .mer-node.owned").length, rival: document.querySelectorAll("#mer-map .mer-node.rival").length,
      link: !document.getElementById("mer-pair-link").classList.contains("hidden"), detail: document.querySelector("#mer-detail .md-name").textContent, excl: !!document.querySelector("#mer-detail .md-excl") };
  }, marks0);
  mer.subBadge = subBadge;
  console.log("meridian map: " + JSON.stringify(mer));
  if (!mer.subBadge || !mer.subBadgeCleared || !mer.lung0 || !mer.lung1 || mer.marksSpent !== 2 || mer.nodes !== 72 || mer.owned !== 2 || mer.rival !== 1 || !mer.link || !/Echoing Thunder/.test(mer.detail) || !mer.excl)
    errors.push("meridian map UI wrong: " + JSON.stringify(mer));
  async function shotAsc(file) {
    await page6.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
    var el = await page6.$("#asc-view"), b = await el.boundingBox();
    await page6.screenshot({ path: path.join(__dirname, file), fullPage: true, clip: { x: b.x - 6, y: b.y - 6, width: b.width + 12, height: b.height + 12 } });
  }
  await shotAsc("screenshot-ascension-meridians.png");
  // Divine Physique: awaken Sword Bone
  await page6.click(".asc-tab[data-pane='physique']");
  await page6.waitForTimeout(150);
  await page6.click("#phys-grid .phys-sword .ph-pick");
  await page6.waitForTimeout(150);
  var phys = await page6.evaluate(function () { var s = window.__idleState(); return { phys: s.trib.asc.physique, active: document.querySelectorAll(".phys-card.active").length, cards: document.querySelectorAll(".phys-card").length, btn: document.querySelector(".phys-chaos .ph-pick").textContent }; });
  console.log("physique: " + JSON.stringify(phys));
  if (phys.phys !== "sword" || phys.active !== 1 || phys.cards !== 5 || !/Switch/.test(phys.btn)) errors.push("physique UI wrong: " + JSON.stringify(phys));
  await shotAsc("screenshot-ascension-physique.png");
  // Heaven's Decrees: accept Sealed Purity (heat 2)
  await page6.click(".asc-tab[data-pane='decrees']");
  await page6.waitForTimeout(150);
  await page6.click("#decree-grid .decree:nth-child(2)");
  await page6.click("#decree-grid .decree:nth-child(7)");
  await page6.waitForTimeout(150);
  var dec = await page6.evaluate(function () { var s = window.__idleState(); return { active: window.IdleGame.activeDecrees(s), heat: document.getElementById("heat-val").textContent, on: document.querySelectorAll(".decree.on").length, pressed: document.querySelectorAll(".decree[aria-pressed='true']").length }; });
  console.log("decrees: " + JSON.stringify(dec));
  if (dec.active.join() !== "sealed,storm" || dec.heat !== "4" || dec.on !== 2 || dec.pressed !== 2) errors.push("decree UI wrong: " + JSON.stringify(dec));
  await shotAsc("screenshot-ascension-decrees.png");
  // Awakening: awaken the equipped Sword Talisman, socket a (seeded) engraving
  await page6.click(".asc-tab[data-pane='awaken']");
  await page6.waitForTimeout(150);
  await page6.evaluate(function () {
    var s = window.__idleState(), a = s.trib.asc;
    a.engravings.push({ id: a.nextEng++, stat: "atk", value: 0.052, grade: 2, heat: 6, tier: 16 }, { id: a.nextEng++, stat: "palm", value: 0.071, grade: 1, heat: 4, tier: 16 }, { id: a.nextEng++, stat: "critDmg", value: 0.11, grade: 3, heat: 12, tier: 17 });
  });
  await page6.waitForTimeout(150);
  await page6.evaluate(function () {
    var rows = document.querySelectorAll("#awk-list .awk-row");
    Array.prototype.forEach.call(rows, function (r) { if (/Sword Talisman|Talisman/.test(r.querySelector(".awk-name").textContent) && r.querySelector(".awk-btn")) r.querySelector(".awk-btn").click(); });
  });
  await page6.waitForTimeout(200);
  await page6.selectOption("#awk-list .awk-row.awakened .eng-select", { index: 1 });
  await page6.waitForTimeout(200);
  var awk = await page6.evaluate(function () { var s = window.__idleState(), G = window.IdleGame; return { awakened: G.awakenedCount(s), sword: !!s.trib.asc.awakened.swordTalisman, socketed: (s.trib.asc.sockets.swordTalisman || []).filter(function (x) { return x !== null; }).length, rows: document.querySelectorAll(".awk-row").length, eng: document.querySelectorAll(".eng-row").length }; });
  console.log("awakening: " + JSON.stringify(awk));
  if (awk.awakened !== 1 || !awk.sword || awk.socketed !== 1 || awk.rows !== 8 || awk.eng !== 3) errors.push("awakening UI wrong: " + JSON.stringify(awk));
  await shotAsc("screenshot-ascension-awaken.png");
  // 1024px: every Ascension pane without horizontal scroll
  await page6.setViewportSize({ width: 1024, height: 900 });
  for (var pi2 = 0; pi2 < 4; pi2++) {
    var pane = ["meridians", "physique", "decrees", "awaken"][pi2];
    await page6.click(".asc-tab[data-pane='" + pane + "']");
    await page6.waitForTimeout(200);
    var ov = await page6.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
    if (ov) errors.push("horizontal overflow at 1024px (ascension " + pane + ")");
  }
  await page6.click(".asc-tab[data-pane='meridians']");
  await page6.waitForTimeout(200);
  await page6.screenshot({ path: path.join(__dirname, "screenshot-ascension-1024.png"), fullPage: true });
  await page6.setViewportSize({ width: 1440, height: 1000 });
  // Win a Tier XV trial under the decrees from the Arena
  await page6.click("#sub-arena");
  await page6.waitForTimeout(200);
  var heatChip = await page6.evaluate(function () { return !!document.querySelector("#trib-boss-chips .c-heat"); });
  await page6.click("#trib-start");
  var won = await page6.evaluate(function () {
    return new Promise(function (res) {
      var iv = setInterval(function () { var s = window.__idleState(), f = s.trib.fight; if (f && f.done) { clearInterval(iv); res({ won: f.won, n: f.n, t: +f.t.toFixed(1), heat: f.asc && f.asc.heat, phys: f.asc && f.asc.phys, xp: s.trib.asc.physXp.sword || 0, result: document.getElementById("trib-result").textContent,
        log: f.log.map(function (l) { return l.msg; }).filter(function (m) { return /Sword-bone|Echo|Storm bolt|Ten Thousand/.test(m); }).slice(0, 4) }); } }, 200);
      setTimeout(function () { clearInterval(iv); res(null); }, 75000);
    });
  });
  if (won) won.heatChip = heatChip;
  console.log("ascension fight: " + JSON.stringify(won));
  if (!won || !won.won || won.n !== 112 || won.heat !== 4 || won.phys !== "sword" || !(won.xp > 0) || !/heat 4/.test(won.result) || !won.heatChip || !won.log.length) errors.push("ascension fight wrong: " + JSON.stringify(won));
  var ov2 = await page6.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
  if (ov2) errors.push("horizontal overflow (arena after ascension)");

  // ---------------------------------------------------------------- Alchemy flow: fresh realm-0 player refines the Qi Condensation Pill and breaks through
  var page7 = await ctx.newPage();
  page7.on("console", function (m) { if (m.type() === "error") errors.push("[alch] " + m.text()); });
  page7.on("pageerror", function (e) { errors.push("[alch] " + String(e)); });
  await page6.close({ runBeforeUnload: false });
  await page7.setViewportSize({ width: 1440, height: 1000 });
  await page7.addInitScript(function () { if (!sessionStorage.getItem("fresh")) { localStorage.clear(); sessionStorage.setItem("fresh", "1"); } });
  await page7.goto(url + "?dev=1");
  await page7.waitForTimeout(400);
  var fresh = await page7.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame;
    s.qi = 100000; s.alch.pouch.spiritGrass = 5; s.alch.pouch.coldIron = 2; // one Cold Iron short
    G.setStage(s, 12); s.combat.maxStage = 12;
    return { realm: s.realm, can: G.canBreakthrough(s), btDisabled: document.getElementById("breakthrough").disabled };
  });
  await page7.waitForTimeout(400);
  var blocked = await page7.evaluate(function () {
    var row = document.querySelector("#bt-checklist .ck-row.miss.ck-mat, #bt-checklist .ck-row.miss.sub");
    return { can: window.IdleGame.canBreakthrough(window.__idleState()), btDisabled: document.getElementById("breakthrough").disabled,
      rows: document.querySelectorAll("#bt-checklist .ck-row").length, miss: document.querySelectorAll("#bt-checklist .ck-row.miss").length,
      hint: row ? row.querySelector(".ck-hint").textContent : "", summary: document.getElementById("bt-summary").textContent };
  });
  console.log("fresh player, 1 Cold Iron short: " + JSON.stringify(blocked));
  if (fresh.realm !== 0 || blocked.can || !blocked.btDisabled || !blocked.miss || !/Foothill|stage/i.test(blocked.hint)) errors.push("breakthrough should be blocked without materials: " + JSON.stringify(blocked));
  var realmBox = await page7.evaluate(function () { var b = document.getElementById("bt-checklist").closest(".panel, .card, section, div.realm-box") || document.getElementById("bt-checklist").parentElement; var r = b.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; });
  await page7.screenshot({ path: path.join(__dirname, "screenshot-breakthrough-checklist.png"), fullPage: true, clip: { x: Math.max(0, realmBox.x - 8), y: Math.max(0, realmBox.y - 8), width: realmBox.width + 16, height: realmBox.height + 16 } });
  // dev button: +10 of every material
  await page7.click("#dev-mats");
  await page7.waitForTimeout(200);
  var devMats = await page7.evaluate(function () { var p = window.__idleState().alch.pouch; return { grass: p.spiritGrass, chaos: p.chaosStone, n: Object.keys(p).length }; });
  if (devMats.grass !== 15 || devMats.chaos !== 10 || devMats.n !== 36) errors.push("dev +10 materials wrong: " + JSON.stringify(devMats));
  await page7.evaluate(function () { var s = window.__idleState(); Object.keys(s.alch.pouch).forEach(function (k) { s.alch.pouch[k] = 0; }); s.alch.pouch.spiritGrass = 7; s.alch.pouch.coldIron = 5; s.alch.pouch.bloodGinseng = 3; s.alch.stats.seen = {}; });
  // open the furnace and refine the pill from its card
  await page7.click("#tab-alchemy");
  await page7.waitForTimeout(400);
  await page7.click("#pill-list .pill-card .pc-refine");
  await page7.waitForTimeout(1200);
  var refining = await page7.evaluate(function () { var s = window.__idleState(); return { furnace: s.alch.furnace && s.alch.furnace.pill, lit: document.getElementById("furnace").classList.contains("lit"), title: document.getElementById("furnace-title").textContent, grass: s.alch.pouch.spiritGrass, qi: Math.round(s.qi) }; });
  console.log("refining: " + JSON.stringify(refining));
  if (refining.furnace !== "bt1" && !/Qi Condensation/.test(refining.title) || !refining.lit || refining.grass !== 3) errors.push("furnace did not start refining: " + JSON.stringify(refining));
  await page7.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  await page7.screenshot({ path: path.join(__dirname, "screenshot-alchemy.png"), fullPage: true });
  await page7.waitForFunction(function () { return window.IdleGame.pillCount(window.__idleState(), "bt1") > 0 || window.IdleGame.canBreakthrough(window.__idleState()); }, null, { timeout: 15000 }).catch(function () {});
  await page7.waitForTimeout(400);
  var done = await page7.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame;
    return { can: G.canBreakthrough(s), ok: document.querySelectorAll("#alch-checklist .ck-row.ok").length, miss: document.querySelectorAll("#alch-checklist .ck-row.miss").length,
      btn: !document.getElementById("alch-breakthrough").disabled, head: document.getElementById("alch-bt-head").textContent };
  });
  console.log("pill refined: " + JSON.stringify(done));
  if (!done.can || done.miss || !done.btn) errors.push("checklist not satisfied after refining: " + JSON.stringify(done));
  await page7.click("#alch-breakthrough");
  await page7.waitForTimeout(300);
  var after = await page7.evaluate(function () { var s = window.__idleState(); return { realm: s.realm, name: window.IdleGame.getRealm(s).name, modal: document.getElementById("modal-title").textContent, pills: window.IdleGame.pillCount(s, "bt1") }; });
  console.log("after breakthrough: " + JSON.stringify(after));
  if (after.realm !== 1 || after.modal !== "Breakthrough!" || after.pills !== 0) errors.push("breakthrough via alchemy tab failed: " + JSON.stringify(after));
  await page7.click("#modal-ok");
  await page7.setViewportSize({ width: 1024, height: 900 });
  await page7.waitForTimeout(300);
  if (await page7.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 1024px (alchemy tab)");
  await page7.click("#tab-cultivate");
  await page7.waitForTimeout(300);
  if (await page7.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 1024px (cultivate, checklist)");
  await page7.screenshot({ path: path.join(__dirname, "screenshot-alchemy-1024.png"), fullPage: true });

  // ---------------------------------------------------------------- Endless achievements on the real save (v3 → v6 migration)
  var page8 = await ctx.newPage();
  var endlessErr = [];
  page8.on("console", function (m) { if (m.type() === "error") { errors.push("[endless] " + m.text()); endlessErr.push(m.text()); } });
  page8.on("pageerror", function (e) { errors.push("[endless] " + String(e)); endlessErr.push(String(e)); });
  await page7.close({ runBeforeUnload: false });
  await page8.setViewportSize({ width: 1024, height: 900 });
  await page8.addInitScript(function (s) {
    if (!sessionStorage.getItem("sEndless")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sEndless", "1"); }
  }, save4031);
  await page8.goto(url);
  await page8.waitForTimeout(700);
  var endToasts = await page8.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll("#toasts .toast"), function (t) { return { endless: t.classList.contains("toast-endless"), text: t.textContent }; });
  });
  var endlessToasts = endToasts.filter(function (t) { return t.endless; });
  console.log("endless toasts on loading the real save: " + JSON.stringify(endlessToasts) + " (of " + endToasts.length + " toasts)");
  if (endlessToasts.length !== 1 || !/Endless milestones/.test(endlessToasts[0].text) || endToasts.length > 4) errors.push("expected exactly one endless summary toast on load: " + JSON.stringify(endToasts));
  await page8.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  await page8.click("#tab-achievements");
  await page8.waitForTimeout(500);
  var endCards = await page8.evaluate(function () {
    var s = window.__idleState();
    return { version: s.version, ranks: s.endless, cards: Array.prototype.map.call(document.querySelectorAll(".ach-card.ach-endless"), function (c) {
      var r = c.getBoundingClientRect();
      return { name: c.querySelector(".ach-name").textContent, rank: c.querySelector(".ach-rank").textContent, prog: c.querySelector(".ach-prog").textContent,
        next: c.querySelector(".ach-next").textContent, total: c.querySelector(".ach-total").textContent, bar: c.querySelector(".bar-fill").style.width,
        done: c.classList.contains("done"), w: Math.round(r.width), overflow: c.scrollWidth > c.clientWidth + 1 };
    }), firstCat: document.querySelector("#ach-cats h3").textContent, summary: document.getElementById("ach-summary").textContent,
      overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  console.log("endless cards (user save, 1024px): " + JSON.stringify(endCards));
  var wantRanks = ["Rank VI", "Rank XII", "Rank VI", "Unranked", "Unranked", "Unranked", "Unranked", "Unranked"];
  if (endCards.version !== 9 || endCards.cards.length !== 8 || endCards.cards.some(function (c, i) { return c.rank !== wantRanks[i] || (i < 3) !== c.done || (i < 3 && !/^Total: \+/.test(c.total)) || !/^Next: /.test(c.next) || c.overflow || /NaN|Infinity/.test(c.prog + c.next + c.total); }) ||
    !/Endless/.test(endCards.firstCat) || !/Unlocked54\/139/.test(endCards.summary.replace(/\s+/g, "")))
    errors.push("endless cards wrong: " + JSON.stringify(endCards)); // 43 earned + 5 feats back-filled on load + 3 endless + v9.3 "Down the Mountain" (the save is past Core Formation)
  if (endCards.overflowX) errors.push("horizontal overflow at 1024px (achievements tab, endless cards)");
  if (endlessErr.length) errors.push("console errors on the endless page");
  var endH = await page8.$(".ach-endless-h"), endGrid = await page8.evaluateHandle(function () { return document.querySelector(".ach-endless").parentElement; });
  var hb = await endH.boundingBox(), gb = await endGrid.asElement().boundingBox(), sumBox = await (await page8.$("#ach-summary")).boundingBox();
  var top = Math.max(0, sumBox.y - 70);
  await page8.screenshot({ path: path.join(__dirname, "screenshot-endless-achievements.png"), fullPage: true,
    clip: { x: Math.max(0, gb.x - 24), y: top, width: Math.min(1024, gb.width + 48), height: gb.y + gb.height + 24 - top } });

  // ---- Nine Heavens on the user's real stage-10258 save (v6 → v7, realm 8, ladder 260, enemyHp −6.1e303)
  var save10258 = Buffer.from(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-10258.txt"), "utf8").trim(), "base64").toString("utf8");
  var ctx9 = await browser.newContext({ viewport: { width: 1024, height: 900 } });
  var page9 = await ctx9.newPage(), nhErr = [];
  page9.on("console", function (m) { if (m.type() === "error") { nhErr.push(m.text()); errors.push("[nh] " + m.text()); } });
  page9.on("pageerror", function (e) { nhErr.push(String(e)); errors.push("[nh] " + String(e)); });
  await page9.addInitScript(function (s) {
    if (!sessionStorage.getItem("sNh")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sNh", "1"); }
  }, save10258);
  await page9.goto(url + "?dev=1");
  await page9.waitForTimeout(900);
  var nhLoad = await page9.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame, toasts = Array.prototype.map.call(document.querySelectorAll("#toasts .toast"), function (t) { return t.textContent; });
    var q = function (id) { return document.getElementById(id); };
    return { version: s.version, unlocked: s.nh.unlocked, dp: Math.round(s.nh.dp * 10) / 10, headerDp: q("dp-val").textContent, dpShown: !q("res-dp").classList.contains("hidden"),
      subVisible: !q("sub-nh").classList.contains("hidden"), badge: !q("trib-badge").classList.contains("hidden"),
      nhToast: toasts.filter(function (t) { return /Nine Heavens open/.test(t); }).length, endlessToast: toasts.filter(function (t) { return /Endless milestones/.test(t); }).join(),
      chronicle: s.log.some(function (l) { return /Nine Heavens open/.test(l.msg); }), ranks: s.endless, enemyHp: s.combat.enemyHp, stage: s.combat.maxStage,
      next: q("alch-bt-head") && q("alch-bt-head").textContent, checklist: G.getBreakthroughReqs(s).items.map(function (i) { return i.id + (i.ok ? "+" : "-"); }).join(" "),
      achSummary: G.getAchievementBonuses(s).unlocked + "/" + G.getAchievementBonuses(s).total };
  });
  console.log("real 10258 save on load: " + JSON.stringify(nhLoad));
  if (nhLoad.version !== 9 || !nhLoad.unlocked || !(nhLoad.dp > 52 && nhLoad.dp < 54) || !/^5[23]/.test(nhLoad.headerDp) || !nhLoad.dpShown || !nhLoad.subVisible || !nhLoad.badge || nhLoad.nhToast !== 1 ||
    !/Rank XII/.test(nhLoad.endlessToast) || !/Rank X\b/.test(nhLoad.endlessToast) || !nhLoad.chronicle || nhLoad.ranks.eStage !== 8 || nhLoad.ranks.eTrials !== 12 || nhLoad.ranks.eTiers !== 10 || !isFinite(nhLoad.enemyHp) ||
    nhLoad.checklist !== "qi- bt9- moonDew+ voidStone+ thunderEssence+ demonCrystal+ daoFragment+ chaosStone+ stage+ ladder+" || nhLoad.achSummary !== "74/139") // 66 kept + 4 Tribulation automation perks recognised at load + 3 endless + v9.3 "Down the Mountain"
    errors.push("real-save Nine Heavens load wrong: " + JSON.stringify(nhLoad));
  // v9: Path of Cultivation chip + panel on the real save, no NaN
  var pathUi = await page9.evaluate(function () {
    var chip = document.getElementById("res-path"), pp = document.getElementById("path-panel");
    return { chip: chip ? chip.textContent.replace(/\s+/g, " ").trim() : null, panel: !!pp, rows: pp ? pp.querySelectorAll("tr").length : 0, go: pp ? pp.querySelectorAll("button").length : 0,
      nan: pp ? /NaN|Infinity|undefined/.test(pp.textContent + (chip ? chip.textContent : "")) : true };
  });
  console.log("v9 path chip + panel: " + JSON.stringify(pathUi));
  // Martial Trials jump buttons (Best / Most efficient) on the real save
  var jumps = await page9.evaluate(function () {
    var q = function (id) { return document.getElementById(id); }, s = window.__idleState(), G = window.IdleGame;
    return { best: q("stage-best-sub") ? q("stage-best-sub").textContent : null, eff: q("stage-eff-sub") ? q("stage-eff-sub").textContent : null, max: s.combat.maxStage,
      pick: G.findEfficientStage(s).stage, nan: /NaN|Infinity|undefined/.test((q("stage-jumps") || {}).textContent + (q("stage-eff") || {}).title) };
  });
  console.log("Martial Trials jumps: " + JSON.stringify(jumps));
  if (!jumps.best || jumps.best.indexOf(jumps.max.toLocaleString("en-US")) < 0 || !jumps.eff || jumps.eff.indexOf(jumps.pick.toLocaleString("en-US")) < 0 || jumps.nan) errors.push("Martial Trials jump buttons wrong: " + JSON.stringify(jumps));
  if (!pathUi.chip || !/Dao Ancestor/.test(pathUi.chip) || !pathUi.panel || pathUi.rows < 3 || pathUi.nan) errors.push("v9 Path of Cultivation UI wrong: " + JSON.stringify(pathUi));
  await page9.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  await page9.click("#tab-tribulation");
  await page9.waitForTimeout(300);
  var subBadge = await page9.evaluate(function () { return !document.getElementById("nh-badge").classList.contains("hidden"); });
  if (!subBadge) errors.push("Nine Heavens sub-tab badge not shown before first visit");
  await page9.click("#sub-nh");
  await page9.waitForTimeout(12000);
  var asc = await page9.evaluate(function () {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); }, img = q("nh-portrait-img");
    return { view: !q("nh-view").classList.contains("hidden"), locked: !q("nh-locked").classList.contains("hidden"), badgeCleared: q("nh-badge").classList.contains("hidden"),
      floors: document.querySelectorAll("#nh-tower li").length, best: s.nh.best, fight: !!(s.nh.fight), portrait: img.complete && img.naturalWidth > 0, foe: q("nh-foe-name").textContent,
      press: q("nh-press-text").textContent, log: document.querySelectorAll("#nh-log li").length, summary: q("nh-summary").textContent.replace(/\s+/g, " "),
      overflowX: document.documentElement.scrollWidth > window.innerWidth, nan: /NaN|Infinity|undefined/.test(q("nh-view").textContent) };
  });
  console.log("Nine Heavens ascent (1024px): " + JSON.stringify(asc));
  if (!asc.view || asc.locked || !asc.badgeCleared || asc.floors !== 10 || !(asc.best >= 3) || !asc.fight || !asc.portrait || !asc.foe || !asc.log || asc.nan) errors.push("Nine Heavens ascent pane wrong: " + JSON.stringify(asc));
  if (asc.overflowX) errors.push("horizontal overflow at 1024px (Nine Heavens ascent)");
  // the first Heaven falls live within ~a minute on this save
  var h1 = await page9.waitForFunction(function () { return window.__idleState().nh.best >= 10; }, null, { timeout: 90000 }).then(function () { return true; }, function () { return false; });
  var h1Info = await page9.evaluate(function () { var s = window.__idleState(); return { best: s.nh.best, merit: Math.round(s.nh.merit), toast: Array.prototype.some.call(document.querySelectorAll("#toasts .toast"), function (t) { return /Heaven I conquered/.test(t.textContent); }), raidLock: document.getElementById("raid-lock").classList.contains("hidden") }; });
  console.log("Heaven I live: " + JSON.stringify(h1Info));
  if (!h1 || !h1Info.toast || !h1Info.raidLock) errors.push("Heaven I not conquered live within 90s / no toast: " + JSON.stringify(h1Info));
  await page9.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  await page9.setViewportSize({ width: 1280, height: 2400 });
  await page9.evaluate(function () { window.scrollTo(0, 0); });
  await page9.waitForTimeout(3000);
  var nhBox = await (await page9.$("#view-tribulation")).boundingBox();
  await page9.screenshot({ path: path.join(__dirname, "screenshot-nine-heavens.png"), clip: { x: nhBox.x, y: Math.max(0, nhBox.y - 8), width: nhBox.width, height: Math.min(1100, nhBox.height + 16) } });
  // Dao Domains: buy Sword nodes with Merit earned
  await page9.click(".nh-tab[data-pane='domains']");
  await page9.waitForTimeout(300);
  var domBefore = await page9.evaluate(function () { return { cards: document.querySelectorAll("#dom-grid .dom-card").length, merit: window.__idleState().nh.merit }; });
  for (var bi = 0; bi < 3; bi++) { var bb = await page9.$("#dom-grid button[data-act='buy'][data-dom='sword']:not([disabled])"); if (bb) { await bb.click(); await page9.waitForTimeout(150); } }
  var dom = await page9.evaluate(function () {
    var s = window.__idleState();
    return { cards: document.querySelectorAll("#dom-grid .dom-card").length, sword: s.nh.nodes.sword | 0, path: s.nh.path, active: !!document.querySelector("#dom-grid .dom-card.active"),
      owned: document.querySelectorAll("#dom-grid li.own").length, overflowX: document.documentElement.scrollWidth > window.innerWidth, nan: /NaN|Infinity|undefined/.test(document.getElementById("nh-pane-domains").textContent) };
  });
  console.log("Dao Domains: " + JSON.stringify(dom));
  if (dom.cards !== 5 || !(dom.sword >= 1) || dom.path !== "sword" || !dom.active || dom.nan) errors.push("Dao Domains pane wrong: " + JSON.stringify({ before: domBefore, after: dom }));
  if (dom.overflowX) errors.push("horizontal overflow (Dao Domains)");
  var dBox = await (await page9.$("#view-tribulation")).boundingBox();
  await page9.screenshot({ path: path.join(__dirname, "screenshot-domains.png"), clip: { x: dBox.x, y: Math.max(0, dBox.y - 8), width: dBox.width, height: Math.min(1150, dBox.height + 16) } });
  // Court Raids v2: every boss open — pick Leigong in the roster, enter L1, cast Sword Qi Slash from the hotbar
  await page9.click(".nh-tab[data-pane='raids']");
  await page9.waitForTimeout(300);
  var raidOpenAll = await page9.evaluate(function () { return document.querySelectorAll("#r2-roster .r2-rb").length === 6 && !document.querySelector("#r2-roster .r2-rb:disabled"); });
  await page9.click("#r2-roster .r2-rb[data-r2boss='leigong']");
  await page9.waitForTimeout(300);
  await page9.click("#raid-start");
  await page9.waitForTimeout(4000);
  await page9.evaluate(function () { var b = document.querySelector("#raid-skills button[data-skill='slash']"); if (b && !b.disabled) b.click(); });
  await page9.waitForTimeout(4000);
  var raid = await page9.evaluate(function () {
    var s = window.__idleState(), f = s.nh.raid, q = function (id) { return document.getElementById(id); }, img = q("raid-portrait-img");
    return { live: !!(f && (!f.done || f.won)), boss: f && f.raidId, t: f && Math.round(f.t), phases: document.querySelectorAll("#r2-phases .r2-ph").length, skills: document.querySelectorAll("#raid-skills button[data-skill]").length,
      roster: document.querySelectorAll("#r2-roster .r2-rb").length, party: document.querySelectorAll("#r2-party .r2-pf").length, rules: document.querySelectorAll("#r2-scroll .r2-rule").length,
      casts: f ? f.casts : 0, portrait: img.complete && img.naturalWidth > 0, name: q("raid-name").textContent,
      log: document.querySelectorAll("#raid-log li").length, overflowX: document.documentElement.scrollWidth > window.innerWidth, nan: /NaN|Infinity|undefined/.test(q("nh-pane-raids").textContent) };
  });
  console.log("Court Raid: " + JSON.stringify(raid));
  if (!raid.live || raid.boss !== "leigong" || raid.phases !== 3 || raid.skills < 4 || raid.roster !== 6 || !raidOpenAll || raid.party < 1 || raid.rules < 3 || !raid.portrait || !raid.log || raid.nan) errors.push("Court Raid pane wrong: " + JSON.stringify(raid));
  if (raid.overflowX) errors.push("horizontal overflow (Court Raids)");
  var rBox = await (await page9.$("#view-tribulation")).boundingBox();
  await page9.screenshot({ path: path.join(__dirname, "screenshot-raid.png"), clip: { x: rBox.x, y: Math.max(0, rBox.y - 8), width: rBox.width, height: Math.min(1150, rBox.height + 16) } });
  await page9.setViewportSize({ width: 1024, height: 900 });
  await page9.waitForTimeout(400);
  if (await page9.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 1024px (Court Raids)");
  // arrow keys cycle the three Tribulation sub-tabs
  var sub = await page9.evaluate(function () { var b = document.getElementById("sub-nh"); b.focus(); b.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); return document.activeElement && document.activeElement.id; });
  if (!/^sub-/.test(sub || "") || sub === "sub-nh") errors.push("arrow keys across the Tribulation sub-tabs: " + sub);
  if (nhErr.length) errors.push("console errors on the Nine Heavens page");

  // ---- Docked tabs: the tab bar retreats into the sticky header when scrolled out of view (real 10258 save)
  var ctx10 = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  var page10 = await ctx10.newPage(), dockErr = [];
  page10.on("console", function (m) { if (m.type() === "error") { dockErr.push(m.text()); errors.push("[dock] " + m.text()); } });
  page10.on("pageerror", function (e) { dockErr.push(String(e)); errors.push("[dock] " + String(e)); });
  await page10.addInitScript(function (s) {
    if (!sessionStorage.getItem("sDock")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sDock", "1"); }
  }, save10258);
  await page10.goto(url);
  await page10.waitForTimeout(800);
  await page10.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  function dockState() {
    var d = document.getElementById("tab-dock"), cs = getComputedStyle(d), hdr = document.querySelector("header.top").getBoundingClientRect(), s = window.__idleState();
    var main = Array.prototype.filter.call(document.querySelectorAll("#dock-main .dock-tab"), function (b) { return b.offsetParent !== null; });
    var act = document.querySelector("#dock-main .dock-tab.active"), subAct = document.querySelector("#dock-sub .dock-tab.active");
    var ids = {}, dup = false; Array.prototype.forEach.call(document.querySelectorAll("[id]"), function (el) { if (ids[el.id]) dup = true; ids[el.id] = 1; });
    var tabsBar = document.querySelector("nav.tabs").getBoundingClientRect(), dr = d.getBoundingClientRect();
    var achB = document.getElementById("ach-badge"), dAchB = document.querySelector("#dock-tab-achievements .tab-badge");
    return { on: d.classList.contains("on"), inert: d.inert, vis: cs.visibility, opacity: +cs.opacity, top: Math.round(dr.top), hdrBottom: Math.round(hdr.bottom), h: Math.round(dr.height),
      tabs: main.length, active: act && act.dataset.for, current: document.querySelector("nav.tabs .tab.active").id, sub: !document.getElementById("dock-sub").classList.contains("hidden"), subActive: subAct && subAct.dataset.for,
      badgeMirror: !!dAchB && achB.classList.contains("hidden") === dAchB.classList.contains("hidden") && achB.textContent === dAchB.textContent, dupIds: dup,
      tabsBarBottom: Math.round(tabsBar.bottom), scrollY: Math.round(window.scrollY), overflowX: document.documentElement.scrollWidth > window.innerWidth, dockScroll: d.scrollWidth > d.clientWidth + 1 };
  }
  var dk0 = await page10.evaluate(dockState);
  console.log("dock at top: " + JSON.stringify(dk0));
  if (dk0.on || !dk0.inert || dk0.vis !== "hidden" || dk0.dupIds) errors.push("docked tabs should be hidden at the top: " + JSON.stringify(dk0));
  await page10.evaluate(function () { window.scrollTo(0, 900); });
  await page10.waitForTimeout(500);
  var dk1 = await page10.evaluate(dockState);
  console.log("dock scrolled down: " + JSON.stringify(dk1));
  if (!dk1.on || dk1.inert || dk1.vis !== "visible" || dk1.opacity < 0.99 || dk1.tabs !== 5 || dk1.active !== dk1.current || dk1.active !== "tab-cultivate" || !dk1.badgeMirror || dk1.dupIds ||
    Math.abs(dk1.top - dk1.hdrBottom) > 1 || dk1.h > 50 || dk1.tabsBarBottom > dk1.hdrBottom + dk1.h || dk1.sub || dk1.overflowX)
    errors.push("docked tabs not shown correctly when scrolled: " + JSON.stringify(dk1));
  // click a docked tab: switches tab, keeps the dock, and scrolls to the start of the new view
  await page10.click("#dock-tab-alchemy");
  await page10.waitForTimeout(400);
  var dk2 = await page10.evaluate(function (fn) {
    var st = (new Function("return " + fn))()();
    var v = document.getElementById("view-alchemy").getBoundingClientRect();
    st.viewShown = !document.getElementById("view-alchemy").classList.contains("hidden"); st.viewTop = Math.round(v.top);
    return st;
  }, dockState.toString());
  console.log("dock after clicking Alchemy: " + JSON.stringify(dk2));
  if (dk2.current !== "tab-alchemy" || dk2.active !== "tab-alchemy" || !dk2.viewShown || !dk2.on || Math.abs(dk2.viewTop - (dk2.hdrBottom + dk2.h)) > 6)
    errors.push("clicking a docked tab did not switch / scroll: " + JSON.stringify(dk2));
  // keyboard: arrows move along the docked row like the real one
  await page10.focus("#dock-tab-alchemy");
  await page10.keyboard.press("ArrowRight");
  await page10.waitForTimeout(200);
  var kb = await page10.evaluate(function () { return { current: document.querySelector("nav.tabs .tab.active").id, focus: document.activeElement && document.activeElement.id }; });
  if (kb.current !== "tab-achievements" || kb.focus !== "dock-tab-achievements") errors.push("docked tab arrow keys: " + JSON.stringify(kb));
  // Tribulation from the dock: its sub-tabs join the dock once their bar is out of view
  await page10.click("#dock-tab-tribulation");
  await page10.waitForTimeout(300);
  await page10.evaluate(function () { window.scrollBy(0, 500); });
  await page10.waitForTimeout(500);
  await page10.click("#dock-sub-nh");
  await page10.waitForTimeout(500);
  await page10.evaluate(function () { window.scrollBy(0, 400); document.getElementById("toasts").innerHTML = ""; });
  await page10.waitForTimeout(500);
  var dk3 = await page10.evaluate(dockState);
  console.log("dock on Tribulation → Nine Heavens: " + JSON.stringify(dk3));
  if (!dk3.on || dk3.current !== "tab-tribulation" || !dk3.sub || dk3.subActive !== "sub-nh" || dk3.overflowX) errors.push("docked Tribulation sub-tabs wrong: " + JSON.stringify(dk3));
  await page10.screenshot({ path: path.join(__dirname, "screenshot-docked-tabs.png"), clip: { x: 0, y: 0, width: 1024, height: 520 } });
  // back to the top: the dock retreats
  await page10.evaluate(function () { window.scrollTo(0, 0); });
  await page10.waitForTimeout(500);
  var dk4 = await page10.evaluate(dockState);
  if (dk4.on || !dk4.inert || dk4.vis !== "hidden") errors.push("docked tabs did not retreat at the top: " + JSON.stringify(dk4));
  // phone-ish width: the docked row scrolls sideways inside itself, never the page
  await page10.setViewportSize({ width: 420, height: 800 });
  await page10.waitForTimeout(300);
  await page10.evaluate(function () { window.scrollTo(0, 1400); });
  await page10.waitForTimeout(500);
  var dk5 = await page10.evaluate(dockState);
  console.log("dock at 420px: " + JSON.stringify(dk5));
  if (!dk5.on || dk5.overflowX || !dk5.dockScroll || dk5.h > 50) errors.push("docked tabs at 420px wrong: " + JSON.stringify(dk5));
  await page10.evaluate(function () { window.scrollTo(0, 0); });
  await page10.waitForTimeout(400);
  if (await page10.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; })) errors.push("horizontal overflow at 420px (top)");
  if (dockErr.length) errors.push("console errors on the docked-tabs page");
  // ---- Secret Realms 秘境 (v8): unlock on the real 10258 save, enter, choose nodes, fight, event, boss, claim; layout at 1920 / 1024 / 420
  var ctxS = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  var pageS = await ctxS.newPage(), srErr = [];
  pageS.on("console", function (m) { if (m.type() === "error") { srErr.push(m.text()); errors.push("[sr] " + m.text()); } });
  pageS.on("pageerror", function (e) { srErr.push(String(e)); errors.push("[sr] " + String(e)); });
  await pageS.addInitScript(function (s) {
    if (!sessionStorage.getItem("sSr")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sSr", "1"); }
  }, save10258);
  await pageS.goto(url);
  await pageS.waitForTimeout(900);
  var srLoad = await pageS.evaluate(function () {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); };
    return { unlocked: s.sr.unlocked, keys: s.sr.keys, toast: Array.prototype.some.call(document.querySelectorAll("#toasts .toast-sr .toast-name"), function (t) { return /Secret Realms unlocked/.test(t.textContent); }),
      chronicle: s.log.some(function (l) { return /Secret Realms open/.test(l.msg); }), tabBadge: !q("cult-badge").classList.contains("hidden"), subBadge: !q("sr-badge").classList.contains("hidden"),
      lock: !q("sr-lock").classList.contains("hidden"), panes: document.querySelectorAll("#view-cultivate .cult-pane:not(.hidden)").length, srHidden: q("sr-view").classList.contains("hidden") };
  });
  console.log("secret realms on loading the real save: " + JSON.stringify(srLoad));
  if (!srLoad.unlocked || srLoad.keys !== 3 || !srLoad.toast || !srLoad.chronicle || !srLoad.tabBadge || !srLoad.subBadge || srLoad.lock || srLoad.panes !== 3 || !srLoad.srHidden)
    errors.push("Secret Realms unlock on load wrong: " + JSON.stringify(srLoad));
  // the dock mirrors the Cultivate sub-tabs once their bar scrolls away
  await pageS.evaluate(function () { document.getElementById("toasts").innerHTML = ""; window.scrollTo(0, 900); });
  await pageS.waitForTimeout(500);
  var srDock = await pageS.evaluate(function () { var r = document.getElementById("dock-csub"); return { shown: !r.classList.contains("hidden"), n: r.querySelectorAll(".dock-tab").length, trib: !document.getElementById("dock-sub").classList.contains("hidden") }; });
  if (!srDock.shown || srDock.n !== 2 || srDock.trib) errors.push("docked Cultivate sub-tabs wrong: " + JSON.stringify(srDock));
  await pageS.click("#dock-csub-sr");
  await pageS.waitForTimeout(500);
  var srSel = await pageS.evaluate(function () {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); };
    return { shown: !q("sr-view").classList.contains("hidden"), panes: document.querySelectorAll("#view-cultivate .cult-pane:not(.hidden)").length, unseen: s.sr.unseen, tabBadge: !q("cult-badge").classList.contains("hidden"),
      cards: document.querySelectorAll(".sr-card").length, enter: document.querySelectorAll(".sr-enter:not([disabled])").length, keys: q("sr-summary").textContent.indexOf("3 / 5") >= 0,
      pav: document.querySelectorAll(".sr-pav").length, sets: document.querySelectorAll(".sr-set").length, h2: document.querySelectorAll("#sr-view > h2").length, overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  console.log("secret realms select view: " + JSON.stringify(srSel));
  if (!srSel.shown || srSel.panes !== 0 || srSel.unseen || srSel.tabBadge || srSel.cards !== 5 || srSel.enter !== 5 || !srSel.keys || srSel.pav !== 13 || srSel.sets !== 5 || srSel.overflowX)
    errors.push("Secret Realms select view wrong: " + JSON.stringify(srSel));
  // tier selector
  var t0 = await pageS.evaluate(function () { return window.IdleGame.srSelTier(window.__idleState(), window.IdleGame.findSrRealm("misty")); });
  await pageS.click(".sr-card[data-realm='misty'] [data-tier='-10']"); await pageS.waitForTimeout(200);
  var t1 = await pageS.evaluate(function () { return window.IdleGame.srSelTier(window.__idleState(), window.IdleGame.findSrRealm("misty")); });
  await pageS.click(".sr-card[data-realm='misty'] [data-tier='max']"); await pageS.waitForTimeout(200);
  var t2 = await pageS.evaluate(function () { return window.IdleGame.srSelTier(window.__idleState(), window.IdleGame.findSrRealm("misty")); });
  // (live play can raise the recommended tier while the page runs — a boss drop auto-equipped — so "max" is checked against
  // the live maximum; the run itself is pinned to Tier 475, the 10258 save's recommended tier at load, for a deterministic map)
  var tMax = await pageS.evaluate(function () { var G = window.IdleGame, s = window.__idleState(); return G.srTierMax(s, G.findSrRealm("misty")); });
  if (t1 !== t0 - 10 || t2 < t0 || t2 > tMax || tMax - t2 > 5) errors.push("tier selector: " + [t0, t1, t2, tMax].join(" → "));
  await pageS.evaluate(function () { window.IdleGame.selectSrTier(window.__idleState(), "misty", 475); window.__idleRender && window.__idleRender(); });
  // enter → map (v9: the default is the recommended tier, a real fight; the walk below keeps HP topped up)
  await pageS.click(".sr-card[data-realm='misty'] .sr-enter");
  await pageS.waitForTimeout(400);
  var srMap = await pageS.evaluate(function () {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); };
    return { run: !!s.sr.run, keys: s.sr.keys, runShown: !q("sr-run").classList.contains("hidden"), selHidden: q("sr-select").classList.contains("hidden"), nodes: document.querySelectorAll("#sr-map .sr-node").length,
      avail: document.querySelectorAll("#sr-map .sr-node.avail").length, lines: document.querySelectorAll("#sr-map line").length, opts: document.querySelectorAll("#sr-room .sr-opt").length };
  });
  console.log("secret realm run started: " + JSON.stringify(srMap));
  if (!srMap.run || srMap.keys !== 2 || !srMap.runShown || !srMap.selHidden || srMap.nodes < 20 || srMap.avail !== 3 || srMap.lines < 20 || srMap.opts !== 3) errors.push("Secret Realm map wrong: " + JSON.stringify(srMap));
  await pageS.click("#sr-map .sr-node.avail");
  await pageS.waitForTimeout(400);
  var srFight = await pageS.evaluate(function () {
    var s = window.__idleState(), f = s.sr.run.fight, q = function (id) { return document.getElementById(id); };
    return { fight: !!(f && !f.done), shown: !q("sr-fight").classList.contains("hidden"), roomHidden: q("sr-room").classList.contains("hidden"), skills: document.querySelectorAll("#cb-bar-sr button[data-cbq]").length,
      name: q("sr-foe-name").textContent, img: q("sr-portrait-img").getAttribute("src"), tint: q("sr-portrait").classList.contains("sr-t-misty"), row: s.sr.run.row };
  });
  if (!srFight.fight || !srFight.shown || !srFight.roomHidden || srFight.skills < 3 || !srFight.img || !srFight.tint || srFight.row !== 0) errors.push("Secret Realm fight view wrong: " + JSON.stringify(srFight));
  // v9.5: the Secret Realm hotbar is the Unified Combat bar — Battle Scroll toggle + a manual cast (pointerdown queues it on the kernel)
  await pageS.click("#cb-bar-sr [data-cbauto='sr']"); await pageS.waitForTimeout(150);
  await pageS.evaluate(function () { var s = window.__idleState(), f = s.sr.run.fight; if (f) { f.cd.guard = 0; if (f.cbk) f.cbk.hq = 100; s.sr.run.hp = window.IdleGame.srMaxHp(s.sr.run); } window.__idleRender && window.__idleRender(); });
  await pageS.waitForTimeout(120);
  var srCast = await pageS.evaluate(function () {
    var s = window.__idleState(), f = s.sr.run.fight, v = window.IdleGame.cbView(s, "sr"), k = v && v.skills.filter(function (x) { return x.ready && !x.ult; })[0];
    var b = k && document.querySelector("#cb-bar-sr button[data-cbq='" + k.id + "']");
    if (b) b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    // damaging skills wait for the next strike beat (1 s), so poll up to 1.6 s
    return new Promise(function (res) { var t0 = Date.now(); (function poll() { var f2 = s.sr.run && s.sr.run.fight, o = { auto: s.cb.auto.sr, id: k && k.id, btn: !!b, manual: f2 && f2.cbk ? f2.cbk.manual | 0 : -1, casts: f2 && f2.cbk && k ? f2.cbk.casts[k.id] | 0 : -1, done: !f2 || f2.done };
      if (o.manual >= 1 || o.casts >= 1 || o.done || Date.now() - t0 > 1600) res(o); else setTimeout(poll, 100); })(); });
  });
  if (srCast.auto !== false || (!srCast.btn && !srCast.done) || !(srCast.manual >= 1 || srCast.casts >= 1 || srCast.done)) errors.push("Secret Realm manual cast / Scroll toggle wrong: " + JSON.stringify(srCast));
  await pageS.evaluate(function () { window.IdleGame.cbSetAuto(window.__idleState(), "sr", true); });
  // HP persists: finish the fight, then walk (via the game API) to the first event and resolve it by clicking
  var srWalk = await pageS.evaluate(function () {
    var G = window.IdleGame, s = window.__idleState(), r = s.sr.run, k = 0;
    if (!r) return { noRun: true, last: s.sr.last, log: (s.log || []).slice(0, 3).map(function (l) { return l.msg; }) };
    r.hp = G.srMaxHp(r);
    while (r.fight && !r.fight.done && k++ < 5000) G.srFightStep(s, 0.1);
    var hp = r.hp;
    for (k = 0; k < 300 && s.sr.run; k++) {
      r = s.sr.run;
      if (r.room && r.room.t === "event") break;
      if (r.fight && !r.fight.done) { r.hp = G.srMaxHp(r); for (var j = 0; j < 3000 && r.fight && !r.fight.done; j++) G.srFightStep(s, 0.1); continue; }
      G.srAutoPick(s);
    }
    r = s.sr.run;
    return { hpAfterFirst: hp, max: (s.sr.run || r) ? G.srMaxHp(s.sr.run || r) : 0, last: s.sr.last && s.sr.last.outcome, event: !!(r && r.room && r.room.t === "event"), row: r ? r.row : -1 };
  });
  await pageS.waitForTimeout(300);
  if (srWalk.event) {
    var evBefore = await pageS.evaluate(function () { return { log: window.__idleState().sr.run.log.length, opts: document.querySelectorAll("#sr-room .sr-opt").length, title: document.querySelector("#sr-room .sr-room-title").textContent }; });
    await pageS.click("#sr-room .sr-opt:not([disabled])");
    await pageS.waitForTimeout(300);
    var evAfter = await pageS.evaluate(function () { var r = window.__idleState().sr.run; return { room: r && r.room ? r.room.t : null, log: r ? r.log.length : -1 }; });
    console.log("secret realm event: " + JSON.stringify(evBefore) + " → " + JSON.stringify(evAfter));
    if (evBefore.opts !== 3 || (evAfter.room === "event") || !(evAfter.log > evBefore.log || evAfter.room)) errors.push("Secret Realm event choice did not resolve: " + JSON.stringify([evBefore, evAfter]));
  } else errors.push("no encounter reached on the walk: " + JSON.stringify(srWalk));
  // walk on to the Realm Lord; the boss card shows phases
  var srBoss = await pageS.evaluate(function () {
    var G = window.IdleGame, s = window.__idleState(), r, k;
    for (k = 0; k < 400 && s.sr.run; k++) {
      r = s.sr.run;
      if (r.fight && !r.fight.done && r.fight.kind === "boss") break;
      if (r.fight && !r.fight.done) { r.hp = G.srMaxHp(r); for (var j = 0; j < 3000 && r.fight && !r.fight.done; j++) G.srFightStep(s, 0.1); continue; }
      r.hp = G.srMaxHp(r); // v9: tiers are real fights — keep HP full on the scripted walk
      G.srAutoPick(s);
    }
    r = s.sr.run;
    return { boss: !!(r && r.fight && r.fight.kind === "boss"), row: r ? r.row : -1 };
  });
  await pageS.waitForTimeout(600);
  var bossView = await pageS.evaluate(function () {
    var q = function (id) { return document.getElementById(id); };
    return { phases: q("sr-phases").classList.contains("hidden") ? 0 : q("sr-phases").querySelectorAll(".raid-phase").length, tag: q("sr-foe-tag").textContent, boss: q("sr-portrait").classList.contains("boss"),
      marks: document.querySelectorAll("#sr-foe-card .phase-mark:not(.hidden)").length, bossNode: !!document.querySelector("#sr-map .sr-node.n-boss.cur"), overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  console.log("secret realm boss: " + JSON.stringify(srBoss) + " " + JSON.stringify(bossView));
  if (!srBoss.boss || bossView.phases !== 3 || !/Realm Lord/.test(bossView.tag) || !bossView.boss || bossView.marks !== 2 || !bossView.bossNode || bossView.overflowX) errors.push("Secret Realm boss view wrong: " + JSON.stringify([srBoss, bossView]));
  // defeat the lord → spoils screen → claim
  await pageS.evaluate(function () { var G = window.IdleGame, s = window.__idleState(), r = s.sr.run; for (var j = 0; j < 20000 && s.sr.run && r.fight && !r.fight.done; j++) { r.hp = G.srMaxHp(r); G.srFightStep(s, 0.1); } });
  await pageS.waitForTimeout(700);
  var claimView = await pageS.evaluate(function () {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); };
    return { claim: !!s.sr.claim, outcome: s.sr.claim && s.sr.claim.outcome, shown: !q("sr-claim").classList.contains("hidden"), items: document.querySelectorAll(".sr-claim-items li").length,
      high: document.querySelectorAll(".sr-claim-items .r-legendary, .sr-claim-items .r-primordial, .sr-claim-items .r-chaos, .sr-claim-items .r-dao").length, btn: !!q("sr-claim-btn"),
      toast: !!document.querySelector("#toasts .toast-sr"), overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  console.log("secret realm spoils: " + JSON.stringify(claimView));
  if (!claimView.claim || claimView.outcome !== "clear" || !claimView.shown || claimView.items < 2 || claimView.high < 2 || !claimView.btn || !claimView.toast || claimView.overflowX) errors.push("Secret Realm spoils screen wrong: " + JSON.stringify(claimView));
  var before = await pageS.evaluate(function () { var s = window.__idleState(); return { qp: s.sr.qiPills, sc: s.sr.scrolls, items: s.stats.itemsFound }; });
  await pageS.click("#sr-claim-btn");
  await pageS.waitForTimeout(500);
  var claimed = await pageS.evaluate(function (b) {
    var s = window.__idleState(), q = function (id) { return document.getElementById(id); };
    return { claim: !!s.sr.claim, qp: s.sr.qiPills > b.qp, sc: s.sr.scrolls > b.sc, items: s.stats.itemsFound > b.items, best: s.sr.best.misty > 0, sel: !q("sr-select").classList.contains("hidden"),
      last: !q("sr-last").classList.contains("hidden") && q("sr-last").querySelectorAll("li").length, pavBuy: document.querySelectorAll(".sr-pav button:not([disabled])").length };
  }, before);
  console.log("secret realm claimed: " + JSON.stringify(claimed));
  if (claimed.claim || !claimed.qp || !claimed.sc || !claimed.items || !claimed.best || !claimed.sel || !claimed.last || claimed.pavBuy < 1) errors.push("Secret Realm claim wrong: " + JSON.stringify(claimed));
  await pageS.click(".sr-pav button:not([disabled])"); await pageS.waitForTimeout(200);
  var ins = await pageS.evaluate(function () { return window.IdleGame.insightTotal(window.__idleState()); });
  if (ins !== 1) errors.push("Scroll Pavilion purchase failed: " + ins);
  // layout: no horizontal scroll on the select / run views at 1920 / 1024 / 420; a run survives a reload
  await pageS.click(".sr-card[data-realm='sword'] .sr-enter"); await pageS.waitForTimeout(300);
  await pageS.click("#sr-map .sr-node.avail"); await pageS.waitForTimeout(300);
  for (var sw of [1920, 1024, 420]) {
    await pageS.setViewportSize({ width: sw, height: 900 }); await pageS.waitForTimeout(300);
    var ox = await pageS.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
    if (ox) errors.push("horizontal overflow at " + sw + "px (Secret Realm run)");
  }
  var runBefore = await pageS.evaluate(function () { var r = window.__idleState().sr.run; return { hp: Math.round(r.hp), path: r.path.join(), realm: r.realm }; });
  await pageS.evaluate(function () { document.getElementById("btn-save").click(); });
  await pageS.reload(); await pageS.waitForTimeout(900);
  var runAfter = await pageS.evaluate(function () { var r = window.__idleState().sr.run; return r ? { hp: Math.round(r.hp), path: r.path.join(), realm: r.realm } : null; });
  if (!runAfter || runAfter.path !== runBefore.path || runAfter.realm !== runBefore.realm || Math.abs(runAfter.hp - runBefore.hp) > 60) errors.push("Secret Realm run not restored after reload: " + JSON.stringify([runBefore, runAfter]));
  await pageS.evaluate(function () { var G = window.IdleGame, s = window.__idleState(); if (s.sr.run && s.sr.run.fight) { s.sr.run.fight.hp = 0; G.srFightStep(s, 0.1); } if (s.sr.run) G.srRetreat(s); window.__idleShowCult("sr"); });
  await pageS.waitForTimeout(500);
  for (var sw2 of [1920, 1024, 420]) {
    await pageS.setViewportSize({ width: sw2, height: 900 }); await pageS.waitForTimeout(300);
    var ox2 = await pageS.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth; });
    if (ox2) errors.push("horizontal overflow at " + sw2 + "px (Secret Realm spoils / select)");
  }
  // a fresh (pre-Nascent-Soul) save: the sub-tab is locked and shows the teaser
  var pageL = await (await browser.newContext({ viewport: { width: 1024, height: 900 } })).newPage();
  pageL.on("pageerror", function (e) { errors.push("[sr-locked] " + String(e)); });
  await pageL.goto(url); await pageL.waitForTimeout(500);
  await pageL.click("#csub-sr"); await pageL.waitForTimeout(300);
  var locked = await pageL.evaluate(function () { var q = function (id) { return document.getElementById(id); }; return { lock: !q("sr-lock").classList.contains("hidden"), teaser: !q("sr-locked").classList.contains("hidden"), open: !q("sr-open").classList.contains("hidden"), un: window.__idleState().sr.unlocked }; });
  if (!locked.lock || !locked.teaser || locked.open || locked.un) errors.push("fresh save: Secret Realms should be locked: " + JSON.stringify(locked));
  await pageS.evaluate(function () { window.__idleShowCult("cult"); });
  if (srErr.length) errors.push("console errors on the Secret Realms page");

  // ---- v9.5 Unified Combat 武: the stage skill bar (boss take-control), the Tribulation bar (no attunement picker), keyboard casts, the Combat Book
  await page10.setViewportSize({ width: 1920, height: 1080 }); await page10.evaluate(function () { document.getElementById("tab-cultivate").click(); window.scrollTo(0, 0); }); await page10.waitForTimeout(400);
  var cbc = await page10.evaluate(function () {
    var G = window.IdleGame, s = window.__idleState(), q = function (id) { return document.getElementById(id); }, o = {};
    window.__idleRender();
    var h = q("cb-bar-main"); o.mainBtns = h.querySelectorAll("button[data-cbq]").length; o.mainVisible = !h.classList.contains("hidden") && h.offsetParent !== null;
    o.view = !!G.cbView(s, "main");
    window.__idleOpenBook("def"); var card = q("cb-book-card");
    o.tabs = [].map.call(card.querySelectorAll(".cb-tab"), function (b) { return b.getAttribute("data-cbtab"); }).join();
    o.cards = card.querySelectorAll(".r2-card").length;
    card.querySelector(".cb-tab[data-cbtab='nh']").click(); o.nhTab = card.querySelector(".cb-tab.on").getAttribute("data-cbtab");
    o.overflowX = document.documentElement.scrollWidth > window.innerWidth;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); o.escClosed = q("cb-book-modal").classList.contains("hidden");
    if (!o.escClosed) window.__idleOpenBook(false);
    o.picker = q("trib-attune") ? q("trib-attune").offsetParent !== null : false;
    return o;
  });
  console.log("unified combat (10258 @1920): " + JSON.stringify(cbc));
  if (cbc.mainBtns < 4 || !cbc.mainVisible || !cbc.view) errors.push("stage skill bar missing: " + JSON.stringify(cbc));
  if (cbc.tabs !== "def,main,trib,nh,sr,raid" || cbc.cards < 10 || cbc.nhTab !== "nh") errors.push("Combat Book tabs: " + JSON.stringify(cbc));
  if (!cbc.escClosed) errors.push("Esc does not close the Combat Book");
  if (cbc.overflowX) errors.push("horizontal overflow with the Combat Book open");
  if (cbc.picker) errors.push("the retired Tribulation attunement picker is visible");
  await page10.keyboard.press("1"); await page10.waitForTimeout(200);

  // ---- Ribbon title banners: text centred on the ribbon's flat band on every tab / pane / modal (ribbon-check.js)
  var ribbons = require("./ribbon-check.js");
  for (var rw of [1920, 1024]) {
    await page10.setViewportSize({ width: rw, height: 1000 }); await page10.waitForTimeout(300);
    var rbc = await ribbons.checkRibbons(page10, "chrome@" + rw);
    console.log("ribbon titles @" + rw + ": " + (rbc.fails.length ? "FAIL" : "centred") + " — " + rbc.summary.join(" | "));
    errors = errors.concat(rbc.fails);
  }

  await browser.close();
  if (errors.length) { console.log("CONSOLE ERRORS:\n" + errors.join("\n")); process.exit(1); }
  console.log("OK: no console errors; screenshots written.");
})();
