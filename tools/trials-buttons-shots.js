// Martial Trials "Best" / "Most efficient" buttons: Firefox (default) or Chrome at 1920x1080 over file:// on the 10258 save.
// Writes screenshot-trials-buttons.png (firefox) / screenshot-chrome-trials-buttons.png. `node tools/trials-buttons-shots.js [firefox|chromium]`
var fs = require("fs"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = require("path").resolve(__dirname, ".."), KIND = process.argv[2] || "firefox";
var save = Buffer.from(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim(), "base64").toString("utf8");
(async function () {
  var browser = KIND === "firefox" ? await pw.firefox.launch({ headless: true }) : await pw.chromium.launch({ headless: true, executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sL")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); localStorage.setItem("idleCultivation.pathCollapsed", "1"); sessionStorage.setItem("sL", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1800);
  // a player who wandered back to stage 9,000 with Push on: both buttons live
  await page.evaluate(() => { var s = window.__idleState(), G = window.IdleGame; document.getElementById("toasts").innerHTML = ""; document.querySelectorAll(".modal:not(.hidden)").forEach(m => m.classList.add("hidden"));
    window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); G.setStage(s, 9000); s.combat.autoPush = true; window.__idleRender && window.__idleRender(true); });
  await page.waitForTimeout(1200);
  function read() { return page.evaluate(() => { var q = id => document.getElementById(id), s = window.__idleState(), sub = q("stage-eff-sub");
    return { stage: s.combat.stage, max: s.combat.maxStage, push: s.combat.autoPush, best: q("stage-best-sub").textContent, eff: sub.textContent, bestDis: q("stage-best").disabled, effDis: q("stage-eff").disabled, effOn: q("stage-eff").classList.contains("on"),
      tip: q("stage-eff").title, clipped: sub.scrollWidth > sub.clientWidth + 1 || q("stage-best-sub").scrollWidth > q("stage-best-sub").clientWidth + 1, overflowX: document.documentElement.scrollWidth > window.innerWidth,
      h: q("stage-jumps").getBoundingClientRect().height, nan: /NaN|Infinity|undefined/.test(q("stage-jumps").textContent + q("stage-eff").title) }; }); }
  var before = await read();
  await page.evaluate(() => { var e = document.querySelector(".cult-pane h2"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 150); document.getElementById("toasts").innerHTML = ""; });
  await page.waitForTimeout(500);
  var name = KIND === "firefox" ? "screenshot-trials-buttons.png" : "screenshot-chrome-trials-buttons.png";
  await page.screenshot({ path: P + "/" + name });
  await page.click("#stage-eff"); await page.waitForTimeout(400); var afterEff = await read();
  await page.click("#stage-best"); await page.waitForTimeout(400); var afterBest = await read();
  await page.setViewportSize({ width: 1024, height: 900 }); await page.waitForTimeout(500); var narrow = await read();
  console.log("before:", JSON.stringify(before)); console.log("after Most efficient:", JSON.stringify(afterEff)); console.log("after Best:", JSON.stringify(afterBest)); console.log("1024px:", JSON.stringify(narrow));
  console.log("errors:", errs);
  var effStage = +before.eff.replace(/^Stage ([\d,]+).*/, "$1").replace(/,/g, "");
  var bad = errs.length || before.overflowX || before.clipped || before.nan || before.bestDis || before.effDis || afterEff.stage !== effStage || afterEff.push || !afterEff.effOn || !afterEff.effDis ||
    afterBest.stage !== afterBest.max || afterBest.push || !afterBest.bestDis || narrow.overflowX || narrow.nan;
  await browser.close(); console.log(bad ? "FAIL" : "OK: trials buttons in " + KIND + " (" + name + ")"); process.exit(bad ? 1 : 0);
})();
