// Firefox 1920x1080 walk-through of Secret Realms on the 10258 fixture. `node tools/sr-firefox-shots.js final sword` writes screenshot-secret-realms-*.png; `tmp` writes screenshot-tmp-*.png.
var fs = require("fs"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = require("path").resolve(__dirname, ".."), OUT = process.argv[2] || "tmp", realm = process.argv[3] || "blood";
var save = Buffer.from(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim(), "base64").toString("utf8");
function nm(n) { return OUT === "final" ? P + "/screenshot-secret-realms-" + n + ".png" : P + "/screenshot-tmp-" + n + ".png"; }
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sL")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sL", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1500);
  await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll(".modal:not(.hidden)").forEach(m => m.classList.add("hidden")); window.__idleShowTab("cultivate"); window.__idleShowCult("sr"); var s = window.__idleState(); s.sr.keys = 5; });
  await page.waitForTimeout(800);
  async function top() { await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; var e = document.getElementById("sr-view"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70); }); await page.waitForTimeout(400); }
  await top(); await page.screenshot({ path: nm("select") });
  await page.click(".sr-card[data-realm='" + realm + "'] .sr-enter"); await page.waitForTimeout(300);
  async function ff(target) {
    await page.evaluate((target) => {
      var G = window.IdleGame, s = window.__idleState();
      for (var k = 0; k < 600; k++) {
        var r = s.sr.run; if (!r) break;
        if (target === "boss" && r.row === G.srMapOf(r).length - 1 && r.fight && !r.fight.done) break;
        if (target === "mid" && r.row >= 5 && !r.room && !(r.fight && !r.fight.done)) break;
        if (r.fight && !r.fight.done) { for (var j = 0; j < 50 && r.fight && !r.fight.done; j++) G.srFightStep(s, 0.1); continue; }
        G.srAutoPick(s);
      }
    }, target);
  }
  await ff("mid"); await page.waitForTimeout(600); await top(); await page.screenshot({ path: nm("map") });
  await ff("boss"); await page.waitForTimeout(6000); await top(); await page.screenshot({ path: nm("fight") });
  await ff("claim"); await page.waitForTimeout(800);
  var info = await page.evaluate(() => { var c = window.__idleState().sr.claim; return c && { outcome: c.outcome, items: (c.items || []).map(i => i.rarity + ":" + i.name) }; });
  await top(); await page.screenshot({ path: nm("rewards") });
  console.log(JSON.stringify(info));
  console.log(JSON.stringify(await page.evaluate(() => ({ ox: document.documentElement.scrollWidth > window.innerWidth }))));
  console.log("errors:", errs); var bad = errs.length || !info || info.outcome === undefined;
  await browser.close(); console.log(bad ? "FAIL" : "OK: Secret Realms Firefox walk-through (select, map, boss, spoils) without console errors"); process.exit(bad ? 1 : 0);
})();
