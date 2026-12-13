#!/usr/bin/env node
/* Visual-polish showcase shots (Firefox 1920×1080, file://, stage-10258 save + raid kit): crit burst, telegraph, skill bar, raid,
   ult/phase, Combat Book with icons → screenshot-polish-*.png. `node tools/polish-shots.js` */
"use strict";
var path = require("path"), fs = require("fs"), P = path.resolve(__dirname, "..");
var pw = null;
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core"].some(function (m) { try { pw = require(m); return true; } catch (e) { return false; } });
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }
var G = require(P + "/game.js"), TAG = "polish";
var s = G.importSave(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim());
G.checkJhUnlock(s); G.checkNhUnlock(s); G.checkSrUnlock(s); s.jh.unseen = false; s.nh.unseen = false; s.sr.unseen = false;
s.nh.unlocked = true; s.nh.best = Math.max(s.nh.best || 0, 60);
function give(id) { s.jh.region = G.JH_ALLY_BY_ID[id].region; G.jhRecruit(s, id, true); }
["chen", "ling", "mo", "hu", "xiaoyu", "bai", "yan"].forEach(give);
s.jh.allies.yan.realm = 6; s.jh.allies.bai.realm = 5; s.jh.allies.ling.realm = 5; s.jh.allies.mo.realm = 4;
var r2 = G.raid2(s);
G.RAID_SKILLS.forEach(function (d, i) { if (!r2.skills[d.id] && i % 6 !== 5) r2.skills[d.id] = { lv: 1 + (i % 4), rar: i % 3, xp: 0, m: 0 }; });
r2.stats.wins = 26; r2.stats.fights = 31; r2.best = { erlang: 14, xiwangmu: 11, leigong: 9, ziwei: 6, nezha: 8, aoguang: 4 };
["rTact1", "rTact2"].forEach(function (a) { s.achievements[a] = s.achievements[a] || Date.now(); });
r2.stats.bands = { b0: 1 };
var LONG = ["thousand", "heavenSplit", "courtBreak", "needle", "flameLotus", "guard", "pureHeart", "sweep"]; // the longest names on one bar
G.raidSetLoadout(s, LONG, "heavenSplit"); G.raidApplySuggest(s); G.raidSetParty(s, ["yan", "bai", "ling", "mo"]); r2.sel = "xiwangmu";
if (G.cbSetLoadout) ["def", "main", "nh", "sr"].forEach(function (m) { G.cbSetLoadout(s, m, LONG.filter(function (x) { return x !== "heavenSplit"; }), "heavenSplit"); });
if (G.jhSetComp) G.jhSetComp(s, "yan");
var save = G.serialize(s), url = "file://" + path.join(P, "index.html");


var TAGP = "polish";
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("pA")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("pA", "1"); } }, save);
  await page.goto(url); await page.waitForTimeout(1300);
  var clean = function () { return page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; var m = document.getElementById("modal"); if (m && !m.classList.contains("hidden")) m.classList.add("hidden"); }); };
  await clean();
  var shots = [], info = {};
  async function scrollTo(sel, off) { await page.evaluate(function (a) { var el = a[0] && document.querySelector(a[0]); if (el) { el.scrollIntoView({ block: "start" }); window.scrollBy(0, -(a[1] || 0)); } else window.scrollTo(0, 0); }, [sel || null, off || 0]); }
  async function shot(name, clipSel, pad) {
    var f = "screenshot-polish-" + name + ".png", o = { path: path.join(P, f) };
    if (clipSel) { var b = await page.evaluate(function (a) { var el = document.querySelector(a[0]); if (!el) return null; var r = el.getBoundingClientRect(); return { x: Math.max(0, r.left - a[1]), y: Math.max(0, r.top - a[1]), width: r.width + 2 * a[1], height: r.height + 2 * a[1] }; }, [clipSel, pad || 12]); if (b) o.clip = b; }
    await page.screenshot(o); shots.push(f);
  }
  // stage boss, take control
  await page.evaluate(function () {
    var s = window.__idleState(), c = s.combat; c.autoPush = false; s.cb.bossCtl = true;
    window.IdleGame.setStage(s, Math.floor(c.maxStage / 10) * 10); window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); window.__idleRender();
  });
  await page.waitForTimeout(1500); await clean();
  // 1. crit burst: a real queued cast with the crit accumulator primed (render-only; the engine decides the crit)
  await scrollTo("#enemy-card", 60);
  info.crit = null;
  for (var tries = 0; tries < 12 && !info.crit; tries++) {
    await page.evaluate(function () {
      var s = window.__idleState(), K = s.combat.cbk; if (!K) return; K.hq = 100; K.critAcc = 0.999;
      var b = Array.prototype.find.call(document.querySelectorAll("#cb-bar-main button[data-cbq]"), function (x) { return !x.disabled && !x.classList.contains("oncd") && /r2-role-(dmg|burst|nuke|dps)/.test(x.className); }) ||
              Array.prototype.find.call(document.querySelectorAll("#cb-bar-main button[data-cbq]"), function (x) { return !x.disabled; });
      if (b) b.click();
    });
    for (var w = 0; w < 10 && !info.crit; w++) {
      await page.waitForTimeout(60);
      info.crit = await page.evaluate(function () { var n = document.querySelector(".fx-num.t-crit"); return n ? n.textContent : null; });
    }
  }
  await page.waitForTimeout(90);
  await shot("crit", "#enemy-card", 40);
  // 2. telegraph: boss killing technique winding up on the stage bar
  await page.evaluate(function () { var K = window.__idleState().combat.cbk; if (K) { K.bossCast = { c: "nuke", t: 1.4, dur: 2.5 }; K.hq = 62; } });
  await scrollTo("#enemy-card", 20); await page.waitForTimeout(350); await clean();
  info.tele = await page.evaluate(function () { var t = document.querySelector("#cb-bar-main .cb-tele"); return t && !t.classList.contains("hidden"); });
  await shot("telegraph");
  // 3. skill bar close-up (icons, cost row, cooldown sweep, queued/ready/no-Qi states, status icons)
  await page.evaluate(function () { var K = window.__idleState().combat.cbk; if (K) { K.bossCast = null; K.hq = 34; } });
  await page.waitForTimeout(700);
  await scrollTo("#cb-bar-main", 200); await page.waitForTimeout(200);
  await shot("skillbar", "#cb-bar-main", 10);
  // 4. raid: live fight hotbar + party + telegraph ring
  await page.evaluate(function () { window.__idleShowTab("tribulation"); window.__idleShowSub("nh"); window.__idleShowNh("raids"); });
  await page.waitForTimeout(400);
  info.raid = await page.evaluate(function () {
    var G = window.IdleGame, s = window.__idleState(); var lv = Math.max(1, G.raidMaxLevel(s, "xiwangmu") - 1); G.raidSetLevel(s, "xiwangmu", lv);
    var f = G.startRaid(s, "xiwangmu"), got = null;
    for (var i = 0; i < 1500 && f && !f.done; i++) { G.raidFightStep(s, f, 0.1); if (i > 200 && f.cast && /nuke|cleave/.test(f.cast.c) && f.cast.t < f.cast.dur * 0.4) { got = f.cast; break; } }
    return { live: !!(f && !f.done), cast: got && got.name };
  });
  await scrollTo("#nh-pane-raids", 100); await page.waitForTimeout(900); await clean();
  await shot("raid");
  // 5. ultimate seal wash + phase banner (render-only calls on the raid portrait, as the engine events would trigger)
  await page.evaluate(function () { var FX = window.__idleFx, a = document.getElementById("raid-portrait"); FX.ultWash(a, "裂", "metal"); FX.vfx(a, "metal"); FX.number(a, 3.2e21, "crit", { pre: "暴 ", big: true }); });
  await page.waitForTimeout(260);
  await shot("ult", "#raid-portrait", 60);
  await page.waitForTimeout(1500);
  await page.evaluate(function () { window.__idleFx.phase(document.getElementById("raid-portrait"), "Phase III"); });
  await page.waitForTimeout(350);
  await shot("phase", "#raid-portrait", 60);
  // 6. Combat Book with icons
  await page.evaluate(function () { var s = window.__idleState(); if (s.nh.raid) window.IdleGame.retreatRaid(s); window.__idleOpenBook("def"); });
  await page.waitForTimeout(600); await clean();
  await shot("book");
  // 7. effects Reduced, then Off (same stage, no numbers)
  await page.evaluate(function () { window.__idleOpenBook(false); window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); var sel = document.getElementById("fx-level"); sel.value = "off"; sel.dispatchEvent(new Event("change")); });
  await page.waitForTimeout(1200);
  info.off = await page.evaluate(function () { return { cls: document.documentElement.className, nums: document.querySelectorAll(".fx-num").length }; });
  // render cost with effects Off vs Full on the live stage fight (ms per render())
  info.renderMs = await page.evaluate(function () {
    function t(lv) { var sel = document.getElementById("fx-level"); sel.value = lv; sel.dispatchEvent(new Event("change")); var s = window.__idleState(), G = window.IdleGame; for (var i = 0; i < 20; i++) { G.tick(s, 0.1); window.__idleRender(); } var t0 = performance.now(); for (i = 0; i < 200; i++) { G.tick(s, 0.1); window.__idleRender(); } return +((performance.now() - t0) / 200).toFixed(3); }
    return { off: t("off"), full: t("full"), off2: t("off"), full2: t("full") };
  });
  await page.evaluate(function () { var sel = document.getElementById("fx-level"); sel.value = "full"; sel.dispatchEvent(new Event("change")); });
  await browser.close();
  console.log(JSON.stringify({ info: info, shots: shots, errors: errors.length }));
  if (errors.length) console.log("console errors:\n" + errors.join("\n"));
  process.exit(errors.length ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
