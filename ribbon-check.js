/* Shared by browser-check.js / browser-check-firefox.js: every ribbon title banner (.panel > h2, .modal-card > h2, portrait
   .pf-name fallback) on every tab / sub-tab / Nine Heavens pane / modal must have its title text centred on the ribbon's flat
   front band (ribbon.webp: band x ≈ 19.7–81.6 %, text centre at ≈ 38 % of the height like the original small ribbons),
   whatever the banner's width (regression: % padding resolved against the parent's width and pushed the text of the wide
   Achievements / Ascension / Nine Heavens banners to the top-left). Also: one glyph per title (no "九 九天 …"). */
"use strict";
function measure(sel) {
  return Array.prototype.filter.call(document.querySelectorAll(sel), function (h) { return h.offsetParent !== null && h.getBoundingClientRect().width > 0; }).map(function (h) {
    var r = h.getBoundingClientRect(), cs = getComputedStyle(h), rg = document.createRange(); rg.selectNodeContents(h); var t = rg.getBoundingClientRect();
    var cjk = (h.textContent.match(/[\u3400-\u9fff]/g) || []);
    return { t: h.textContent.trim().slice(0, 24), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      dx: +((t.left + t.width / 2) - (r.left + r.width / 2)).toFixed(1), cy: +((t.top + t.height / 2 - r.top) / r.height).toFixed(3),
      dy: +((t.top + t.height / 2 - r.top) - 0.382 * r.height).toFixed(1), left: +((t.left - r.left) / r.width).toFixed(3), right: +((t.right - r.left) / r.width).toFixed(3),
      contentW: r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), cjk: cjk.length, ribbon: /ribbon/.test(cs.backgroundImage) };
  });
}
var VIEWS = [
  ["cultivate", "window.__idleShowTab('cultivate');window.__idleShowCult&&window.__idleShowCult('cult')", 3], ["alchemy", "window.__idleShowTab('alchemy')", 3], ["achievements", "window.__idleShowTab('achievements')", 1],
  ["arena", "window.__idleShowTab('tribulation');window.__idleShowSub('arena')", 3], ["ascension", "window.__idleShowTab('tribulation');window.__idleShowSub('asc')", 1],
  ["nh-ascent", "window.__idleShowTab('tribulation');window.__idleShowNh('ascent')", 1], ["nh-domains", "window.__idleShowTab('tribulation');window.__idleShowNh('domains')", 1],
  ["nh-raids", "window.__idleShowTab('tribulation');window.__idleShowNh('raids')", 1],
  ["secret-realms", "window.__idleShowTab('cultivate');window.__idleShowCult('sr')", 1]];
async function checkRibbons(page, label) {
  var fails = [], all = [];
  function judge(view, ms, isPf) {
    ms.forEach(function (m) {
      all.push(view + ":" + m.t.split(" ").slice(0, 2).join(" ") + " w" + Math.round(m.w) + " dx" + m.dx + " dy" + m.dy);
      var bad = !m.ribbon || m.contentW <= 0 || Math.abs(m.dx) > 3 || (!isPf && (Math.abs(m.dy) > 3 || m.left < 0.16 || m.right > 0.84)) || (isPf && Math.abs(m.cy - 0.42) > 0.05) || m.cjk > 1;
      if (bad) fails.push(label + " " + view + ": ribbon title off the band / duplicated glyph: " + JSON.stringify(m));
    });
  }
  for (var i = 0; i < VIEWS.length; i++) {
    var v = VIEWS[i];
    await page.evaluate(v[1]); await page.waitForTimeout(250);
    var ms = await page.evaluate(measure, ".panel > h2");
    if (ms.length !== v[2]) fails.push(label + " " + v[0] + ": expected " + v[2] + " ribbon titles, saw " + ms.length);
    judge(v[0], ms, false);
  }
  // offline / info modal title
  await page.evaluate(function () { document.getElementById("modal").classList.remove("hidden"); });
  judge("modal", await page.evaluate(measure, ".modal-card > h2"), false);
  await page.evaluate(function () { document.getElementById("modal").classList.add("hidden"); });
  // portrait name ribbon (only drawn when the art is missing)
  await page.evaluate("window.__idleShowTab('tribulation');window.__idleShowSub('arena');document.querySelectorAll('.portrait').forEach(function(p){p.classList.add('no-art')})");
  var pf = await page.evaluate(measure, ".pf-name");
  if (!pf.length) fails.push(label + " pf-name: fallback name ribbon not visible");
  judge("pf-name", pf, true);
  await page.evaluate("document.querySelectorAll('.portrait').forEach(function(p){p.classList.remove('no-art')});window.__idleShowTab('cultivate');window.__idleShowCult&&window.__idleShowCult('cult')");
  return { fails: fails, summary: all };
}
module.exports = { checkRibbons: checkRibbons };
