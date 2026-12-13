#!/usr/bin/env node
/* Tribulation automation (tBuy10 … tAutoDom) in Firefox at 1920×1080 over file:// with the real stage-10258 save.
   Checks: the 9 new achievement cards and perk cards render (4 earned, 5 locked with progress), the earned auto-buy
   switches show next to what they automate (Paths of Growth, Skill Scrolls) and the unearned ones stay hidden, ×10 / Max
   appear on tree nodes and learned scrolls, toggling a switch inline flips the perk-list switch too, ribbon titles stay
   centred on their band (--rw), no console errors, no horizontal scroll. Writes
   screenshot-trib-autobuy.png (Achievements: perk list with the Tribulation automation perks + toggles and the new
   achievement cards) and screenshot-trib-autobuy-paths.png (Tribulation tab: inline switches + ×10 / Max). */
"use strict";
var path = require("path"), fs = require("fs"), cp = require("child_process");
var pw = null, ribbons = require("../ribbon-check.js");
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core"].some(function (m) { try { pw = require(m); return true; } catch (e) { return false; } });
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }
var root = path.join(__dirname, "..");
var save = Buffer.from(fs.readFileSync(path.join(root, "test-fixtures", "user-save-10258.txt"), "utf8").trim(), "base64").toString("utf8");
var url = "file://" + path.join(root, "index.html");

(async function () {
  var fails = [], browser;
  try { browser = await pw.firefox.launch({ headless: true }); } catch (e) { console.log("SKIP firefox: " + e.message.split("\n")[0]); process.exit(0); }
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sFx")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sFx", "1"); } }, save);
  await page.goto(url);
  await page.waitForTimeout(1500);
  var toastTxt = await page.evaluate(function () { return document.getElementById("toasts").textContent; });
  await page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });

  // --- Tribulation tab: inline switches + bulk buttons
  await page.evaluate("window.__idleShowTab('tribulation');window.__idleShowSub('arena')");
  await page.waitForTimeout(600);
  var trib = await page.evaluate(function () {
    function vis(el) { return !!el && el.offsetParent !== null && !el.classList.contains("hidden"); }
    var q = function (s) { return document.querySelector(s); };
    return {
      treeSw: vis(q("#trib-growth .switch[data-perk=autoTribTree]")), skillSw: vis(q("#trib-arsenal .switch[data-perk=autoTribSkill]")),
      treeTitle: (q("#trib-growth .switch[data-perk=autoTribTree]") || {}).title || "",
      x10: document.querySelectorAll("#trib-trees .trib-row .bulk:not(.hidden) .x10:not(.hidden)").length,
      max: document.querySelectorAll("#trib-trees .trib-row .bulk:not(.hidden) .max:not(.hidden)").length,
      skX10: document.querySelectorAll("#trib-skill-cards .sk-x10:not(.hidden)").length,
      overflowX: document.documentElement.scrollWidth > window.innerWidth
    };
  });
  console.log("tribulation tab: " + JSON.stringify(trib));
  if (!trib.treeSw || !trib.skillSw) fails.push("earned auto-buy switches not shown next to Paths of Growth / Skill Scrolls");
  if (!/cheapest/.test(trib.treeTitle)) fails.push("tree switch tooltip does not state the rule");
  if (trib.x10 !== 11 || trib.max !== 11) fails.push("×10 / Max missing on the 11 tree nodes: " + trib.x10 + "/" + trib.max);
  if (trib.skX10 !== 5) fails.push("×10 missing on the 5 learned skill scrolls: " + trib.skX10);
  await page.evaluate(function () { var g = document.getElementById("trib-growth"); window.scrollTo(0, Math.max(0, g.getBoundingClientRect().top + window.scrollY - 150)); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(root, "screenshot-trib-autobuy-paths.png") });
  // inline toggle → perk list stays in sync
  await page.click("#trib-growth .switch[data-perk=autoTribTree]");
  await page.waitForTimeout(300);
  var sync = await page.evaluate(function () { return { inline: document.querySelector("#trib-growth .switch[data-perk=autoTribTree] input").checked, list: document.querySelector("#perk-grid .switch[data-perk=autoTribTree] input").checked }; });
  if (sync.inline !== false || sync.list !== false) fails.push("inline toggle did not switch the perk off in both places: " + JSON.stringify(sync));
  await page.click("#trib-growth .switch[data-perk=autoTribTree]");
  await page.waitForTimeout(300);

  // --- Ascension / Nine Heavens: unearned switches stay hidden
  await page.evaluate("window.__idleShowTab('tribulation');window.__idleShowSub('asc')");
  await page.waitForTimeout(400);
  var hidden = await page.evaluate(function () { return ["autoAscNode", "autoAwaken", "autoEngrave", "autoDomain", "autoQiCond"].filter(function (p) { var s = document.querySelector(".switch[data-perk=" + p + "]:not([data-always])"); return s && !s.classList.contains("hidden"); }); });
  if (hidden.length) fails.push("unearned automation switches visible: " + hidden.join());

  // --- Achievements tab: perk list + new achievement cards
  await page.evaluate("window.__idleShowTab('achievements')");
  await page.waitForTimeout(700);
  await page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  var ach = await page.evaluate(function () {
    var cards = Array.prototype.filter.call(document.querySelectorAll("#perk-grid .perk-card.perk-trib"), function (c) { return c.offsetParent !== null; });
    var names = ["Ten Strikes of Thunder", "The Storm Without Measure", "Paths That Walk Themselves", "Scrolls That Turn Themselves", "The Dao Core Breathes", "Meridians Open Unbidden", "The Engraver's Hand", "Relics Wake Unbidden", "Domains Unfold Themselves"];
    var achCards = Array.prototype.filter.call(document.querySelectorAll(".ach-card"), function (c) { return names.indexOf(c.querySelector(".ach-name").textContent) >= 0; });
    return { perkCards: cards.length, earned: cards.filter(function (c) { return !c.classList.contains("locked"); }).length,
      lock: cards.map(function (c) { return c.querySelector(".perk-lock").textContent; }),
      achCards: achCards.length, achDone: achCards.filter(function (c) { return c.classList.contains("done"); }).length,
      overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  console.log("achievements tab: " + JSON.stringify(ach));
  if (ach.perkCards !== 9 || ach.earned !== 4) fails.push("perk list: expected 9 Tribulation automation perks, 4 earned: " + ach.perkCards + "/" + ach.earned);
  if (ach.achCards !== 9 || ach.achDone !== 4) fails.push("achievement cards: expected 9, 4 done: " + ach.achCards + "/" + ach.achDone);
  if (!ach.lock.some(function (t) { return /260 \/ 264|260\/264/.test(t); })) fails.push("locked perk does not show its progress (260 / 264)");
  if (trib.overflowX || ach.overflowX) fails.push("horizontal overflow at 1920");
  // screenshot: the perk list (top) and, below, the new Tribulation achievement cards, stitched into one 1920×1080 image
  var perkShot = path.join(root, "screenshot-tmp-perks.png"), cardShot = path.join(root, "screenshot-tmp-cards.png");
  await page.waitForTimeout(800);
  var pb = await page.evaluate(function () {
    var g = document.getElementById("perk-grid").getBoundingClientRect(), bottom = g.bottom;
    document.querySelectorAll("#perk-grid .perk-card").forEach(function (c) { bottom = Math.max(bottom, c.getBoundingClientRect().bottom); });
    return { y: g.top + window.scrollY, bottom: bottom + window.scrollY };
  });
  var top = Math.max(0, pb.y - 120);
  await page.screenshot({ path: perkShot, fullPage: true, clip: { x: 0, y: Math.round(top), width: 1920, height: Math.round(pb.bottom + 12 - top) } });
  var box = await page.evaluate(function () {
    var cs = Array.prototype.filter.call(document.querySelectorAll(".ach-card"), function (c) { return /^(Ten Strikes of Thunder|Domains Unfold Themselves)$/.test(c.querySelector(".ach-name").textContent); });
    var r0 = cs[0].getBoundingClientRect(), r1 = cs[cs.length - 1].getBoundingClientRect();
    return { y: r0.top + window.scrollY - 10, h: r1.bottom - r0.top + 20 };
  });
  await page.screenshot({ path: cardShot, fullPage: true, clip: { x: 0, y: Math.round(box.y), width: 1920, height: Math.round(box.h) } });
  var out = path.join(root, "screenshot-trib-autobuy.png");
  try {
    cp.execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", perkShot, "-i", cardShot, "-filter_complex",
      "[0][1]vstack=inputs=2,crop=1920:'min(ih,1080)':0:0,pad=1920:1080:0:0:color=0xf3e8cf", "-frames:v", "1", out]);
  } catch (e) { fails.push("ffmpeg stitch failed: " + e.message.split("\n")[0]); }
  [perkShot, cardShot].forEach(function (f) { try { fs.unlinkSync(f); } catch (e) {} });

  // --- ribbons (--rw) still centred in Firefox at 1920
  var rb = await ribbons.checkRibbons(page, "firefox@1920");
  fails = fails.concat(rb.fails);
  if (errors.length) fails.push("console errors: " + errors.join(" | "));
  console.log("load toasts: " + toastTxt.slice(0, 200));
  await browser.close();
  if (fails.length) { console.log("FAIL:\n" + fails.join("\n")); process.exit(1); }
  console.log("OK: Tribulation automation renders in Firefox 1920×1080 (file://); ribbons centred; " + path.basename(out) + " written.");
})();
