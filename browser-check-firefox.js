#!/usr/bin/env node
/* Firefox check for the torn parchment edges (Firefox has no -webkit-mask-box-image; the game builds the 9-slice from
   standard multi-layer masks instead). Loads the real stage-10258 save at 1920×1080 in Firefox and in Chrome, asserts
   the torn mask is present on panels / header cards / seals / portraits, absent where it should be off (children,
   locked seals), every ribbon title centred on the ribbon band at 1920 and 1024 wide (ribbon-check.js), no console
   errors or horizontal scroll, and writes
   screenshot-firefox-cultivate.png, screenshot-firefox-nine-heavens.png (+ screenshot-chrome-*.png for comparison).
   Needs playwright-core and a Playwright Firefox build (npx playwright@<playwright-core version> install firefox). */
"use strict";
var path = require("path"), fs = require("fs");
var pw = null, ribbons = require("./ribbon-check.js");
["playwright-core", "playwright", "/usr/local/lib/node_modules/playwright-core"].some(function (m) { try { pw = require(m); return true; } catch (e) { return false; } });
if (!pw) { console.log("SKIP: playwright not available"); process.exit(0); }
var chromeExe = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(function (p) { return fs.existsSync(p); })[0];
var save = Buffer.from(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-10258.txt"), "utf8").trim(), "base64").toString("utf8");
var url = "file://" + path.join(__dirname, "index.html");

function probe() {
  function urls(el, ps) { if (!el) return -1; var m = getComputedStyle(el, ps || null).maskImage || ""; return m === "none" ? 0 : m.split("url(").length - 1; }
  var q = function (s) { return document.querySelector(s); };
  // throwaway probes for the "off" cases
  var wrap = document.createElement("div"); wrap.innerHTML = "<span class='sk-seal'>x</span><div class='locked'><span class='sk-seal'>y</span></div>";
  q(".panel").appendChild(wrap);
  var r = { panelBefore: urls(q(".panel"), "::before"), panel: urls(q(".panel")), panelChild: urls(q(".panel h2")), res: urls(q(".res")), seal: urls(q(".seal")),
    portrait: urls(q(".portrait")), skSeal: urls(wrap.children[0]), lockedSeal: urls(wrap.querySelector(".locked .sk-seal")),
    composite: getComputedStyle(q(".res")).maskComposite.split(",")[0].trim(), overflowX: document.documentElement.scrollWidth > window.innerWidth };
  wrap.remove();
  return r;
}

async function run(kind) {
  var browser;
  try { browser = kind === "firefox" ? await pw.firefox.launch({ headless: true }) : await pw.chromium.launch({ headless: true, executablePath: chromeExe, args: ["--no-sandbox"] }); }
  catch (e) { console.log("SKIP " + kind + ": " + e.message.split("\n")[0]); return null; }
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sFx")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sFx", "1"); } }, save);
  await page.goto(url);
  await page.waitForTimeout(1500);
  await page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  var cult = await page.evaluate(probe);
  await page.screenshot({ path: path.join(__dirname, "screenshot-" + kind + "-cultivate.png") });
  // v9.5 Unified Combat: the stage skill bar and the Combat Book (per-mode tabs) render without errors or overflow
  var cb = await page.evaluate(function () {
    var h = document.getElementById("cb-bar-main"), o = { bar: !!h, btns: h ? h.querySelectorAll("button[data-cbq]").length : 0 };
    window.__idleOpenBook("trib"); var card = document.getElementById("cb-book-card");
    o.tabs = card.querySelectorAll(".cb-tab").length; o.cards = card.querySelectorAll(".r2-card").length; o.open = !document.getElementById("cb-book-modal").classList.contains("hidden");
    o.overflowX = document.documentElement.scrollWidth > window.innerWidth; window.__idleOpenBook(false);
    o.closed = document.getElementById("cb-book-modal").classList.contains("hidden"); return o;
  });
  await page.waitForTimeout(300);
  await page.click("#tab-tribulation"); await page.click("#sub-nh");
  await page.waitForTimeout(2500);
  await page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; });
  var nh = await page.evaluate(function () {
    var m = getComputedStyle(document.querySelector("#nh-view"), "::before").maskImage || "";
    return { nhPanelBefore: m === "none" ? 0 : m.split("url(").length - 1, overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });
  await page.screenshot({ path: path.join(__dirname, "screenshot-" + kind + "-nine-heavens.png") });
  var rb = await ribbons.checkRibbons(page, kind + "@1920");
  await page.setViewportSize({ width: 1024, height: 900 }); await page.waitForTimeout(300);
  var rb2 = await ribbons.checkRibbons(page, kind + "@1024");
  await browser.close();
  return { cult: cult, nh: nh, cb: cb, ribbonFails: rb.fails.concat(rb2.fails), ribbonSummary: rb.summary, errors: errors, version: browser.version && browser.version() };
}

/* v9.5.1: an open <select> must survive the refresh loop. The Jianghu ally card re-rendered its innerHTML every ~0.5 s while the ally
   trains, which closed the "Equip from bag…" dropdown before a pick. Opens the gear select, waits > 2 s of ticks, checks it is the
   same attached + focused element, picks an item and checks the ally wears it. Also: the Court Raid level box keeps focus while typing. */
function gearSave() {
  var G = require("./game.js");
  var s = G.importSave(fs.readFileSync(path.join(__dirname, "test-fixtures", "user-save-10258.txt"), "utf8").trim());
  G.checkJhUnlock(s); G.checkNhUnlock(s); s.nh.unlocked = true; s.nh.unseen = false; s.nh.best = Math.max(s.nh.best || 0, 60); s.jh.unseen = false; s.jh.region = G.JH_ALLY_BY_ID.chen.region; G.jhRecruit(s, "chen", true);
  var a = s.jh.allies.chen; a.prog = 0.3; a.gear = { weapon: null, armor: null, talisman: null };
  var seed = 7, rng = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (var i = 0; i < 40 && s.inventory.filter(function (x) { return x.slot === "weapon"; }).length < 4; i++) s.inventory.push(G.generateItem(s, 5000, rng, true));
  return G.serialize(s);
}
async function gearCheck() {
  var browser = await pw.firefox.launch({ headless: true });
  var errors = [], ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  page.on("console", function (m) { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", function (e) { errors.push(String(e)); });
  await page.addInitScript(function (s) { if (!sessionStorage.getItem("sGear")) { var d = JSON.parse(s); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("sGear", "1"); } }, gearSave());
  await page.goto(url); await page.waitForTimeout(1200);
  await page.evaluate(function () { document.getElementById("toasts").innerHTML = ""; var m = document.getElementById("modal"); if (m) m.classList.add("hidden"); });
  await page.click("#tab-jianghu"); await page.waitForTimeout(300);
  await page.evaluate(function () { window.__idleJhAlly("chen"); }); await page.waitForTimeout(400);
  var sel = page.locator("#jh-ally-card select[data-jh-eq]").first();
  var r = { found: await sel.count() };
  if (r.found) {
    await sel.scrollIntoViewIfNeeded();
    var before = await page.evaluate(function () { var c = document.getElementById("jh-ally-card"); return c.innerHTML.length; });
    await sel.click(); // opens the native dropdown and focuses it
    await page.evaluate(function () { window.__gearSel = document.querySelector("#jh-ally-card select[data-jh-eq]"); window.__gearProg0 = window.__idleState().jh.allies.chen.prog; });
    await page.waitForTimeout(2600);
    Object.assign(r, await page.evaluate(function () {
      var g = window.__gearSel; return { attached: g.isConnected, focused: document.activeElement === g, sameAsNow: document.querySelector("#jh-ally-card select[data-jh-eq]") === g, ticked: window.__idleState().jh.allies.chen.prog > window.__gearProg0 };
    }));
    var pick = await page.evaluate(function () { var g = window.__gearSel; return g.options.length > 1 ? g.options[1].value : null; });
    r.pick = pick;
    // pick on the very element that was opened (a rebuilt panel would have detached it)
    var hnd = await page.evaluateHandle(function () { return window.__gearSel; });
    try { await hnd.asElement().selectOption(pick, { timeout: 3000 }); r.picked = true; } catch (e) { r.picked = false; }
    await page.waitForTimeout(600);
    Object.assign(r, await page.evaluate(function (id) {
      var s = window.__idleState(), a = s.jh.allies.chen, w = a.gear.weapon;
      return { equipped: !!w && String(w.id) === String(id), leftBag: !s.inventory.some(function (x) { return String(x.id) === String(id); }), shown: !!w && document.getElementById("jh-ally-card").textContent.indexOf(w.name) >= 0,
        blurred: document.activeElement === document.body || !document.activeElement || document.activeElement.tagName !== "SELECT" };
    }, pick));
    // after the pick the card refreshes again (live progress keeps updating)
    var h1 = await page.evaluate(function () { return document.getElementById("jh-ally-card").innerHTML; }); await page.waitForTimeout(1200);
    r.refreshes = (await page.evaluate(function () { return document.getElementById("jh-ally-card").innerHTML; })) !== h1;
    r.htmlLen = before;
  }
  await page.screenshot({ path: path.join(__dirname, "screenshot-firefox-ally-gear.png") });
  // the same guard on the Court Raid panels: a forced full refresh (render(true) resets every raid signature) must not replace the
  // level box being typed in or an open Battle Scroll select
  await page.evaluate(function () { window.__idleJhAlly(false); var s = window.__idleState(); s.nh.unlocked = true; });
  await page.click("#tab-tribulation"); await page.click("#sub-nh"); await page.waitForTimeout(300);
  await page.evaluate(function () { window.__idleShowNh && window.__idleShowNh("raids"); }); await page.waitForTimeout(500);
  var lv = page.locator("#r2-lvin");
  r.raid = { lvin: await lv.count() };
  if (r.raid.lvin) {
    await lv.click(); await lv.fill("12");
    await page.evaluate(function () { window.__lv = document.getElementById("r2-lvin"); window.__idleRender(); window.__idleRender(); });
    await page.waitForTimeout(800);
    Object.assign(r.raid, await page.evaluate(function () { var e = window.__lv; return { lvKept: e.isConnected && document.activeElement === e && e.value === "12" }; }));
    await page.evaluate(function () { document.activeElement.blur(); });
    var rs = page.locator("#r2-scroll select").first();
    if (await rs.count()) {
      await rs.click();
      await page.evaluate(function () { window.__rs = document.querySelector("#r2-scroll select"); window.__idleRender(); window.__idleRender(); });
      await page.waitForTimeout(1500);
      Object.assign(r.raid, await page.evaluate(function () { var e = window.__rs; return { scrollSelKept: e.isConnected && document.activeElement === e }; }));
      await page.evaluate(function () { document.activeElement.blur(); });
    } else r.raid.scrollSelKept = "none";
  }
  await browser.close();
  r.errors = errors;
  return r;
}

(async function () {
  var fails = [];
  var ff = await run("firefox");
  if (!ff) { console.log("SKIP: Firefox for Playwright is not installed"); process.exit(0); }
  var ch = chromeExe ? await run("chrome") : null;
  [["firefox", ff], ["chrome", ch]].forEach(function (x) {
    var n = x[0], r = x[1];
    if (!r) return;
    console.log(n + ": " + JSON.stringify(r.cult) + " " + JSON.stringify(r.nh) + " combat book " + JSON.stringify(r.cb));
    if (!r.cb.bar || r.cb.btns < 4 || r.cb.tabs !== 6 || r.cb.cards < 10 || !r.cb.open || !r.cb.closed || r.cb.overflowX) fails.push(n + ": Unified Combat skill bar / Combat Book: " + JSON.stringify(r.cb));
    var c = r.cult;
    if (c.panelBefore !== 8 || c.res !== 8 || c.seal !== 8 || c.portrait !== 8 || c.skSeal !== 8 || r.nh.nhPanelBefore !== 8) fails.push(n + ": torn mask missing: " + JSON.stringify(c) + " " + JSON.stringify(r.nh));
    if (c.panel !== 0 || c.panelChild !== 0 || c.lockedSeal !== 0) fails.push(n + ": torn mask leaked onto an element that should have none: " + JSON.stringify(c));
    if (c.composite !== "subtract") fails.push(n + ": mask-composite not applied: " + c.composite);
    if (c.overflowX || r.nh.overflowX) fails.push(n + ": horizontal overflow at 1920px");
    console.log(n + " ribbon titles (dx/dy px from band centre): " + r.ribbonSummary.join(" | "));
    fails = fails.concat(r.ribbonFails);
    if (r.errors.length) fails.push(n + ": console errors: " + r.errors.join(" | "));
  });
  var gc = await gearCheck();
  console.log("firefox ally gear select: " + JSON.stringify(gc));
  if (!gc.found || !gc.picked || !gc.attached || !gc.focused || !gc.sameAsNow || !gc.ticked || !gc.pick || !gc.equipped || !gc.leftBag || !gc.shown || !gc.blurred || !gc.refreshes || !gc.raid || !gc.raid.lvKept || gc.raid.scrollSelKept !== true || gc.errors.length)
    fails.push("firefox: Jianghu ally gear select closes on refresh or does not equip: " + JSON.stringify(gc));
  if (fails.length) { console.log("FAIL:\n" + fails.join("\n")); process.exit(1); }
  console.log("OK: torn edges present and ribbon titles centred in Firefox" + (ch ? " and Chrome" : "") + "; screenshots written.");
})();
