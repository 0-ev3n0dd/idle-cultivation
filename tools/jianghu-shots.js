// Firefox 1920x1080 file:// shots for v9.3 phase J1 (the Jianghu 江湖 tab and the ally system).
// `node tools/jianghu-shots.js` writes screenshot-jianghu-main.png (the tab: Sect Mountains, sects & missions, residents,
// companion, bounties underway, reputation, roster), screenshot-jianghu-inn.png (an inn with heroes to recruit),
// screenshot-jianghu-ally.png (an ally's page with a realm treasure equipped) and screenshot-jianghu-trib.png
// (the Jianghu line in the Tribulation stat display). Uses the real stage-10258 save.
var path = require("path"), fs = require("fs"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = path.resolve(__dirname, ".."), G = require(P + "/game.js");
var s = G.importSave(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim());
G.checkJhUnlock(s); G.checkNhUnlock(s); G.checkSrUnlock(s); s.jh.unseen = false; s.nh.unseen = false; s.sr.unseen = false;
function give(id) { s.jh.region = G.JH_ALLY_BY_ID[id].region; G.jhRecruit(s, id, true); }
["chen", "ling", "mo", "hu", "xiaoyu", "guo", "fang", "bai", "yan", "liu", "zhao", "hua"].forEach(give);
s.jh.allies.yan.realm = 9; s.jh.allies.yan.prog = 0.62; s.jh.allies.yan.bx = 400; s.jh.allies.bai.bx = 180; s.jh.allies.guo.prog = 1.05; s.jh.allies.chen.bx = 60;
s.jh.rep = { common: 900, merchant: 450, azure: 620, herb: 300, sun: 140, frost: 60, imperial: 700, hermit: 20, lotus: 0 };
s.jh.taels = 184000; s.jh.visited = [0, 1, 2, 3]; s.jh.arena = 7; s.jh.stats.arena = 7; s.jh.stats.bounties = 23; s.jh.member = "azure";
G.jhSetRes(s, 0, "yan"); G.jhSetRes(s, 1, "liu"); G.jhSetRes(s, 2, "hua"); G.jhSetComp(s, "bai");
s.jh.items = { wash: 3, jade: 1, wine: 4, tea: 1 }; s.jh.manuals = { thunderSeal: 1, cloudStep: 1 };
s.jh.region = 0; G.jhDispatch(s, "qingshi", 1, ["chen", "mo"]); s.jh.region = 1; G.jhDispatch(s, "riverbend", 2, ["fang", "guo", "xiaoyu"]);
s.jh.bounties.forEach(function (b, i) { b.left = b.dur * (i ? 0.35 : 0.7); });
s.jh.region = 2; s.jh.clock = 5000;
var half = function () { return 0.5; };
s.jh.allies.yan.gear.weapon = G.srMakeItem(s, 6, "weapon", "sword", 205, half, "sword");
s.inventory.push(G.srMakeItem(s, 6, "armor", "misty", 180, half, "misty"));
["Hua Yan (Burning Sun Elder) breaks through to Spirit Severing!", "Bounty done: Escort the silk barge, +22.4K taels.", "You take the robes of the Azure Sword Sect: +20% ATK everywhere.", "Arena: your team takes rank 7 (+61.9K taels, +15 Imperial Court).",
  "You share a campfire with Scholar Wen (Hanlin Academician): affinity +15.", "Quest: The Salt Caravan, escort it."].forEach(function (m, i) { s.jh.news.push({ c: 4000 - i * 300, msg: m, type: i % 4 === 3 ? "info" : "win" }); });
var save = G.serialize(s);
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("jhShot")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("jhShot", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1500);
  var clean = () => page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll("#modal:not(.hidden)").forEach(m => m.classList.add("hidden")); });
  await clean();
  await page.click("#tab-jianghu"); await page.waitForTimeout(300);
  await page.evaluate(() => window.__idleJhLoc("sects")); await page.waitForTimeout(300);
  await page.evaluate(() => { var e = document.getElementById("view-jianghu"); var hd = document.querySelector("header.top").getBoundingClientRect().bottom; window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - hd - 34); });
  await clean(); await page.waitForTimeout(300);
  var info = await page.evaluate(() => ({ regions: document.querySelectorAll(".jh-region").length, locs: document.querySelectorAll(".jh-locbtn").length, sects: document.querySelectorAll(".jh-sect").length,
    res: document.querySelectorAll("#jh-res .jh-slot").length, roster: document.querySelectorAll(".jh-card").length, jobs: document.querySelectorAll(".jh-job").length,
    tabVisible: !document.getElementById("tab-jianghu").classList.contains("hidden"), overflowX: document.documentElement.scrollWidth > window.innerWidth }));
  await page.screenshot({ path: P + "/screenshot-jianghu-main.png" });
  // an inn with heroes (Imperial Capital)
  await page.evaluate(() => { var G = window.IdleGame, s = window.__idleState(); s.jh.region = 3; s.jh.rumour = { wen: 1 }; window.__idleJhLoc("inn"); });
  await page.waitForTimeout(400); await clean();
  info.innHeroes = await page.evaluate(() => document.querySelectorAll(".jh-hero").length);
  await page.screenshot({ path: P + "/screenshot-jianghu-inn.png" });
  // an ally's page
  await page.evaluate(() => { window.__idleState().jh.region = 2; window.__idleJhLoc("sects"); window.__idleJhAlly("yan"); });
  await page.waitForTimeout(500); await clean();
  info.ally = await page.evaluate(() => { var c = document.getElementById("jh-ally-card"), r = c.getBoundingClientRect(); return { shown: !document.getElementById("jh-ally-modal").classList.contains("hidden"), h: Math.round(r.height), gear: c.querySelectorAll(".jh-gear").length, fx: !!c.querySelector(".item-fx"), sup: /opening strike/.test(c.textContent) }; });
  await page.screenshot({ path: P + "/screenshot-jianghu-ally.png" });
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  // the Jianghu line in the Tribulation stat display
  await page.click("#tab-tribulation"); await page.waitForTimeout(500);
  await page.evaluate(() => { var e = document.getElementById("trib-jh"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 500); });
  await clean(); await page.waitForTimeout(300);
  info.tribLine = await page.evaluate(() => { var e = document.querySelector("#trib-jh .fx-line"); return e ? e.innerText : null; });
  info.mainLine = await page.evaluate(() => { var e = document.querySelector("#main-jh .fx-line"); return e ? e.innerText : null; });
  await page.screenshot({ path: P + "/screenshot-jianghu-trib.png" });
  console.log(JSON.stringify(info, null, 1)); console.log("errors: " + JSON.stringify(errs));
  await browser.close();
  var bad = errs.length || info.regions !== 6 || !info.tabVisible || info.overflowX || !info.ally.shown || !info.tribLine || !info.mainLine || info.roster !== 12;
  console.log(bad ? "FAIL" : "OK: screenshot-jianghu-main / -inn / -ally / -trib .png written"); process.exit(bad ? 1 : 0);
})();
