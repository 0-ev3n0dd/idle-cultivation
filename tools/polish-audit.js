#!/usr/bin/env node
/* Visual-polish audit (Firefox 1920×1080, file://) on the real stage-10258 save (+ a raid kit and Jianghu allies, as tools/raid-shots.js).
   `node tools/polish-audit.js [before|after]` walks every combat surface — stage fight (boss take-control), Tribulation, Nine Heavens
   Ascent (companion frame), Secret Realm, Court Raid, Combat Book — writes screenshot-polish-<tag>-*.png and measures every skill
   button name (.r2-sn / .r2-cn): a word broken mid-word or a name clipped by the line clamp is reported. Exits 1 on either, or on console errors. */
"use strict";
var path = require("path"), fs = require("fs"), P = path.resolve(__dirname, "..");
var pw = null;
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core"].some(function (m) { try { pw = require(m); return true; } catch (e) { return false; } });
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }
var G = require(P + "/game.js"), TAG = process.argv[2] || "before";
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

(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("pA")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("pA", "1"); } }, save);
  await page.goto(url); await page.waitForTimeout(1300);
  var clean = function () { return page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; var m = document.getElementById("modal"); if (m && !m.classList.contains("hidden")) m.classList.add("hidden"); }); };
  await clean();
  var names = [], shots = [];
  // measure every visible skill-button name: mid-word breaks (a word wider than its box) and clamp clipping (content taller than the box)
  async function measure(surface) {
    var r = await page.evaluate(function (surface) {
      var out = [];
      document.querySelectorAll(".r2-sk .r2-sn, .r2-sk .r2-cn").forEach(function (el) {
        if (!el.offsetParent) return;
        var cs = getComputedStyle(el), avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        var probe = document.createElement("span"); probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font:" + cs.font + ";letter-spacing:" + cs.letterSpacing;
        document.body.appendChild(probe);
        var words = el.textContent.split(/\s+/).filter(Boolean), broken = [];
        words.forEach(function (w) { w.split(/(?<=-)/).forEach(function (part) { probe.textContent = part; if (probe.getBoundingClientRect().width > avail + 0.5) broken.push(part); }); });
        probe.remove();
        var clipped = el.scrollHeight > el.clientHeight + 1;
        var btn = el.closest(".r2-sk"), host = btn.closest("[id]");
        out.push({ surface: surface, host: host ? host.id : "", name: el.textContent, w: Math.round(avail), font: cs.fontSize, broken: broken, clipped: clipped, sh: el.scrollHeight, ch: el.clientHeight, lh: cs.lineHeight, title: !!btn.getAttribute("title") && btn.getAttribute("title").indexOf(el.textContent) >= 0 });
      });
      return out;
    }, surface);
    names = names.concat(r);
    return r;
  }
  async function shot(name, sel, off) {
    await clean();
    await page.evaluate(function (a) { var el = a[0] && document.querySelector(a[0]); if (el) { el.scrollIntoView({ block: "start" }); window.scrollBy(0, -(a[1] || 140)); } else window.scrollTo(0, 0); }, [sel || null, off || 0]);
    await page.waitForTimeout(250);
    var f = "screenshot-polish-" + TAG + "-" + name + ".png"; await page.screenshot({ path: path.join(P, f) }); shots.push(f);
  }
  var info = {};
  // 1. stage fight, boss stage, take control on, a killing-technique telegraph
  await page.evaluate(function () {
    var s = window.__idleState(), c = s.combat; c.autoPush = false; s.cb.bossCtl = true;
    window.IdleGame.setStage(s, Math.floor(c.maxStage / 10) * 10); window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); window.__idleRender();
  });
  await page.waitForTimeout(1500);
  await page.evaluate(function () { var K = window.__idleState().combat.cbk; if (K) { K.bossCast = { c: "nuke", t: 1.0, dur: 2.5 }; K.hq = 62; } });
  await page.waitForTimeout(200);
  info.stage = await page.evaluate(function () {
    return { hitFlashCss: !!document.querySelector("#enemy-card"), floats: document.querySelectorAll(".float").length, log: document.querySelectorAll("#combat-log li, #log li").length };
  });
  await measure("stage"); await shot("stage", "#enemy-card", 150);
  // 2. Tribulation fight (surge boss, telegraph)
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame, t = s.trib, n = t.ladder; t.autoRetry = false;
    for (var k = Math.max(1, t.ladder - 40); k <= t.ladder; k++) { var B = G.getTribBoss(k); if (B.def && B.def.surge) n = k; }
    t.fight = null; G.startTribFight(s, n); window.__idleShowTab("tribulation"); window.__idleShowSub("arena");
    var f = t.fight; f.bossMax *= 1e6; f.bossHp = f.bossMax * 0.8; f.playerHp = f.playerMax; f.t = 3;
  });
  await page.waitForTimeout(1200);
  await page.evaluate(function () { var s = window.__idleState(), G = window.IdleGame, f = s.trib.fight, B = G.getTribBoss(f.n).def; if (B.surge) f.surgeT = B.surge.every - 1.2; f.playerHp = f.playerMax * 0.7; });
  await page.waitForTimeout(250);
  await measure("trib"); await shot("trib", "#cb-bar-trib", 520);
  // 3. Nine Heavens Ascent with the companion party frame
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame; s.trib.fight = null; s.nh.auto = false;
    G.startAscent(s, Math.max(1, s.nh.best - 5)); var f = s.nh.fight; if (f) { f.eMax *= 1e3; f.eHp = f.eMax * 0.7; }
    window.__idleShowTab("tribulation"); window.__idleShowSub("nh"); window.__idleShowNh("ascent");
  });
  await page.waitForTimeout(1600);
  info.nh = await page.evaluate(function () { var h = document.getElementById("cb-bar-nh"); return { party: h && !h.querySelector(".cb-party").classList.contains("hidden") }; });
  await measure("nh"); await shot("nh", "#cb-bar-nh", 420);
  // 4. Secret Realm fight
  await page.evaluate(function () {
    var s = window.__idleState(), G = window.IdleGame; if (s.nh.fight) s.nh.fight.done = true;
    s.sr.keys = Math.max(s.sr.keys, 3); s.sr.run = null; G.startSrRun(s, "sword"); window.__idleShowTab("cultivate"); window.__idleShowCult("sr");
  });
  await page.waitForTimeout(600);
  await page.evaluate(function () {
    var s = window.__idleState(), run = s.sr.run, tries = 0;
    while (run && !run.fight && tries++ < 40) { var b = document.querySelector("#sr-map .sr-node.avail, #sr-room button:not([disabled])"); if (!b) break; b.click(); run = s.sr.run; }
    if (run && run.fight) { run.fight.max *= 1e3; run.fight.hp = run.fight.max * 0.8; }
  });
  await page.waitForTimeout(1500);
  await measure("sr"); await shot("sr", "#sr-fight", 140);
  // 5. Court Raid (live, telegraph)
  await page.evaluate(function () { var s = window.__idleState(); if (s.sr.run) window.IdleGame.srRetreat(s); window.__idleShowTab("tribulation"); window.__idleShowSub("nh"); window.__idleShowNh("raids"); });
  await page.waitForTimeout(400);
  info.raid = await page.evaluate(function () {
    var G = window.IdleGame, s = window.__idleState(); var lv = Math.max(1, G.raidMaxLevel(s, "xiwangmu") - 1); G.raidSetLevel(s, "xiwangmu", lv);
    var f = G.startRaid(s, "xiwangmu"), got = null;
    for (var i = 0; i < 1500 && f && !f.done; i++) { G.raidFightStep(s, f, 0.1); if (i > 200 && f.cast && /nuke|cleave/.test(f.cast.c) && f.cast.t < f.cast.dur * 0.3) { got = f.cast; break; } }
    return { live: !!(f && !f.done), cast: got && got.name };
  });
  await page.waitForTimeout(300);
  await measure("raid"); await shot("raid", "#nh-pane-raids", 120);
  // 6. Combat Book (Default tab)
  await page.evaluate(function () { var s = window.__idleState(); if (s.nh.raid) window.IdleGame.retreatRaid(s); window.__idleOpenBook("def"); });
  await page.waitForTimeout(500);
  await measure("book"); await shot("book");
  await page.evaluate(function () { window.__idleOpenBook(false); });
  await browser.close();
  var bad = names.filter(function (n) { return n.broken.length || n.clipped; });
  var bySurface = {}; names.forEach(function (n) { bySurface[n.surface] = (bySurface[n.surface] || 0) + 1; });
  console.log(JSON.stringify({ tag: TAG, info: info, measured: bySurface, total: names.length, bad: bad.length, noTitle: names.filter(function (n) { return !n.title; }).length, shots: shots }));
  bad.slice(0, 40).forEach(function (n) { console.log("  " + n.surface + " #" + n.host + " '" + n.name + "' w" + n.w + " " + n.font + (n.broken.length ? " broken:" + n.broken.join("|") : "") + (n.clipped ? " clipped " + n.sh + ">" + n.ch + " lh " + n.lh : "")); });
  if (errors.length) console.log("console errors:\n" + errors.join("\n"));
  process.exit(errors.length || (TAG !== "before" && bad.length) ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
