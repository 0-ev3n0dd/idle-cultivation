// v9 overhaul: Firefox 1920x1080 over file:// on the 10258 fixture (the user's setup). Writes
//   screenshot-v9-path-panel.png, screenshot-v9-header-chip.png, screenshot-v9-sr-suppression.png, screenshot-v9-power-breakdown.png,
//   screenshot-v9-main-duel.png, screenshot-v9-path-collapsed.png
// `node tools/overhaul-firefox-shots.js [final|tmp] [chromium]` (tmp → screenshot-tmp-v9-*.png)
var fs = require("fs"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = require("path").resolve(__dirname, ".."), OUT = process.argv[2] || "final", KIND = process.argv[3] || "firefox";
var save = Buffer.from(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim(), "base64").toString("utf8");
function nm(n) { return P + "/screenshot-" + (OUT === "final" ? "" : "tmp-") + (KIND === "firefox" ? "" : KIND + "-") + "v9-" + n + ".png"; }
(async function () {
  var browser = KIND === "firefox" ? await pw.firefox.launch({ headless: true }) : await pw.chromium.launch({ headless: true, executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sL")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); localStorage.removeItem("idleCultivation.pathCollapsed"); sessionStorage.setItem("sL", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1800);
  var toast = await page.evaluate(() => Array.prototype.map.call(document.querySelectorAll("#toasts .toast"), t => t.textContent.replace(/\s+/g, " ").trim()));
  await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll(".modal:not(.hidden)").forEach(m => m.classList.add("hidden")); window.__idleShowTab("cultivate"); window.__idleShowCult("cult"); window.scrollTo(0, 0); });
  await page.waitForTimeout(700);
  // 1. header chip (clip of the header) and 2. the Path panel
  var chip = await page.locator("#res-path").boundingBox();
  await page.screenshot({ path: nm("header-chip"), clip: { x: 0, y: 0, width: 1920, height: Math.ceil(Math.max(chip.y + chip.height + 16, 120)) } });
  await page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; });
  await page.screenshot({ path: nm("path-panel") });
  // 3. power breakdown (the panel's right column, scrolled into view)
  var pb = await page.locator("#path-power").boundingBox();
  await page.screenshot({ path: nm("power-breakdown"), clip: { x: Math.max(0, pb.x - 12), y: Math.max(0, pb.y - 12), width: Math.min(1920 - pb.x + 12, pb.width + 24), height: Math.min(1080, pb.height + 24) } });
  // 4. main duel with Heavenly Depth (scroll to Martial Trials)
  await page.evaluate(() => { var e = document.getElementById("enemy-card"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 160); document.getElementById("toasts").innerHTML = ""; });
  await page.waitForTimeout(500); await page.screenshot({ path: nm("main-duel") });
  // 5. collapsed Path panel
  await page.evaluate(() => window.scrollTo(0, 0)); await page.click("#path-toggle"); await page.waitForTimeout(400);
  var collapsed = await page.evaluate(() => ({ collapsed: document.getElementById("path-panel").classList.contains("collapsed"), stored: localStorage.getItem("idleCultivation.pathCollapsed"), h: document.getElementById("path-panel").getBoundingClientRect().height }));
  await page.screenshot({ path: nm("path-collapsed"), clip: { x: 0, y: 0, width: 1920, height: 400 } });
  await page.click("#path-toggle"); await page.waitForTimeout(300);
  // 6. Secret Realm suppression readout (select view)
  // Misty at Tier 1 (4 realms below this True Immortal: 65% gets through) next to the others at their recommended tiers
  await page.evaluate(() => { window.IdleGame.selectSrTier(window.__idleState(), "misty", 1); window.__idleShowCult("sr"); document.getElementById("toasts").innerHTML = ""; });
  await page.waitForTimeout(700);
  await page.evaluate(() => { var e = document.querySelector(".sr-card[data-realm='misty']"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 90); document.getElementById("toasts").innerHTML = ""; });
  await page.waitForTimeout(500); await page.screenshot({ path: nm("sr-suppression") });
  var readout = await page.evaluate(() => Array.prototype.map.call(document.querySelectorAll(".sr-card .sr-supp"), e => e.textContent.replace(/\s+/g, " ").trim()));
  var layout = await page.evaluate(() => ({ overflowX: document.documentElement.scrollWidth > window.innerWidth, chip: document.getElementById("path-chip-goal").textContent + " | " + document.getElementById("path-chip-sub").textContent,
    rows: document.querySelectorAll(".path-table tbody tr").length, adv: document.querySelectorAll(".path-adv").length, blockers: document.querySelectorAll(".path-block").length }));
  // chip click opens / scrolls to the panel (after collapsing it)
  await page.evaluate(() => { window.__idleShowCult("cult"); }); await page.click("#path-toggle"); await page.waitForTimeout(200); await page.click("#res-path"); await page.waitForTimeout(500);
  var reopened = await page.evaluate(() => !document.getElementById("path-panel").classList.contains("collapsed"));
  console.log("load toast:", JSON.stringify(toast));
  console.log("layout:", JSON.stringify(layout), "collapse:", JSON.stringify(collapsed), "chip reopens:", reopened);
  console.log("suppression readouts:\n  " + readout.join("\n  "));
  console.log("errors:", errs);
  var bad = errs.length || layout.overflowX || !collapsed.collapsed || collapsed.stored !== "1" || !reopened || readout.length !== 5 || layout.rows < 6;
  await browser.close(); console.log(bad ? "FAIL" : "OK: v9 " + KIND + " shots at 1920x1080 over file:// without console errors"); process.exit(bad ? 1 : 0);
})();
