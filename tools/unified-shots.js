#!/usr/bin/env node
/* v9.5 Unified Combat screenshots (Firefox, 1920×1080, file://) on the real stage-10258 save:
   screenshot-unified-stage.png (stage fight + skill bar), -trib.png (Tribulation fight with a telegraph), -nh.png (Nine Heavens fight),
   -sr.png (Secret Realm fight), -book.png (Combat Book with per-mode tabs). Fails on console errors. */
"use strict";
var path = require("path"), fs = require("fs"), P = path.resolve(__dirname, "..");
var pw = null;
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core"].some(function (m) { try { pw = require(m); return true; } catch (e) { return false; } });
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }
var save = Buffer.from(fs.readFileSync(path.join(P, "test-fixtures", "user-save-10258.txt"), "utf8").trim(), "base64").toString("utf8");
var url = "file://" + path.join(P, "index.html");
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sU")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sU", "1"); } }, save);
  await page.goto(url);
  await page.waitForTimeout(1200);
  await page.evaluate(function () { var m = document.getElementById("modal"); if (m && !m.classList.contains("hidden")) document.getElementById("modal-ok").click(); document.querySelectorAll(".toast").forEach(function (t) { t.remove(); }); });
  var out = {};
  async function shot(name, sel, block) {
    await page.evaluate(function (a) { document.querySelectorAll(".toast, .toasts > *").forEach(function (t) { t.remove(); }); var el = a[0] && document.querySelector(a[0]); if (el) { el.scrollIntoView({ block: a[1] }); if (a[1] === "start") window.scrollBy(0, -130); } }, [sel || null, block || "center"]);
    await page.waitForTimeout(250);
    var f = path.join(P, "screenshot-unified-" + name + ".png"); await page.screenshot({ path: f }); out[name] = f;
  }
  // 1. stage fight with the skill bar: a boss stage at the frontier, telegraph running, take-control on
  await page.evaluate(function () {
    var s = window.__idleState(), c = s.combat; c.autoPush = false; s.cb.bossCtl = true;
    var st = Math.floor(c.maxStage / 10) * 10; window.IdleGame.setStage(s, st); window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); window.__idleRender();
  });
  await page.waitForTimeout(900);
  await page.evaluate(function () { var s = window.__idleState(), K = s.combat.cbk; if (K) { K.bossT = 0; K.bossCast = { c: "nuke", t: 1.0, dur: 2.5 }; K.hq = 62; } });
  await page.waitForTimeout(150);
  var main = await page.evaluate(function () { var h = document.getElementById("cb-bar-main"); return { btns: h.querySelectorAll("button[data-cbq]").length, tele: !h.querySelector("[data-cbtele]").classList.contains("hidden") }; });
  await shot("stage", "#enemy-card", "start");
  // 2. Tribulation fight with a telegraph: a surge boss at the frontier
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame, t = s.trib, n = t.ladder; t.autoRetry = false;
    for (var k = Math.max(1, t.ladder - 40); k <= t.ladder; k++) { var B = G.getTribBoss(k); if (B.def && B.def.surge) n = k; }
    t.fight = null; G.startTribFight(s, n); window.__idleShowTab("tribulation"); window.__idleShowSub("arena");
    var f = t.fight; f.bossMax *= 1e6; f.bossHp = f.bossMax; f.playerHp = f.playerMax; f.t = 3; window.__idleN = n;
  });
  await page.waitForTimeout(700);
  await page.evaluate(function () { var s = window.__idleState(), G = window.IdleGame, f = s.trib.fight, B = G.getTribBoss(f.n).def; if (B.surge) f.surgeT = B.surge.every - 1.2; f.playerHp = f.playerMax; });
  await page.waitForTimeout(200);
  var trib = await page.evaluate(function () { var h = document.getElementById("cb-bar-trib"); return { n: window.__idleN, btns: h.querySelectorAll("button[data-cbq]").length, tele: !h.querySelector("[data-cbtele]").classList.contains("hidden"), picker: document.getElementById("trib-attune").offsetParent !== null }; });
  await shot("trib", "#cb-bar-trib");
  // 3. Nine Heavens fight (ascent floor with the companion frame)
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame; s.trib.fight = null; s.nh.auto = false;
    if (s.jh && s.jh.unlocked && !s.jh.comp) { var al = Object.keys(s.jh.allies).filter(function (a) { return !s.jh.allies[a].left && !s.jh.allies[a].task; }); if (!al.length && G.jhRecruit(s, "chen", true)) al = ["chen"]; if (al.length) G.jhSetComp(s, al[0]); } // the companion party frame (demo ally if the save has none)
    G.startAscent(s, Math.max(1, s.nh.best || 1)); var f = s.nh.fight; if (f) { f.eMax *= 1e3; f.eHp = f.eMax * 0.7; }
    window.__idleShowTab("tribulation"); window.__idleShowNh("ascent");
  });
  await page.waitForTimeout(1500);
  var nh = await page.evaluate(function () { var h = document.getElementById("cb-bar-nh"); return { live: !!window.IdleGame.cbView(window.__idleState(), "nh"), btns: h.querySelectorAll("button[data-cbq]").length, party: !h.querySelector(".cb-party").classList.contains("hidden") }; });
  await shot("nh", "#cb-bar-nh");
  // 4. Secret Realm fight
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame; if (s.nh.fight) s.nh.fight.done = true;
    s.sr.keys = Math.max(s.sr.keys, 3); s.sr.run = null; G.startSrRun(s, "sword");
    var run = s.sr.run; if (run && !run.fight) { try { G.srChooseRoom && G.srChooseRoom(s, run.map ? run.map[0][0] : 0); } catch (e) {} }
    window.__idleShowTab("cultivate"); window.__idleShowCult("sr");
  });
  await page.waitForTimeout(600);
  var sr = await page.evaluate(function () {
    var s = window.__idleState(), run = s.sr.run, tries = 0;
    while (run && !run.fight && tries++ < 40) { var b = document.querySelector("#sr-map button:not([disabled]), #sr-room button.btn-gold, #sr-room button:not([disabled])"); if (!b) break; b.click(); run = s.sr.run; }
    if (run && run.fight) { run.fight.max *= 1e3; run.fight.hp = run.fight.max * 0.8; }
    return { fight: !!(run && run.fight), tries: tries };
  });
  await page.waitForTimeout(1500);
  sr.btns = await page.evaluate(function () { return document.getElementById("cb-bar-sr").querySelectorAll("button[data-cbq]").length; });
  await shot("sr", "#sr-fight");
  // 5. the Combat Book, per-mode tabs (Tribulation tab: the old kit as override)
  await page.evaluate(function () { window.__idleOpenBook("trib"); });
  await page.waitForTimeout(400);
  var book = await page.evaluate(function () { return { tabs: document.querySelectorAll("#cb-book-card .cb-tab").length, cards: document.querySelectorAll("#cb-book-card .r2-card").length }; });
  await shot("book");
  await browser.close();
  console.log(JSON.stringify({ main: main, trib: trib, nh: nh, sr: sr, book: book, shots: Object.keys(out) }));
  if (errors.length) { console.log("console errors:\n" + errors.join("\n")); process.exit(1); }
})().catch(function (e) { console.error(e); process.exit(1); });
