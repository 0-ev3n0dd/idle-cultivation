// Firefox 1920x1080 file:// shots for v9.4 Court Raids.
// `node tools/raid-shots.js` writes screenshot-raid-fight.png (a live fight with a telegraph on the cast bar),
// screenshot-raid-build.png (the build screen: skill pool, loadout, resonances, party) and
// screenshot-raid-scroll.png (the Battle Scroll, edicts, reward preview, relics and treasury). Uses the real stage-10258 save.
var path = require("path"), fs = require("fs"), pw = require("/usr/local/lib/node_modules/playwright-core");
var P = path.resolve(__dirname, ".."), G = require(P + "/game.js");
var s = G.importSave(fs.readFileSync(P + "/test-fixtures/user-save-10258.txt", "utf8").trim());
G.checkJhUnlock(s); G.checkNhUnlock(s); G.checkSrUnlock(s); s.jh.unseen = false; s.nh.unseen = false; s.sr.unseen = false;
s.nh.unlocked = true; s.nh.best = Math.max(s.nh.best || 0, 60);
function give(id) { s.jh.region = G.JH_ALLY_BY_ID[id].region; G.jhRecruit(s, id, true); }
["chen", "ling", "mo", "hu", "xiaoyu", "bai", "yan"].forEach(give);
s.jh.allies.yan.realm = 6; s.jh.allies.bai.realm = 5; s.jh.allies.ling.realm = 5; s.jh.allies.mo.realm = 4;
var r2 = G.raid2(s);
// a mid-game kit: most techniques known and some levelled, a few clears, a grown Scroll, three allies in the party
G.RAID_SKILLS.forEach(function (d, i) { if (i % 6 !== 5) r2.skills[d.id] = { lv: 1 + (i % 4), rar: i % 3, xp: 0, m: 0 }; });
r2.stats.wins = 26; r2.stats.fights = 31; r2.best = { erlang: 14, xiwangmu: 11, leigong: 9, ziwei: 6, nezha: 8, aoguang: 4 };
["rTact1", "rTact2"].forEach(function (a) { s.achievements[a] = s.achievements[a] || Date.now(); });
r2.stats.bands = { b0: 1 };
G.raidSetLoadout(s, ["slash", "thousand", "courtBreak", "needle", "flameLotus", "guard", "pureHeart", "sweep"], "heavenSplit");
G.raidApplySuggest(s);
G.raidSetParty(s, ["yan", "bai", "ling", "mo"]);
r2.sel = "xiwangmu";
var save = G.serialize(s);
(async function () {
  var browser = await pw.firefox.launch({ headless: true });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errs = []; page.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); page.on("pageerror", e => errs.push(String(e.stack)));
  await page.addInitScript(function (x) { if (!sessionStorage.getItem("rShot")) { var d = JSON.parse(x); d.lastSaved = Date.now(); localStorage.setItem("idleCultivation.save.v1", JSON.stringify(d)); sessionStorage.setItem("rShot", "1"); } }, save);
  await page.goto("file://" + P + "/index.html"); await page.waitForTimeout(1500);
  var clean = () => page.evaluate(() => { document.getElementById("toasts").innerHTML = ""; document.querySelectorAll("#modal:not(.hidden)").forEach(m => m.classList.add("hidden")); });
  await clean();
  await page.click("#tab-tribulation"); await page.waitForTimeout(300);
  await page.evaluate(() => window.__idleShowNh("raids")); await page.waitForTimeout(400);
  var top = () => page.evaluate(() => { var e = document.getElementById("nh-pane-raids"); var hd = document.querySelector("header.top").getBoundingClientRect().bottom; window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - hd - 10); });
  // live fight: select xiwangmu, auto-suggest the loadout, start, run the engine until a telegraph is on the cast bar
  var info = await page.evaluate(() => {
    var G = window.IdleGame, s = window.__idleState(), r2 = G.raid2(s);
    var lv = Math.max(1, G.raidMaxLevel(s, "xiwangmu") - 1); G.raidSetLevel(s, "xiwangmu", lv);
    var f = G.startRaid(s, "xiwangmu");
    var got = null;
    for (var i = 0; i < 1500 && f && !f.done; i++) { G.raidFightStep(s, f, 0.1); if (i > 200 && f.cast && /nuke|cleave/.test(f.cast.c) && f.cast.t < f.cast.dur * 0.25 && f.cast.t > 0.1) { got = f.cast; break; } }
    return { live: !!(f && !f.done), lv: lv, t: f && f.t, won: f && f.won, why: f && f.reason, cast: got && got.name };
  });
  await page.evaluate(() => window.__idleForceRender && window.__idleForceRender());
  await page.waitForTimeout(250); await top(); await clean();
  // freeze the fight for the shot
  await page.evaluate(() => { var f = window.__idleState().nh.raid; window.__r2frozen = f; });
  Object.assign(info, await page.evaluate(() => ({ hotbar: document.querySelectorAll("#raid-skills .r2-sk").length, party: document.querySelectorAll("#r2-party .r2-pf").length,
    roster: document.querySelectorAll("#r2-roster .r2-rb").length, castTxt: document.getElementById("r2-cast-name").textContent, overflowX: document.documentElement.scrollWidth > window.innerWidth,
    realmInParty: /Stage/.test(document.getElementById("r2-party").textContent) })));
  await page.screenshot({ path: P + "/screenshot-raid-fight.png" });
  // build screen
  await page.click("#r2-build-btn"); await page.waitForTimeout(400); await clean();
  info.build = await page.evaluate(() => ({ shown: !document.getElementById("r2-build-modal").classList.contains("hidden"), cards: document.querySelectorAll("#r2-build-card .r2-card").length, slots: document.querySelectorAll("#r2-build-card .r2-slot").length }));
  await page.screenshot({ path: P + "/screenshot-raid-build.png" });
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  // scroll / side column
  await page.evaluate(() => { var e = document.getElementById("r2-edicts"); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 560); });
  await clean(); await page.waitForTimeout(300);
  info.rules = await page.evaluate(() => document.querySelectorAll("#r2-scroll .r2-rule").length);
  await page.screenshot({ path: P + "/screenshot-raid-scroll.png" });
  console.log(JSON.stringify(info, null, 1)); console.log("errors: " + JSON.stringify(errs));
  await browser.close();
  var bad = errs.length || !info.live || info.overflowX || !info.build.shown || info.hotbar < 3 || info.roster !== 6 || !info.rules;
  console.log(bad ? "FAIL" : "OK: screenshot-raid-fight / -build / -scroll .png written"); process.exit(bad ? 1 : 0);
})();
