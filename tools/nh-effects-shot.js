// Firefox 1920x1080 file:// shot for v9.2 (realm treasure effects in every mode).
// `node tools/nh-effects-shot.js` writes screenshot-nh-effects.png: the Nine Heavens tab with a live floor fight and the
// "Realm gear effects" line (mixed T561 layout: Starfall weapon, Mist-Veil armour, Void talisman). Uses the 24993 stand-in
// from tools/sr-fixture.js (or test-fixtures/user-save-24993.txt when present).
var path = require("path"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = path.resolve(__dirname, ".."), G = require(P + "/game.js"), SF = require("./sr-fixture.js");
var s = SF.build(G, 24993).s, half = function () { return 0.5; };
s.equipped.weapon = G.srMakeItem(s, 6, "weapon", "star", 561, half, "star");
s.equipped.armor = G.srMakeItem(s, 6, "armor", "misty", 561, half, "misty");
s.equipped.talisman = G.srMakeItem(s, 6, "talisman", "void", 561, half, "void");
s.nh.unlocked = true; s.nh.unseen = false; s.nh.best = 64; s.nh.sel = 65; s.nh.auto = false;
s.sr.claim = null; s.sr.run = null;
var save = G.serialize(s);
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("nhFx")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("nhFx", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1500);
  await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll(".modal:not(.hidden)").forEach(m => m.classList.add("hidden")); });
  await page.click("#tab-tribulation"); await page.click("#sub-nh"); await page.waitForTimeout(400);
  await page.click("#nh-start"); await page.waitForTimeout(3500);
  await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; var e = document.getElementById("nh-view"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70); });
  await page.waitForTimeout(300);
  var info = await page.evaluate(() => { var e = document.querySelector("#nh-fx .fx-line"), r = e && e.getBoundingClientRect();
    return { line: e ? e.innerText : null, visible: !!(r && r.width > 0 && r.bottom <= window.innerHeight && r.top >= 0), press: document.getElementById("nh-press-text").textContent,
      log: Array.prototype.slice.call(document.querySelectorAll("#nh-log li"), 0, 6).map(l => l.textContent), overflowX: document.documentElement.scrollWidth > window.innerWidth }; });
  await page.screenshot({ path: P + "/screenshot-nh-effects.png" });
  console.log(JSON.stringify(info, null, 1)); console.log("errors: " + JSON.stringify(errs));
  await browser.close();
  var bad = errs.length || !info.line || !info.visible || info.overflowX;
  console.log(bad ? "FAIL" : "OK: screenshot-nh-effects.png written"); process.exit(bad ? 1 : 0);
})();
