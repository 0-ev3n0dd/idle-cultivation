// Firefox 1920x1080 file:// shots for the v9.1 Secret Realm reward / treasure rework.
// `node tools/sr-rewards-v2-shots.js` writes screenshot-sr-rewards-v2.png (a frontier-tier claim) and screenshot-sr-item-effects.png
// (the Equipment panel with realm treasures, their effect lines and a hovered item tooltip). Uses test-fixtures/user-save-24993.txt
// when present, otherwise the synthetic stand-in from tools/sr-fixture.js.
var fs = require("fs"), path = require("path"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = path.resolve(__dirname, ".."), G = require(P + "/game.js"), SF = require("./sr-fixture.js");
var b = SF.build(G, 24993), s = b.s, half = function () { return 0.5; };
G.SLOTS.forEach(function (sl) { s.equipped[sl] = G.srMakeItem(s, sl === "armor" ? 7 : 6, sl, "misty", 561, half, "misty"); });
s.inventory = [G.srMakeItem(s, 6, "weapon", "star", 1000, half, "star"), G.srMakeItem(s, 5, "armor", "blood", 251, half, "blood"), G.srMakeItem(s, 6, "talisman", "void", 561, half, "void"),
  G.srMakeItem(s, 5, "weapon", "sword", 100, half, "sword")];
s.sr.keys = 5; s.sr.claim = null; s.sr.run = null;
var save = G.serialize(s);
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("sV2")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sV2", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1500);
  var clean = () => page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll(".modal:not(.hidden)").forEach(m => m.classList.add("hidden")); });
  await clean();
  // 1) a frontier claim: run the recommended misty tier to the end (smart play), then show the spoils
  var info = await page.evaluate(() => {
    var G = window.IdleGame, s = window.__idleState(), R = G.findSrRealm("misty"), rec = G.srRecommended(s, R);
    window.__idleShowTab("cultivate"); window.__idleShowCult("sr");
    var c = null; for (var i = 0; i < 6 && !(c && c.outcome === "clear"); i++) { s.sr.claim = null; s.sr.seed = 4242 + i; c = G.simulateSrRun(s, "misty", rec, { smart: true, think: 1.5 }); }
    window.__idleRender && window.__idleRender(true);
    return { rec: rec, outcome: c && c.outcome, qi: c && c.qiPills, enh: c && c.enhPills, sc: c && c.scrolls, m: c && c.mastery, mult: c && c.mult, chal: c && c.chal, pot: c && c.pot, items: c && c.items.map(i => i.rarity + " " + i.name + " T" + i.tier) };
  });
  await page.waitForTimeout(700); await clean();
  await page.evaluate(() => { var e = document.getElementById("sr-view"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: P + "/screenshot-sr-rewards-v2.png" });
  var claimTxt = await page.evaluate(() => { var e = document.querySelector(".sr-claim-card"); return e ? e.innerText : ""; });
  // 2) the Equipment panel with realm treasures + a hovered tooltip
  await page.evaluate(() => { window.__idleShowCult("cult"); window.__idleRender && window.__idleRender(true); });
  await page.waitForTimeout(600); await clean();
  await page.evaluate(() => { var e = document.getElementById("equipped"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 150); });
  await page.waitForTimeout(400);
  await page.hover("#equipped .slot.has-tip >> nth=1"); await page.waitForTimeout(500);
  await page.screenshot({ path: P + "/screenshot-sr-item-effects.png" });
  var gearTxt = await page.evaluate(() => ({ fx: Array.prototype.map.call(document.querySelectorAll("#equipped .item-fx, #inventory .item-fx"), e => e.textContent), tip: (document.querySelectorAll("#equipped .slot.has-tip")[1] || {}).getAttribute && document.querySelectorAll("#equipped .slot.has-tip")[1].getAttribute("data-tip"),
    ox: document.documentElement.scrollWidth > window.innerWidth }));
  var bad = errs.length || info.outcome !== "clear" || /NaN|Infinity/.test(claimTxt + JSON.stringify(gearTxt)) || gearTxt.fx.length < 5 || gearTxt.ox;
  console.log(JSON.stringify(info)); console.log(claimTxt.replace(/\n+/g, " | ").slice(0, 900)); console.log(JSON.stringify(gearTxt, null, 1).slice(0, 2500));
  console.log("errors:", errs, b.synthetic ? "(synthetic 24993 stand-in)" : "(real 24993 fixture)");
  await browser.close(); console.log(bad ? "FAIL" : "OK: screenshot-sr-rewards-v2.png and screenshot-sr-item-effects.png written"); process.exit(bad ? 1 : 0);
})();
