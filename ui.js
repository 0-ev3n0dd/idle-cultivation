/* Idle Cultivation — DOM layer. All rules live in game.js (window.IdleGame). */
(function () {
  "use strict";
  var G = window.IdleGame;
  var fmt = G.formatNumber;
  var SAVE_KEY = "idleCultivation.save.v1";
  var AUTOSAVE_MS = 5000;
  var TICK_MS = 100;

  var $ = function (id) { return document.getElementById(id); };
  /* Form-field guard (v9.5.1): panels that rebuild via innerHTML on a refresh must not destroy a <select> the player has open
     (Firefox closes the dropdown the moment its element is replaced) or a text/number field being typed in. fieldBusy(el) is true
     while such a control inside el is focused, or a select inside el was pressed within the last 8 s and not yet changed/blurred.
     Callers skip the rebuild and keep their old signature, so the panel catches up on the first refresh after the control is left.
     A select is blurred as soon as its value changes (capture phase, before the handlers), so the panel updates right away. */
  var selDown = null;
  function fieldBusy(el) {
    if (!el) return false;
    var a = document.activeElement;
    if (a && a !== document.body && el.contains(a) && (a.tagName === "SELECT" || a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !/^(checkbox|radio|button|submit|range)$/i.test(a.type)))) return true;
    if (selDown && selDown.el.isConnected && Date.now() - selDown.t < 8000 && el.contains(selDown.el)) return true;
    return false;
  }
  document.addEventListener("pointerdown", function (e) { var t = e.target && e.target.closest ? e.target.closest("select") : null; selDown = t ? { el: t, t: Date.now() } : null; }, true);
  document.addEventListener("change", function (e) { var t = e.target; if (t && t.tagName === "SELECT") { selDown = null; if (t.blur) t.blur(); } }, true);
  document.addEventListener("focusout", function (e) { if (selDown && e.target === selDown.el) selDown = null; }, true);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && selDown) selDown = null; }, true);
  var state;
  var storageOk = true;

  // ------------------------------------------------------------ save / load
  function save() {
    state.lastSaved = Date.now();
    try {
      localStorage.setItem(SAVE_KEY, G.serialize(state));
      $("save-status").textContent = "Saved at " + new Date(state.lastSaved).toLocaleTimeString();
    } catch (e) {
      if (storageOk) { storageOk = false; $("save-status").textContent = "localStorage unavailable — use Export to keep progress"; }
    }
  }
  function load() {
    var raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { storageOk = false; }
    if (raw) {
      try { return G.deserialize(raw); } catch (e) { console.warn("Save corrupted, starting fresh", e); }
    }
    var s = G.createState();
    G.addLog(s, "You sit beneath an old pine and begin to sense the qi of heaven and earth.", "realm");
    return s;
  }

  // ------------------------------------------------------------------ modal
  var modalOk = null;
  function showModal(opts) {
    $("modal-title").textContent = opts.title;
    $("modal-body").innerHTML = opts.html || "";
    var ta = $("modal-text");
    if (opts.text !== undefined) {
      ta.classList.remove("hidden"); ta.value = opts.text; ta.readOnly = !!opts.readOnly;
      setTimeout(function () { ta.focus(); ta.select(); }, 30);
    } else ta.classList.add("hidden");
    $("modal-ok").textContent = opts.okLabel || "Continue";
    $("modal-cancel").classList.toggle("hidden", !opts.cancel);
    modalOk = opts.onOk || null;
    $("modal").classList.remove("hidden");
  }
  function hideModal() { $("modal").classList.add("hidden"); modalOk = null; }

  function showOffline(off) {
    if (off.seconds < 10) return;
    var html = "<p>You meditated in seclusion for <strong>" + G.formatDuration(off.elapsed) + "</strong>" +
      (off.capped ? " <span class='muted small'>(offline gains capped at " + Math.round(off.capSec / 3600) + "h)</span>" : "") + ".</p>" +
      "<dl class='summary'><dt>Qi gathered</dt><dd class='jade'>+" + fmt(off.qi) + "</dd>" +
      "<dt>Spirit stones</dt><dd class='gold'>+" + fmt(off.stones) + "</dd>" +
      "<dt>Foes slain</dt><dd>" + fmt(off.kills) + " <span class='muted small'>(stage " + off.stage + ")</span></dd>" +
      (off.essence > 0 ? "<dt>Tribulation Essence</dt><dd class='vermilion'>+" + fmt(off.essence) + " <span class='muted small'>(Lightning Rod trickle)</span></dd>" : "") +
      (off.mats && Object.keys(off.mats).length ? "<dt>Materials</dt><dd class='off-mats'>" + Object.keys(off.mats).map(function (id) { return matIcon(id, "xs") + " " + fmt(off.mats[id]) + "× " + esc(G.findMat(id).name); }).join("<br>") + "</dd>" : "") +
      (off.nh && off.nh.clears > 0 ? "<dt>Nine Heavens</dt><dd class='gold'>+" + fmt(off.nh.merit) + " Merit <span class='muted small'>(" + fmt(off.nh.clears) + " clears of floor " + off.nh.floor + ")</span></dd>" : "") +
      (off.srKeys > 0 || (off.sr && off.sr.paused) ? "<dt>Secret Realms</dt><dd>" + (off.srKeys > 0 ? "+" + off.srKeys + " realm key" + (off.srKeys > 1 ? "s" : "") : "no new keys") + (off.sr && off.sr.paused ? " <span class='muted small'>(your delve waited, paused)</span>" : "") + "</dd>" : "") +
      (off.jh && (off.jh.taels > 0 || off.jh.bounties > 0) ? "<dt>Jianghu 江湖</dt><dd>+" + fmt(off.jh.taels + off.jh.bTaels) + " Silver Taels" + (off.jh.bounties ? " <span class='muted small'>(" + off.jh.bounties + " bount" + (off.jh.bounties > 1 ? "ies" : "y") + " finished)</span>" : "") + (off.jh.arrived ? " <span class='muted small'>· you reached your destination</span>" : "") + "</dd>" : "") +
      (off.refined ? "<dt>Furnace</dt><dd>" + esc(G.findPill(off.refined).name) + " refined</dd>" : "") + "</dl>";
    showModal({ title: "While you were away", html: html });
  }

  // ------------------------------------------------------------ build lists
  // Each card: the main (buy 1) button + a bulk column (×10 / Max, unlocked by achievements).
  function buildUpgrades(containerId, defs, cls, onBuy, onBulk) {
    var box = $(containerId);
    box.innerHTML = "";
    defs.forEach(function (d) {
      var row = document.createElement("div");
      row.className = "upgrade-row";
      var b = document.createElement("button");
      b.type = "button";
      b.className = "upgrade " + cls;
      b.innerHTML = "<span class='u-name'></span><span class='u-owned'>0</span><span class='u-desc'></span><span class='u-cost'></span>";
      b.querySelector(".u-name").textContent = d.name;
      b.querySelector(".u-desc").textContent = d.desc;
      b.addEventListener("click", function () { onBuy(d.id); render(true); });
      var bulk = document.createElement("div");
      bulk.className = "bulk hidden";
      bulk.innerHTML = "<button type='button' class='bulk-btn x10'>×10</button><button type='button' class='bulk-btn max'>Max</button>";
      bulk.querySelector(".x10").addEventListener("click", function () { onBulk(d.id, 10); render(true); });
      bulk.querySelector(".max").addEventListener("click", function () { onBulk(d.id, "max"); render(true); });
      row.appendChild(b); row.appendChild(bulk);
      d._el = b; d._bulk = bulk;
      box.appendChild(row);
    });
  }
  function renderBulk(d, owned, budget, unit) {
    var x10 = G.hasPerk(state, "buyX10"), mx = G.hasPerk(state, "buyMax");
    d._bulk.classList.toggle("hidden", !x10 && !mx);
    var b10 = d._bulk.querySelector(".x10"), bm = d._bulk.querySelector(".max");
    b10.classList.toggle("hidden", !x10); bm.classList.toggle("hidden", !mx);
    if (x10) {
      var c10 = G.bulkCost(d, owned, 10);
      b10.disabled = budget < c10;
      b10.title = "Buy 10 " + d.name + " for " + fmt(c10) + " " + unit;
      b10.setAttribute("aria-label", b10.title);
    }
    if (mx) {
      var m = G.maxAffordable(d, owned, budget);
      bm.disabled = m.count === 0;
      bm.title = m.count ? "Buy " + m.count + " " + d.name + " for " + fmt(m.cost) + " " + unit : "Cannot afford any " + d.name;
      bm.setAttribute("aria-label", bm.title);
    }
  }

  /* ×10 / Max for the Tribulation sinks (perks tribBuyX10 / tribBuyMax). box = bulk column element or { x10, max }. */
  function renderTribBulk(box, name, budget, costN, maxAff, ok) {
    var x10 = G.hasPerk(state, "tribBuyX10") && ok, mx = G.hasPerk(state, "tribBuyMax") && ok;
    var b10 = box.x10 || box.querySelector(".x10"), bm = box.max || box.querySelector(".max");
    if (!box.x10) box.classList.toggle("hidden", !x10 && !mx);
    b10.classList.toggle("hidden", !x10); bm.classList.toggle("hidden", !mx);
    if (x10) { var c10 = costN(10); b10.disabled = !(budget >= c10); b10.title = "Buy 10 " + name + " for " + fmt(c10) + " essence"; b10.setAttribute("aria-label", b10.title); }
    if (mx) { var m = maxAff(); bm.disabled = m.count === 0; bm.title = m.count ? "Buy " + m.count + " " + name + " for " + fmt(m.cost) + " essence" : "Cannot afford any " + name; bm.setAttribute("aria-label", bm.title); }
  }

  function itemStatsText(it, noSet) {
    var parts = [], L = G.itemStatLogs(it), deep = L.depth > 0 || L.temper > 0; // v9: Heavenly Depth (gear past level 4,001) shown in true magnitude; v9.1 Realm Temper
    var show = function (k) { return deep ? G.formatLog(L[k]) : fmt(it[k]); };
    if (it.atk) parts.push("ATK " + show("atk"));
    if (it.def) parts.push("DEF " + show("def"));
    if (it.hp) parts.push("HP " + show("hp"));
    return parts.join(" · ") + " · Lv " + it.level + (it.tier ? " · Tier " + (it.tierEst ? "~" : "") + fmt(it.tier) : "") + (L.depth > 0 ? " · depth ×10^" + L.depth.toFixed(1) : "") +
      (L.temper > 0 ? " · temper ×10^" + L.temper.toFixed(2) : "") + (!noSet && it.set && G.SR_SETS[it.set] ? " · 套 " + G.SR_SETS[it.set].name : "");
  }
  /* v9.1 realm treasure effect line (HTML) and a plain-text tooltip for an item. */
  function itemFxHtml(it) {
    var o = G.itemFx(it);
    if (!o) return "";
    var set = it.set && (G.setCounts(state)[it.set] || 0) >= 3 && state.equipped[it.slot] === it;
    return "<div class='item-fx sr-fx-" + o.realm + "'><span class='glyph' aria-hidden='true'>" + o.glyph + "</span> <strong>" + esc(o.name) + "</strong> — " + esc(o.text) +
      (set ? " <span class='fx-set'>set resonance ×" + G.SR_FX_SET + "</span>" : "") + " <span class='muted'>(Tier " + (it.tierEst ? "~" : "") + fmt(o.tier) + ")</span></div>";
  }
  function itemTip(it) {
    var o = G.itemFx(it), L = G.itemStatLogs(it), lines = ["[" + rarityName(it) + "] " + it.name + " (" + it.slot + ")", itemStatsText(it)];
    if (it.tier) lines.push("Realm treasure from " + G.findSrRealm(it.realm || it.set).name + " Tier " + (it.tierEst ? "~" + fmt(it.tier) + " (estimated for a treasure found before the rework)" : fmt(it.tier)) +
      " — Realm Temper: stats ×10^" + L.temper.toFixed(2) + " (0.005 per tier)");
    if (o) {
      lines.push("Effect — " + o.name + ": " + o.text + " — counts in every mode, no cap: it keeps growing with the tier");
      var full = G.srFxDerive(o.realm, o.v * 3 * G.SR_FX_SET);
      lines.push("Full 3-piece set of this tier (resonance ×" + G.SR_FX_SET + "): " + full.text);
    }
    if (it.set && G.SR_SETS[it.set]) { var S = G.SR_SETS[it.set], f = 1 + (it.tier || 0) / 250; lines.push("Set 套 " + S.name + " — bonuses ×" + f.toFixed(2) + " from the pieces' tier; 3 pieces: " + S.fx); }
    return lines.join("\n");
  }
  function fxSummaryHtml() {
    var t = G.srFxTotals(state.equipped), L = G.srFxLogs(t), bits = [];
    if (t.evade) bits.push("霧 evasion " + pct1(t.evade) + (t.dr ? " + " + pct1(t.dr) + " DR" : ""));
    if (t.pierce) bits.push("劍 pierce " + pct1(t.pierce) + (t.bonus ? " + " + pct1(t.bonus) + " dmg" : ""));
    if (t.leech) bits.push("血 lifesteal " + pct1(t.leech) + " · shield " + pct1(t.shield));
    if (t.crit) bits.push("星 crit " + pct1(t.crit) + " ×" + fmtMult(t.cd));
    if (t.bypass) bits.push("虛 transcendence " + pct1(t.bypass));
    if (!bits.length) return "";
    return "<div class='slot fx-summary'><div class='slot-label'>realm effects <span class='glyph'>秘</span></div><div class='item-fx'>" + bits.join(" · ") + "</div>" +
      "<div class='item-stats'>worth ATK ×" + fmt(Math.pow(10, L.atk)) + " · HP ×" + fmt(Math.pow(10, L.hp)) + " in every mode</div></div>";
  }
  function pct1(v) { return v >= 10 ? fmt(Math.round(v * 100)) + "%" : (Math.round(v * 1000) / 10) + "%"; }
  function fmtMult(x) { return x >= 100 ? fmt(x) : x.toFixed(2); }
  function rarityName(it) { return G.RARITIES[it.rarityIdx].name; }

  var gearSig = "";
  function renderGear(force) {
    var tr = state.trib, artLv = tr.artifact ? tr.artifacts[tr.artifact] : 0;
    var sig = JSON.stringify([G.getInventoryMax(state), state.equipped.weapon && state.equipped.weapon.id, state.equipped.armor && state.equipped.armor.id,
      state.equipped.talisman && state.equipped.talisman.id, state.inventory.map(function (i) { return i.id; }), tr.unlocked, tr.artifact, artLv, G.getAchievementBonuses(state).artifactPower, G.nhUnlocked(state), JSON.stringify(G.relicSlotsOf(state.nh))]);
    if (!force && sig === gearSig) return;
    gearSig = sig;
    var eq = $("equipped");
    eq.innerHTML = "";
    G.SLOTS.forEach(function (slot) {
      var it = state.equipped[slot];
      var div = document.createElement("div");
      div.className = "slot";
      div.innerHTML = "<div class='slot-label'>" + slot + "</div>" + (it
        ? "<div class='item-name r-" + it.rarity + "'></div><div class='item-stats'></div>" + itemFxHtml(it)
        : "<div class='empty'>Empty</div>");
      if (it) {
        div.querySelector(".item-name").textContent = "[" + rarityName(it) + "] " + it.name;
        div.querySelector(".item-stats").textContent = itemStatsText(it);
        if (G.itemFx(it) || it.set) { div.classList.add("has-tip"); div.setAttribute("data-tip", itemTip(it)); }
      }
      eq.appendChild(div);
    });
    var fxs = fxSummaryHtml(); if (fxs) eq.insertAdjacentHTML("beforeend", fxs);
    // tribulation artifact slot (only bosses of the Heavenly Tribulation drop artifacts)
    if (tr.unlocked) {
      var art = tr.artifact && G.findArtifact(tr.artifact), ad = document.createElement("div");
      ad.className = "slot artifact-slot";
      ad.innerHTML = "<div class='slot-label'>artifact <span class='glyph'>劫</span></div>" + (art
        ? "<div class='item-name r-artifact'></div><div class='item-stats'></div>"
        : "<div class='empty'>Empty — tribulation bosses drop artifacts</div>");
      if (art) {
        ad.querySelector(".item-name").textContent = "[Tribulation] " + art.name + (artLv > 1 ? " +" + (artLv - 1) : "");
        ad.querySelector(".item-stats").textContent = G.artifactText(state, art, artLv).main + " · (tribulation: " + G.artifactText(state, art, artLv).trib + ")";
      }
      eq.appendChild(ad);
    }
    // Celestial Relic slots (Court Raids v2: Crown · Seal · Mirror)
    if (G.nhUnlocked(state)) {
      var rsl = G.relicSlotsOf(state.nh), rd = document.createElement("div");
      rd.className = "slot relic-slot";
      var worn = rsl.map(function (rid) { return rid && G.findRelic(state, rid); }).filter(Boolean);
      rd.innerHTML = "<div class='slot-label'>celestial <span class='glyph'>璽</span> " + worn.length + "/3</div>" + (worn.length ? "<div class='item-name r-relic'></div><div class='item-stats'></div>" : "<div class='empty'>Empty — Heavenly Court Raids drop Celestial Relics</div>");
      if (worn.length) { rd.querySelector(".item-name").textContent = worn.map(function (rl) { return "[" + G.RELIC_GRADES[rl.grade].name + "] " + rl.name; }).join(" · "); rd.querySelector(".item-stats").textContent = worn.map(function (rl) { return rl.affixes.map(G.affixText).join(", "); }).join(" · "); }
      eq.appendChild(rd);
    }
    var inv = $("inventory");
    inv.innerHTML = "";
    $("inv-count").textContent = state.inventory.length + "/" + G.getInventoryMax(state);
    if (!state.inventory.length) inv.innerHTML = "<div class='empty'>Defeat foes to find treasures. Bosses (every 10th stage) always drop one.</div>";
    state.inventory.slice().sort(function (a, b) { return G.compareItem(state, b) - G.compareItem(state, a); }).forEach(function (it) {
      var diff = G.compareItem(state, it);
      var row = document.createElement("div");
      row.className = "inv-item";
      row.innerHTML = "<div class='item-name r-" + it.rarity + "'></div>" +
        "<div class='inv-actions'><button class='btn btn-sm eq' type='button'>Equip</button><button class='btn btn-ghost btn-sm sell' type='button'>Sell " + fmt(G.itemSellValue(it)) + "</button></div>" +
        "<div class='item-stats'></div>";
      row.querySelector(".item-name").textContent = "[" + rarityName(it) + "] " + it.name + " (" + it.slot + ")";
      var cmp = diff > 0 ? "<span class='cmp-up'>▲ upgrade</span>" : "<span class='cmp-down'>▼ worse</span>";
      row.querySelector(".item-stats").innerHTML = "";
      row.querySelector(".item-stats").textContent = itemStatsText(it) + "  ";
      row.querySelector(".item-stats").insertAdjacentHTML("beforeend", cmp);
      if (G.itemFx(it)) { row.insertAdjacentHTML("beforeend", itemFxHtml(it)); row.classList.add("has-tip"); row.setAttribute("data-tip", itemTip(it)); }
      row.querySelector(".eq").addEventListener("click", function () {
        G.equipItem(state, it.id);
        G.addLog(state, "Equipped " + it.name + ".");
        render(true);
      });
      row.querySelector(".sell").addEventListener("click", function () { G.sellItem(state, it.id); render(true); });
      inv.appendChild(row);
    });
  }

  var logSig = "";
  function renderLog(force) {
    var sig = state.log.length ? state.log[0].t + state.log[0].msg + state.log.length : "";
    if (!force && sig === logSig) return;
    logSig = sig;
    var ul = $("log");
    ul.innerHTML = "";
    state.log.slice(0, 25).forEach(function (e) {
      var li = document.createElement("li");
      li.className = e.type || "";
      var t = document.createElement("time");
      t.textContent = new Date(e.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      li.appendChild(t);
      li.appendChild(document.createTextNode(e.msg));
      ul.appendChild(li);
    });
  }

  // --------------------------------------------------------------- portrait
  // Only touch the <img> when the enemy's art slug changes (no flicker on every tick).
  var portraitSlug, preloaded = {};
  function preload(src) { if (src && !preloaded[src]) { preloaded[src] = new Image(); preloaded[src].src = src; } }
  function renderPortrait(e, nextStage) {
    var key = (e.image || "none") + (e.boss ? ":boss" : "");
    if (key === portraitSlug) return;
    portraitSlug = key;
    var fig = $("enemy-portrait"), img = $("enemy-portrait-img");
    fig.classList.toggle("boss", e.boss);
    fig.querySelector(".pf-name").textContent = e.name;
    img.alt = e.name + (e.boss ? " (boss)" : "");
    if (!e.imageSrc) { fig.classList.add("no-art"); img.removeAttribute("src"); fig.dataset.slug = ""; return; }
    fig.classList.remove("no-art");
    fig.dataset.slug = e.image;
    img.src = e.imageSrc;
    preload(G.getEnemy(nextStage).imageSrc); // warm the cache for the next foe
  }
  function wirePortrait() {
    var img = $("enemy-portrait-img");
    img.addEventListener("error", function () { $("enemy-portrait").classList.add("no-art"); });
    img.addEventListener("load", function () { $("enemy-portrait").classList.remove("no-art"); });
  }

  // ------------------------------------------------------------------ render
  var lastEnemyHp = null, lastPlayerHp = null;
  function render(force) {
    var qps = G.getQiPerSec(state);
    $("qi").textContent = fmt(state.qi);
    $("qps").textContent = "+" + fmt(qps) + "/s";
    $("stones").textContent = fmt(state.stones);
    var realm = G.getRealm(state);
    $("realm-name").textContent = realm.name;
    $("realm-mult").textContent = "x" + fmt(Math.pow(G.REALM_QI_MULT, state.realm)) + " qi · x" + Math.pow(G.REALM_COMBAT_MULT, state.realm).toFixed(2) + " combat";
    $("click-power").textContent = "+" + fmt(G.getClickPower(state)) + " qi";

    // realm progress
    var isMax = state.realm >= G.REALMS.length - 1;
    var thr = G.getBreakthroughThreshold(state);
    var pct = G.breakthroughProgress(state);
    $("next-realm").textContent = isMax ? "— Peak of the Dao —" : G.REALMS[state.realm + 1].name;
    $("realm-bar").style.width = (pct * 100).toFixed(1) + "%";
    $("realm-pct").textContent = isMax ? "100%" : (pct * 100).toFixed(1) + "%";
    $("realm-need").textContent = isMax ? "You stand at the peak of the Dao. Keep pushing the trials!" : fmt(state.qi) + " / " + fmt(thr) + " qi";
    var qiTarget = G.breakthroughQiTarget(state);
    if (!isMax && state.qi < qiTarget && qps > 0) $("realm-eta").textContent = "~" + G.formatDuration((qiTarget - state.qi) / qps) + " of qi" + (qiTarget > thr ? " (incl. pill)" : "");
    else $("realm-eta").textContent = "";
    var reqs = G.getBreakthroughReqs(state);
    var canBt = G.canBreakthrough(state);
    var bt = $("breakthrough");
    bt.disabled = !canBt;
    bt.classList.toggle("ready", canBt);
    bt.textContent = breakthroughLabel(reqs);
    renderBreakthroughBox(reqs);

    // upgrades
    G.QI_UPGRADES.forEach(function (d) {
      var owned = state.qiUpgrades[d.id], cost = G.upgradeCost(d, owned);
      d._el.querySelector(".u-owned").textContent = owned;
      insightDesc(d);
      d._el.querySelector(".u-cost").textContent = fmt(cost) + " qi";
      d._el.disabled = state.qi < cost;
      renderBulk(d, owned, state.qi, "qi");
    });
    G.STONE_UPGRADES.forEach(function (d) {
      var owned = state.stoneUpgrades[d.id], cost = G.upgradeCost(d, owned);
      d._el.querySelector(".u-owned").textContent = owned;
      insightDesc(d);
      d._el.querySelector(".u-cost").textContent = fmt(cost) + " stones";
      d._el.disabled = state.stones < cost;
      renderBulk(d, owned, state.stones, "stones");
    });

    // combat
    var c = state.combat, e = G.getEnemy(c.stage), mv = G.getMainView(state), FL = G.formatLog; // v9: true magnitudes (log space)
    $("stage").textContent = c.stage;
    $("max-stage").textContent = c.maxStage;
    $("stage-prev").disabled = c.stage <= 1;
    $("stage-next").disabled = c.stage >= c.maxStage;
    $("auto-push").checked = c.autoPush;
    renderStageJumps(c, mv);
    $("enemy-name").textContent = e.name;
    $("enemy-tag").textContent = e.boss ? "BOSS" : "";
    $("enemy-card").classList.toggle("boss", e.boss);
    renderPortrait(e, c.stage + 1);
    $("enemy-bar").style.width = (mv.eRatio * 100) + "%";
    fxMainMv = { e: mv.eRatio, p: mv.pRatio, boss: !!e.boss };
    $("enemy-stats").textContent = "HP " + FL(mv.eHpLog) + "/" + FL(mv.eMaxLog) + " · ATK " + FL(mv.eAtkLog) + " · DEF " + FL(mv.eDefLog) + " · " + fmt(e.stones * G.getStoneMultiplier(state)) + " stones" + (mv.depth > 0 ? " · Heavenly Depth ×10^" + mv.depth.toFixed(1) : "");
    $("player-bar").style.width = (mv.pRatio * 100) + "%";
    $("player-stats").textContent = "HP " + FL(mv.pHpLog) + "/" + FL(mv.pMaxLog) + " · ATK " + FL(mv.pAtkLog) + " · DEF " + FL(mv.pDefLog);
    setFxHost("main-fx", fxLineHtml("main"));
    setFxHost("main-jh", jhLineHtml("main")); setFxHost("main-hmandate", mandateLineHtml("main"));
    $("player-realm-tag").textContent = realm.name;
    var status;
    if (c.recovering > 0) status = "Recovering from injuries… " + c.recovering.toFixed(1) + "s";
    else if (c.respawn > 0) status = "Victory! Next foe approaches…";
    else {
      var est = G.estimateFight(state, c.stage);
      status = est.win ? "⚔ Dueling — favorable" : "⚔ Dueling — perilous";
    }
    $("combat-status").textContent = status;
    if (lastEnemyHp !== null && c.enemyHp < lastEnemyHp - 1e-9 && c.respawn === 0) flash("enemy-card");
    lastEnemyHp = c.enemyHp; lastPlayerHp = c.playerHp;

    renderGear(force);
    renderLog(force);
    renderSwitches();
    renderBadge();
    var tu = G.tribUnlocked(state);
    if (!tu && currentTab === "tribulation") { showTab("cultivate"); return; } // e.g. after Reset / importing an earlier save
    $("tab-tribulation").classList.toggle("hidden", !tu);
    $("res-essence").classList.toggle("hidden", !tu);
    if (tu) $("essence").textContent = fmt(state.trib.essence);
    var nhu = G.nhUnlocked(state);
    $("res-dp").classList.toggle("hidden", !nhu);
    if (nhu) $("dp-val").textContent = fmt(state.nh.dp);
    renderPath(force);
    renderSinks();
    $("trib-badge").classList.toggle("hidden", !(tu && (state.trib.unseen || (G.ascUnlocked(state) && state.trib.asc.unseen) || (nhu && state.nh.unseen)) && currentTab !== "tribulation"));
    $("alch-badge").classList.toggle("hidden", currentTab === "alchemy" || !alchBadgeWanted());
    renderCultSubs();
    if (currentTab === "cultivate" && cultSub === "sr") renderSr(force);
    if (currentTab === "achievements") renderAchievements(force);
    if (currentTab === "tribulation") renderTrib(force);
    if (currentTab === "alchemy") renderAlchemy(force, reqs);
    var jo = G.jhOn(state); // v9.3 Jianghu
    if (!jo && currentTab === "jianghu") { showTab("cultivate"); return; }
    $("tab-jianghu").classList.toggle("hidden", !jo);
    $("jh-badge").classList.toggle("hidden", !(jo && state.jh.unseen && currentTab !== "jianghu"));
    if (currentTab === "jianghu") renderJianghu(force);
    cbRenderBars(); // v9.5 Unified Combat hotbars + Combat Book
    fxFrame(); // v9.5 polish: the shared FX layer (render-only)
  }
  function insightDesc(d) { // 悟 insight levels from the Secret Realms' Scroll Pavilion
    var L = G.insightLevel(state, d.id), t = d.desc + (L ? " · 悟 " + G.romanRank(L) : "");
    var el = d._el.querySelector(".u-desc"); if (el.textContent !== t) el.textContent = t;
  }
  function flash(id) {
    var el = $(id);
    el.classList.remove("hit"); void el.offsetWidth; el.classList.add("hit");
  }

  function floatText(x, y, text) {
    var f = document.createElement("div");
    f.className = "float";
    f.style.left = x + "px"; f.style.top = y + "px";
    f.textContent = text;
    document.body.appendChild(f);
    setTimeout(function () { f.remove(); }, 900);
  }

  // ----------------------------------------------------------- achievements
  var currentTab = "cultivate";
  var freshIds = {}; // unlocked-but-unseen ids highlighted while the tab is open
  var catGlyph = {};
  G.ACH_CATEGORIES.forEach(function (c) { catGlyph[c.id] = c.glyph; });

  function progressLabel(a, p) {
    if (a.stat === "realm") return p.done ? "Attained" : "Now: " + G.REALMS[Math.min(p.current, G.REALMS.length - 1)].name;
    if (a.stat === "bestRarity") return p.done ? "Found" : "Best so far: " + (p.current >= 0 ? G.RARITIES[p.current].name : "none");
    return fmt(Math.floor(Math.min(p.current, a.target))) + " / " + fmt(a.target);
  }

  /* Endless (無盡) achievements: one card each, current rank, count, bar to the next milestone, total bonus. */
  function endlessPerRank(e) { return G.rewardText(e.reward) + " per rank"; }
  function buildEndlessCard(c, e) {
    var card = document.createElement("article");
    card.className = "ach-card ach-endless";
    card.innerHTML = "<div class='ach-seal' aria-hidden='true'></div><div class='ach-body'><div class='ach-head'><span class='ach-name'></span><span class='ach-rank'></span></div>" +
      "<div class='ach-desc'></div><div class='bar ach-bar'><div class='bar-fill jade-fill'></div></div>" +
      "<div class='ach-meta'><span class='ach-prog'></span><span class='ach-next'></span></div>" +
      "<div class='ach-meta ach-total-row'><span class='ach-per'></span><span class='ach-reward ach-total'></span></div></div><span class='ach-new'>new</span>";
    card.querySelector(".ach-seal").textContent = e.glyph;
    card.querySelector(".ach-name").textContent = e.name;
    card.querySelector(".ach-desc").textContent = e.desc;
    card.querySelector(".ach-per").textContent = endlessPerRank(e);
    e._el = card;
    return card;
  }
  function endlessCats() { // Endless first: it is the one that keeps moving
    return G.ACH_CATEGORIES.filter(function (c) { return c.id === "endless"; }).concat(G.ACH_CATEGORIES.filter(function (c) { return c.id !== "endless"; }));
  }

  function buildAchievements() {
    var cats = $("ach-cats");
    cats.innerHTML = "";
    endlessCats().forEach(function (c) {
      var h = document.createElement("h3");
      h.innerHTML = "<span class='glyph'></span>";
      h.querySelector(".glyph").textContent = c.glyph;
      h.appendChild(document.createTextNode(c.name + " "));
      var cnt = document.createElement("span"); cnt.className = "muted small"; cnt.id = "ach-count-" + c.id;
      h.appendChild(cnt);
      cats.appendChild(h);
      var grid = document.createElement("div");
      grid.className = "ach-grid";
      if (c.id === "endless") { h.classList.add("ach-endless-h"); G.ENDLESS.forEach(function (e) { grid.appendChild(buildEndlessCard(c, e)); }); }
      G.ACHIEVEMENTS.filter(function (a) { return a.cat === c.id; }).forEach(function (a) {
        var card = document.createElement("article");
        card.className = "ach-card";
        card.innerHTML = "<div class='ach-seal' aria-hidden='true'></div><div class='ach-body'><div class='ach-name'></div><div class='ach-desc'></div>" +
          "<div class='bar ach-bar'><div class='bar-fill jade-fill'></div></div>" +
          "<div class='ach-meta'><span class='ach-prog'></span><span class='ach-reward'></span></div></div><span class='ach-new'>new</span>";
        card.querySelector(".ach-seal").textContent = c.glyph;
        card.querySelector(".ach-name").textContent = a.name;
        card.querySelector(".ach-desc").textContent = a.desc;
        card.querySelector(".ach-reward").textContent = G.rewardText(a.reward);
        a._el = card;
        grid.appendChild(card);
      });
      cats.appendChild(grid);
    });
    var pg = $("perk-grid");
    pg.innerHTML = "";
    G.PERKS.forEach(function (p) {
      var card = document.createElement("div");
      card.className = "perk-card" + (p.trib ? " perk-trib" : "");
      card.innerHTML = "<div class='perk-head'><span class='perk-name'></span><span class='perk-state'></span></div><div class='perk-desc'></div><div class='perk-lock small'></div>";
      card.querySelector(".perk-name").textContent = p.name;
      card.querySelector(".perk-desc").textContent = p.desc;
      if (p.toggle) {
        var sw = document.createElement("label");
        sw.className = "switch"; sw.dataset.perk = p.id; sw.dataset.always = "1";
        sw.innerHTML = "<input type='checkbox' role='switch' /><span class='sw-track' aria-hidden='true'></span><span class='sw-label'>On</span>";
        sw.querySelector("input").setAttribute("aria-label", p.name);
        card.querySelector(".perk-state").appendChild(sw);
      }
      p._el = card;
      pg.appendChild(card);
    });
  }

  var achLast = 0;
  function renderAchievements(force) {
    var now = Date.now();
    if (!force && now - achLast < 250) return;
    achLast = now;
    var b = G.getAchievementBonuses(state);
    $("ach-summary").innerHTML =
      "<div class='ach-stat'><span class='res-label'>Unlocked</span><strong>" + b.unlocked + " / " + b.total + "</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Qi bonus</span><strong class='jade'>+" + Math.round(b.qi * 100) + "%</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Stone bonus</span><strong class='gold'>+" + Math.round(b.stones * 100) + "%</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Spatial Ring</span><strong>" + G.getInventoryMax(state) + " slots</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Offline cap</span><strong>" + b.offlineH + "h</strong></div>";
    G.ACH_CATEGORIES.forEach(function (c) {
      if (c.id === "endless") {
        var ranks = 0; G.ENDLESS.forEach(function (e) { ranks += G.endlessStoredRank(state, e.id); });
        $("ach-count-" + c.id).textContent = "(" + ranks + " ranks · no final rank)";
        return;
      }
      var list = G.ACHIEVEMENTS.filter(function (a) { return a.cat === c.id; });
      var done = list.filter(function (a) { return G.isUnlocked(state, a.id); }).length;
      $("ach-count-" + c.id).textContent = "(" + done + "/" + list.length + ")";
    });
    G.ENDLESS.forEach(function (e) {
      var p = G.endlessProgress(state, e), rank = G.endlessStoredRank(state, e.id), el = e._el, tot = G.endlessReward(e, rank);
      el.classList.toggle("done", rank > 0);
      el.classList.toggle("fresh", !!freshIds[e.id]);
      el.querySelector(".bar-fill").style.width = (p.ratio * 100).toFixed(1) + "%";
      el.querySelector(".ach-rank").textContent = rank > 0 ? "Rank " + G.romanRank(rank) : "Unranked";
      el.querySelector(".ach-rank").title = rank + " milestone" + (rank === 1 ? "" : "s") + " reached";
      el.querySelector(".ach-prog").textContent = fmt(Math.floor(p.current)) + " " + e.unit;
      el.querySelector(".ach-next").textContent = p.maxed ? "Beyond counting" : "Next: " + fmt(p.next);
      el.querySelector(".ach-next").title = p.maxed ? "" : "Rank " + G.romanRank(p.rank + 1) + " at " + fmt(p.next);
      el.querySelector(".ach-total").textContent = rank > 0 ? "Total: " + G.rewardText(tot) : "Total: —";
      el.setAttribute("aria-label", e.name + ", rank " + rank + ". " + fmt(Math.floor(p.current)) + " " + e.unit + ", next milestone " + fmt(p.next) + ". " +
        endlessPerRank(e) + (rank > 0 ? "; total " + G.rewardText(tot) : "") + ".");
    });
    G.ACHIEVEMENTS.forEach(function (a) {
      var p = G.achievementProgress(state, a), un = G.isUnlocked(state, a.id), el = a._el;
      el.classList.toggle("done", un);
      el.classList.toggle("fresh", !!freshIds[a.id]);
      el.querySelector(".bar-fill").style.width = ((un ? 1 : p.ratio) * 100).toFixed(1) + "%";
      el.querySelector(".ach-prog").textContent = un ? "Complete" : progressLabel(a, p);
      el.setAttribute("aria-label", a.name + (un ? " (unlocked)" : " (locked)") + ". " + a.desc + " Reward: " + G.rewardText(a.reward));
    });
    G.PERKS.forEach(function (p) {
      var has = G.hasPerk(state, p.id), src = G.perkUnlockedBy(p.id), el = p._el;
      el.classList.toggle("locked", !has);
      var lock = el.querySelector(".perk-lock");
      if (has) { lock.textContent = "Earned by " + src.name; lock.classList.remove("is-locked"); }
      else {
        var pr = G.achievementProgress(state, src);
        lock.textContent = "Locked — " + src.desc.replace(/\.$/, "") + " (" + progressLabel(src, pr) + ")";
        lock.classList.add("is-locked");
      }
      if (!p.toggle) el.querySelector(".perk-state").textContent = has ? "Active" : "";
    });
  }

  function renderSwitches() {
    var anyRing = false;
    document.querySelectorAll(".switch[data-perk]").forEach(function (sw) {
      var id = sw.dataset.perk, has = G.hasPerk(state, id), on = G.perkActive(state, id);
      sw.classList.toggle("hidden", !has);
      if ((id === "autoEquip" || id === "autoSell") && has) anyRing = true;
      var inp = sw.querySelector("input");
      if (inp.checked !== on) inp.checked = on;
      sw.classList.toggle("on", on);
      var lbl = sw.querySelector(".sw-label");
      if (sw.dataset.always) lbl.textContent = on ? "On" : "Off";
    });
    $("ring-perks").classList.toggle("hidden", !anyRing);
    document.querySelectorAll("[data-perk-row]").forEach(function (r) { r.classList.toggle("hidden", !r.dataset.perkRow.split(" ").some(function (id) { return G.hasPerk(state, id); })); });
  }

  function renderBadge() {
    var n = state.achUnseen.length;
    var badge = $("ach-badge");
    badge.textContent = n > 9 ? "9+" : String(n);
    badge.classList.toggle("hidden", n === 0 || currentTab === "achievements");
    badge.setAttribute("aria-label", n + " new achievement" + (n === 1 ? "" : "s"));
  }

  var TABS = ["cultivate", "alchemy", "achievements", "tribulation", "jianghu"];
  function visibleTabs() { return TABS.filter(function (n) { return (n !== "tribulation" || G.tribUnlocked(state)) && (n !== "jianghu" || G.jhOn(state)); }); }
  function showTab(name, focus) {
    if (visibleTabs().indexOf(name) < 0) name = "cultivate";
    if (name !== "achievements" && currentTab === "achievements") freshIds = {};
    currentTab = name;
    TABS.forEach(function (n) {
      var on = n === name, el = $("tab-" + n);
      $("view-" + n).classList.toggle("hidden", !on);
      el.classList.toggle("active", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
      el.tabIndex = on ? 0 : -1;
      if (on && focus) el.focus();
    });
    if (name === "achievements") {
      state.achUnseen.forEach(function (id) { freshIds[id] = true; });
      G.markAchievementsSeen(state);
    }
    if (name === "tribulation") G.markTribSeen(state);
    if (name === "jianghu") G.markJhSeen(state);
    else if (jhAllyOpen) jhCloseAlly();
    render(true);
  }

  // Seal-stamp toasts (max 4 at once; extra unlocks are summarised). Endless rank-ups get one toast per
  // achievement (however many ranks it jumped), or one summary toast when several rank up together (e.g. on load).
  function toastUnlocks(list) {
    if (!list || !list.length) return;
    if (currentTab === "achievements") {
      list.forEach(function (a) { freshIds[a.id] = true; });
      G.markAchievementsSeen(state);
    }
    var byId = {}, endless = [], regular = [];
    list.forEach(function (a) {
      if (!a.endless) { regular.push(a); return; }
      var m = byId[a.id];
      if (!m) { m = byId[a.id] = { id: a.id, name: a.name, glyph: a.glyph, from: a.from, to: a.to, reward: a.reward }; endless.push(m); }
      else { m.from = Math.min(m.from, a.from); if (a.to >= m.to) { m.to = a.to; m.reward = a.reward; } }
    });
    var room = endless.length ? 2 : 3;
    regular.slice(0, room).forEach(function (a) {
      makeToast(catGlyph[a.cat] || "成", "Achievement unlocked", a.name, G.rewardText(a.reward));
    });
    if (regular.length > room) makeToast("功", "And " + (regular.length - room) + " more", "Past deeds recognised", "See the Achievements tab");
    if (endless.length === 1) {
      var x = endless[0], nx = G.endlessMilestone(x.to, G.findEndless(x.id).ladder);
      makeToast(x.glyph, "Endless milestone", x.name + " — Rank " + G.romanRank(x.to), (x.to - x.from > 1 ? "Rank " + G.romanRank(x.from) + " → " + G.romanRank(x.to) + " · " : "") +
        "Total " + G.rewardText(x.reward) + " · next at " + fmt(nx), "achievements", "toast-endless");
    } else if (endless.length > 1) {
      var gained = 0; endless.forEach(function (x) { gained += x.to - x.from; });
      makeToast("無", "Endless milestones", gained + " ranks recognised", endless.map(function (x) { return x.glyph + " Rank " + G.romanRank(x.to); }).join(" · "), "achievements", "toast-endless");
    }
  }
  function makeToast(glyph, kicker, name, reward, tab, extraCls) {
    var box = $("toasts");
    var t = document.createElement("button");
    t.type = "button";
    t.className = "toast" + (extraCls ? " " + extraCls : "") + (/achievement/i.test(kicker) ? " toast-ach" : "");
    t.innerHTML = "<span class='toast-seal' aria-hidden='true'></span><span class='toast-text'><span class='toast-kicker'></span><span class='toast-name'></span><span class='toast-reward'></span></span>";
    t.querySelector(".toast-seal").textContent = glyph;
    t.querySelector(".toast-kicker").textContent = kicker;
    if (window.InkAudio) window.InkAudio.toast(kicker);
    t.querySelector(".toast-name").textContent = name;
    t.querySelector(".toast-reward").textContent = reward;
    t.title = tab === "tribulation" ? "Open the Heavenly Tribulation" : tab === "alchemy" ? "Open the Alchemy furnace" : tab === "sr" ? "Open the Secret Realms" : tab === "jianghu" ? "Open the Jianghu" : "Open Achievements";
    t.addEventListener("click", function () { toastGone(t); if (tab === "sr") showCult("sr"); else showTab(tab || "achievements"); });
    box.appendChild(t);
    while (box.children.length > TOAST_MAX) { var old = box.firstChild; box.removeChild(old); clearTimeout(old._tm); old._born = Date.now(); toastQ.push(old); } // overflow waits (oldest first), never lost
    toastArm(t);
  }
  /* AAA Phase 5: lacquer-and-gold slide-in banners: ~4 s each (hover pauses), click dismisses, overflow queues */
  var TOAST_MAX = 4, toastQ = [];
  function toastArm(t) { clearTimeout(t._tm); t._tm = setTimeout(function () { if (t.matches && t.matches(":hover")) { toastArm(t); return; } toastGone(t); }, 4200); }
  function toastGone(t) {
    clearTimeout(t._tm); if (t._leaving) return; t._leaving = true; t.classList.add("leaving");
    setTimeout(function () { t.remove(); toastNext(); }, document.documentElement.classList.contains("fx-full") ? 380 : 0);
  }
  function toastNext() {
    var box = $("toasts");
    while (toastQ.length && box.children.length < TOAST_MAX) { var n = toastQ.shift(); if (Date.now() - (n._born || 0) > 30000) continue; n._leaving = false; n.classList.remove("leaving"); box.appendChild(n); toastArm(n); }
  }
  window.__idleToast = function (g, k, n, r) { makeToast(g, k, n, r); }; // test hook

  // ------------------------------------------------------------------ alchemy
  var MAT_KIND = {};
  G.MAT_KINDS.forEach(function (k) { MAT_KIND[k.id] = k; });
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function matIcon(id, cls) {
    var m = G.findMat(id);
    return "<span class='mat-icon k-" + m.kind + (cls ? " " + cls : "") + "' aria-hidden='true'>" + m.glyph + "</span>";
  }
  function pillIcon(glyph, cls) { return "<span class='pill-icon" + (cls ? " " + cls : "") + "' aria-hidden='true'>" + glyph + "</span>"; }
  function shortSource(m) {
    if (m.band) { var b = G.MAT_BANDS[m.band - 1]; return "Stages " + b.from + (isFinite(b.to) ? "–" + b.to : "+"); }
    if (m.boss) return "Boss · " + m.boss;
    if (m.foe) return m.foe + " · " + Math.round(m.chance * 100) + "%";
    if (m.tribMinN) return "Tribulation · Tier XV+";
    if (m.nh === "lord") return "Nine Heavens · Heaven Lords";
    if (m.nh === "raid") return "Nine Heavens · Court Raids";
    if (m.nh === "raid2") return "Court Raids (boss drops, weekly chest)";
    if (m.sr) return "Secret Realm · " + G.findSrRealm(m.sr).name;
    return "Tribulation · " + m.trib.map(function (i) { return G.TRIB_BOSSES[i].name.split(" ").slice(-1)[0]; }).join(", ");
  }
  function countText(it) {
    if (it.kind === "qi" || it.kind === "stage") return fmt(Math.floor(it.have)) + " / " + fmt(it.need);
    return fmt(Math.floor(Math.min(it.have, 1e9))) + " / " + fmt(it.need);
  }
  function furnaceLeft() { var f = state.alch.furnace; return f ? Math.max(0, f.dur - f.t) : 0; }

  /* Shared checklist renderer (Cultivate realm box = compact, Alchemy tab = full). Rebuilt only when the
     structure changes (so buttons stay clickable); counts and hints are refreshed in place every frame. */
  function renderChecklist(box, reqs, compact) {
    if (reqs.max) {
      if (box._sig !== "max") {
        box._sig = "max";
        box.innerHTML = "<li class='ck-row ok peak'><span class='ck-tick' aria-hidden='true'></span><span class='ck-main'><span class='ck-label'>Peak of the Dao</span>" +
          "<span class='ck-hint'>You stand at " + esc(G.REALMS[G.REALMS.length - 1].name) + ", the summit of cultivation. The tribulation still awaits.</span></span></li>";
      }
      return;
    }
    var sig = reqs.realm + "|" + reqs.items.map(function (it) {
      var act = it.kind === "pill" && !it.ok && !it.refining && !G.refineBlock(state, it.id) ? "R" : it.hunt && !it.ok ? "H" + it.hunt : "";
      return it.id + (it.ok ? 1 : 0) + act;
    }).join(",");
    if (box._sig !== sig) {
      box._sig = sig;
      box.classList.toggle("pill-held", reqs.hasPill || reqs.refining);
      box.innerHTML = reqs.items.map(function (it) {
        var icon = it.kind === "mat" ? matIcon(it.id, "sm") : it.kind === "pill" ? pillIcon(it.glyph, "sm") : "<span class='ck-glyph' aria-hidden='true'>" + it.glyph + "</span>";
        var btn = "";
        if (it.kind === "pill" && !it.ok && !it.refining && !G.refineBlock(state, it.id)) btn = "<button type='button' class='btn btn-ghost btn-sm ck-btn ck-refine' data-refine='" + it.id + "'>Refine</button>";
        else if (it.hunt && !it.ok) btn = "<button type='button' class='btn btn-ghost btn-sm ck-btn ck-hunt' data-hunt='" + it.hunt + "' data-mat='" + it.id + "' title='Farm stage " + it.hunt + " (turns Push stages off)'>Hunt</button>";
        return "<li class='ck-row " + (it.ok ? "ok" : "miss") + (it.sub ? " ck-sub" : "") + " ck-" + it.kind + (it.refining ? " refining" : "") + "' data-id='" + it.id + "'>" +
          "<span class='ck-tick' aria-hidden='true'></span>" + icon +
          "<span class='ck-main'><span class='ck-label'>" + esc(it.label) + "</span><span class='ck-hint'></span></span>" +
          "<span class='ck-count'></span>" + btn + "</li>";
      }).join("");
      box._rows = {};
      Array.prototype.forEach.call(box.children, function (li) { box._rows[li.dataset.id] = { count: li.querySelector(".ck-count"), hint: li.querySelector(".ck-hint"), li: li }; });
    }
    reqs.items.forEach(function (it) {
      var r = box._rows[it.id];
      if (!r) return;
      var c = countText(it), h = it.refining ? "Refining in the furnace… " + Math.ceil(furnaceLeft()) + "s left" : it.hint;
      if (r.count.textContent !== c) r.count.textContent = c;
      if (r.hint.textContent !== h) { r.hint.textContent = h; r.hint.title = h; }
      r.li.setAttribute("aria-label", (it.ok ? "Done: " : "Missing: ") + it.label + " " + c + (it.ok ? "" : ". " + h));
    });
  }
  /* Martial Trials jump buttons: Best (frontier) and Most efficient (highest stone rate you can farm forever).
     The scan (~3,000 stage estimates, a few ms) is cached: it reruns when your power, best stage or stone bonus
     changes, and at most once a second (plus a 5 s refresh). */
  var effCache = { key: null, t: 0, res: null };
  function effStage(force) {
    var now = Date.now(), mv = G.getMainView(state);
    var key = state.combat.maxStage + "|" + mv.pAtkLog.toFixed(3) + "|" + mv.pMaxLog.toFixed(3) + "|" + mv.pDefLog.toFixed(3) + "|" + G.getStoneMultiplier(state).toPrecision(4);
    if (force || !effCache.res || (key !== effCache.key && now - effCache.t > 1000) || now - effCache.t > 5000) {
      effCache = { key: key, t: now, res: G.findEfficientStage(state) };
    }
    return effCache.res;
  }
  function stageNum(n) { return Math.floor(n).toLocaleString("en-US"); }
  function renderStageJumps(c) {
    var best = G.bestStage(state), r = effStage(false), est = r.est;
    var bb = $("stage-best"), eb = $("stage-eff");
    var bSub = "Stage " + stageNum(best) + (c.stage === best ? " · here" : "");
    if ($("stage-best-sub").textContent !== bSub) $("stage-best-sub").textContent = bSub;
    bb.disabled = c.stage === best;
    bb.title = "Jump to your frontier, stage " + stageNum(best) + " (the highest stage you have reached). Push stages stays " + (c.autoPush ? "on: you keep pushing from there." : "off: you hold the frontier stage.");
    var rate = est.win ? "~" + G.formatLog(est.rateLog) + " stones/s" : "no safe stage";
    if (est.win && G.formatLog(est.rateLog).length > 7) rate = "~" + G.formatLog(est.rateLog) + "/s";
    var here = c.stage === r.stage && !c.autoPush;
    var eSub = "Stage " + stageNum(r.stage) + " · " + rate;
    if ($("stage-eff-sub").textContent !== eSub) $("stage-eff-sub").textContent = eSub;
    eb.classList.toggle("on", here);
    eb.disabled = here;
    var frontier = G.mainStageEstimate(state, best);
    eb.title = (r.reliable
      ? "Stage " + stageNum(r.stage) + (est.boss ? " (boss)" : "") + " gives the most spirit stones per second you can farm forever at your current power: " +
        (est.hits === 1 ? "one blow" : est.hits + " blows") + " per kill (" + est.kill.toFixed(1) + " s + " + G.RESPAWN_TIME + " s between foes), " +
        Math.round(est.loss * 100) + "% HP lost per fight vs 30% healed, " + (est.dropsPerMin >= 10 ? Math.round(est.dropsPerMin) : est.dropsPerMin.toFixed(1)) + " item drops/min. " +
        "Scans every stage up to your best with the real combat math (" + stageNum(r.evaluated) + " stages); rechecked when your power changes."
      : "No stage can be farmed without losses at your power; this is the safest winnable one.") +
      " Turns Push stages off so you stay there." +
      (frontier.reliable && frontier.hits === 1 && r.stage < best ? " Your frontier also falls in one blow: pushing on raises every reward." : "") + (here ? " (You are farming it now.)" : "");
  }
  function onChecklistClick(e) {
    var b = e.target.closest && e.target.closest(".ck-btn");
    if (!b) return;
    if (b.dataset.refine) { if (G.startRefine(state, b.dataset.refine)) render(true); return; }
    if (b.dataset.hunt) {
      var st = +b.dataset.hunt, m = G.findMat(b.dataset.mat);
      G.setStage(state, st); state.combat.autoPush = false;
      G.addLog(state, "You head back to stage " + st + " to hunt for " + m.name + " (Push stages off).");
      render(true);
    }
  }
  function btSummaryHtml(reqs) {
    if (reqs.max) return "<span class='bt-next'>Peak of the Dao reached</span>";
    return "<span>Next: <strong>" + esc(reqs.name) + "</strong></span><span class='bt-met" + (reqs.ready ? " ready" : "") + "'>" + reqs.met + " / " + reqs.total + " requirements · " + Math.floor(reqs.ratio * 100) + "%</span>";
  }
  function breakthroughLabel(reqs) {
    if (reqs.max) return "Peak of the Dao — " + G.REALMS[G.REALMS.length - 1].name;
    if (reqs.ready) return "Breakthrough to " + reqs.name + "!";
    if (!reqs.hasPill && !reqs.refining) return "Breakthrough — pill needed";
    return "Breakthrough";
  }
  function renderBreakthroughBox(reqs) {
    var sum = btSummaryHtml(reqs);
    if ($("bt-summary")._h !== sum) { $("bt-summary")._h = sum; $("bt-summary").innerHTML = sum; }
    renderChecklist($("bt-checklist"), reqs, true);
  }
  function doBreakthrough() {
    var used = { retain: G.pillCount(state, "retain"), swift: G.pillCount(state, "swift"), empower: G.pillCount(state, "empower") };
    if (!G.breakthrough(state)) return;
    save();
    var extra = [];
    if (used.retain) extra.push("The Qi-Sealing Pill kept <strong class='jade'>" + fmt(state.qi) + "</strong> qi.");
    if (used.swift) extra.push("The Wind-Chasing Pill triples your qi gain for 10 minutes.");
    if (used.empower) extra.push("The Profound Heaven Pill empowered this realm (×5 qi).");
    showModal({ title: "Breakthrough!", html: "<p>Heaven and earth tremble. You have entered <strong class='gold'>" + G.getRealm(state).name +
      "</strong>.</p><p>Qi gain is now <strong class='jade'>×" + fmt(Math.pow(G.REALM_QI_MULT, state.realm) * G.getAlchQiMult(state, false)) +
      "</strong> and your combat stats <strong>×" + fmt(Math.pow(G.REALM_COMBAT_MULT, state.realm)) + "</strong>." +
      (state.realm > G.ASC_REALM ? " Your body is tempered for the tribulation: <strong class='vermilion'>+" + Math.round(G.POST_REALM_TRIB * (state.realm - G.ASC_REALM) * 100) + "%</strong> tribulation ATK &amp; HP." : "") + "</p>" +
      (extra.length ? "<p>" + extra.join(" ") + "</p>" : "") });
    render(true);
  }

  // furnace + pill cards
  function matChips(mats) {
    return Object.keys(mats).map(function (id) {
      return "<span class='mat-chip' data-mat='" + id + "' data-need='" + mats[id] + "'>" + matIcon(id, "xs") + "<span class='mc-n'></span></span>";
    }).join("");
  }
  function updateChips(root) {
    Array.prototype.forEach.call(root.querySelectorAll(".mat-chip"), function (c) {
      var id = c.dataset.mat, need = +c.dataset.need, have = G.matCount(state, id), m = G.findMat(id), t = fmt(Math.min(have, 1e9)) + "/" + need;
      var n = c.querySelector(".mc-n"); if (n.textContent !== t) n.textContent = t;
      c.classList.toggle("short", have < need);
      c.title = m.name + ": " + fmt(have) + " / " + need + " — " + G.matHint(state, id);
    });
  }
  function pillCardHtml(id, p, desc) {
    return "<article class='pill-card' data-pill='" + id + "'>" + pillIcon(p.glyph) +
      "<div class='pc-body'><div class='pc-name'><span>" + esc(p.name) + "</span><span class='pc-state'></span></div><div class='pc-desc small'>" + desc + "</div>" +
      "<div class='pc-mats'>" + matChips(p.def.mats) + "</div><div class='pc-cost small'></div></div>" +
      "<button type='button' class='btn btn-ghost btn-sm pc-refine' data-refine='" + id + "'>Refine</button></article>";
  }
  var pillSig = "";
  function renderPills() {
    var r = G.nextReq(state), f = state.alch.furnace;
    var sru = G.srUnlocked(state);
    var sig = state.realm + "|" + (f ? f.pill : "") + "|" + JSON.stringify(state.alch.pills) + "|" + sru;
    if (sig !== pillSig) {
      pillSig = sig;
      if (r) {
        var p = G.findPill(r.id), gates = [];
        if (r.minStage) gates.push("best stage " + fmt(r.minStage));
        if (r.minLadder) gates.push(r.minLadder + " tribulation trials");
        if (r.minHeaven) gates.push("Heaven " + G.heavenNumeral(r.minHeaven) + " of the Nine Heavens conquered");
        $("pill-list").innerHTML = pillCardHtml(r.id, p, "Opens <strong>" + esc(G.REALMS[state.realm + 1].name) + "</strong>" + (gates.length ? " · the breakthrough also needs " + gates.join(" and ") : ""));
      } else $("pill-list").innerHTML = "<p class='empty'>No breakthrough pill remains — you stand at the peak of the Dao.</p>";
      $("aux-list").innerHTML = G.AUX_PILLS.map(function (a) { return pillCardHtml(a.id, G.findPill(a.id), esc(a.desc)); }).join("");
      $("sr-pill-wrap").classList.toggle("hidden", !sru);
      $("sr-pill-list").innerHTML = sru ? G.SR_PILLS.map(function (a) { return pillCardHtml(a.id, G.findPill(a.id), esc(a.desc)); }).join("") : "";
    }
    Array.prototype.forEach.call(document.querySelectorAll("#pill-list .pill-card, #aux-list .pill-card, #sr-pill-list .pill-card"), function (card) {
      var id = card.dataset.pill, c = G.pillCost(state, id), block = G.refineBlock(state, id), held = G.pillCount(state, id) >= 1, busy = f && f.pill === id;
      card.classList.toggle("prepared", held); card.classList.toggle("busy", !!busy); card.classList.toggle("ready", !block);
      var st = held ? "Prepared ✓" : busy ? "Refining…" : !block ? "Ready to refine" : "";
      var se = card.querySelector(".pc-state"); if (se.textContent !== st) se.textContent = st;
      var cost = (c.qi ? fmt(c.qi) + " qi" : fmt(c.stones) + " spirit stones") + " · " + c.dur + "s";
      var ce = card.querySelector(".pc-cost"); if (ce.textContent !== cost) ce.textContent = cost;
      var b = card.querySelector(".pc-refine");
      b.disabled = !!block; b.title = block || "Refine now"; b.textContent = held ? "Prepared" : busy ? "Refining" : "Refine";
      b.classList.toggle("hidden", held || !!busy);
      updateChips(card);
    });
  }
  function renderFurnace() {
    var f = state.alch.furnace, p = f && G.findPill(f.pill);
    $("furnace").classList.toggle("lit", !!f);
    $("furnace-glyph").textContent = p ? p.glyph : "丹";
    $("furnace-title").textContent = p ? "Refining the " + p.name : "The furnace is cold";
    $("furnace-bar").style.width = (f ? f.t / f.dur * 100 : 0).toFixed(1) + "%";
    var r = G.nextReq(state), idle = "";
    if (!f) {
      if (r && G.pillCount(state, r.id) >= 1) idle = "Your " + r.pill + " is prepared.";
      else if (r && !G.refineBlock(state, r.id)) idle = "Everything for the " + r.pill + " is in your pouch.";
      else idle = "Gather materials, then light the fire.";
    }
    $("furnace-time").textContent = f ? Math.ceil(f.dur - f.t) + "s left" : idle;
    $("furnace-cancel").classList.toggle("hidden", !f);
  }
  var roadSig = "";
  function renderRoad() {
    var sig = state.realm + "|" + state.combat.maxStage + "|" + state.trib.ladder + "|" + state.nh.best;
    if (sig === roadSig) return;
    roadSig = sig;
    $("realm-road").innerHTML = G.REALMS.map(function (rm, i) {
      if (i === 0) return "";
      var q = G.BREAK_REQS[i], cls = i <= state.realm ? "reached" : i === state.realm + 1 ? "next" : "ahead";
      var gates = ["<span class='rr-gate'>" + fmt(G.REALMS[i - 1].threshold) + " qi</span>"];
      if (q.minStage) gates.push("<span class='rr-gate" + (state.combat.maxStage >= q.minStage ? " met" : "") + "'>stage " + fmt(q.minStage) + "</span>");
      if (q.minLadder) gates.push("<span class='rr-gate" + (state.trib.ladder >= q.minLadder ? " met" : "") + "'>" + q.minLadder + " trials</span>");
      if (q.minHeaven) gates.push("<span class='rr-gate" + (G.heavensMet(state, q) ? " met" : "") + "'>Heaven " + G.heavenNumeral(q.minHeaven) + "</span>");
      var mats = Object.keys(q.mats).map(function (id) { return "<span class='rr-mat' title='" + esc(G.findMat(id).name + " ×" + q.mats[id] + " — " + G.matSource(id)) + "'>" + matIcon(id, "xs") + "<span>" + q.mats[id] + "</span></span>"; }).join("");
      return "<li class='rr-realm " + cls + "'><span class='rr-seal' aria-hidden='true'>" + (i <= state.realm ? "✓" : q.glyph) + "</span><div class='rr-body'><div class='rr-name'>" + esc(rm.name) +
        (i > G.ASC_REALM ? " <span class='rr-new'>new</span>" : "") + "</div><div class='rr-pill small'>" + esc(q.pill) + "</div><div class='rr-gates'>" + gates.join("") + "</div><div class='rr-mats'>" + mats + "</div></div></li>";
    }).join("");
  }
  function buildPouch() {
    var box = $("mat-pouch");
    box.innerHTML = G.MAT_KINDS.map(function (k) {
      var list = G.MATERIALS.filter(function (m) { return m.kind === k.id; });
      return "<div class='mat-group'><h4 class='mat-group-h'><span class='glyph'>" + k.glyph + "</span>" + k.name + "</h4><div class='mat-grid'>" + list.map(function (m) {
        return "<div class='mat-tile k-" + m.kind + "' data-mat='" + m.id + "' title='" + esc(m.name + " — " + m.flavour + " Source: " + G.matSource(m.id)) + "'>" + matIcon(m.id) +
          "<div class='mt-body'><div class='mt-name'>" + esc(m.name) + "</div><div class='mt-src'>" + esc(shortSource(m)) + "</div></div>" +
          "<span class='mt-count'>0</span><span class='mt-need hidden'></span></div>";
      }).join("") + "</div></div>";
    }).join("");
  }
  function renderPouch() {
    var a = state.alch, r = G.nextReq(state), need = r && G.pillCount(state, r.id) < 1 ? r.mats : {}, kinds = 0, total = 0;
    Array.prototype.forEach.call(document.querySelectorAll("#mat-pouch .mat-tile"), function (t) {
      var id = t.dataset.mat, n = G.matCount(state, id), seen = !!a.stats.seen[id];
      if (seen) kinds++;
      total += n;
      var c = fmt(n); var ce = t.querySelector(".mt-count"); if (ce.textContent !== c) ce.textContent = c;
      t.classList.toggle("unseen", !seen); t.classList.toggle("empty-stack", n === 0);
      var nd = t.querySelector(".mt-need"), want = need[id] || 0;
      nd.classList.toggle("hidden", !want);
      t.classList.toggle("needed", !!want && n < want);
      if (want) { var tx = n >= want ? "✓ " + want : "need " + want; if (nd.textContent !== tx) nd.textContent = tx; }
    });
    var sum = "<span><strong>" + kinds + "</strong> / " + G.MATERIALS.length + " kinds found</span><span><strong>" + fmt(total) + "</strong> in the pouch</span><span>" + fmt(a.stats.matsFound) + " gathered in all</span>";
    if ($("pouch-summary")._h !== sum) { $("pouch-summary")._h = sum; $("pouch-summary").innerHTML = sum; }
    var rec = a.recent.length ? a.recent.map(function (x) { var m = G.findMat(x.id); return "<li>" + matIcon(x.id, "xs") + " <span>" + x.n + "× " + esc(m.name) + "</span></li>"; }).join("") :
      "<li class='empty'>Boss cores, souls and tribulation relics you find appear here.</li>";
    if ($("mat-recent")._h !== rec) { $("mat-recent")._h = rec; $("mat-recent").innerHTML = rec; }
  }
  var alchLast = 0;
  function renderAlchemy(force, reqs) {
    var now = Date.now();
    renderFurnace();
    renderChecklist($("alch-checklist"), reqs, false);
    var head = btSummaryHtml(reqs);
    if ($("alch-bt-head")._h !== head) { $("alch-bt-head")._h = head; $("alch-bt-head").innerHTML = head; }
    $("alch-bt-bar").style.width = (reqs.ratio * 100).toFixed(1) + "%";
    var bt = $("alch-breakthrough");
    bt.disabled = !reqs.ready; bt.classList.toggle("ready", !!reqs.ready); bt.textContent = breakthroughLabel(reqs);
    if (!force && now - alchLast < 250) return;
    alchLast = now;
    renderPills();
    renderRoad();
    renderPouch();
  }
  function alchBadgeWanted() {
    var r = G.nextReq(state);
    return !!r && !state.alch.furnace && G.pillCount(state, r.id) < 1 && !G.refineBlock(state, r.id);
  }
  function toastPill(id) {
    var p = G.findPill(id);
    if (p) makeToast(p.glyph, "Pill refined", p.name, p.type === "break" ? "Ready for " + G.REALMS[p.realm].name : p.def.desc, "alchemy", "toast-pill");
  }

  // ------------------------------------------------------ heavenly tribulation
  var tribViewTier = 0; // tier shown in the ladder strip (0 = follow the selected boss)
  var elGlyph = {};
  G.ELEMENTS.forEach(function (e) { elGlyph[e.id] = e.glyph; });
  function pct(v) { return Math.round(v * 100) + "%"; }
  function curViewTier() { return tribViewTier || Math.floor(state.trib.selected / 8) + 1; }
  function maxTier() { return Math.floor(state.trib.ladder / 8) + 1; }

  function tribNodeEffect(id) {
    var P = G.getTribStats(state), lv = G.getTribLevel(state, id);
    if (id === "bones") return "Lightning res " + pct(P.lightRes);
    if (id === "marrow") return "HP " + fmt(P.hp) + " · DEF " + fmt(P.def);
    if (id === "fist") return "Attack " + fmt(P.atk);
    if (id === "sea") return "Will " + fmt(P.willMax);
    if (id === "tranquil") return "Will regen " + P.willRegen.toFixed(1) + "/s";
    if (id === "mind") return "Debuff res " + pct(P.debuffRes);
    var e = G.elementLevel(state, id, P), prey = null;
    Object.keys(G.COUNTER).forEach(function (k) { if (G.COUNTER[k] === id) prey = k; });
    if (!lv) return "Unlearned — learn it to attune";
    return "+" + Math.round(e * 6) + "% damage · " + G.elementName(prey) + " shields ×" + G.shieldMultiplier(state, id, prey, P).toFixed(2);
  }

  function buildTrib() {
    // ladder seals (one tier of 8 at a time)
    var lad = $("trib-ladder");
    lad.innerHTML = "";
    G.TRIB_BOSSES.forEach(function (b, i) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ladder-seal";
      btn.setAttribute("role", "option");
      btn.innerHTML = "<span class='ls-glyph' aria-hidden='true'></span><span class='ls-num'></span>";
      btn.querySelector(".ls-glyph").textContent = b.glyph;
      btn.addEventListener("click", function () {
        if (G.selectTribBoss(state, (curViewTier() - 1) * 8 + i)) { tribViewTier = 0; render(true); }
      });
      b._seal = btn;
      lad.appendChild(btn);
    });
    // attunement seals
    var at = $("trib-attune");
    at.innerHTML = "";
    G.ELEMENTS.forEach(function (e) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "el-btn el-" + e.id;
      b.setAttribute("role", "radio");
      b.innerHTML = "<span class='el-glyph' aria-hidden='true'></span><span class='el-name'></span><span class='el-lv'></span>";
      b.querySelector(".el-glyph").textContent = e.glyph;
      b.querySelector(".el-name").textContent = e.name;
      b.addEventListener("click", function () { if (G.setAttunement(state, e.id)) render(true); });
      e._btn = b;
      at.appendChild(b);
    });
    // growth trees
    var trees = $("trib-trees");
    trees.innerHTML = "";
    G.TRIB_TREES.forEach(function (tr) {
      var h = document.createElement("h3");
      h.innerHTML = "<span class='glyph'></span>";
      h.querySelector(".glyph").textContent = tr.glyph;
      h.appendChild(document.createTextNode(tr.name));
      trees.appendChild(h);
      var list = document.createElement("div");
      list.className = "upgrade-list";
      G.TRIB_UPGRADES.filter(function (u) { return u.tree === tr.id; }).forEach(function (u) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "upgrade trib" + (u.element ? " el-node el-" + u.id : "");
        b.innerHTML = "<span class='u-name'></span><span class='u-owned'>0</span><span class='u-desc'></span><span class='u-eff'></span><span class='u-cost'></span>";
        b.querySelector(".u-name").textContent = u.element ? elGlyph[u.id] + " " + u.name : u.name;
        b.querySelector(".u-desc").textContent = u.desc;
        b.addEventListener("click", function () { if (G.buyTribUpgrade(state, u.id)) render(true); });
        u._el = b;
        // ×10 / Max (Tribulation achievements tBuy10 / tBuyMax), same bulk column as the technique cards
        var row = document.createElement("div");
        row.className = "upgrade-row trib-row";
        var bulk = document.createElement("div");
        bulk.className = "bulk hidden";
        bulk.innerHTML = "<button type='button' class='bulk-btn x10'>×10</button><button type='button' class='bulk-btn max'>Max</button>";
        bulk.querySelector(".x10").addEventListener("click", function () { if (G.buyTribUpgradeBulk(state, u.id, 10)) render(true); });
        bulk.querySelector(".max").addEventListener("click", function () { if (G.buyTribUpgradeBulk(state, u.id, "max")) render(true); });
        u._bulk = bulk;
        row.appendChild(b); row.appendChild(bulk);
        list.appendChild(row);
      });
      trees.appendChild(list);
    });
    // skill scrolls
    var sc = $("trib-skill-cards");
    sc.innerHTML = "";
    G.TRIB_SKILLS.forEach(function (k) {
      var card = document.createElement("div");
      card.className = "skill-card";
      card.innerHTML = "<span class='sk-seal' aria-hidden='true'></span><div class='sk-body'><div class='sk-head'><span class='sk-name'></span><span class='sk-lv'></span></div>" +
        "<div class='sk-desc'></div><div class='sk-spec small'></div><div class='sk-actions'>" +
        "<button type='button' class='btn btn-ghost btn-sm sk-equip'>Equip</button><button type='button' class='btn btn-ghost btn-sm sk-up'>Upgrade</button>" +
        "<button type='button' class='bulk-btn sk-x10 hidden'>×10</button><button type='button' class='bulk-btn sk-max hidden'>Max</button>" +
        "<label class='switch sk-auto'><input type='checkbox' role='switch' /><span class='sw-track' aria-hidden='true'></span><span class='sw-label'>Auto</span></label></div></div>";
      card.querySelector(".sk-seal").textContent = k.glyph;
      card.querySelector(".sk-name").textContent = k.name;
      card.querySelector(".sk-desc").textContent = k.desc;
      card.querySelector(".sk-auto input").setAttribute("aria-label", "Auto-cast " + k.name);
      card.querySelector(".sk-equip").addEventListener("click", function () {
        if (G.toggleTribSkill(state, k.id)) render(true);
      });
      card.querySelector(".sk-up").addEventListener("click", function () { if (G.upgradeTribSkill(state, k.id)) render(true); });
      card.querySelector(".sk-x10").addEventListener("click", function () { if (G.upgradeTribSkillBulk(state, k.id, 10)) render(true); });
      card.querySelector(".sk-max").addEventListener("click", function () { if (G.upgradeTribSkillBulk(state, k.id, "max")) render(true); });
      card.querySelector(".sk-auto input").addEventListener("change", function (e) { G.setTribAutoCast(state, k.id, e.target.checked); render(true); });
      k._card = card;
      sc.appendChild(card);
    });
  }

  var tribPortraitSlug = "";
  function renderTribPortrait(B) {
    if (B.slug === tribPortraitSlug) return;
    tribPortraitSlug = B.slug;
    var fig = $("trib-portrait"), img = $("trib-portrait-img");
    img.alt = B.name + " (tribulation boss)";
    $("trib-pf-glyph").textContent = B.glyph;
    $("trib-pf-name").textContent = B.name;
    fig.classList.remove("no-art");
    img.src = B.image;
  }

  var mechSig = "";
  function renderMechanics(n) {
    var list = G.getTribMechanics(n), sig = n + ":" + list.map(function (m) { return m.label; }).join("|");
    if (sig === mechSig) return;
    mechSig = sig;
    var box = $("trib-mechs");
    box.innerHTML = "";
    list.forEach(function (m) {
      var s = document.createElement("span");
      s.className = "mech-tag m-" + m.id + (m.el ? " el-" + m.el : "");
      s.tabIndex = 0;
      s.textContent = m.label;
      s.dataset.tip = m.tip;
      s.setAttribute("aria-label", m.label + ". " + m.tip);
      box.appendChild(s);
    });
  }

  var skillRowSig = "";
  function renderSkillRow() {
    var t = state.trib, f = t.fight, live = f && !f.done;
    var sig = t.equippedSkills.join() + "|" + G.getTribSkillSlots(state);
    var row = $("trib-skill-row");
    if (sig !== skillRowSig) {
      skillRowSig = sig;
      row.innerHTML = "";
      t.equippedSkills.forEach(function (id) {
        var k = G.findDef(G.TRIB_SKILLS, id);
        var b = document.createElement("button");
        b.type = "button";
        b.className = "skill-btn";
        b.dataset.skill = id;
        b.innerHTML = "<span class='sb-seal' aria-hidden='true'><span class='sb-glyph'></span><span class='sb-cd'></span></span><span class='sb-name'></span><span class='sb-state small'></span>";
        b.querySelector(".sb-glyph").textContent = k.glyph;
        b.querySelector(".sb-name").textContent = k.name;
        b.addEventListener("click", function () { if (G.castTribSkill(state, id)) render(true); });
        row.appendChild(b);
      });
      for (var i = t.equippedSkills.length; i < G.getTribSkillSlots(state); i++) {
        var e = document.createElement("div");
        e.className = "skill-btn empty-slot";
        e.innerHTML = "<span class='sb-seal' aria-hidden='true'><span class='sb-glyph'>空</span></span><span class='sb-name'>Empty slot</span><span class='sb-state small'>equip in Arsenal</span>";
        row.appendChild(e);
      }
    }
    row.querySelectorAll(".skill-btn[data-skill]").forEach(function (b) {
      var id = b.dataset.skill, sp = G.skillSpec(id, t.skillLv[id]);
      var cd = live && f.cds[id] > 0 ? f.cds[id] : 0;
      b.style.setProperty("--cd", (cd / sp.cd).toFixed(3));
      b.classList.toggle("cooling", cd > 0);
      b.classList.toggle("active-buff", live && ((id === "guard" && f.guardT > 0) || (id === "cycle" && f.cycleBuff > 0)));
      b.disabled = !live || cd > 0;
      b.querySelector(".sb-cd").textContent = cd > 0 ? Math.ceil(cd) : "";
      b.querySelector(".sb-state").textContent = (t.autoCast[id] ? "auto · " : "manual · ") + (cd > 0 ? cd.toFixed(1) + "s" : live ? "ready" : sp.cd.toFixed(1) + "s cd");
      b.title = G.findDef(G.TRIB_SKILLS, id).name + (t.autoCast[id] ? " (auto-cast on)" : " (press to cast)");
    });
  }

  var tribLogSig = "";
  function renderTribLog(f) {
    var sig = f ? f.n + ":" + f.log.length + ":" + (f.log[0] ? f.log[0].t + f.log[0].msg : "") : "none";
    if (sig === tribLogSig) return;
    tribLogSig = sig;
    var ul = $("trib-log");
    ul.innerHTML = "";
    if (!f) { ul.innerHTML = "<li class='muted'>No trial yet. Attune an element, equip skills, then challenge the heavens.</li>"; return; }
    f.log.forEach(function (e) {
      var li = document.createElement("li");
      li.className = "tl-" + e.type;
      var tm = document.createElement("time");
      tm.textContent = e.t.toFixed(1) + "s";
      li.appendChild(tm);
      li.appendChild(document.createTextNode(e.msg));
      ul.appendChild(li);
    });
  }

  function chip(cls, text, title) { return "<span class='chip " + cls + "'" + (title ? " title='" + title + "'" : "") + ">" + text + "</span>"; }

  var artSig = "";
  function renderArtifacts() {
    var t = state.trib, ab = G.getAchievementBonuses(state);
    var sig = JSON.stringify([t.artifacts, t.artifact, ab.artifactPower]);
    $("trib-art-count").textContent = G.artifactsOwned(state) + " / " + G.TRIB_ARTIFACTS.length + " · power +" + Math.round(ab.artifactPower * 100) + "%";
    if (sig === artSig) return;
    artSig = sig;
    var box = $("trib-artifacts");
    box.innerHTML = "";
    G.TRIB_ARTIFACTS.forEach(function (a) {
      var lv = t.artifacts[a.id] | 0, eq = t.artifact === a.id;
      var row = document.createElement("div");
      row.className = "artifact" + (lv ? "" : " locked") + (eq ? " equipped" : "");
      row.innerHTML = "<span class='art-seal' aria-hidden='true'></span><div class='art-body'><div class='art-name'></div><div class='art-stats small'></div><div class='art-main small'></div></div>";
      row.querySelector(".art-seal").textContent = a.glyph;
      if (lv) {
        var tx = G.artifactText(state, a, lv);
        row.querySelector(".art-name").textContent = a.name + (lv > 1 ? " +" + (lv - 1) : "");
        row.querySelector(".art-stats").textContent = tx.trib;
        row.querySelector(".art-main").textContent = "Mortal realm: " + tx.main;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-ghost btn-sm art-eq";
        b.textContent = eq ? "Unequip" : "Equip";
        b.addEventListener("click", function () { G.equipArtifact(state, eq ? null : a.id); render(true); });
        row.appendChild(b);
      } else {
        row.querySelector(".art-name").textContent = "Sealed artifact";
        row.querySelector(".art-stats").textContent = "Dropped by the " + G.TRIB_BOSSES[a.boss].name + " on its first clear.";
      }
      box.appendChild(row);
    });
  }

  function renderTrib(force) {
    renderSubtabs();
    if (tribSub === "asc") { renderAsc(force); return; }
    if (tribSub === "nh") { renderNh(force); return; }
    var t = state.trib, f = t.fight, live = !!(f && !f.done);
    var P = G.getTribStats(state), ab = G.getAchievementBonuses(state);
    var n = live ? f.n : t.selected, B = G.getTribBoss(n), b = B.def;
    var cur = f && f.n === n ? f : null; // fight data for the boss on the card (live, or the one just finished)
    // ladder strip
    var vt = curViewTier();
    if (vt > maxTier()) { tribViewTier = 0; vt = curViewTier(); }
    $("trib-tier").textContent = G.tierNumeral(vt);
    $("trib-cleared").textContent = t.ladder;
    $("trib-tier-prev").disabled = vt <= 1 || live;
    $("trib-tier-next").disabled = vt >= maxTier() || live;
    G.TRIB_BOSSES.forEach(function (bb, i) {
      var idx = (vt - 1) * 8 + i, s = bb._seal;
      var cleared = idx < t.ladder, open = idx <= t.ladder;
      s.classList.toggle("cleared", cleared);
      s.classList.toggle("next", idx === t.ladder);
      s.classList.toggle("selected", idx === n);
      s.disabled = !open || live;
      s.querySelector(".ls-num").textContent = cleared ? "✓" : idx === t.ladder ? "next" : "";
      s.setAttribute("aria-selected", idx === n ? "true" : "false");
      s.title = bb.name + " — Tier " + G.tierNumeral(vt) + (cleared ? " (cleared)" : idx === t.ladder ? " (next trial)" : " (sealed)");
      s.setAttribute("aria-label", s.title);
    });
    // boss card
    renderTribPortrait(B);
    renderMechanics(n);
    $("trib-boss-name").textContent = B.name;
    $("trib-boss-tag").textContent = "Tier " + G.tierNumeral(B.tier);
    var X = cur && cur.asc, bmax = cur && cur.bossMax ? cur.bossMax : B.hp;
    var heatNow = !live && G.decreesApply(state, n) ? G.getDecreeHeat(state) : X ? X.heat : 0;
    var hp = cur ? Math.max(0, cur.bossHp) : B.hp, shMax = b.shield ? B.hp * b.shield.pct : 0;
    var sh = cur ? cur.shield : shMax, shEl = cur ? cur.shieldEl : (b.element === "cycle" ? "metal" : b.element);
    $("trib-boss-bar").style.width = (hp / bmax * 100).toFixed(1) + "%";
    var sw = $("trib-shield-wrap");
    sw.classList.toggle("hidden", !b.shield);
    sw.className = "shield-bar" + (b.shield ? "" : " hidden") + (shEl ? " el-" + shEl : "");
    $("trib-shield-bar").style.width = (b.shield ? Math.min(100, sh / bmax * 100) : 0).toFixed(1) + "%";
    var counter = shEl ? G.COUNTER[shEl] : null;
    $("trib-boss-stats").innerHTML = "<span>HP " + fmt(hp) + " / " + fmt(bmax) + "</span>" +
      (b.shield ? "<span class='shield-txt'>" + elGlyph[shEl] + " " + G.elementName(shEl) + " shield " + fmt(sh) + "</span>" : "") +
      "<span>ATK " + fmt(B.atk) + " · DEF " + fmt(B.bdef) + "</span>" +
      "<span class='vermilion'>Clear: +" + fmt(B.essence * G.getEssenceMultiplier(state) * (n === t.ladder ? G.TRIB_FIRST_CLEAR_MULT : 1) * (heatNow ? G.decreeEssenceMult(heatNow) : 1)) + " 劫" + (n === t.ladder ? " (first ×" + G.TRIB_FIRST_CLEAR_MULT + ")" : "") +
      (G.ascUnlocked(state) && B.tier >= 15 ? " · +" + G.marksForClear(B, n === t.ladder, heatNow) + " 道" : "") + "</span>";
    var bc = "";
    if (heatNow > 0) bc += chip("c-heat", "令 Decree heat " + heatNow, G.activeDecrees(state).map(function (id) { return G.findDef(G.DECREES, id).name; }).join(", "));
    if (cur) {
      if (cur.reflectOn > 0) bc += chip("c-reflect", "鏡 Mirror " + cur.reflectOn.toFixed(1) + "s", "Damage you deal is reflected");
      if (cur.regenOff > 0) bc += chip("c-wither", "Withered " + cur.regenOff.toFixed(1) + "s", "Regeneration suppressed");
      if (cur.reborn) bc += chip("c-reborn", "Reborn", "It has already risen once");
      if (b.shield && cur.shield <= 0 && cur.shieldDown > 0) bc += chip("c-break", "Shield down " + cur.shieldDown.toFixed(1) + "s", "Time until the shield re-forms");
      if (b.cycle && live) bc += chip("c-cycle", "Shift in " + (b.cycle.every - cur.cycleT).toFixed(1) + "s", "The Arbiter turns the elemental wheel");
      var enrAt = typeof cur.enrageAt === "number" ? cur.enrageAt : G.TRIB_ENRAGE_AT;
      if (live && cur.t > enrAt) bc += chip("c-enrage", "Enraged ×" + (1 + 0.15 * (cur.t - enrAt)).toFixed(2), "Boss damage ramps up");
      if (X && X.stun > 0) bc += chip("c-break", "Stunned " + X.stun.toFixed(1) + "s", "Earth-Shaking Break");
    }
    $("trib-boss-chips").innerHTML = bc;
    var lim = cur && cur.limit ? cur.limit : (G.decreesApply(state, n) && state.trib.asc.decrees.hasty ? 45 : G.TRIB_TIME_LIMIT);
    var eAt = cur && typeof cur.enrageAt === "number" ? cur.enrageAt : G.TRIB_ENRAGE_AT - (G.decreesApply(state, n) ? (state.trib.asc.decrees.wrath ? 15 : 0) + (state.trib.asc.decrees.hasty ? 15 : 0) : 0);
    var tl = cur ? Math.max(0, lim - cur.t) : lim;
    var tf = $("trib-timer-bar");
    tf.style.width = (tl / lim * 100).toFixed(1) + "%";
    document.querySelector("#trib-boss-card .enrage-mark").style.left = (Math.max(0, lim - eAt) / lim * 100).toFixed(1) + "%";
    var enr = !!cur && cur.t > eAt && !cur.won;
    tf.classList.toggle("enraged", enr);
    $("trib-enrage-stamp").classList.toggle("hidden", !(live && enr));
    $("trib-timer-text").textContent = live ? tl.toFixed(1) + "s" : cur ? cur.t.toFixed(1) + "s" : lim + "s";
    $("trib-boss-card").classList.toggle("mirror", !!(live && cur.reflectOn > 0));
    // player
    var php = cur ? Math.max(0, cur.playerHp) : P.hp, pmax = cur ? cur.playerMax : P.hp;
    $("trib-player-bar").style.width = (php / pmax * 100).toFixed(1) + "%";
    $("trib-hp-text").textContent = fmt(php) + " / " + fmt(pmax);
    var willBoss = cur ? cur.willMax > 0 : !!b.will, wmax = cur && cur.willMax ? cur.willMax : P.willMax, will = cur && cur.willMax ? Math.max(0, cur.will) : wmax;
    $("trib-will-bar").style.width = (will / wmax * 100).toFixed(1) + "%";
    $("trib-will-bar").parentNode.classList.toggle("idle", !willBoss);
    $("trib-will-text").textContent = fmt(will) + " / " + fmt(wmax) + (willBoss && !b.will ? " · Will in play (decree / keystone)" : willBoss ? " · drain " + (Math.round(B.willDrain * (1 - P.debuffRes) * 10) / 10) + "/s, regen " + P.willRegen.toFixed(1) + "/s" : " · untouched by this foe");
    setFxHost("trib-jh", jhLineHtml("trib")); setFxHost("trib-hmandate", mandateLineHtml("trib"));
    setFxHost("trib-fx", fxLineHtml("trib", P.fx && P.fx.bypass > 0 ? " · Void releases " + pctTxt(P.fx.bypass) + " of the compressed raw power at 2%" : ""));
    $("trib-player-stats").innerHTML = "<span>ATK " + fmt(P.atk) + "</span><span>DEF " + fmt(P.def) + "</span><span>Lightning res " + pct(P.lightRes) + "</span><span>Debuff res " + pct(P.debuffRes) + "</span>" +
      "<span title='Main-power factor: 1.002 per best stage past 1,000 × your raw main power above your frontier foe (0.005 per order). Foundation from other modes adds ×10^" + (P.foreign ? P.foreign.atk.toFixed(2) : "0") + " ATK on top.'>Main power ×10^" + (P.rawLog || 0).toFixed(2) + (P.foreign && P.foreign.atk > 0.005 ? " · foundation ×10^" + P.foreign.atk.toFixed(2) : "") + "</span>";
    var pc = "";
    if (cur && live) {
      if (cur.guardT > 0) pc += chip("c-guard", "守 Guard " + cur.guardT.toFixed(1) + "s");
      if (cur.cycleBuff > 0) pc += chip("c-cycle", "輪 Cycle " + cur.cycleBuff.toFixed(1) + "s");
      if (cur.channel > 0) pc += chip("c-channel", "Attuning " + cur.channel.toFixed(1) + "s");
      if (cur.burn > 0) pc += chip("c-burn", "火 Burn ×" + cur.burn);
      if (cur.tidal > 0) pc += chip("c-tidal", "水 Tide ×" + cur.tidal);
      if (cur.revived) pc += chip("c-reborn", "Plume spent");
      if (X) {
        if (X.crit > 0) pc += chip("c-crit", "Crit window " + X.crit.toFixed(1) + "s", "Decisive Turn");
        if (X.charges > 0) pc += chip("c-reflect", "雷 Conduit ×" + X.charges, "Next Thunder Palm is charged");
        if (X.thunder > 0) pc += chip("c-reflect", "雷 Charged ×" + X.thunder, "Thunder Tribulation Body");
        if (X.harvest > 0) pc += chip("c-guard", "Harvest ×" + X.harvest, "Spleen keystone");
        if (X.chaosBuff > 0) pc += chip("c-cycle", "Chaos surge", "Five-Element Chaos Body");
        if (X.refused) pc += chip("c-reborn", "Root spent", "Undying Root used this trial");
      }
    }
    var phy = G.ascUnlocked(state) && state.trib.asc.physique ? G.findPhysique(state.trib.asc.physique) : null;
    if (phy) pc += chip("c-phys", phy.glyph + " " + phy.name.split(" ")[0] + " Lv " + G.physiqueLevel(state, phy.id), phy.name);
    if (t.attune) pc += chip("c-attune el-" + t.attune, elGlyph[t.attune] + " " + G.elementName(t.attune));
    $("trib-player-chips").innerHTML = pc;
    // status line
    var st;
    if (live) st = cur.channel > 0 ? "⚡ Re-attuning — strikes paused…" : (b.reflect && cur.reflectOn > 0 && t.holdBack && !(cur.guardT > 0)) ? "⚡ Holding back from the mirror…" : "⚡ Enduring the tribulation…";
    else if (f && f.done && t.autoRetry) st = "Auto-challenge in " + Math.max(0, t.retryTimer).toFixed(1) + "s…";
    else st = n === t.ladder ? "The heavens await your challenge." : "A passed trial — challenge again to farm essence.";
    $("trib-status").textContent = st;
    // attunement
    var attHint = b.shield ? (b.element === "cycle" ? "Shield cycles — keep all five elements trained" : G.elementName(b.element) + " shield: attune " + G.elementName(G.COUNTER[b.element])) : "No shield: the attuned element still adds damage";
    $("trib-attune-hint").textContent = attHint;
    G.ELEMENTS.forEach(function (e) {
      var lv = G.getTribLevel(state, e.id), btn = e._btn, on = t.attune === e.id;
      btn.classList.toggle("active", on);
      btn.classList.toggle("counter", !!counter && G.COUNTER[shEl] === e.id && !!b.shield);
      btn.disabled = lv < 1;
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.querySelector(".el-lv").textContent = lv ? "Lv " + lv : "—";
      btn.title = lv ? e.name + " Lv " + lv + (b.shield && shEl ? " · vs " + G.elementName(shEl) + " shield ×" + G.shieldMultiplier(state, e.id, shEl, P).toFixed(2) : "") + (live ? " (switching mid-fight pauses strikes 1.5s)" : "")
        : "Learn " + e.name + " Attunement in Dao Comprehension";
    });
    // skills
    var slots = G.cbSlotsFor(state, "trib"), teq = G.tribEquipped(state).length;
    $("trib-slot-count").textContent = "(" + teq + "/" + slots + " slots)";
    $("trib-slot-count2").textContent = teq + " equipped · 悟 " + fmt(state.cb.insight);
    renderSkillRow();
    // controls
    var sb = $("trib-start");
    sb.textContent = live ? "Retreat" : (f && f.done && f.n === n && !f.won) ? "Retry the " + B.name : "Challenge the " + B.name;
    sb.classList.toggle("retreat", live);
    sb.classList.toggle("ready", !live);
    var ar = $("trib-auto-retry").querySelector("input"), hb = $("trib-hold").querySelector("input");
    if (ar.checked !== t.autoRetry) ar.checked = t.autoRetry;
    if (hb.checked !== t.holdBack) hb.checked = t.holdBack;
    // result
    var rs = $("trib-result"), L = t.last;
    rs.classList.toggle("hidden", !L || live);
    if (L && !live) {
      var LB = G.getTribBoss(L.n);
      rs.className = "trib-result " + (L.won ? "won" : "lost");
      rs.innerHTML = "<span class='res-seal' aria-hidden='true'>" + (L.won ? "勝" : "敗") + "</span><div><strong>" + (L.won ? "Tribulation passed" : "Tribulation failed") + "</strong> — " +
        LB.name + " (Tier " + G.tierNumeral(LB.tier) + ")<br><span class='small'>" + L.reason + " +" + fmt(L.essence) + " essence" +
        (L.won ? (L.first ? " (first clear)" : "") : " (" + Math.round(L.progress * 100) + "% progress)") +
        (L.drop ? " · " + (L.drop.refined ? "Artifact refined: " : "Artifact obtained: ") + L.drop.name : "") +
        (L.asc ? (L.asc.heat ? " · heat " + L.asc.heat : "") + (L.asc.marks ? " · +" + L.asc.marks + " Dao Marks" : "") + (L.asc.eng ? " · Engraving: " + L.asc.eng : "") + (L.asc.lvUp ? " · Physique Lv " + L.asc.lvUp : "") : "") + "</span></div>";
    }
    renderTribLog(f && (live || f.n === n || (L && L.n === f.n)) ? f : null);
    // growth trees
    G.TRIB_UPGRADES.forEach(function (u) {
      var lv = G.getTribLevel(state, u.id), cost = G.tribUpgradeCost(state, u.id), el = u._el;
      el.querySelector(".u-owned").textContent = lv;
      el.querySelector(".u-eff").textContent = tribNodeEffect(u.id);
      el.querySelector(".u-cost").textContent = fmt(cost) + " 劫";
      el.disabled = t.essence < cost;
      el.classList.toggle("attuned", !!u.element && t.attune === u.id);
      el.classList.toggle("auto-capped", G.tribNodeCapped(state, u.id));
      el.title = G.tribNodeCapped(state, u.id) ? "At its 90% cap from this path alone — auto-level skips it" : "";
      renderTribBulk(u._bulk, u.name, t.essence, function (n) { return G.bulkCost(u, lv, n); }, function () { return G.maxAffordable(u, lv, t.essence, 1000); }, true);
    });
    var tc = state.tribAuto && state.tribAuto.counts || {};
    $("trib-auto-tree-count").textContent = G.perkActive(state, "autoTribTree") && tc.tree ? fmt(tc.tree) + " levels auto-bought" : "";
    // skill scrolls
    G.TRIB_SKILLS.forEach(function (k) {
      var c = k._card, lv = G.tribEffLv(state, k.id), un = G.skillUnlocked(state, k.id), eq = G.tribEquipped(state).indexOf(k.id) >= 0, bl = G.tribBookLv(state, k.id), ins = state.cb.insight; // v9.5: Book levels (effect 3L − 2), Insight
      var sp = G.skillSpec(k.id, lv || 1), cost = G.tribSkillCost(state, k.id);
      c.classList.toggle("locked", !un);
      c.classList.toggle("equipped", eq);
      c.querySelector(".sk-lv").textContent = un ? (lv ? "Book Lv " + bl + " · effect " + lv : "unlearned") : "sealed";
      var spec = k.id === "palm" ? "×" + sp.mult.toFixed(2) + " attack · " + sp.cd.toFixed(1) + "s cd"
        : k.id === "guard" ? sp.dur.toFixed(1) + "s · −" + pct(sp.red + P.guardBonus) + " damage · " + sp.cd.toFixed(1) + "s cd"
        : k.id === "purify" ? "+" + sp.will + " Will · +" + pct(sp.heal) + " HP · " + sp.cd.toFixed(1) + "s cd"
        : k.id === "sever" ? "×" + sp.mult.toFixed(1) + " attack · counters any shield · pierces 50% DEF · " + sp.cd.toFixed(1) + "s cd"
        : sp.dur.toFixed(1) + "s · +25% damage · " + sp.cd.toFixed(1) + "s cd";
      c.querySelector(".sk-spec").textContent = un ? spec : k.id === "cycle" ? "Unlocks once the Mirror Heart Demon Lord falls (7 trials passed)." : "Unlocks with Immortal Ascension (" + k.unlock + " trials passed — Tier XV complete).";
      var eb = c.querySelector(".sk-equip"), ub = c.querySelector(".sk-up");
      eb.textContent = eq ? "Unequip" : "Equip";
      eb.disabled = !un || !lv || (!eq && G.tribEquipped(state).length >= slots);
      ub.textContent = (lv ? "Lv up " : "Learn ") + "悟 " + fmt(cost);
      ub.disabled = !un || ins < cost;
      c.querySelector(".sk-x10").classList.add("hidden"); c.querySelector(".sk-max").classList.add("hidden");
      var ai = c.querySelector(".sk-auto input");
      if (ai.checked !== !!t.autoCast[k.id]) ai.checked = !!t.autoCast[k.id];
    });
    renderArtifacts();
    var mb = G.getTribMainBonus(state);
    $("trib-mandate").innerHTML =
      "<div class='ach-stat'><span class='res-label'>Qi / Stones</span><strong class='jade'>+" + Math.round(mb.qi * 100) + "% / +" + Math.round(mb.stones * 100) + "%</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Main ATK</span><strong>+" + Math.round(mb.atk * 100) + "%</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Essence gain</span><strong class='vermilion'>+" + Math.round(ab.essence * 100) + "%</strong></div>" +
      "<div class='ach-stat'><span class='res-label'>Offline trickle</span><strong>" + (ab.trickle ? pct(ab.trickle) + "/h" : "—") + "</strong></div>";
  }

  // ------------------------------------------------------ immortal ascension (post-Tier-XV layer)
  var tribSub = "arena"; // "arena" | "asc" | "nh"
  var ascPane = "meridians";
  var merSel = "lung.0";
  var SVGNS = "http://www.w3.org/2000/svg";
  var LIMBS = { // limb centre-lines on the 360×540 body diagram: torso end → hand / foot
    armL: [[126, 138], [44, 330]], armR: [[234, 138], [316, 330]],
    legL: [[160, 300], [128, 492]], legR: [[200, 300], [232, 492]]
  };
  var EL_INK = { metal: "#6f727a", wood: "#4d6a36", water: "#2d5470", fire: "#b3261e", earth: "#8a5a2b" };
  function merPoint(mer, i) { // i = 0..4 acupoints, 5 = keystone
    var L = LIMBS[mer.limb], dx = L[1][0] - L[0][0], dy = L[1][1] - L[0][1], len = Math.sqrt(dx * dx + dy * dy);
    var px = -dy / len, py = dx / len;
    if (i === 5) { // keystones fan out past the hand / foot like fingers so paired seals never overlap
      var ext = 20 + (mer.off ? 0 : 6);
      return [L[1][0] + dx / len * ext + px * mer.off * 2.1, L[1][1] + dy / len * ext + py * mer.off * 2.1];
    }
    var t = 0.12 + 0.17 * i;
    return [L[0][0] + dx * t + px * mer.off, L[0][1] + dy * t + py * mer.off];
  }
  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(e);
    return e;
  }
  function nodeInfo(id) {
    var pn = G.parseNode(id), m = pn.mer;
    if (pn.key) return { mer: m, key: true, name: m.key.name, point: m.key.point, text: m.key.desc };
    var nd = m.nodes[pn.i];
    return { mer: m, key: false, name: nd[2], point: nd[2], text: G.ascStatText(nd[0], nd[1]) };
  }
  function buildMeridianMap() {
    var svg = $("mer-map");
    svg.innerHTML = "";
    var defs = svgEl("defs", {}, svg);
    var flt = svgEl("filter", { id: "inkRough", x: "-5%", y: "-5%", width: "110%", height: "110%" }, defs);
    svgEl("feTurbulence", { type: "fractalNoise", baseFrequency: "0.9", numOctaves: "2", seed: "7", result: "n" }, flt);
    svgEl("feDisplacementMap", { in: "SourceGraphic", in2: "n", scale: "2.2" }, flt);
    var body = svgEl("g", { class: "mer-body", filter: "url(#inkRough)" }, svg);
    // enso halo behind the figure
    svgEl("circle", { cx: 180, cy: 250, r: 168, class: "mer-enso" }, body);
    // limbs: ink outline stroke under a parchment stroke
    Object.keys(LIMBS).forEach(function (k) {
      var L = LIMBS[k], d = "M" + L[0][0] + " " + L[0][1] + " L" + L[1][0] + " " + L[1][1];
      var w = k.indexOf("leg") === 0 ? 50 : 42;
      svgEl("path", { d: d, class: "limb-ink", "stroke-width": w + 5 }, body);
    });
    Object.keys(LIMBS).forEach(function (k) {
      var L = LIMBS[k], d = "M" + L[0][0] + " " + L[0][1] + " L" + L[1][0] + " " + L[1][1];
      var w = k.indexOf("leg") === 0 ? 50 : 42;
      svgEl("path", { d: d, class: "limb-fill", "stroke-width": w }, body);
    });
    svgEl("rect", { x: 167, y: 88, width: 26, height: 30, class: "torso-fill outlined" }, body);
    svgEl("path", { class: "torso-fill outlined", d: "M126 122 Q180 106 234 122 L239 170 Q225 240 221 300 L139 300 Q135 240 121 170 Z" }, body);
    svgEl("circle", { cx: 180, cy: 62, r: 31, class: "head-fill outlined" }, body);
    // dantian & heart points
    svgEl("circle", { cx: 180, cy: 250, r: 13, class: "dantian" }, body);
    var tx = svgEl("text", { x: 180, y: 255, class: "dantian-glyph", "text-anchor": "middle" }, body); tx.textContent = "丹";
    svgEl("circle", { cx: 180, cy: 165, r: 7, class: "dantian small" }, body);
    // meridian channels + nodes
    var lines = svgEl("g", { class: "mer-lines" }, svg), nodes = svgEl("g", { class: "mer-nodes" }, svg);
    svgEl("path", { id: "mer-pair-link", class: "mer-pair-link hidden", d: "M0 0" }, svg);
    G.MERIDIANS.forEach(function (m) {
      var pts = [0, 1, 2, 3, 4, 5].map(function (i) { return merPoint(m, i); });
      var start = LIMBS[m.limb][0];
      var d = "M" + start[0] + " " + start[1] + pts.map(function (p) { return " L" + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
      m._line = svgEl("path", { d: d, class: "mer-line", stroke: EL_INK[m.el] }, lines);
      m._nodes = [];
      pts.forEach(function (p, i) {
        var id = G.nodeId(m, i), g = svgEl("g", { class: "mer-node" + (i === 5 ? " key" : ""), tabindex: "0", role: "button", "data-node": id, transform: "translate(" + p[0].toFixed(1) + " " + p[1].toFixed(1) + ")" }, nodes);
        if (i === 5) {
          svgEl("rect", { x: -9, y: -9, width: 18, height: 18, rx: 3, class: "nd-shape", transform: "rotate(45)" }, g);
          var gt = svgEl("text", { y: 5, "text-anchor": "middle", class: "nd-glyph" }, g); gt.textContent = m.glyph;
          if (m.key.excl) { var xt = svgEl("text", { x: 9, y: -9, class: "nd-excl" }, g); xt.textContent = "⚔"; }
        } else svgEl("circle", { r: 6.5, class: "nd-shape" }, g);
        var ti = svgEl("title", {}, g); ti.textContent = m.name + " — " + nodeInfo(id).name;
        g.addEventListener("click", function () { merSel = id; merSig = ""; renderAsc(true); });
        g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); merSel = id; merSig = ""; renderAsc(true); } });
        m._nodes.push(g);
      });
    });
    // meridian list
    var list = $("mer-list");
    list.innerHTML = "";
    G.MERIDIANS.forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mer-row el-" + m.el;
      b.innerHTML = "<span class='mr-glyph' aria-hidden='true'></span><span class='mr-name'></span><span class='mr-pips' aria-hidden='true'></span><span class='mr-key small'></span>";
      b.querySelector(".mr-glyph").textContent = m.glyph;
      b.querySelector(".mr-name").textContent = m.name;
      b.addEventListener("click", function () {
        var next = 0; while (next < 5 && G.nodeOwned(state, G.nodeId(m, next))) next++;
        merSel = G.nodeId(m, next); merSig = ""; renderAsc(true);
      });
      m._row = b;
      list.appendChild(b);
    });
  }
  function buildPhysiques() {
    var grid = $("phys-grid");
    grid.innerHTML = "";
    G.PHYSIQUES.forEach(function (p) {
      var c = document.createElement("div");
      c.className = "phys-card phys-" + p.id;
      c.innerHTML = "<div class='ph-head'><span class='ph-seal' aria-hidden='true'></span><div><div class='ph-name'></div><div class='ph-style small'></div></div></div>" +
        "<p class='ph-desc'></p><div class='bar-label small'><span class='ph-lv'></span><span class='ph-xp'></span></div><div class='bar ph-track'><div class='bar-fill ph-fill'></div></div>" +
        "<ul class='ph-perks'></ul><button type='button' class='btn btn-ghost btn-sm ph-pick'>Awaken</button>";
      c.querySelector(".ph-seal").textContent = p.glyph;
      c.querySelector(".ph-name").textContent = p.name;
      c.querySelector(".ph-style").textContent = p.style;
      c.querySelector(".ph-desc").textContent = p.desc;
      var ul = c.querySelector(".ph-perks");
      G.ASC_PHYS_MILESTONES.forEach(function (lv) {
        var li = document.createElement("li");
        li.innerHTML = "<span class='pk-lv'></span><span class='pk-text'></span>";
        li.querySelector(".pk-lv").textContent = "Lv " + lv;
        li.querySelector(".pk-text").textContent = p.perks[lv];
        li.dataset.lv = lv;
        ul.appendChild(li);
      });
      c.querySelector(".ph-pick").addEventListener("click", function () { if (G.choosePhysique(state, p.id)) render(true); });
      p._card = c;
      grid.appendChild(c);
    });
  }
  function buildDecrees() {
    var grid = $("decree-grid");
    grid.innerHTML = "";
    G.DECREES.forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "decree";
      b.setAttribute("aria-pressed", "false");
      b.innerHTML = "<span class='dc-seal' aria-hidden='true'></span><span class='dc-body'><span class='dc-head'><span class='dc-name'></span><span class='dc-heat'></span></span><span class='dc-desc'></span></span>";
      b.querySelector(".dc-seal").textContent = d.glyph;
      b.querySelector(".dc-name").textContent = d.name;
      b.querySelector(".dc-heat").textContent = "heat " + d.heat;
      b.querySelector(".dc-desc").textContent = d.desc;
      b.addEventListener("click", function () { if (G.toggleDecree(state, d.id)) render(true); });
      d._btn = b;
      grid.appendChild(b);
    });
    var bh = $("best-heat");
    bh.innerHTML = "";
    G.TRIB_BOSSES.forEach(function (b, i) {
      var s = document.createElement("div");
      s.className = "bh-seal";
      s.innerHTML = "<span class='bh-glyph' aria-hidden='true'></span><span class='bh-val'></span>";
      s.querySelector(".bh-glyph").textContent = b.glyph;
      s.title = b.name;
      b._bh = s;
      bh.appendChild(s);
    });
  }
  function buildAsc() {
    buildMeridianMap();
    buildPhysiques();
    buildDecrees();
    document.querySelectorAll(".asc-tab").forEach(function (t) {
      t.addEventListener("click", function () { ascPane = t.dataset.pane; render(true); });
    });
    $("mer-respec").addEventListener("click", function () {
      var cost = G.respecCost(state);
      showModal({ title: "Respec the Meridians?", html: "<p>Every acupoint closes and its <strong>Dao Marks</strong> return, minus a fee of <strong class='vermilion'>" + cost +
        " Dao Mark" + (cost === 1 ? "" : "s") + "</strong>. Essence spent is not refunded.</p>", okLabel: "Respec", cancel: true,
        onOk: function () { G.respecMeridians(state); merSig = ""; render(true); } });
    });
  }
  function showSub(name) {
    tribSub = name;
    if (name === "asc" && G.ascUnlocked(state)) G.markAscSeen(state);
    if (name === "nh" && G.nhUnlocked(state)) G.markNhSeen(state);
    render(true);
  }

  var merSig = "", physSig = "", decSig = "", awkSig = "", sumSig = "";
  function renderAsc(force) {
    var t = state.trib, a = t.asc, un = G.ascUnlocked(state);
    $("asc-locked").classList.toggle("hidden", un);
    $("asc-open").classList.toggle("hidden", !un);
    if (!un) {
      var need = G.ASC_UNLOCK_LADDER;
      $("asc-lock-prog").textContent = Math.min(t.ladder, need) + " / " + need;
      $("asc-lock-bar").style.width = (Math.min(1, t.ladder / need) * 100).toFixed(1) + "%";
      return;
    }
    if (force) merSig = physSig = decSig = awkSig = sumSig = "";
    var live = !!(t.fight && !t.fight.done);
    // summary
    var mk = G.marksAvailable(state), heat = G.getDecreeHeat(state), ph = a.physique ? G.findPhysique(a.physique) : null;
    var ss = [mk.toFixed(2), heat, a.physique, a.physique ? G.physiqueLevel(state, a.physique) : 0, G.keystonesOwned(state), G.nodesOwnedCount(state), G.awakenedCount(state)].join("|");
    if (ss !== sumSig) {
      sumSig = ss;
      $("asc-summary").innerHTML =
        "<div class='ach-stat asc-marks'><span class='res-label'>Dao Marks 道</span><strong>" + fmtMarksUi(mk) + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Acupoints · Keystones</span><strong>" + G.nodesOwnedCount(state) + " · " + G.keystonesOwned(state) + "/12</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Physique</span><strong>" + (ph ? ph.glyph + " Lv " + G.physiqueLevel(state, ph.id) : "—") + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Decree heat</span><strong class='vermilion'>" + heat + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Awakened</span><strong>" + G.awakenedCount(state) + " / 8</strong></div>";
    }
    document.querySelectorAll(".asc-tab").forEach(function (b) {
      var on = b.dataset.pane === ascPane;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    ["meridians", "physique", "decrees", "awaken"].forEach(function (p) { $("asc-pane-" + p).classList.toggle("hidden", p !== ascPane); });
    if (ascPane === "meridians") renderMeridians(mk, live);
    else if (ascPane === "physique") renderPhysiques(live);
    else if (ascPane === "decrees") renderDecrees(live);
    else renderAwaken(live);
  }
  function fmtMarksUi(v) { return v >= 1000 ? fmt(v) : (Math.round(v * 100) / 100).toString(); }
  function renderMeridians(mk, live) {
    var t = state.trib, a = t.asc;
    var sig = JSON.stringify([a.nodes, merSel, Math.floor(mk * 100), t.essence >= 1e6 ? Math.floor(Math.log10(t.essence) * 50) : 0, live, G.respecCost(state)]);
    if (sig === merSig) return;
    merSig = sig;
    var selPn = G.parseNode(merSel), selMer = selPn.mer;
    G.MERIDIANS.forEach(function (m) {
      var owned = 0;
      m._nodes.forEach(function (g, i) {
        var id = G.nodeId(m, i), have = G.nodeOwned(state, id), blk = have ? null : G.nodeBlock(state, id);
        var sealed = i === 5 && m.key.excl && G.hasKeystone(state, m.key.excl);
        var reach = !have && (i === 0 || G.nodeOwned(state, G.nodeId(m, i - 1))) && !sealed;
        if (have) owned++;
        g.setAttribute("class", "mer-node" + (i === 5 ? " key" : "") + (have ? " owned" : reach ? (blk ? " reach" : " buyable") : " locked") + (sealed ? " sealed" : "") + (id === merSel ? " selected" : "") +
          (selPn.key && selMer.key.excl && i === 5 && m.key.id === selMer.key.excl ? " rival" : ""));
        g.style.setProperty("--elc", EL_INK[m.el]);
        g.setAttribute("aria-label", m.name + " — " + nodeInfo(id).name + ": " + nodeInfo(id).text + (have ? " (open)" : sealed ? " (sealed by its rival keystone)" : ""));
      });
      m._line.setAttribute("class", "mer-line" + (owned ? " flowing" : "") + (owned === 6 ? " full" : ""));
      m._row.classList.toggle("selected", m === selMer);
      var pips = "";
      for (var i = 0; i < 6; i++) pips += "<i class='" + (G.nodeOwned(state, G.nodeId(m, i)) ? "on" : "") + (i === 5 ? " k" : "") + "'></i>";
      m._row.querySelector(".mr-pips").innerHTML = pips;
      var kk = G.hasKeystone(state, m.key.id), ks = m.key.excl && G.hasKeystone(state, m.key.excl);
      m._row.querySelector(".mr-key").textContent = (kk ? "✓ " : ks ? "✕ " : "") + m.key.name + (m.key.excl ? " ⚔" : "");
      m._row.classList.toggle("sealed", !!ks);
      m._row.classList.toggle("done", kk);
    });
    // rival link between exclusive keystones
    var link = $("mer-pair-link");
    if (selPn.key && selMer.key.excl) {
      var rv = G.KEYSTONES[selMer.key.excl], p1 = merPoint(selMer, 5), p2 = merPoint(rv, 5);
      var mx = (p1[0] + p2[0]) / 2, my = Math.min(p1[1], p2[1]) - 60;
      link.setAttribute("d", "M" + p1[0].toFixed(1) + " " + p1[1].toFixed(1) + " Q" + mx.toFixed(1) + " " + my.toFixed(1) + " " + p2[0].toFixed(1) + " " + p2[1].toFixed(1));
      link.setAttribute("class", "mer-pair-link");
    } else link.setAttribute("class", "mer-pair-link hidden");
    // detail card
    var info = nodeInfo(merSel), have = G.nodeOwned(state, merSel), blk = G.nodeBlock(state, merSel), c = G.nodeCost(state, merSel);
    var html = "<div class='md-head'><span class='md-seal el-" + selMer.el + "' aria-hidden='true'>" + selMer.glyph + "</span><div><div class='md-mer'>" + selMer.name + " meridian · " + G.elementName(selMer.el) +
      "</div><div class='md-name'>" + (info.key ? "Keystone — " + info.name : info.name) + "</div>" + (info.key ? "<div class='small muted'>" + info.point + "</div>" : "") + "</div></div>" +
      "<p class='md-text" + (info.key ? " key" : "") + "'>" + info.text + "</p>";
    if (info.key && selMer.key.excl) {
      var rival = G.KEYSTONES[selMer.key.excl];
      html += "<p class='md-excl'><span class='excl-key'>⚔</span> Mutually exclusive with <strong>" + rival.key.name + "</strong> (" + rival.name + ")" + (G.hasKeystone(state, rival.key.id) ? " — <em>open, so this one is sealed</em>" : "") + ".</p>";
    }
    html += "<div class='md-foot'><span class='md-cost'>" + (have ? "<span class='jade'>✓ Open</span>" : c.marks + " 道") + "</span>" +
      (have ? "" : "<button type='button' class='btn btn-gold btn-sm' id='mer-buy'" + (blk || live ? " disabled" : "") + ">Open acupoint</button>") + "</div>" +
      (!have && (blk || live) ? "<div class='md-block small'>" + (live ? "Finish the current trial first" : blk) + "</div>" : "");
    var det = $("mer-detail");
    det.innerHTML = html;
    var bb = $("mer-buy");
    if (bb) bb.addEventListener("click", function () {
      if (G.buyAscNode(state, merSel)) {
        var pn = G.parseNode(merSel);
        if (!pn.key) merSel = G.nodeId(pn.mer, pn.i + 1);
        merSig = ""; render(true);
      }
    });
    $("mer-respec").disabled = live || !G.nodesOwnedCount(state);
    $("mer-respec").textContent = "Respec (" + G.respecCost(state) + " 道)";
  }
  function renderPhysiques(live) {
    var a = state.trib.asc, sw = G.physSwitchInfo(state);
    var sig = JSON.stringify([a.physique, a.physXp, sw.free, Math.ceil(sw.wait / 10), Math.floor(G.marksAvailable(state)), live]);
    if (sig === physSig) return;
    physSig = sig;
    $("phys-switch-info").textContent = !a.physique ? "Choose one constitution — your first awakening is free. Each physique levels only from trials won while it is active (+10% per heat point), and unlocks perks at levels 5, 10, 25 and 50."
      : sw.free ? "Switching is free now (10 minutes since your last change). Levels are kept per physique."
      : "Switching now costs " + sw.cost + " Dao Marks — or wait " + G.formatDuration(sw.wait) + " for a free change. Levels are kept per physique.";
    G.PHYSIQUES.forEach(function (p) {
      var c = p._card, on = a.physique === p.id, xp = a.physXp[p.id] || 0, lv = G.physLevel(xp);
      var lo = G.physXpFor(lv), hi = G.physXpFor(lv + 1);
      c.classList.toggle("active", on);
      c.querySelector(".ph-lv").textContent = "Level " + lv + (on ? " · active" : "");
      c.querySelector(".ph-xp").textContent = lv >= 100 ? "max" : (Math.round((xp - lo) * 10) / 10) + " / " + (hi - lo) + " wins";
      c.querySelector(".ph-fill").style.width = (lv >= 100 ? 100 : Math.max(0, Math.min(1, (xp - lo) / (hi - lo))) * 100).toFixed(1) + "%";
      c.querySelectorAll(".ph-perks li").forEach(function (li) { li.classList.toggle("reached", lv >= +li.dataset.lv); });
      var b = c.querySelector(".ph-pick");
      b.textContent = on ? "Active" : !a.physique || sw.free ? "Awaken" : "Switch (" + sw.cost + " 道)";
      b.disabled = on || live || (!sw.free && G.marksAvailable(state) + 1e-9 < sw.cost);
      b.classList.toggle("btn-gold", !on && !a.physique);
      b.classList.toggle("btn-ghost", !(!on && !a.physique));
    });
  }
  function renderDecrees(live) {
    var a = state.trib.asc, heat = G.getDecreeHeat(state), slots = G.getDecreeSlots(state), act = G.activeDecrees(state);
    var sig = JSON.stringify([a.decrees, a.bestHeat, slots, live]);
    if (sig === decSig) return;
    decSig = sig;
    var maxHeat = 0; G.DECREES.slice().sort(function (x, y) { return y.heat - x.heat; }).slice(0, slots).forEach(function (d) { maxHeat += d.heat; });
    $("heat-val").textContent = heat;
    $("heat-seal").textContent = heat;
    $("heat-seal").classList.toggle("hot", heat >= 6);
    $("heat-mult").textContent = act.length + " / " + slots + " decree slots · essence ×" + G.decreeEssenceMult(heat).toFixed(2) + " · Dao Marks ×" + G.decreeMarksMult(heat).toFixed(2) +
      " · engraving chance " + (heat > 0 ? Math.round(Math.min(0.9, 0.2 + 0.06 * heat) * 100) + "%" : "—");
    $("heat-bar").style.width = (maxHeat ? heat / maxHeat * 100 : 0).toFixed(1) + "%";
    G.DECREES.forEach(function (d) {
      var on = !!a.decrees[d.id], b = d._btn;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.disabled = live || (!on && act.length >= slots);
      b.title = live ? "Decrees are set before a trial, not during one" : !on && act.length >= slots ? "All decree slots are in use" : on ? "Revoke this decree" : "Accept this decree";
    });
    G.TRIB_BOSSES.forEach(function (b, i) {
      var v = a.bestHeat[i] | 0;
      b._bh.classList.toggle("has", v > 0);
      b._bh.querySelector(".bh-val").textContent = v ? "heat " + v : "—";
      b._bh.title = b.name + (v ? " — best heat " + v : " — no heated clear yet");
    });
  }
  function renderAwaken(live) {
    var t = state.trib, a = t.asc;
    var sig = JSON.stringify([a.awakened, a.sockets, a.engravings.length, a.nextEng, t.artifacts, t.artifact, Math.floor(G.marksAvailable(state)), t.essence >= 1e6 ? Math.floor(Math.log10(t.essence) * 50) : 0, live]);
    if (sig === awkSig) return;
    awkSig = sig;
    var cost = G.awakenCost(state);
    $("awk-intro").textContent = "Artifacts refined to level " + G.ASC_AWAKEN_MIN_LV + " (+" + (G.ASC_AWAKEN_MIN_LV - 1) + ") can awaken a second effect (active while equipped) and gain an engraving socket (two from level " + G.ASC_SOCKET2_LV +
      "). Every awakened artifact also resonates: +3% tribulation attack & HP. Next awakening: " + cost.marks + " 道 (Dao Marks only).";
    var list = $("awk-list");
    list.innerHTML = "";
    G.TRIB_ARTIFACTS.forEach(function (art) {
      var lv = t.artifacts[art.id] | 0, aw = !!a.awakened[art.id], blk = G.awakenBlock(state, art.id), aw2 = G.AWAKENINGS[art.id];
      var row = document.createElement("div");
      row.className = "awk-row" + (aw ? " awakened" : "") + (lv ? "" : " locked") + (t.artifact === art.id ? " equipped" : "");
      row.innerHTML = "<span class='art-seal' aria-hidden='true'></span><div class='awk-body'><div class='awk-name'></div><div class='awk-eff small'></div><div class='awk-sockets'></div></div><div class='awk-act'></div>";
      row.querySelector(".art-seal").textContent = art.glyph;
      row.querySelector(".awk-name").textContent = (lv ? art.name + " +" + Math.max(0, lv - 1) : "Sealed artifact") + (t.artifact === art.id ? " · equipped" : "");
      row.querySelector(".awk-eff").innerHTML = "<strong>" + aw2.name + "</strong> — " + aw2.desc;
      var act = row.querySelector(".awk-act");
      if (aw) {
        act.innerHTML = "<span class='awk-stamp'>醒</span>";
        var socks = row.querySelector(".awk-sockets"), n = G.artifactSockets(state, art.id);
        for (var i = 0; i < n; i++) (function (slot) {
          var sel = document.createElement("select");
          sel.className = "eng-select";
          sel.setAttribute("aria-label", art.name + " engraving socket " + (slot + 1));
          var cur = (a.sockets[art.id] || [])[slot];
          var o0 = document.createElement("option"); o0.value = ""; o0.textContent = "◇ empty socket"; sel.appendChild(o0);
          a.engravings.forEach(function (e) {
            var w = G.engravingSocketOf(state, e.id);
            if (w && !(w.art === art.id && w.slot === slot)) return;
            var o = document.createElement("option"); o.value = e.id; o.textContent = "◆ " + G.engravingText(e); if (e.id === cur) o.selected = true; sel.appendChild(o);
          });
          sel.disabled = live;
          sel.addEventListener("change", function () { G.socketEngraving(state, art.id, slot, sel.value === "" ? null : +sel.value); render(true); });
          socks.appendChild(sel);
        })(i);
        if (n < 2) { var hint = document.createElement("span"); hint.className = "small muted"; hint.textContent = "2nd socket at level " + G.ASC_SOCKET2_LV; socks.appendChild(hint); }
      } else if (lv) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-ghost btn-sm awk-btn";
        b.textContent = "Awaken";
        b.disabled = !!blk || live;
        b.title = blk || ("Awaken for " + cost.marks + " Dao Marks");
        b.addEventListener("click", function () { if (G.awakenArtifact(state, art.id)) render(true); });
        act.appendChild(b);
        if (blk) { var bl = document.createElement("div"); bl.className = "small muted awk-block"; bl.textContent = blk; row.querySelector(".awk-body").appendChild(bl); }
      }
      list.appendChild(row);
    });
    // engraving pouch
    $("eng-count").textContent = a.engravings.length + " / " + G.ASC_ENGRAVING_MAX;
    var el = $("eng-list");
    el.innerHTML = "";
    if (!a.engravings.length) el.innerHTML = "<p class='muted small'>No engravings yet. Win Tier XV+ trials under Heaven's Decrees — the hotter the decree, the likelier and stronger the drop.</p>";
    a.engravings.slice().sort(function (x, y) { return y.grade - x.grade || y.id - x.id; }).forEach(function (e) {
      var w = G.engravingSocketOf(state, e.id);
      var r = document.createElement("div");
      r.className = "eng-row g" + e.grade;
      r.innerHTML = "<span class='eng-gem' aria-hidden='true'>◆</span><div class='eng-body'><div class='eng-name'></div><div class='small muted'></div></div>";
      r.querySelector(".eng-name").textContent = G.engravingText(e);
      r.querySelector(".muted").textContent = "Tier " + G.tierNumeral(e.tier) + " · heat " + e.heat + (w ? " · in " + G.findArtifact(w.art).name : "");
      if (!w) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "btn btn-ghost btn-sm";
        b.textContent = "Dissolve +" + G.dissolveValue(e) + " 道";
        b.addEventListener("click", function () { if (G.dissolveEngraving(state, e.id)) render(true); });
        r.appendChild(b);
      }
      el.appendChild(r);
    });
  }
  function renderSubtabs() {
    var un = G.ascUnlocked(state), a = state.trib.asc;
    $("sub-arena").classList.toggle("active", tribSub === "arena");
    $("sub-asc").classList.toggle("active", tribSub === "asc");
    $("sub-nh").classList.toggle("active", tribSub === "nh");
    ["arena", "asc", "nh"].forEach(function (k) { $("sub-" + k).setAttribute("aria-selected", tribSub === k ? "true" : "false"); $("sub-" + k).tabIndex = tribSub === k ? 0 : -1; });
    var nu = G.nhUnlocked(state);
    $("sub-nh").classList.toggle("locked", !nu);
    $("nh-lock").classList.toggle("hidden", nu);
    $("nh-badge").classList.toggle("hidden", !(nu && state.nh.unseen));
    $("sub-asc").classList.toggle("locked", !un);
    $("asc-lock").classList.toggle("hidden", un);
    $("asc-badge").classList.toggle("hidden", !(un && a.unseen));
    document.querySelectorAll("#view-tribulation .arena-pane").forEach(function (p) { p.classList.toggle("hidden", tribSub !== "arena"); });
    $("asc-view").classList.toggle("hidden", tribSub !== "asc");
    $("nh-view").classList.toggle("hidden", tribSub !== "nh");
    $("view-tribulation").classList.toggle("asc-mode", tribSub !== "arena");
  }
  function toastAscUnlock() {
    makeToast("昇", "The fifteenth heaven parts", "Immortal Ascension unlocked", "Tribulation → 昇 Immortal Ascension: meridians, physiques, decrees, awakening", "tribulation", "toast-lightning");
  }

  function toastTribUnlock() {
    makeToast("雷", "The heavens stir", "Heavenly Tribulation unlocked", "New tab: 劫 Heavenly Tribulation", "tribulation", "toast-lightning");
  }

  // ------------------------------------------------------------ nine heavens
  var nhPane = "ascent", nhViewH = 0, domSel = null;
  var MECH_TAG = { shield: ["盾", "Cloud shield"], burn: ["火", "Burning"], surge: ["雷", "Heavenly bolts"], reflect: ["鏡", "Mirror"], regen: ["春", "Regeneration"],
    demon: ["心", "Heart demon"], spike: ["虛", "Pressure spikes"], karma: ["業", "Karma"], chaos: ["元", "Chaos"], heal: ["桃", "Healing"], fast: ["疾", "Storm tempo"] };
  function mechTag(m, title) { var t = MECH_TAG[m] || ["?", m]; return "<span class='mech-tag' title='" + esc(title || t[1]) + "'><span class='glyph'>" + t[0] + "</span>" + t[1] + "</span>"; }
  function nhArt(I) { return I.lord ? G.TRIB_BOSSES[I.art].image : (G.enemyImage(I.foeArt) || {}).src || ""; }
  function pctTxt(v) { return Math.round(v * 100) + "%"; }
  function logPct(v) { return "+" + fmt(Math.round((Math.pow(10, v) - 1) * 100)) + "%"; }
  function buildNh() {
    document.querySelectorAll(".nh-tab").forEach(function (t) { t.addEventListener("click", function () { nhPane = t.dataset.pane; render(true); }); });
    document.querySelector(".nh-tabs").addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      var panes = ["ascent", "domains", "raids"], i = panes.indexOf(nhPane);
      nhPane = panes[(i + (e.key === "ArrowRight" ? 1 : 2)) % 3];
      render(true);
      document.querySelector(".nh-tab[data-pane='" + nhPane + "']").focus();
    });
    $("nh-h-prev").addEventListener("click", function () { nhViewH = Math.max(1, curNhH() - 1); render(true); });
    $("nh-h-next").addEventListener("click", function () { nhViewH = Math.min(maxNhH(), curNhH() + 1); render(true); });
    $("nh-tower").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-floor]");
      if (!b || b.disabled) return;
      var n = state.nh;
      G.selectNhFloor(state, +b.dataset.floor);
      if (n.fight && !n.fight.done) G.retreatAscent(state);
      G.startAscent(state);
      render(true);
    });
    $("nh-start").addEventListener("click", function () {
      var f = state.nh.fight;
      if (f && !f.done) G.retreatAscent(state); else G.startAscent(state);
      render(true);
    });
    $("nh-auto").querySelector("input").addEventListener("change", function (e) { state.nh.auto = e.target.checked; render(true); });
    $("dom-grid").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-act]");
      if (!b) return;
      var id = b.dataset.dom, act = b.dataset.act;
      if (act === "buy") G.buyDomainNode(state, id);
      else if (act === "max") G.buyDomainMax(state, id);
      else if (act === "path") G.setDomainPath(state, id, false);
      else if (act === "path2") G.setDomainPath(state, state.nh.path2 === id ? null : id, true);
      else if (act === "respec") {
        var cost = G.domainRespecCost(state, id);
        showModal({ title: "Unravel the " + G.findDomain(id).name + "?", html: "<p>Every node of this Domain closes and its Heavenly Merit returns, minus a <strong class='vermilion'>" +
          Math.round(G.NH_RESPEC_FEE * 100) + "% fee (" + fmt(cost) + " Merit)</strong>.</p>", okLabel: "Respec", cancel: true, onOk: function () { G.respecDomain(state, id); domSig = ""; render(true); } });
        return;
      }
      domSig = ""; render(true);
    });
    buildRaids();
    ["nh-portrait", "raid-portrait"].forEach(function (id) {
      var img = $(id + "-img");
      img.addEventListener("error", function () { $(id).classList.add("no-art"); });
      img.addEventListener("load", function () { $(id).classList.remove("no-art"); });
    });
  }
  function curNhH() { return nhViewH || G.nhFloorInfo(state.nh.sel).h; }
  function maxNhH() { return G.nhFloorInfo(G.ascentFloorMax(state)).h; }
  function showNhSub() { tribSub = "nh"; if (G.nhUnlocked(state)) G.markNhSeen(state); render(true); }

  var nhSumSig = "", towerSig = "", domSig = "";
  function renderNh(force) {
    var n = state.nh, un = G.nhUnlocked(state);
    $("nh-locked").classList.toggle("hidden", un);
    $("nh-open").classList.toggle("hidden", !un);
    if (!un) {
      var cl = Math.max(0, state.combat.maxStage - 1);
      $("nh-lock-prog").textContent = fmt(Math.min(cl, G.NH_UNLOCK_CLEARED)) + " / 10,000";
      $("nh-lock-bar").style.width = (Math.min(1, cl / G.NH_UNLOCK_CLEARED) * 100).toFixed(1) + "%";
      return;
    }
    if (force) { nhSumSig = towerSig = domSig = ""; r2Sig = {}; }
    var C = G.getComprehension(state), hc = G.heavensCleared(state);
    var ss = [n.dp.toFixed(1), Math.round(C), Math.floor(n.merit), n.best, n.stats.raidClears, G.raidMandate(state)].join("|");
    if (ss !== nhSumSig) {
      nhSumSig = ss;
      $("nh-summary").innerHTML =
        "<div class='ach-stat nh-dp'><span class='res-label'>Dao Power 道力</span><strong>" + fmt(n.dp) + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Comprehension 悟</span><strong>" + fmt(Math.round(C)) + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Heavenly Merit 功</span><strong class='gold'>" + fmt(Math.floor(n.merit)) + "</strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Heavens conquered</span><strong>" + hc + " <span class='small muted'>· floor " + (n.best + 1) + " next</span></strong></div>" +
        "<div class='ach-stat'><span class='res-label'>Raids won · Mandate 命</span><strong>" + fmt(n.stats.raidClears) + " <span class='small muted'>· M " + fmt(G.raidMandate(state)) + "</span></strong></div>";
    }
    document.querySelectorAll(".nh-tab").forEach(function (b) {
      var on = b.dataset.pane === nhPane;
      b.classList.toggle("active", on); b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1;
    });
    $("raid-lock").classList.toggle("hidden", G.raidsUnlocked(state));
    ["ascent", "domains", "raids"].forEach(function (p) { $("nh-pane-" + p).classList.toggle("hidden", p !== nhPane); });
    if (nhPane === "ascent") renderAscent();
    else if (nhPane === "domains") renderDomains();
    else renderRaids();
  }
  function renderAscent() {
    var n = state.nh, f = n.fight, live = !!(f && !f.done), h = curNhH(), maxF = G.ascentFloorMax(state);
    var I0 = G.nhFloorInfo((h - 1) * 10 + 1);
    $("nh-h-num").textContent = G.heavenNumeral(h);
    $("nh-h-name").textContent = I0.heaven;
    $("nh-h-prev").disabled = h <= 1; $("nh-h-next").disabled = h >= maxNhH();
    var ts = [h, n.best, n.sel, live ? f.F : 0].join("|");
    if (ts !== towerSig) {
      towerSig = ts;
      $("nh-h-text").textContent = I0.theme.text;
      var rows = [];
      for (var fl = 10; fl >= 1; fl--) {
        var F = (h - 1) * 10 + fl, I = G.nhFloorInfo(F), cleared = F <= n.best, open = F <= maxF;
        rows.push("<li><button type='button' data-floor='" + F + "' class='nh-floor" + (I.lord ? " lord" : "") + (cleared ? " cleared" : "") + (F === n.sel ? " sel" : "") + (live && f.F === F ? " live" : "") +
          "'" + (open ? "" : " disabled") + " aria-label='" + esc(I.name + (cleared ? ", cleared" : open ? ", open" : ", sealed")) + "'><span class='nf-seal'>" + (cleared ? "✓" : I.lord ? I.theme.glyph : fl) +
          "</span><span class='nf-name'>" + esc(I.lord ? I.name : "Floor " + fl) + "</span><span class='nf-meta small'>" + (I.lord ? "Heaven Lord" : "") + "</span></button></li>");
      }
      $("nh-tower").innerHTML = rows.join("");
    }
    var cur = G.nhFloorInfo(live ? f.F : n.sel), S = G.getNhStats(state, cur.h);
    var src = nhArt(cur), img = $("nh-portrait-img");
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    $("nh-portrait").className = "portrait nh-portrait nh-t-" + cur.theme.id + (cur.lord ? " lord" : "") + ($("nh-portrait").classList.contains("no-art") ? " no-art" : "");
    $("nh-pf-glyph").textContent = cur.theme.glyph; $("nh-pf-name").textContent = cur.name; $("nh-seal-stamp").textContent = cur.theme.glyph;
    $("nh-foe-name").textContent = cur.name;
    $("nh-foe-tag").textContent = "Heaven " + G.heavenNumeral(cur.h) + " · " + (cur.lord ? "Lord" : "Floor " + cur.f);
    var mt = mechTag(cur.mech, cur.theme.text) + (cur.lord ? "<span class='mech-tag' title='Enrages after 40s'><span class='glyph'>怒</span>Enrage 40s</span>" : "");
    if ($("nh-mechs")._h !== mt) { $("nh-mechs")._h = mt; $("nh-mechs").innerHTML = mt; }
    var eHp = live ? f.eHp / f.eMax : 1, sh = live && f.shieldMax ? f.shield / f.eMax : 0;
    $("nh-foe-bar").style.width = (Math.max(0, eHp) * 100).toFixed(1) + "%";
    $("nh-shield-wrap").classList.toggle("hidden", !(live && f.shieldMax > 0));
    $("nh-shield-bar").style.width = (sh * 100).toFixed(1) + "%";
    var t = live ? f.t : 0;
    $("nh-timer-bar").style.width = ((1 - t / G.NH_FIGHT_LIMIT) * 100).toFixed(1) + "%";
    $("nh-timer-text").textContent = Math.ceil(G.NH_FIGHT_LIMIT - t) + "s";
    var php = live ? f.pHp / f.pMax : 1;
    $("nh-player-bar").style.width = (Math.max(0, php) * 100).toFixed(1) + "%";
    $("nh-hp-text").textContent = Math.round(Math.max(0, php) * 100) + "%";
    $("nh-press-bar").style.width = (S.effP * 100).toFixed(1) + "%";
    $("nh-press-text").textContent = pctTxt(S.pressure) + " raw → " + pctTxt(S.effP) + " after resistance" + (S.effP0 > S.effP + 0.005 ? " & Void" : "");
    setFxHost("nh-jh", jhLineHtml("nh")); setFxHost("nh-hmandate", mandateLineHtml("nh"));
    setFxHost("nh-fx", fxLineHtml("nh", S.fx && S.fx.bypass > 0 ? " · Void bypass: Pressure " + pctTxt(S.effP0) + " → " + pctTxt(S.effP) : ""));
    // (the realm treasure mechanics act inside the fight, so the odds count their worth on top of the stats)
    var rel = S.atkLog - cur.eLog + 0.7 + (S.fx ? (S.fx.mech.atk + S.fx.mech.hp) / 2 : 0), verdict = rel >= 0.45 ? "favourable" : rel >= 0.1 ? "even" : rel >= -0.25 ? "perilous" : "hopeless";
    var st;
    if (live) st = (f.demonOn > 0 ? "Clouded by doubt… " : f.reflectOn > 0 ? "Mirror phase! " : f.spikeOn > 0 ? "Pressure spike! " : "⚔ ") + "Fighting — " + verdict;
    else if (n.last) st = n.last.won ? "Victory on floor " + n.last.F + " (" + Math.round(n.last.time) + "s): +" + fmt(n.last.merit) + " Merit" + (n.last.comp ? ", +" + n.last.comp + " Comprehension" : "") : "Defeated on floor " + n.last.F + " — " + n.last.reason;
    else st = "Choose a floor — odds look " + verdict + ".";
    if ($("nh-status").textContent !== st) $("nh-status").textContent = st;
    var chips = "<span class='chip'>might " + logPct(S.rawAtkLog) + "</span>" + (S.crit ? "<span class='chip'>crit " + pctTxt(S.crit) + "</span>" : "") +
      (live && f.burn ? "<span class='chip chip-bad'>burn ×" + f.burn + "</span>" : "") + (live && f.karma ? "<span class='chip chip-bad'>karma ×" + f.karma + "</span>" : "");
    if ($("nh-player-chips")._h !== chips) { $("nh-player-chips")._h = chips; $("nh-player-chips").innerHTML = chips; }
    $("nh-start").textContent = live ? "Withdraw" : "Challenge floor " + n.sel;
    $("nh-auto").querySelector("input").checked = n.auto;
    var lg = (live ? f.log : n.fight ? n.fight.log : []).map(function (l) { return "<li class='log-" + l.type + "'><span class='muted small'>" + l.t + "s</span> " + esc(l.msg) + "</li>"; }).join("") || "<li class='empty'>The heavens are silent.</li>";
    if ($("nh-log")._h !== lg) { $("nh-log")._h = lg; $("nh-log").innerHTML = lg; }
    var P = G.getDaoPowerParts(state), D = G.getDomainMods(state);
    var dl = "<dt>Dao Power</dt><dd>" + fmt(P.total) + " <span class='small muted'>= " + P.stage.toFixed(1) + " stages + " + (P.atk + P.hp).toFixed(1) + " excess stats" + (P.relic ? " + " + P.relic.toFixed(1) + " relic" : "") + "</span></dd>" +
      "<dt>Comprehension</dt><dd>" + fmt(Math.round(S.comp)) + "</dd>" +
      "<dt>Resistance</dt><dd>" + pctTxt(S.res) + (S.ignore ? " · Void ignores " + pctTxt(S.ignore) : "") + "</dd>" +
      "<dt>Heavens might</dt><dd>" + logPct(S.rawAtkLog) + " <span class='small muted'>(HP " + logPct(S.rawHpLog) + ")</span></dd>" +
      "<dt>Merit / clear</dt><dd class='gold'>" + fmt(G.meritForClear(state, cur.F, cur.F > n.best)) + "</dd>" +
      "<dt>Domain</dt><dd>" + (D.path ? esc(G.findDomain(D.path).name) + (D.path2 ? " + " + esc(G.findDomain(D.path2).name) + " (½)" : "") : "none — see Dao Domains") + "</dd>";
    if ($("nh-dao")._h !== dl) { $("nh-dao")._h = dl; $("nh-dao").innerHTML = dl; }
  }
  function domEffText(eff) {
    return Object.keys(eff).map(function (k) {
      var v = eff[k];
      return { might: "might " + logPct(v), vital: "HP " + logPct(v), comp: "+" + v + " Comprehension", merit: "+" + pctTxt(v) + " Merit", crit: "+" + pctTxt(v) + " crit", critDmg: "+" + pctTxt(v) + " crit dmg",
        execute: "execute < " + pctTxt(v) + " HP", chain: "chain every " + (1 / v).toFixed(0) + "th strike (+" + pctTxt(v) + ")", chainPct: "+" + pctTxt(v) + " chain dmg", chainBreak: "chains shatter shields & stun",
        pierce: pctTxt(v) + " shield pierce", press: "ignore " + pctTxt(v) + " pressure", voidCap: "immune to spikes, bolts halved", regen: pctTxt(v) + " HP/s regen", undying: "refuse death once (40%)",
        ret: pctTxt(v) + " of blows returned", reversal: "no reflection / clouding, half healing" }[k] || k;
    }).join(" · ");
  }
  function renderDomains() {
    var n = state.nh, dual = G.dualUnlocked(state);
    var dmax = G.hasPerk(state, "tribBuyMax");
    var sig = [Math.floor(n.merit), n.path, n.path2, dual, JSON.stringify(n.nodes), dmax].join("|");
    if (sig === domSig) return;
    domSig = sig;
    $("dom-intro").innerHTML = "Spend <strong class='gold'>Heavenly Merit</strong> (" + fmt(Math.floor(n.merit)) + ") on Domain nodes — in order along each path, the capstone last. Only your <strong>active</strong> path works; " +
      (dual ? "you may also walk a <strong>second path at " + Math.round(G.NH_DUAL_SHARE * 100) + "% strength</strong> (capstones only at full strength)." : "a second path (at half strength) opens after conquering <strong>Heaven IX</strong>.") +
      " Domains change the Tribulation too: Sword crits &amp; executes, Thunder chains, Void pierces shields, Life regenerates &amp; refuses death, Karma returns blows and halves reflection.";
    $("dom-grid").innerHTML = G.DOMAINS.map(function (d) {
      var c = G.domainNodes(state, d.id), act = n.path === d.id, sec = n.path2 === d.id, blk = G.domainNodeBlock(state, d.id);
      var nodes = d.nodes.concat([d.cap]).map(function (nd, i) {
        var own = i < c, next = i === c;
        return "<li class='dom-node" + (own ? " own" : "") + (next ? " next" : "") + (i === 9 ? " cap" : "") + "'><span class='dn-seal'>" + (own ? "✓" : i === 9 ? d.glyph : i + 1) + "</span><span class='dn-body'><span class='dn-name'>" + esc(nd.name) +
          "</span><span class='dn-eff small'>" + esc(domEffText(nd.eff)) + "</span></span><span class='dn-cost small'>" + (own ? "" : fmt(G.domainNodeCost(i))) + "</span></li>";
      }).join("");
      return "<article class='dom-card dom-" + d.id + (act ? " active" : "") + (sec ? " second" : "") + "'>" +
        "<header class='dom-head'><span class='dom-glyph'>" + d.glyph + "</span><div><div class='dom-name'>" + esc(d.name) + "</div><div class='small muted'>" + esc(d.mech) + " · " + c + "/10</div></div>" +
        (act ? "<span class='chip dom-chip'>active</span>" : sec ? "<span class='chip dom-chip'>second ½</span>" : "") + "</header>" +
        "<p class='small dom-text'>" + esc(d.text) + "</p><ol class='dom-nodes'>" + nodes + "</ol>" +
        "<div class='dom-actions'>" +
        (c < 10 ? "<button type='button' class='btn btn-gold btn-sm' data-act='buy' data-dom='" + d.id + "'" + (blk ? " disabled title='" + esc(blk) + "'" : "") + ">Buy " + (c === 9 ? "capstone" : "node " + (c + 1)) + " · " + fmt(G.domainNodeCost(c)) + "</button>" : "<span class='small gold'>Mastered</span>") +
        (dmax && c < 9 ? "<button type='button' class='bulk-btn dom-max' data-act='max' data-dom='" + d.id + "'" + (blk ? " disabled" : "") + " title='Buy this Domain's next nodes in order while Merit lasts'>Max</button>" : "") +
        (act ? "" : "<button type='button' class='btn btn-ghost btn-sm' data-act='path' data-dom='" + d.id + "'>Make active</button>") +
        (dual && !act ? "<button type='button' class='btn btn-ghost btn-sm' data-act='path2' data-dom='" + d.id + "'>" + (sec ? "Drop second" : "Second path") + "</button>" : "") +
        (c > 0 ? "<button type='button' class='btn btn-ghost btn-sm' data-act='respec' data-dom='" + d.id + "'>Respec</button>" : "") +
        "</div></article>";
    }).join("");
  }
  /* ------------------------------------------------------------ Court Raids v2 (v9.4)
     Structure is (re)built from HTML strings only when its signature changes (r2Set); the live bars, cast bar and
     hotbar cooldowns are patched in place every frame so clicks and focus survive the 10 Hz render. */
  var r2Sig = {}, r2BuildOpen = false, r2Filter = { role: "", el: "" }, r2PredCache = { key: "", v: null }, r2Busy = false;
  function r2Set(id, html) { var el = $(id); if (!el || r2Sig[id] === html || fieldBusy(el)) return false; r2Sig[id] = html; el.innerHTML = html; return true; }
  function r2ElTag(el) { if (!el) return "<span class='r2-el r2-el-none'>無</span>"; if (el === "cycle" || el === "all") return "<span class='r2-el r2-el-cycle' title='" + (el === "all" ? "all five elements" : "the element that reacts with the aura") + "'>輪</span>"; var E = G.RAID_EL[el]; return "<span class='r2-el r2-el-" + el + "' title='" + E.n + "'>" + E.g + "</span>"; }
  function r2Live() { var f = state.nh.raid; return f && !f.done ? f : null; }
  function r2CurBuild() { var f = r2Live(); return f ? f.B : G.raidBuild(state); }
  function r2SkillIds(B) { return B.load.concat(B.ult ? [B.ult] : []); }
  function r2Key(i, id) { return G.RAID_SK[id] && G.RAID_SK[id].ult ? "U" : String(i + 1); }
  function r2CondLabel(c) { var d = G.RAID_COND_BY_K[c.k]; if (!d) return c.k; return d.n + (c.v !== undefined ? " " + (d.v === "skill" ? (G.RAID_SK[c.v] ? G.RAID_SK[c.v].n : c.v) : c.v) : ""); }
  function r2Predict(id, L) {
    var r = G.raid2(state), key = [id, L, r.loadout.join(), r.ult, r.party.join(), r.preset, JSON.stringify(G.raidRules(state)), r.edicts.join(), Math.round(state.nh.dp * 10), JSON.stringify(G.relicSlotsOf(state.nh))].join("|");
    if (r2PredCache.key !== key) r2PredCache = { key: key, v: G.raidPredict(state, id, L) };
    return r2PredCache.v;
  }
  function r2CastInfo(f) {
    var c = f.cast; if (!c) return null;
    var side = c.side === "L" ? "left" : c.side === "R" ? "right" : "", mine = c.side && c.side === f.side;
    if (c.c === "nuke") return c.unstop ? { cls: "tg-unstop", warn: "⚠ " + c.name + " — UNSTOPPABLE: guard or shield!" } : { cls: "tg-nuke", warn: "⚠ " + c.name + " — interrupt or guard!" };
    if (c.c === "heal") return { cls: "tg-heal", warn: "✚ " + c.name + " — break the channel!" };
    if (c.c === "cleave") return { cls: "tg-cleave", warn: (c.side === "L" ? "◀ " : "") + c.name + " sweeps the " + side + (c.side === "R" ? " ▶" : "") + (mine ? " — STEP ASIDE!" : " — you are clear"), mine: mine };
    if (c.c === "summon") return { cls: "tg-summon", warn: "☗ " + c.name + " — adds incoming" };
    return { cls: "", warn: c.name };
  }
  function r2Buffs(f) {
    if (FX) { // v9.5 polish: status icons (same set as the Combat Book hotbars)
      var L = [], p = function (k, t, n) { if (t > 0.05 || n > 0) L.push({ k: k, t: t > 0.05 ? Math.round(t * 10) / 10 : 0, n: n || 0 }); };
      p("guard", f.guardT); if (f.bell > 0) L.push({ k: "bell", t: Math.round((f.bellT || 0) * 10) / 10, n: 0 }); if (f.evade > 0) L.push({ k: "evade", t: 0, n: f.evade | 0 });
      p("void", f.voidT); p("refuse", f.refuseT); p("drum", f.drumT); if (f.revive > 0) L.push({ k: "revive", t: 0, n: 0 }); if (f.chain) L.push({ k: "chain", t: 0, n: 0 }); if (f.free) L.push({ k: "free", t: 0, n: 0 });
      if (f.curses > 0) L.push({ k: "curse", t: 0, n: f.curses | 0 }); p("burn", f.burnT); p("silence", f.silenceT);
      return stIcons(L);
    }
    var b = [];
    if (f.guardT > 0) b.push("guard " + f.guardT.toFixed(1) + "s"); if (f.bell > 0) b.push("bell " + fmt(Math.round(f.bell))); if (f.evade > 0) b.push("evade ×" + f.evade);
    if (f.voidT > 0) b.push("void"); if (f.refuseT > 0) b.push("lotus"); if (f.revive > 0) b.push("revive"); if (f.chain) b.push("chain: free Burst"); if (f.free) b.push("next skill free");
    if (f.curses > 0) b.push("<span class='r2-bad'>curse ×" + f.curses + "</span>"); if (f.burnT > 0) b.push("<span class='r2-bad'>burning</span>"); if (f.silenceT > 0) b.push("<span class='r2-bad'>silenced</span>");
    return b.join(" · ");
  }
  function renderRaids() {
    var n = state.nh, un = G.raidsUnlocked(state);
    $("raid-locked").classList.toggle("hidden", un);
    $("raid-open").classList.toggle("hidden", !un);
    if (!un) return;
    G.raidCheckSources(state);
    var r = G.raid2(state), f = r2Live(), shown = f || (n.raid && n.raid.kind === "raid" ? n.raid : null), id = f ? f.raidId : r.sel, R = G.findRaid(id), L = f ? f.lv : G.raidLevel(state, id), I = G.raidInfo(state, id, L);
    var M = G.raidMandate(state), mf = G.raidMandateFx(state), wk = r.week && r.week.w === G.raidWeekIdx(Date.now()) ? r.week : { got: {}, paid: false };
    r2Set("r2-strip", "<div class='r2-st'><span class='r2-big'>命 " + fmt(M) + "</span><span class='small'>Heavenly Mandate<br><span class='muted'>qi/stones +" + Math.round(mf.qi * 100) + "%, essence +" + Math.round(mf.essence * 100) + "%, Merit +" + Math.round(mf.merit * 100) + "%, ATK·HP " + logPct(mf.log) + ", DP +" + fmt(mf.dp) + " — in every mode</span></span></div>" +
      "<div class='r2-st'><span class='r2-big'>卷 " + G.raidRuleSlots(state) + "</span><span class='small'>Battle Scroll rules<br><span class='muted'>" + G.raidCondSlots(state) + " condition" + (G.raidCondSlots(state) > 1 ? "s" : "") + " per rule · " + G.raidLoadoutSlots(state) + " skill slots" + (G.raidUltOpen(state) ? " + ultimate" : "") + "</span></span></div>" +
      "<div class='r2-st'><span class='r2-big'>箱 " + Object.keys(wk.got).length + "/" + G.RAID_WEEKLY.bosses + "</span><span class='small'>Weekly Court chest<br><span class='muted'>" + (wk.paid ? "opened this week" : "beat " + G.RAID_WEEKLY.bosses + " different bosses (a bonus, never a gate)") + "</span></span></div>" +
      "<div class='r2-st'><span class='r2-big'>璽 " + fmt(state.alch.pouch.courtSeal | 0) + "</span><span class='small'>Court Seals<br><span class='muted'>level skills, reforge relics, the Seal Exchange</span></span></div>");
    r2Set("r2-roster", G.RAIDS.map(function (x) {
      var b = G.raidBest(state, x.id), on = x.id === id;
      return "<button type='button' class='r2-rb" + (on ? " on" : "") + "' data-r2boss='" + x.id + "'" + (f && !on ? " disabled" : "") + " aria-pressed='" + on + "'><span class='r2-rg'>" + x.glyph + "</span><span class='r2-rn'>" + esc(x.short) + "</span>" +
        r2ElTag(x.elem) + "<span class='small muted'>" + (b ? "best L" + b + " · " + G.RAID_BANDS[G.raidBand(b)].name : "not yet beaten") + "</span></button>";
    }).join(""));
    var src = G.TRIB_BOSSES[R.art].image, img = $("raid-portrait-img");
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    $("raid-pf-glyph").textContent = R.glyph; $("raid-pf-name").textContent = R.name; $("raid-stamp").textContent = R.glyph;
    $("raid-name").textContent = R.name;
    var tag = "Level " + L + " · " + I.bandName + " · " + R.paths[f ? f.path : I.path].n;
    if ($("raid-tag").textContent !== tag) $("raid-tag").textContent = tag;
    var tx = R.text + " Pathway: " + R.paths[f ? f.path : I.path].t + ".";
    if ($("raid-text").textContent !== tx) $("raid-text").textContent = tx;
    var nPh = f ? f.nPh : I.phases;
    r2Set("r2-phases", R.phases.slice(0, nPh).map(function (p, i) {
      var st = f ? (f.phase === i ? " on" : f.phase > i ? " done" : "") : "";
      var kinds = {}; p.ev.forEach(function (e) { kinds[e.k === "cast" ? (e.c === "nuke" && e.unstop && (Array.isArray(e.unstop) ? e.unstop.indexOf(true) >= 0 : e.unstop) ? "unstop" : e.c) : e.k] = true; });
      return "<div class='r2-ph" + st + "' title='" + esc(Object.keys(kinds).map(function (k) { return G.RAID_MECH_TEXT[k] || k; }).join(" · ")) + "'><b>" + (i + 1) + "</b> " + esc(p.n) + "<span class='r2-mk'>" + Object.keys(kinds).map(function (k) { return "<i class='r2-m r2-m-" + k + "'></i>"; }).join("") + "</span></div>";
    }).join(""));
    // live bars
    var hp = f ? Math.max(0, f.eHp) / f.eMax : shown && shown.won ? 0 : 1;
    $("raid-bar").style.width = (hp * 100).toFixed(1) + "%";
    $("raid-shield-bar").style.width = (f && f.shield > 0 ? Math.min(1, f.shield / f.eMax) * 100 : 0).toFixed(1) + "%";
    $("r2-hp-text").textContent = Math.round(hp * 100) + "%" + (f && f.shield > 0 ? " +" + Math.round(f.shield / f.eMax * 100) + "% shield" : "");
    var stag = f && f.stagT > 0;
    $("r2-poise-bar").style.width = (f ? (stag ? 100 : Math.min(1, f.poise / f.poiseNeed) * 100) : 0).toFixed(1) + "%";
    $("r2-poise-bar").parentNode.classList.toggle("stag", !!stag);
    $("r2-poise-text").textContent = stag ? "STAGGERED " + f.stagT.toFixed(1) + "s" : f ? Math.round(f.poise / f.poiseNeed * 100) + "%" : "—";
    var ci = f && f.cast ? r2CastInfo(f) : null, cr = $("r2-castrow");
    cr.className = "r2-barrow r2-castrow" + (ci ? " " + ci.cls : "") + (ci && ci.mine ? " mine" : "");
    $("r2-cast-bar").style.width = (ci ? Math.min(1, f.cast.t / f.cast.dur) * 100 : 0).toFixed(1) + "%";
    $("r2-cast-name").textContent = ci ? f.cast.name + (f.cast.side ? (f.cast.side === "L" ? " ◀ left" : " right ▶") : "") + (f.cast.unstop ? " · unstoppable" : "") : f ? "—" : "the script is fixed: learn it";
    $("r2-cast-text").textContent = ci ? Math.max(0, f.cast.dur - f.cast.t).toFixed(1) + "s" : "";
    var wn = $("r2-warn"); wn.classList.toggle("hidden", !ci); if (ci) { wn.textContent = ci.warn; wn.className = "r2-warn " + ci.cls + (ci.mine ? " mine" : ""); }
    var t = f ? f.t : shown ? shown.t : 0;
    $("raid-timer-bar").style.width = ((1 - Math.min(1, t / G.RAID.LIMIT)) * 100).toFixed(1) + "%";
    $("raid-timer-bar").parentNode.classList.toggle("enrage", t >= (f ? f.enrageAt : G.RAID.ENRAGE));
    $("raid-timer-text").textContent = Math.max(0, Math.ceil(G.RAID.LIMIT - t)) + "s" + (t >= (f ? f.enrageAt : G.RAID.ENRAGE) ? " · enrage" : "");
    var chips = [];
    if (f) {
      var au = f.auraT > 0 ? f.aura : R.elem; chips.push("<span class='chip r2-chip'>aura " + r2ElTag(au) + (f.auraT > 0 ? " " + f.auraT.toFixed(0) + "s" : "") + "</span>");
      Object.keys(f.marks).forEach(function (k) { if (f.marks[k] > 0) chips.push("<span class='chip r2-chip r2-mark'>" + k + " mark ×" + f.marks[k] + "</span>"); });
      f.adds.forEach(function (a) { var A = G.RAID_ADDS[a.kind]; chips.push("<span class='chip r2-chip r2-add' title='" + esc(A.text) + "'>" + A.g + " " + esc(A.n) + " " + Math.round(a.hp / a.max * 100) + "%</span>"); });
      if (f.mirrorT > 0) chips.push("<span class='chip r2-chip r2-bad'>mirror " + f.mirrorT.toFixed(1) + "s</span>");
      if (f.alignT > 0) chips.push("<span class='chip r2-chip r2-bad'>stars aligned ×2</span>");
      ["frostT:frost", "gazeT:gaze", "splinterT:splinter", "meltT:melt", "mireT:mire", "steamT:steam", "wildT:wildfire", "drumT:war drum", "rootT:rooted", "moltenT:molten"].forEach(function (p) { var q = p.split(":"); if (f[q[0]] > 0) chips.push("<span class='chip r2-chip r2-good'>" + q[1] + "</span>"); });
      f.edicts.forEach(function (e) { var E = G.RAID_EDICT_BY_ID[e]; chips.push("<span class='chip r2-chip r2-edict' title='" + esc(E.t) + "'>" + E.g + " " + esc(E.n) + "</span>"); });
    } else chips.push("<span class='chip r2-chip'>element " + r2ElTag(R.elem) + " · counter with " + r2ElTag(G.RAID_COUNTER[R.elem]) + "</span>");
    r2Set("r2-chips", chips.join(""));
    // party frames + HQ
    var B = r2CurBuild(), pf = [];
    var php = f ? Math.max(0, f.pHp) / f.pMax : 1;
    pf.push("<div class='r2-pf r2-you" + (f && f.cast && f.cast.c === "cleave" && f.cast.side === f.side ? " danger" : "") + "'><div class='r2-pfh'><b>You</b><span class='r2-pside'>" + (f ? (f.side === "L" ? "◀ left" : "right ▶") : "") + "</span></div>" +
      "<div class='bar'><div class='bar-fill jade-fill' style='width:" + (php * 100).toFixed(1) + "%'></div></div><div class='small r2-buffs'>" + (f ? r2Buffs(f) || "—" : Math.round(php * 100) + "% HP") + "</div></div>");
    (f ? f.allies : B.party.map(function (p) { return { n: p.n, g: p.g, realm: p.realm, role: p.role, hp: 1, max: 1, sigN: p.sig.name, sigT: 0 }; })).forEach(function (a) {
      pf.push("<div class='r2-pf" + (a.down ? " down" : "") + "'><div class='r2-pfh'><b><span class='r2-ai'>" + allyIcon(a.g) + "</span> " + esc(a.n) + "</b><span class='small muted'>" + esc(a.realm) + "</span></div><div class='bar'><div class='bar-fill jade-fill' style='width:" + (Math.max(0, a.hp / a.max) * 100).toFixed(1) + "%'></div></div>" +
        "<div class='small r2-buffs'>" + esc(a.role) + " · " + esc(a.sigN) + (f ? (a.down ? " · down" : a.sigT > 0 ? " in " + Math.ceil(a.sigT) + "s" : " · ready") : "") + "</div></div>");
    });
    if (!B.party.length && !f) pf.push("<div class='r2-pf r2-empty small'>No allies in the party yet (" + G.raidPartySlots(state) + " slots) — they fight and cast their signatures beside you. <button type='button' class='btn btn-ghost btn-sm' data-goto='r2build'>Loadout &amp; build →</button></div>");
    r2Set("r2-party", pf.join(""));
    var hq = f ? f.hq : G.RAID.HQ_START;
    $("r2-hq-bar").style.width = (hq / G.RAID.HQ_MAX * 100).toFixed(1) + "%";
    $("r2-hq-text").textContent = Math.floor(hq) + " / " + G.RAID.HQ_MAX + (f ? " · +" + fmt(Math.round(f.B.hqRegen * 10) / 10) + "/s" : "");
    // hotbar: structure keyed by the loadout, cooldowns patched per frame
    var ids = r2SkillIds(B), hk = ids.join() + "|" + (f ? "live" : "idle");
    if (r2Sig["raid-skills"] !== hk) {
      r2Sig["raid-skills"] = hk;
      $("raid-skills").innerHTML = ids.map(function (sid, i) {
        var s = G.RAID_SK[sid], k = B.sk[sid];
        return "<button type='button' class='r2-sk r2-role-" + s.role + (s.ult ? " r2-ult" : "") + "' data-skill='" + sid + "' title='" + esc(s.n + " — " + s.t + " · " + k.cost + " HQ · " + (Math.round(k.cd * 10) / 10) + "s cooldown") + "'>" +
          "<span class='r2-kk'>" + r2Key(i, sid) + "</span><span class='r2-sg'>" + skIcon(sid) + "</span><span class='r2-sn" + r2NameCls(s.n) + "'>" + esc(s.n) + "</span><span class='r2-sc small'><b>" + k.cost + "</b><i>HQ</i></span>" + r2ElTag(s.el) + "<span class='r2-cdt'></span></button>";
      }).join("") + "<button type='button' class='r2-sk r2-step' data-skill='step' title='Side-step (0.5 s): leave the side a cleave is aimed at'><span class='r2-kk'>S</span><span class='r2-sg'>" + (FX ? FX.icon({ id: "step", g: "步", el: "none", role: "step" }) : "步") + "</span><span class='r2-sn'>Side-step</span><span class='r2-sc small'>" + (f ? (f.side === "L" ? "→ right" : "← left") : "free") + "</span><span class='r2-cdt'></span></button>";
    }
    Array.prototype.forEach.call($("raid-skills").querySelectorAll("button[data-skill]"), function (b) {
      var sid = b.dataset.skill;
      if (sid === "step") { b.disabled = !f; var sc = b.querySelector(".r2-sc"); if (f && sc) sc.textContent = f.side === "L" ? "→ right" : "← left"; return; }
      var k = B.sk[sid], cd = f ? f.cds[sid] || 0 : 0, can = f && G.raidCanCast(f, sid), frac = k && cd > 0 ? cd / k.cd : 0;
      b.disabled = !f || cd > 0 || (f && f.hq < G.raidCostNow(f, sid)) || (f && f.silenceT > 0);
      b.classList.toggle("ready", !!can); b.classList.toggle("queued", !!(f && f.queue.indexOf(sid) >= 0));
      b.classList.toggle("noqi", !!(f && !(cd > 0) && f.hq < G.raidCostNow(f, sid))); b.classList.toggle("oncd", cd > 0.05);
      b.style.setProperty("--cd", (frac * 360).toFixed(0) + "deg");
      var ct = b.querySelector(".r2-cdt"); ct.textContent = cd > 0 ? Math.ceil(cd) + "s" : "";
    });
    // controls
    r2Set("r2-level", "<span class='small muted'>Level</span><button type='button' class='btn btn-ghost btn-sm' data-r2lv='-10'" + (f ? " disabled" : "") + ">−10</button><button type='button' class='btn btn-ghost btn-sm' data-r2lv='-1'" + (f ? " disabled" : "") + ">−1</button>" +
      "<input type='number' class='r2-lvin' id='r2-lvin' min='1' max='1000000' value='" + L + "'" + (f ? " disabled" : "") + " aria-label='Raid level' /><button type='button' class='btn btn-ghost btn-sm' data-r2lv='1'" + (f ? " disabled" : "") + ">+1</button><button type='button' class='btn btn-ghost btn-sm' data-r2lv='10'" + (f ? " disabled" : "") + ">+10</button>" +
      "<button type='button' class='btn btn-ghost btn-sm' data-r2lv='front'" + (f ? " disabled" : "") + " title='best + 1'>frontier " + (G.raidBest(state, id) + 1) + "</button>");
    var sb = $("raid-start"), stTxt = f ? "Withdraw" : "Enter the Court — L" + L;
    if (sb.textContent !== stTxt) sb.textContent = stTxt;
    sb.classList.toggle("btn-gold", !f); sb.classList.toggle("btn-ghost", !!f);
    $("r2-build-btn").disabled = !!f;
    var ai = $("r2-auto").querySelector("input"); if (ai.checked !== (f ? f.auto : r.auto)) ai.checked = f ? f.auto : r.auto;
    var st;
    if (f) st = "Phase " + (f.phase + 1) + "/" + f.nPh + " · " + Math.round((1 - Math.max(0, f.eHp) / f.eMax) * 100) + "% taken · downtime " + (f.beats ? Math.round((1 - f.skillBeats / f.beats) * 100) : 0) + "% · keys 1–" + B.load.length + (B.ult ? ", U" : "") + ", S";
    else st = "No attempt limits — every boss and level is open. " + (G.raidBest(state, id) ? "Best time " + (r.bestT[id] || 0) + "s." : "");
    if ($("raid-status").textContent !== st) $("raid-status").textContent = st;
    var ls = r.last, res = "";
    if (!f && ls) {
      var mats = Object.keys(ls.mats).filter(function (k) { return ls.mats[k] > 0; }).map(function (k) { var m = G.findMat(k); return (m ? m.name : k) + " ×" + ls.mats[k]; });
      res = "<div class='r2-res " + (ls.won ? "won" : "lost") + "'><b>" + (ls.won ? "Victory" : "Driven back") + "</b> — " + esc(G.findRaid(ls.id).short) + " L" + ls.lv + " (" + esc(ls.path) + ") in " + Math.round(ls.time) + "s" + (ls.won ? "" : " at " + Math.round(ls.progress * 100) + "%") +
        " · downtime " + Math.round(ls.downtime * 100) + "%, skills " + Math.round(ls.skillShare * 100) + "% of damage<br><span class='small'>+" + fmt(ls.merit) + " Merit" + (ls.seals ? ", " + ls.seals + " Court Seals" : "") + (mats.length ? ", " + esc(mats.join(", ")) : "") +
        (ls.first ? " · <b class='gold'>first clear ×3</b>" : "") + (ls.relic ? " · relic: " + esc(G.relicName(ls.relic)) : "") + (ls.skills.length ? " · scroll: " + esc(ls.skills.map(function (k) { return G.RAID_SK[k].n; }).join(", ")) : "") + (ls.chest ? " · <b>weekly chest opened</b>" : "") + "</span></div>";
    }
    r2Set("r2-result", res);
    var lg = (shown ? shown.log : []).map(function (l) { return "<li class='log-" + l.type + "'><span class='muted small'>" + l.t + "s</span> " + esc(l.msg) + "</li>"; }).join("") || "<li class='empty'>Six bosses, every level open, no attempt limits. Each boss runs a fixed script — learn it, answer each telegraph, and let your Battle Scroll handle the rest.</li>";
    r2Set("raid-log", lg);
    renderR2Scroll(f); renderR2Edicts(f); renderR2Rewards(id, L, f); renderRelics(); renderR2Treasury();
    if (r2BuildOpen) renderR2Build();
  }
  function renderR2Scroll(f) {
    var r = G.raid2(state), cap = G.raidRuleSlots(state), cc = G.raidCondSlots(state), rules = G.raidRules(state), own = Object.keys(r.skills), used = f ? f.rulesUsed : {};
    $("r2-scroll-cap").textContent = Math.min(rules.length, cap) + "/" + cap + " rules · " + cc + " cond.";
    var opts = function (sel) { return "<option value='step'" + (sel === "step" ? " selected" : "") + ">步 Side-step</option>" + G.RAID_SKILLS.filter(function (s) { return own.indexOf(s.id) >= 0; }).map(function (s) { return "<option value='" + s.id + "'" + (s.id === sel ? " selected" : "") + ">" + s.g + " " + esc(s.n) + (r.loadout.indexOf(s.id) < 0 && r.ult !== s.id ? " (not slotted)" : "") + "</option>"; }).join(""); };
    var condSel = function (i, j, c) {
      var d = G.RAID_COND_BY_K[c.k], h = "<select data-r2cond='" + i + ":" + j + "' aria-label='condition'>" + G.RAID_CONDS.map(function (x) { return "<option value='" + x.k + "'" + (x.k === c.k ? " selected" : "") + ">" + esc(x.n.replace(/ ?[≤≥=]? ?(%|s)?$/, "")) + "</option>"; }).join("") + "</select>";
      if (Array.isArray(d.v)) h += "<select data-r2cv='" + i + ":" + j + "' aria-label='value'>" + d.v.map(function (v) { return "<option" + (v === c.v ? " selected" : "") + ">" + v + "</option>"; }).join("") + "</select>";
      else if (d.v === "skill") h += "<select data-r2cv='" + i + ":" + j + "' aria-label='skill'>" + own.map(function (k) { return "<option value='" + k + "'" + (k === c.v ? " selected" : "") + ">" + esc(G.RAID_SK[k].n) + "</option>"; }).join("") + "</select>";
      else if (typeof d.v === "number") h += "<span class='r2-op'>" + (/≤/.test(d.n) ? "≤" : /=/.test(d.n) ? "=" : "≥") + "</span><input type='number' data-r2cv='" + i + ":" + j + "' value='" + c.v + "' step='any' aria-label='value' />";
      return "<span class='r2-cond'>" + h + (j > 0 || (rules[i].c || []).length > 1 ? "<button type='button' class='r2-x' data-r2delc='" + i + ":" + j + "' aria-label='remove condition'>×</button>" : "") + "</span>";
    };
    var h = "<div class='r2-presets'>" + r.presets.slice(0, G.raidPresetSlots(state)).map(function (p, i) { return "<button type='button' class='btn btn-ghost btn-sm" + (i === r.preset ? " on" : "") + "' data-r2preset='" + i + "'" + (f ? " disabled" : "") + ">" + esc(p.n) + "</button>"; }).join("") + "</div>";
    h += "<ol class='r2-rules'>" + rules.map(function (ru, i) {
      var off = i >= cap, cs = ru.c || [];
      return "<li class='r2-rule" + (off ? " off" : "") + (used[i] ? " fired" : "") + "'><span class='r2-ri'>" + (i + 1) + "</span><select data-r2skill='" + i + "' aria-label='skill'>" + opts(ru.s) + "</select><span class='r2-when'>when</span>" +
        (cs.length ? cs.map(function (c, j) { return condSel(i, j, c); }).join("<span class='r2-and'>and</span>") : "<span class='muted small'>always</span>") +
        (cs.length < cc ? "<button type='button' class='r2-plus' data-r2addc='" + i + "' title='add a condition'>+ if</button>" : "") +
        "<span class='r2-rbtns'><button type='button' class='r2-x' data-r2up='" + i + "' aria-label='move up'" + (i === 0 ? " disabled" : "") + ">↑</button><button type='button' class='r2-x' data-r2del='" + i + "' aria-label='remove rule'>×</button></span>" +
        (off ? "<span class='small muted r2-offt'>inactive — needs rule slot " + (i + 1) + "</span>" : "") + "</li>";
    }).join("") + "</ol>";
    h += "<div class='r2-sbtns'><button type='button' class='btn btn-ghost btn-sm' data-r2rule='add'>+ Rule</button><button type='button' class='btn btn-ghost btn-sm' data-r2rule='suggest'>Suggest</button><button type='button' class='btn btn-ghost btn-sm' data-r2rule='clear'>Clear</button>" +
      "<span class='small muted'>First rule whose skill is ready and whose conditions all hold fires; otherwise a basic strike (+6 HQ).</span></div>";
    var ae = document.activeElement, editing = ae && $("r2-scroll").contains(ae) && (ae.tagName === "SELECT" || ae.tagName === "INPUT");
    if (r2Sig["r2-scroll"] === null || !editing) r2Set("r2-scroll", h);
  }
  function renderR2Edicts(f) {
    var r = G.raid2(state), cap = G.raidEdictSlots(state);
    $("r2-edict-cap").textContent = r.edicts.length + "/" + cap + " · rewards ×" + (1 + 0.25 * r.edicts.length).toFixed(2);
    r2Set("r2-edicts", G.RAID_EDICTS.map(function (e) {
      var on = r.edicts.indexOf(e.id) >= 0, dis = !!f || (!on && r.edicts.length >= cap);
      return "<label class='r2-ed" + (on ? " on" : "") + "' title='" + esc(e.t) + "'><input type='checkbox' data-r2edict='" + e.id + "'" + (on ? " checked" : "") + (dis ? " disabled" : "") + " /><span class='glyph'>" + e.g + "</span><span>" + esc(e.n) + "<br><span class='small muted'>" + esc(e.t) + "</span></span></label>";
    }).join("") + drawer("r2-edict-rules", "Edict rules", "<p class='hint small'>Each edict: +25% rewards and +" + G.RAID_MANDATE.heat + " Mandate per +100% heat at your frontier. From level 100 the Court forces one more edict every 10 levels.</p>"));
  }
  function renderR2Rewards(id, L, f) {
    var P = G.raidRewardPreview(state, id, L), m = G.findMat(P.mat), pr = null, key;
    var h = "<ul class='r2-rw'><li><b class='gold'>+" + fmt(P.merit) + "</b> Heavenly Merit</li><li><b>" + P.seals + "</b> Court Seals</li><li>" + (m ? esc(m.glyph + " " + m.name) : "") + " ×" + P.matN + " · key shard ×" + P.shards + "</li><li>" + Math.round(P.scrollP * 100) + "% Edict Scroll chance ×" + P.rolls + " · a Celestial Relic</li>" +
      (P.mandate > 0 ? "<li class='gold'>First clear ×3 · Mandate +" + P.mandate + "</li>" : "<li class='muted'>Repeat clear (first clear of a new level pays ×3)</li>") + "</ul>";
    if (!f) {
      pr = r2Predict(id, L);
      var s = pr.sim;
      h += "<div class='r2-pred " + (s.won ? "won" : "lost") + "'><b>Forecast:</b> " + (s.won ? "victory in ~" + Math.round(s.time) + "s" : "you fall at ~" + Math.round(s.progress * 100) + "%") + " · downtime " + Math.round(s.downtime * 100) + "% · skills " + Math.round(s.skillShare * 100) + "% of damage" + (s.allyShare > 0 ? " · allies " + Math.round(s.allyShare * 100) + "%" : "") + "</div>";
    }
    r2Set("r2-rewards", h);
  }
  function relicCard(rl, slot) {
    var eq = G.relicEquipped(state, rl.id), sl = G.relicSlotsOf(state.nh);
    return "<div class='relic g" + rl.grade + (eq ? " eq" : "") + "'><div class='relic-name'>" + esc(G.relicName(rl)) + " <span class='small muted'>L" + (rl.v === 2 ? rl.lvl : 1) + "</span></div><div class='relic-aff small'>" +
      rl.affixes.map(function (a, i) { return "<span class='r2-aff'>" + esc(G.affixText(a)) + "<button type='button' class='r2-x' data-relic='" + rl.id + "' data-act='reforge' data-aff='" + i + "' title='Reforge this affix (" + G.relicReforgeCost(rl) + " Court Seals)'>↻</button></span>"; }).join("") + "</div>" +
      "<div class='relic-act'>" + (slot !== undefined ? "<button type='button' class='btn btn-ghost btn-sm' data-relic='" + rl.id + "' data-act='unequip'>Take off</button>" :
        G.RELIC_SLOTS.map(function (S, i) { return "<button type='button' class='btn btn-ghost btn-sm' data-relic='" + rl.id + "' data-act='equip' data-slot='" + i + "'>" + S.g + " " + S.n + (sl[i] ? "" : " (free)") + "</button>"; }).join("") +
        "<button type='button' class='btn btn-ghost btn-sm' data-relic='" + rl.id + "' data-act='salvage'>Salvage " + fmt(G.relicSalvageValue(state, rl)) + " + " + G.relicSalvageSeals(rl) + "璽</button>") + "</div></div>";
  }
  function renderRelics() {
    var n = state.nh, sl = G.relicSlotsOf(n);
    $("relic-count").textContent = n.relics.length + "/" + G.NH_RELIC_MAX + " in the pouch";
    r2Set("relic-eq", G.RELIC_SLOTS.map(function (S, i) {
      var rl = sl[i] && G.findRelic(state, sl[i]);
      return "<div class='r2-rslot'><div class='r2-rsh'><span class='glyph'>" + S.g + "</span> " + S.n + "</div>" + (rl ? relicCard(rl, i) : "<div class='empty small'>Empty — win a Court Raid.</div>") + "</div>";
    }).join(""));
    r2Set("relic-list", n.relics.filter(function (x) { return !G.relicEquipped(state, x.id); }).map(function (x) { return relicCard(x); }).join("") || "<p class='hint small'>Spare relics land here. Affixes scale with the raid level they dropped at; cross-mode affixes (qi, stones, essence, ATK &amp; HP) work everywhere.</p>");
  }
  var R2_MAT_USE = { heavenPeach: "+30 physique XP (or 2 Dao Marks)", thunderJade: "+3 Dao Marks", heavenIron: "10 → +1 Forge level", courtJade: "inlay: Domain nodes −1%", keyShard: "5 → 1 realm key" };
  function renderR2Treasury() {
    var p = state.alch.pouch, r = G.raid2(state);
    $("r2-seals").textContent = fmt(p.courtSeal | 0) + " Court Seals · " + (r.jade | 0) + " jade inlaid";
    r2Set("r2-treasury", "<div class='r2-mats'>" + Object.keys(R2_MAT_USE).map(function (k) {
      var m = G.findMat(k), have = p[k] | 0, need = k === "heavenIron" ? 10 : k === "keyShard" ? 5 : 1;
      return "<div class='r2-mat'><span class='glyph'>" + m.glyph + "</span><span><b>" + esc(m.name) + "</b> ×" + fmt(have) + "<br><span class='small muted'>" + R2_MAT_USE[k] + "</span></span><button type='button' class='btn btn-ghost btn-sm' data-r2use='" + k + "'" + (have < need ? " disabled" : "") + ">Use</button></div>";
    }).join("") + "</div><h4>Seal Exchange</h4><div class='r2-mats'>" + G.RAID_EXCHANGE.map(function (x) {
      var c = x.cost(state);
      return "<div class='r2-mat'><span class='glyph'>" + x.g + "</span><span><b>" + esc(x.n) + "</b><br><span class='small muted'>" + esc(x.t) + "</span></span><button type='button' class='btn btn-ghost btn-sm' data-r2ex='" + x.id + "'" + ((p.courtSeal | 0) < c ? " disabled" : "") + ">" + fmt(c) + " 璽</button></div>";
    }).join("") + "</div>");
  }
  // ---- build screen (loadout, ultimate, party, resonances, prediction)
  function r2OpenBuild() { r2BuildOpen = true; r2Sig["r2-build-card"] = null; $("r2-build-modal").classList.remove("hidden"); renderR2Build(); }
  function r2CloseBuild() { r2BuildOpen = false; $("r2-build-modal").classList.add("hidden"); render(true); }
  function renderR2Build() {
    var r = G.raid2(state), B = G.raidBuild(state), cap = G.raidLoadoutSlots(state), id = r.sel, L = G.raidLevel(state, id), pr = r2Predict(id, L), s = pr.sim;
    var slots = [];
    for (var i = 0; i < cap; i++) { var sid = r.loadout[i]; slots.push(sid ? "<button type='button' class='r2-slot full r2-role-" + G.RAID_SK[sid].role + "' data-r2unslot='" + sid + "'><span class='r2-kk'>" + (i + 1) + "</span><span class='r2-sg'>" + G.RAID_SK[sid].g + "</span><span class='small'>" + esc(G.RAID_SK[sid].n) + "</span></button>" : "<div class='r2-slot'><span class='r2-kk'>" + (i + 1) + "</span><span class='small muted'>empty</span></div>"); }
    for (i = cap; i < 8; i++) slots.push("<div class='r2-slot locked'><span class='small muted'>" + ["", "", "", "", "first win", "Tactician I", "Tribunal band", "Tactician II"][i] + "</span></div>");
    var ult = r.ult ? "<button type='button' class='r2-slot full r2-ult' data-r2unslot='" + r.ult + "'><span class='r2-kk'>U</span><span class='r2-sg'>" + G.RAID_SK[r.ult].g + "</span><span class='small'>" + esc(G.RAID_SK[r.ult].n) + "</span></button>" :
      "<div class='r2-slot" + (G.raidUltOpen(state) ? "" : " locked") + "'><span class='r2-kk'>U</span><span class='small muted'>" + (G.raidUltOpen(state) ? "ultimate: pick one below" : "ultimate — first Tribunal clear (L10+)") + "</span></div>";
    var pool = G.RAID_SKILLS.filter(function (x) { return !x.bookOnly && (!r2Filter.role || x.role === r2Filter.role) && (!r2Filter.el || x.el === r2Filter.el); }).map(function (x) {
      var st = r.skills[x.id], inL = r.loadout.indexOf(x.id) >= 0 || r.ult === x.id, k = B.sk[x.id];
      return "<div class='r2-card" + (st ? "" : " unknown") + (inL ? " inl" : "") + (x.ult ? " r2-ult" : "") + " r2-role-" + x.role + "'><div class='r2-ch'><span class='r2-sg'>" + skIcon(x.id, 34) + "</span><b>" + esc(x.n) + "</b>" + r2ElTag(x.el) + "</div>" +
        "<div class='small muted'>" + x.role + (x.ult ? " · ultimate" : "") + " · " + x.cost + " HQ · " + x.cd + "s</div><div class='small'>" + esc(x.t) + "</div>" +
        (st ? "<div class='small r2-lvl'>Lv " + st.lv + " · " + G.RAID_RARITY[st.rar].n + " ×" + G.raidSkillMult(st).toFixed(2) + (st.m ? " · mastery " + st.m : "") + "</div><div class='r2-cbtn'>" +
          "<button type='button' class='btn btn-ghost btn-sm' data-r2slot='" + x.id + "'" + (inL || (x.ult ? !G.raidUltOpen(state) : r.loadout.length >= cap) ? " disabled" : "") + ">" + (inL ? "slotted" : "Slot") + "</button>" +
          "<button type='button' class='btn btn-ghost btn-sm' data-r2lvup='" + x.id + "'" + (state.cb.insight < G.raidSkillCost(state, x.id) ? " disabled" : "") + ">Lv up · 悟 " + fmt(G.raidSkillCost(state, x.id)) + "</button></div>" :
          "<div class='small muted'>Not learned — Edict Scrolls (raid drops, band firsts, weekly chest), sect techniques, manuals" + (x.ult ? ", band firsts / Legendary allies at bond 10" : "") + ".</div>") + "</div>";
    }).join("");
    var j = state.jh, allies = j && j.unlocked ? Object.keys(j.allies).filter(function (a) { return !j.allies[a].left; }) : [];
    var party = allies.length ? allies.map(function (a) {
      var d = G.JH_ALLY_BY_ID[a], A = j.allies[a], on = r.party.indexOf(a) >= 0;
      return "<label class='r2-ally" + (on ? " on" : "") + "'><input type='checkbox' data-r2party='" + a + "'" + (on ? " checked" : "") + (!on && r.party.length >= G.raidPartySlots(state) ? " disabled" : "") + " /><span class='glyph'>" + d.glyph + "</span><span><b>" + esc(d.name) + "</b> " + r2ElTag(d.elem) +
        "<br><span class='small muted'>" + esc(G.jhRealmName(A.realm, A.prog)) + " · " + d.role + " · " + esc(d.sig.name) + (A.task ? " · away" : "") + "</span></span></label>";
    }).join("") : "<p class='hint small'>Recruit allies in the Jianghu 江湖 — they fight beside you here with their signature skills.</p>";
    var res = pr.res.length ? pr.res.map(function (x) { return "<li><b>" + esc(x.n) + "</b> — " + esc(x.t) + "</li>"; }).join("") : "<li class='muted'>No resonance yet: 2 / 3 / 4 skills of one element (the ultimate counts) or 3 of one role (2 interrupts).</li>";
    var fil = "<div class='r2-filter'><button type='button' class='btn btn-ghost btn-sm" + (!r2Filter.role && !r2Filter.el ? " on" : "") + "' data-r2f=''>All</button>" + ["burst", "break", "interrupt", "defense", "heal", "debuff", "buff", "utility"].map(function (x) { return "<button type='button' class='btn btn-ghost btn-sm" + (r2Filter.role === x ? " on" : "") + "' data-r2f='role:" + x + "'>" + x + "</button>"; }).join("") +
      G.RAID_ELEMS.map(function (e) { return "<button type='button' class='btn btn-ghost btn-sm" + (r2Filter.el === e ? " on" : "") + "' data-r2f='el:" + e + "'>" + G.RAID_EL[e].g + "</button>"; }).join("") + "</div>";
    r2Set("r2-build-card", "<div class='r2-bh'><h2 id='r2-build-title'><span class='glyph'>陣</span> Loadout &amp; build</h2><button type='button' class='btn btn-ghost btn-sm' data-r2close='1'>Close</button></div>" +
      "<div class='r2-bgrid'><div class='r2-bleft'>" + fil + "<div class='r2-pool'>" + pool + "</div></div><div class='r2-bright'>" +
      "<h3>Skill slots <span class='small muted'>" + r.loadout.length + "/" + cap + "</span></h3><div class='r2-slots'>" + slots.join("") + ult + "</div>" +
      "<h3>Resonances</h3><ul class='r2-reslist small'>" + res + "</ul>" +
      "<div class='r2-pred " + (s.won ? "won" : "lost") + "'><b>Expected vs " + esc(G.findRaid(id).short) + " L" + L + ":</b> " + (s.won ? "victory in ~" + Math.round(s.time) + "s" : "falls at ~" + Math.round(s.progress * 100) + "%") +
      "<br><span class='r2-dt'>Downtime <b>" + Math.round(s.downtime * 100) + "%</b></span> · skills " + Math.round(s.skillShare * 100) + "% of damage · CDR ÷" + pr.B.cdr.toFixed(2) + " · HQ " + (Math.round(pr.B.hqRegen * 10) / 10) + "/s" + (s.allyShare > 0 ? " · allies " + Math.round(s.allyShare * 100) + "%" : "") + "</div>" +
      "<h3>Party <span class='small muted'>" + r.party.length + "/" + G.raidPartySlots(state) + "</span></h3><div class='r2-allies'>" + party + "</div>" +
      drawer("r2-downtime", "About downtime", "<p class='hint small'>Downtime is the share of beats spent on basic strikes. Cut it with more slots, cooldown reduction (Water resonance, relic CDR), Qi refunds (reactions, finishers, Water II interrupts), reset procs (every 5th crit, the five-phase cycle) and chain procs (perfect interrupts).</p>") + "</div></div>");
  }
  function r2Rules() { return G.raidRules(state).map(function (x) { return { s: x.s, c: (x.c || []).map(function (c) { return c.v === undefined ? { k: c.k } : { k: c.k, v: c.v }; }) }; }); }
  function r2SaveRules(rules) { var r = G.raid2(state); r.presets[r.preset].rules = G.raidCleanRules(rules, 64, G.raidCondSlots(state)); var f = r2Live(); if (f) f.rules = G.raidRules(state).slice(); r2Sig["r2-scroll"] = null; render(true); }
  function buildRaids() {
    var root = $("raid-open");
    root.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("button") : null; if (!t || t.disabled) return;
      var d = t.dataset, r = G.raid2(state), f = r2Live();
      if (d.r2boss) { G.raidSelect(state, d.r2boss); r2PredCache.key = ""; render(true); return; }
      if (d.skill) { G.castRaidSkill(state, d.skill); render(true); return; }
      if (d.r2lv) { var id = r.sel, L = G.raidLevel(state, id); G.raidSetLevel(state, id, d.r2lv === "front" ? G.raidBest(state, id) + 1 : L + (+d.r2lv)); render(true); return; }
      if (d.r2preset !== undefined) { r.preset = +d.r2preset; r2Sig["r2-scroll"] = null; render(true); return; }
      if (d.r2rule) { var rs = r2Rules(); if (d.r2rule === "add") rs.push({ s: r.loadout[0] || "guard", c: [{ k: "always" }] }); else if (d.r2rule === "suggest") rs = G.raidSuggest(state); else rs = []; r2SaveRules(rs); return; }
      if (d.r2del !== undefined) { var rs2 = r2Rules(); rs2.splice(+d.r2del, 1); r2SaveRules(rs2); return; }
      if (d.r2up !== undefined) { var rs3 = r2Rules(), i = +d.r2up; if (i > 0) { var x = rs3[i]; rs3[i] = rs3[i - 1]; rs3[i - 1] = x; } r2SaveRules(rs3); return; }
      if (d.r2addc !== undefined) { var rs4 = r2Rules(); rs4[+d.r2addc].c.push({ k: "hq", v: 60 }); rs4[+d.r2addc].c = rs4[+d.r2addc].c.filter(function (c) { return c.k !== "always"; }); r2SaveRules(rs4); return; }
      if (d.r2delc) { var q = d.r2delc.split(":"), rs5 = r2Rules(); rs5[+q[0]].c.splice(+q[1], 1); r2SaveRules(rs5); return; }
      if (d.relic) {
        var rid = +d.relic;
        if (d.act === "equip") G.equipRelic(state, rid, +d.slot); else if (d.act === "unequip") G.equipRelic(state, null, G.relicSlotsOf(state.nh).indexOf(rid)); else if (d.act === "reforge") G.reforgeRelic(state, rid, +d.aff);
        else if (d.act === "salvage") G.salvageRelic(state, rid);
        render(true); return;
      }
      if (d.r2use) { G.raidUseMat(state, d.r2use); render(true); return; }
      if (d.r2ex) { G.raidExchange(state, d.r2ex); render(true); return; }
    });
    root.addEventListener("change", function (e) {
      var t = e.target, d = t.dataset, r = G.raid2(state);
      if (t.id === "r2-lvin") { G.raidSetLevel(state, r.sel, +t.value); render(true); return; }
      if (d.r2edict) { var ed = r.edicts.slice(), k = ed.indexOf(d.r2edict); if (t.checked && k < 0) ed.push(d.r2edict); else if (!t.checked && k >= 0) ed.splice(k, 1); G.raidSetEdicts(state, ed); render(true); return; }
      var rs = r2Rules();
      if (d.r2skill !== undefined) { rs[+d.r2skill].s = t.value; r2SaveRules(rs); return; }
      if (d.r2cond) { var q = d.r2cond.split(":"), c = G.RAID_COND_BY_K[t.value]; rs[+q[0]].c[+q[1]] = { k: t.value, v: Array.isArray(c.v) ? c.v[0] : c.v === "skill" ? (r.loadout[0] || "guard") : c.v === null ? undefined : c.v }; r2SaveRules(rs); return; }
      if (d.r2cv) { var q2 = d.r2cv.split(":"), cc = rs[+q2[0]].c[+q2[1]]; cc.v = t.type === "number" ? +t.value : t.value; r2SaveRules(rs); return; }
    });
    $("raid-start").addEventListener("click", function () { var f = r2Live(); if (f) G.retreatRaid(state); else G.startRaid(state, G.raid2(state).sel); render(true); });
    $("r2-build-btn").addEventListener("click", r2OpenBuild);
    $("r2-auto").querySelector("input").addEventListener("change", function (e) { var f = r2Live(); G.raid2(state).auto = e.target.checked; if (f) f.auto = e.target.checked; render(true); });
    $("r2-build-modal").addEventListener("click", function (e) {
      if (e.target.id === "r2-build-modal") { r2CloseBuild(); return; }
      var t = e.target.closest ? e.target.closest("button") : null; if (!t || t.disabled) return;
      var d = t.dataset, r = G.raid2(state);
      if (d.r2close) { r2CloseBuild(); return; }
      if (d.r2f !== undefined) { var q = d.r2f.split(":"); r2Filter = { role: q[0] === "role" ? q[1] : "", el: q[0] === "el" ? q[1] : "" }; }
      else if (d.r2slot) { if (G.RAID_SK[d.r2slot].ult) G.raidSetLoadout(state, r.loadout, d.r2slot); else G.raidSetLoadout(state, r.loadout.concat([d.r2slot])); }
      else if (d.r2unslot) { if (G.RAID_SK[d.r2unslot].ult) G.raidSetLoadout(state, r.loadout, null); else G.raidSetLoadout(state, r.loadout.filter(function (x) { return x !== d.r2unslot; })); }
      else if (d.r2lvup) G.raidLevelSkill(state, d.r2lvup);
      r2Sig["raid-skills"] = null; renderR2Build();
    });
    $("r2-build-modal").addEventListener("change", function (e) {
      var d = e.target.dataset, r = G.raid2(state);
      if (d.r2party) { var p = r.party.slice(), k = p.indexOf(d.r2party); if (e.target.checked && k < 0) p.push(d.r2party); else if (!e.target.checked && k >= 0) p.splice(k, 1); G.raidSetParty(state, p); renderR2Build(); }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && r2BuildOpen) { r2CloseBuild(); return; }
      var f = r2Live(); if (!f || currentTab !== "tribulation" || tribSub !== "nh" || nhPane !== "raids" || r2BuildOpen) return;
      var tg = e.target && e.target.tagName; if (tg === "INPUT" || tg === "SELECT" || tg === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      var ids = f.B.load, k = e.key.toLowerCase(), sid = null;
      if (/^[1-8]$/.test(k)) sid = ids[+k - 1]; else if (k === "u") sid = f.B.ult; else if (k === "s") sid = "step";
      if (!sid) return;
      e.preventDefault(); G.castRaidSkill(state, sid); render(true);
    });
  }
  function mandateLineHtml(mode) {
    if (!state.nh || !state.nh.r2 || !G.raidsUnlocked(state)) return "";
    var mf = G.raidMandateFx(state); if (!(mf.M > 0)) return "";
    var how = { main: "multiplies qi & spirit stones and adds ATK·HP in every duel", trib: "Tribulation essence and ATK·HP in every trial", nh: "Merit, Dao Power and ATK·HP in every floor & raid", sr: "realm spoils and ATK·HP in every realm fight" }[mode];
    return "<div class='fx-line r2-line small'><span class='glyph' aria-hidden='true'>命</span><span><b>Heavenly Mandate " + fmt(mf.M) + ":</b> ATK & HP " + logPct(mf.log) + ", qi & stones +" + Math.round(mf.qi * 100) + "%, essence +" + Math.round(mf.essence * 100) + "%, Merit +" + Math.round(mf.merit * 100) + "%, realm spoils +" + Math.round(mf.srLoot * 100) + "%, DP +" + fmt(mf.dp) + " <span class='muted'>— " + how + "</span></span></div>";
  }
  function toastNhUnlock() {
    makeToast("九", "Ten thousand stages behind you", "The Nine Heavens open", "Tribulation → 九天 Nine Heavens · Dao Power " + fmt(state.nh.dp), "tribulation", "toast-lightning toast-nh");
  }
  function toastNhEvents() {
    G.takeNhEvents(state).forEach(function (e) {
      if (e.kind === "heaven") makeToast(e.glyph, "Heaven " + G.heavenNumeral(e.h) + " conquered", e.name, "The " + e.lord + " bows · +" + fmt(e.merit) + " Merit", "tribulation", "toast-nh");
      else if (e.kind === "raid") makeToast(e.glyph, "Court Raid won in " + Math.round(e.time) + "s", e.name, "Relic: " + e.relic, "tribulation", "toast-nh");
      else if (e.kind === "cap") makeToast(e.glyph, "Domain mastered", e.name, e.domain + " capstone", "tribulation", "toast-nh");
    });
  }

  // ------------------------------------------------------------ v9 Path of Cultivation, power breakdown, sinks
  /* AAA Phase 1: the panel is a compact Goal Strip; the full goal / best moves / power breakdown sits behind "Power Details ▾".
     pathCollapsed = details hidden (the default). Stored per browser under a new key (the old "collapsed" key is ignored). */
  var PATH_KEY = "idleCultivation.pathDetails";
  var pathCollapsed = (function () { try { return localStorage.getItem(PATH_KEY) !== "1"; } catch (e) { return true; } })();
  var MODE_NAME = { main: "Martial Trials", cultivate: "Cultivation", alchemy: "Alchemy", trib: "Tribulation", asc: "Ascension", nh: "Nine Heavens", sr: "Secret Realms" };
  var NATIVE_NAME = { trib: "Tribulation", main: "Martial Trials", nh: "Nine Heavens" };
  function goMode(m) {
    if (m === "sr") { if (G.srUnlocked(state)) showCult("sr"); else showCult("cult"); return; }
    if (m === "alchemy") { showTab("alchemy"); return; }
    if (m === "trib" || m === "asc" || m === "nh") { if (!G.tribUnlocked(state)) { showCult("cult"); return; } tribSub = m === "trib" ? "arena" : m; showTab("tribulation"); showSub(tribSub); return; }
    showCult("cult");
  }
  function setPathCollapsed(v) {
    pathCollapsed = !!v;
    try { localStorage.setItem(PATH_KEY, pathCollapsed ? "0" : "1"); } catch (e) { /* private mode */ }
    pathSig = ""; renderPath(true);
  }
  function lg(v) { return "10^" + (Math.round(v * 10) / 10).toFixed(1); }
  /* AAA Phase 1: collapsible "Rules ▾" drawers inside re-rendered HTML. The open state is kept per key, so a re-render
     never snaps an open drawer shut. */
  var drawerOpen = {};
  function drawer(key, summary, inner, cls) {
    return "<details class='rules-drawer" + (cls ? " " + cls : "") + "' data-dk='" + key + "'" + (drawerOpen[key] ? " open" : "") + "><summary><span class='rd-i' aria-hidden='true'>i</span>" + summary + "</summary><div class='rd-body'>" + inner + "</div></details>";
  }
  document.addEventListener("toggle", function (e) { var d = e.target; if (d && d.dataset && d.dataset.dk) drawerOpen[d.dataset.dk] = d.open; }, true);
  /* v9.2 "Realm gear effects" line shown in every mode's stat display: the equipped realm treasures' ATK / HP worth and
     mechanics, and how this mode applies them (so you can see they count). "" without realm treasures. */
  var FX_HOW = { main: "counted in every duel, boss, Best / Most efficient and offline", trib: "mechanics run inside each trial", nh: "mechanics run inside every floor & raid fight",
    sr: "mechanics run inside each realm fight", path: "counted in every mode" };
  function fxMul(x) { return x >= 100 ? fmt(x) : (Math.round(x * 100) / 100).toString(); }
  function fxLineHtml(mode, extra) {
    var X = G.srFxSummary(state.equipped);
    if (!X.on) return "";
    return "<div class='fx-line small'><span class='glyph' aria-hidden='true'>寶</span><span><b>Realm gear effects:</b> ATK ×" + fxMul(X.atk) + ", HP ×" + fxMul(X.hp) +
      (X.text ? " (" + esc(X.text) + ")" : "") + (extra || "") + " <span class='muted'>— " + FX_HOW[mode] + "</span></span></div>";
  }
  function setFxHost(id, html) { var el = $(id); if (!el || el._h === html) return; el._h = html; el.innerHTML = html; el.classList.toggle("hidden", !html); }
  function logPct(v) { var p = (Math.pow(10, v) - 1) * 100; return p >= 1000 ? "×" + fmt(Math.pow(10, v)) : "+" + (p >= 10 ? p.toFixed(0) : p.toFixed(1)) + "%"; }
  var pathStripSig = "";
  function renderPathStrip(P, g, pw) {
    var R = G.REALMS[state.realm] || { name: "" }, b = P.blocker || (P.blockers || [])[0], adv = (P.advice || [])[0];
    var h = "<span class='ps-now'><span class='ps-k'>Realm</span><b>" + esc(R.name) + "</b></span><span class='ps-arrow' aria-hidden='true'>→</span>" +
      "<span class='ps-next'><span class='ps-k'>" + (g.done ? "Peak" : "Next") + "</span><b>" + esc(g.done ? "The peak of the Dao" : g.name) + "</b></span>";
    if (!g.done) h += "<span class='ps-prog'><span class='bar'><span class='bar-fill gold-fill' style='width:" + (g.ratio * 100).toFixed(1) + "%'></span></span><span class='ps-pct'>" + Math.round(g.ratio * 100) + "% · " + g.met + "/" + g.total + "</span></span>";
    if (g.ready) h += "<button type='button' class='btn btn-gold btn-sm path-go' data-go='cultivate'>Break through now</button>";
    else if (b) h += "<span class='ps-need'><span class='glyph' aria-hidden='true'>" + esc(b.glyph || "·") + "</span><span><span class='ps-k'>Needs</span>" + esc(b.label) + " <span class='muted'>" + fmt(b.have) + " / " + fmt(b.need) + "</span></span>" +
      "<button type='button' class='btn btn-ghost btn-sm path-go' data-go='" + b.mode + "'>" + esc(MODE_NAME[b.mode] || "Go") + " →</button></span>";
    if (adv) h += "<span class='ps-adv' title='" + esc(adv.text) + "'><span class='ps-k'>Best move</span><span class='ps-adv-t'>" + esc(adv.text) + "</span>" +
      "<button type='button' class='btn btn-ghost btn-sm path-go' data-go='" + adv.mode + "'>" + esc(MODE_NAME[adv.mode] || "Go") + " →</button></span>";
    h += "<span class='ps-power' title='Total power (log10 of ATK·HP)'><span class='ps-k'>Power</span><b>" + lg(pw.cp) + "</b></span>";
    if (h === pathStripSig) return;
    pathStripSig = h; srHtml("path-strip", h);
  }
  var pathSig = "";
  function renderPath(force) {
    var P = G.getCultivationPath(state), pw = P.power, g = P.goal;
    // header chip (always)
    var chipGoal = g.done ? "Peak reached" : "→ " + g.name + " " + Math.round(g.ratio * 100) + "%";
    var gx = G.srFxSummary(state.equipped);
    $("res-path").title = gx.on ? "Total power " + lg(pw.cp) + " includes realm gear effects: ATK ×" + fxMul(gx.atk) + ", HP ×" + fxMul(gx.hp) + " (" + gx.text + ") — click to open the Path of Cultivation" : "Path of Cultivation — your next goal, what blocks it and your total power (click to open)";
    var chipSub = "Power " + lg(pw.cp) + (P.blocker ? " · needs " + P.blocker.label : g.ready ? " · ready!" : "");
    srText("path-chip-goal", chipGoal); srText("path-chip-sub", chipSub);
    $("res-path").classList.toggle("ready", !!g.ready);
    var panel = $("path-panel");
    panel.classList.toggle("collapsed", pathCollapsed);
    $("path-toggle").setAttribute("aria-expanded", pathCollapsed ? "false" : "true");
    srText("path-toggle", pathCollapsed ? "Power Details ▾" : "Hide Details ▴");
    renderPathStrip(P, g, pw);
    srText("path-mini", (g.done ? "The peak of the Dao" : "Next: " + g.name + " (" + g.met + "/" + g.total + ")") + " · total power " + lg(pw.cp) + (gx.on ? " (realm gear ×" + fxMul(gx.atk * gx.hp) + ")" : "") + (P.advice[0] ? " · " + P.advice[0].text : ""));
    var sig = JSON.stringify([g, P.blockers, P.advice, Math.round(pw.cp * 10), Math.round(pw.found * 10), cultSub]);
    if (!force && sig === pathSig) return;
    pathSig = sig;
    // goal + blockers
    var h = "<div class='path-k small'>Next realm</div><div class='path-goal-name'>" + esc(g.done ? "The peak of the Dao" : g.name) + "</div>";
    if (!g.done) {
      h += "<div class='bar'><div class='bar-fill gold-fill' style='width:" + (g.ratio * 100).toFixed(1) + "%'></div></div><div class='small muted'>" + g.met + " / " + g.total + " requirements met</div>";
      if (g.ready) h += "<button type='button' class='btn btn-gold btn-sm path-go' data-go='cultivate'>Break through now</button>";
      else (P.blockers || []).forEach(function (b, i) {
        h += "<div class='path-block" + (i === 0 ? " main" : "") + "'><span class='glyph'>" + esc(b.glyph || "·") + "</span><span class='pb-text'><b>" + esc(b.label) + "</b> " + fmt(b.have) + " / " + fmt(b.need) +
          "<span class='small muted'>" + esc(b.hint) + "</span></span><button type='button' class='btn btn-ghost btn-sm path-go' data-go='" + b.mode + "'>" + esc(MODE_NAME[b.mode] || "Go") + " →</button></div>";
      });
    }
    srHtml("path-goal", h);
    // best moves now
    var a = "<div class='path-k small'>Best moves now</div>";
    if (!P.advice.length) a += "<div class='small muted'>Nothing urgent — keep cultivating; every mode feeds your total power.</div>";
    P.advice.forEach(function (x) { a += "<div class='path-adv'><span>" + esc(x.text) + "</span><button type='button' class='btn btn-ghost btn-sm path-go' data-go='" + x.mode + "'>" + esc(MODE_NAME[x.mode] || "Go") + " →</button></div>"; });
    srHtml("path-advice", a);
    // power breakdown
    var prof = G.getPowerProfile(state), rows = "";
    prof.rawParts.forEach(function (p) { if (p.atk || p.hp) rows += "<tr class='raw'><td>" + esc(p.label) + "</td><td>" + (p.id === "gear" ? lg(p.atk) : logPct(p.atk)) + "</td><td>" + (p.id === "gear" ? lg(p.hp) : logPct(p.hp)) + "</td><td class='muted'>raw · suppressed in Secret Realms</td></tr>"; });
    prof.parts.slice().sort(function (x, y) { return (y.atk + y.hp) - (x.atk + x.hp); }).forEach(function (p) {
      var where = p.only ? "Martial Trials only" : p.native ? "everywhere (home: " + NATIVE_NAME[p.native] + ")" : "everywhere";
      rows += "<tr class='found'><td>" + esc(p.label) + "</td><td>" + logPct(p.atk) + "</td><td>" + logPct(p.hp) + "</td><td class='muted'>foundation · " + where + "</td></tr>";
    });
    var T = G.tribUnlocked(state) ? G.getTribStats(state) : null, nh = G.nhUnlocked(state) ? G.getNhStats(state) : null;
    var modes = "<div class='path-modes small'>" +
      "<span><b>Martial Trials</b> ATK " + G.formatLog(prof.atk) + " · HP " + G.formatLog(prof.hp) + "</span>" +
      (T ? "<span><b>Tribulation</b> main power ×10^" + T.rawLog.toFixed(2) + " + foundation ×10^" + T.foreign.atk.toFixed(2) + "</span>" : "") +
      (nh ? "<span><b>Nine Heavens</b> Dao Power " + fmt(nh.dp) + " + 3% of foundation, realm gear in full (×10^" + nh.foreign.atk.toFixed(2) + ")</span>" : "") +
      (G.srUnlocked(state) ? "<span><b>Secret Realms</b> raw " + lg(prof.raw.atk + prof.raw.hp) + " is suppressed by the realm gap; foundation " + lg(prof.found.atk + prof.found.hp) + " passes in full</span>" : "") + "</div>";
    srHtml("path-power", "<div class='path-k small'>Power breakdown <span class='muted'>(log10: total ATK·HP " + lg(prof.cp) + " = raw " + lg(prof.raw.atk + prof.raw.hp) + " + foundation " + lg(prof.found.atk + prof.found.hp) + ")</span></div>" +
      "<table class='path-table small'><thead><tr><th>Source</th><th>ATK</th><th>HP</th><th>Counts in</th></tr></thead><tbody>" + rows + "</tbody></table>" + modes + fxLineHtml("path"));
  }
  /* Qi Condensation card (realm 6+) and the Celestial Forge card (after stage 4,001). */
  var sinkSig = "";
  function renderSinks() {
    var qu = G.qiCondUnlocked(state), fu = G.forgeUnlocked(state);
    $("qicond-box").classList.toggle("hidden", !qu);
    $("forge-box").classList.toggle("hidden", !fu);
    if (qu) {
      var pv = G.qiCondPreview(state, state.qi), gain = pv.after - pv.before;
      srText("qicond-now", "Dao Core: " + logPct(pv.before) + " ATK & HP everywhere" + (state.power.qiLog > 0 ? " (" + lg(state.power.qiLog) + " qi condensed)" : ""));
      srText("qicond-next", state.qi > 0 ? "Condensing " + fmt(state.qi) + " qi → " + logPct(pv.after) + (gain > 0 ? " (+" + ((Math.pow(10, gain) - 1) * 100).toFixed(2) + "%)" : " (needs 1e14+ in total)") : "No qi to condense");
      $("qicond-btn").disabled = !(state.qi > 0);
    }
    if (fu) {
      var lv = G.forgeLevel(state), mx = G.forgeMax(state), c = G.forgeCost(state);
      srText("forge-now", "Lv " + lv + " / " + mx + " · " + logPct(lv * G.FORGE_LOG) + " ATK, DEF & HP everywhere");
      srText("forge-next", lv >= mx ? "Next level opens at best stage " + fmt(4001 + (lv + 1) * G.FORGE_STAGES) : "Next: " + fmt(c) + " stones (+1.16%)");
      $("forge-btn").disabled = !(lv < mx && state.stones >= c);
      $("forge-max").disabled = $("forge-btn").disabled;
    }
  }
  /* Secret Realm suppression readout for a realm card. */
  function srSuppHtml(I) {
    var S = I.supp;
    if (!S) return "";
    var gapTxt = S.gap > 0 ? S.gap + " realm" + (S.gap > 1 ? "s" : "") + " above" : S.gap === 0 ? "same realm" : (-S.gap) + " below";
    var title = "Tier " + I.tier + " ceiling: peak " + G.REALMS[S.ceilRealm].name + " (" + lg(S.ceil) + "). You are " + gapTxt + " it, so " + Math.round(S.pass * 100) +
      "% of the raw power above the ceiling gets through (0 / 1 realm above: it bites; 5+: nothing is withheld). Foundation always passes in full.";
    return "<div class='sr-supp small' title='" + esc(title) + "'>" +
      "<div class='sr-supp-row'><span>Ceiling <b>" + esc(G.REALMS[S.ceilRealm].name) + "</b></span><span class='sr-gap g" + Math.max(-1, Math.min(5, S.gap)) + "'>" + (S.gap >= 0 ? "gap " + (S.gap > 0 ? "+" : "") + S.gap + " · " + Math.round(S.pass * 100) + "% through" : "ceiling " + (-S.gap) + " realm" + (S.gap < -1 ? "s" : "") + " above you") + "</span></div>" +
      "<div class='sr-supp-row muted'><span>" + (S.withheld > 0.05 ? "raw " + lg(S.raw) + " → " + lg(S.eff) + " (−" + (Math.round(S.withheld * 10) / 10).toFixed(1) + " orders)" : "raw " + lg(S.raw) + " · under the ceiling, nothing withheld") + "</span><span>+ foundation " + lg(S.found) + " · rel " + S.rel.toFixed(1) + "</span></div>" +
      (S.mechRel > 0.05 ? "<div class='sr-supp-row'><span>Realm gear mechanics</span><span>+" + S.mechRel.toFixed(1) + " rel in the fight</span></div>" : "") +
      (I.tier > 1 ? srLowHtml(I) : "") + "</div>";
  }
  function srLowHtml(I) { // how the realm's lowest tiers treat you: the realm gap at Tier 1
    var S1 = G.srSuppression(state, I.realm, 1), v = G.srVerdict(S1.rel);
    return "<div class='sr-supp-row muted'><span>Tier 1: " + esc(G.REALMS[S1.ceilRealm].name) + " ceiling, gap " + (S1.gap > 0 ? "+" : "") + S1.gap + " · " + Math.round(S1.pass * 100) + "% through</span><span>" + v.name + "</span></div>";
  }

  // ------------------------------------------------------------ secret realms
  var cultSub = "cult"; // "cult" | "sr\"
  var SR_OUT = { clear: ["破", "Realm cleared"], retreat: ["退", "Retreated"], defeat: ["敗", "Fallen"] };
  var SR_PHASE_TH = { misty: [0.6, 0.25], sword: [0.66, 0.33], blood: [0.65, 0.3], star: [0.7, 0.3], void: [0.65, 0.3] };
  function showCult(name) {
    cultSub = name === "sr" ? "sr" : "cult";
    if (cultSub === "sr" && G.srUnlocked(state)) G.markSrSeen(state);
    if (currentTab !== "cultivate") showTab("cultivate"); else render(true);
  }
  function srHtml(id, html) { var el = $(id); if (el._h !== html) { el._h = html; el.innerHTML = html; } }
  function srText(id, t) { var el = $(id); if (el.textContent !== t) el.textContent = t; }
  function mmss(sec) { sec = Math.max(0, Math.ceil(sec)); var m = Math.floor(sec / 60), s = sec % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
  function srPct(v) { return Math.round(v * 100) + "%"; }
  function bonusText(b) {
    var N = { atk: "ATK", def: "DEF", hp: "HP", qi: "qi gain" };
    return Object.keys(b).map(function (k) { return N[k] + " +" + Math.round(b[k] * 100) + "%"; }).join(", ");
  }
  function srFoeSrc(R, f) {
    if (f.kind === "boss") return R.boss.src;
    if (f.kind === "elite") return R.elite.src;
    var m = R.foes.filter(function (x) { return x.n === f.name; })[0];
    return (m || R.foes[0]).src;
  }
  function renderCultSubs() {
    var un = G.srUnlocked(state), sr = cultSub === "sr";
    ["cult", "sr"].forEach(function (k) {
      var b = $("csub-" + k), on = cultSub === k;
      b.classList.toggle("active", on); b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1;
    });
    $("csub-sr").classList.toggle("locked", !un);
    $("sr-lock").classList.toggle("hidden", un);
    if (sr && un && currentTab === "cultivate" && state.sr.unseen) G.markSrSeen(state);
    $("sr-badge").classList.toggle("hidden", !(un && state.sr.unseen));
    $("cult-badge").classList.toggle("hidden", !(un && state.sr.unseen) || (currentTab === "cultivate" && sr));
    document.querySelectorAll("#view-cultivate .cult-pane").forEach(function (p) { p.classList.toggle("hidden", sr); });
    $("sr-view").classList.toggle("hidden", !sr);
    $("view-cultivate").classList.toggle("sr-mode", sr);
  }
  var srSelLast = 0;
  function renderSr(force) {
    var s = state.sr, un = G.srUnlocked(state);
    $("sr-locked").classList.toggle("hidden", un);
    $("sr-open").classList.toggle("hidden", !un);
    if (!un) {
      srText("sr-lock-prog", G.REALMS[state.realm].name + " → " + G.REALMS[G.SR_UNLOCK_REALM].name);
      $("sr-lock-bar").style.width = (Math.min(1, state.realm / G.SR_UNLOCK_REALM) * 100).toFixed(1) + "%";
      return;
    }
    var mode = s.run ? "run" : s.claim ? "claim" : "select";
    $("sr-select").classList.toggle("hidden", mode !== "select");
    $("sr-run").classList.toggle("hidden", mode !== "run");
    $("sr-claim").classList.toggle("hidden", mode !== "claim");
    var now = Date.now();
    if (mode === "run") { renderSrSummary(); renderSrRun(); return; }
    if (!force && now - srSelLast < 400) return;
    srSelLast = now;
    renderSrSummary();
    if (mode === "claim") renderSrClaim(); else renderSrSelect();
  }
  function renderSrSummary() {
    var s = state.sr, max = G.srKeyMax(state), sec = G.srKeySec(state);
    var next = s.keys >= max ? "full" : "next in " + mmss(sec - s.keyT);
    var cnt = G.setCounts(state), setTxt = "none worn";
    Object.keys(cnt).forEach(function (id) { if (cnt[id] >= 2) setTxt = G.SR_SETS[id].name + " (" + cnt[id] + ")"; });
    var h = "<div class='ach-stat'><span class='res-label'>Realm keys 鑰</span><strong>" + s.keys + " / " + max + "</strong><span class='small muted'>" + next + " · 1 per " + mmss(sec) + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Insight Scrolls 卷</span><strong class='gold'>" + fmt(s.scrolls) + "</strong><span class='small muted'>" + G.insightTotal(state) + " 悟 levels learnt</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Qi Pills 聚</span><strong class='jade'>" + fmt(s.qiPills) + "</strong><span class='small muted'>qi gain ×" + G.srQiPillMult(state).toFixed(3) + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Enhancement Pills 洗</span><strong class='vermilion'>" + fmt(s.enhPills) + "</strong><span class='small muted'>ATK / DEF / HP ×" + G.srEnhMult(state).toFixed(3) + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Realms cleared</span><strong>" + fmt(s.stats.clears) + "</strong><span class='small muted'>" + fmt(s.stats.runs) + " delves · set: " + esc(setTxt) + "</span></div>";
    srHtml("sr-summary", h);
  }
  function renderSrSelect() {
    var s = state.sr;
    setFxHost("sr-fx", fxLineHtml("sr"));
    setFxHost("sr-jh", jhLineHtml("sr")); setFxHost("sr-hmandate", mandateLineHtml("sr"));
    srHtml("sr-realms", G.SR_REALMS.map(function (R) {
      var I = G.srRealmInfo(state, R.id), blk = G.srStartBlock(state, R.id), nx = G.srMasteryNext(I.mastery);
      var h = "<article class='sr-card sr-c-" + R.id + (I.open ? "" : " locked") + "' data-realm='" + R.id + "'>" +
        "<div class='sr-card-art " + (R.boss.own ? "sr-own" : "sr-t-" + R.id) + "'><img src='" + R.boss.src + "' alt='' width='800' height='450' /><span class='sr-card-seal' aria-hidden='true'>" + R.glyph + "</span><span class='sr-card-name'>" + esc(R.name) + "</span></div>" +
        "<div class='sr-card-boss small'>Realm Lord: " + esc(R.boss.n) + "</div>" +
        drawer("sr-rules-" + R.id, "Realm rules · " + esc(R.sig.name), "<p class='sr-card-haz small'>" + esc(R.hazard) + "</p>" +
        "<div class='sr-card-sig small'><span class='glyph'>" + R.sig.glyph + "</span><span><b>" + esc(R.sig.name) + "</b> — " + esc(R.sig.text) + "</span></div>", "sr-rd");
      if (!I.open) return h + "<div class='small vermilion'>封 Opens at " + esc(G.REALMS[R.realm].name) + "</div></article>";
      h += "<div class='sr-tier' role='group' aria-label='Tier'><button type='button' class='btn btn-ghost btn-sm' data-tier='-10' title='10 tiers down'>«</button><button type='button' class='btn btn-ghost btn-sm' data-tier='-1' title='1 tier down'>‹</button>" +
        "<span class='sr-tier-val'>Tier " + fmt(I.tier) + "</span><button type='button' class='btn btn-ghost btn-sm' data-tier='1' title='1 tier up'>›</button><button type='button' class='btn btn-ghost btn-sm' data-tier='10' title='10 tiers up'>»</button>" +
        "<button type='button' class='btn btn-ghost btn-sm' data-tier='max' title='Highest open tier'>⤒</button></div>" +
        "<div class='small muted'>recommended " + (I.recommended ? fmt(I.recommended) : "—") + " · best " + (I.best ? fmt(I.best) : "—") + " · open to " + fmt(I.tierMax) + "</div>" +
        (I.supp ? drawer("sr-supp-" + R.id, "Ceiling " + esc(G.REALMS[I.supp.ceilRealm].name) + " · " + Math.round(I.supp.pass * 100) + "% through", srSuppHtml(I), "sr-rd") : "") +
        "<div class='sr-verdict'><span class='sr-v " + I.verdict.cls + "'>" + I.verdict.name + "</span><span class='small' title='spoils = realm × tier (×" + I.tierReward.toFixed(2) + ") × challenge (×" + I.challenge.toFixed(1) + ": ×1 when trivial, up to ×20 at your recommended tier) · pill potency ×" + I.potency.toFixed(2) + "'>spoils ×" + fmtMult(I.rewardMult) + " (challenge ×" + I.challenge.toFixed(1) + ") · potency ×" + I.potency.toFixed(2) + "</span></div>" +
        "<div class='sr-mastery small'><span>Mastery " + I.mastery + "</span><div class='bar'><div class='bar-fill sr-mas-fill' style='width:" + (nx ? Math.min(100, I.masteryXp / nx * 100) : 100).toFixed(1) + "%'></div></div><span class='muted'>" + (nx ? fmt(Math.floor(I.masteryXp)) + "/" + fmt(nx) : "max") + "</span></div>" +
        "<button type='button' class='btn btn-gold sr-enter' data-enter='" + R.id + "'" + (blk ? " disabled title='" + esc(blk) + "'" : "") + ">" + (blk && blk !== "No realm keys" ? esc(blk) : "Enter · 1 key 鑰") + "</button></article>";
      return h;
    }).join(""));
    srText("sr-scrolls", fmt(s.scrolls) + " scrolls");
    srHtml("sr-pavilion", G.QI_UPGRADES.concat(G.STONE_UPGRADES).map(function (d) {
      var L = G.insightLevel(state, d.id), c = G.insightCost(state, d.id), mx = L >= G.SR_INSIGHT_MAX, st = G.insightStep(d);
      var tip = d.name + " (" + d.desc + ") — 悟 " + L + ": +" + +(st * L * 100).toFixed(2) + "% of its per-level effect; next level +" + +(st * 100).toFixed(2) + "%";
      return "<div class='sr-pav" + (mx ? " maxed" : "") + "' title='" + esc(tip) + "'><span class='sr-pav-name small'>" + esc(d.name) + "</span><span class='sr-pav-lv'>" + (L ? "悟 " + G.romanRank(L) : "—") + "</span>" +
        "<button type='button' class='btn btn-ghost btn-sm' data-ins='" + d.id + "'" + (mx || s.scrolls < c ? " disabled" : "") + ">" + (mx ? "max" : c + " 卷") + "</button></div>";
    }).join(""));
    var cnt = G.setCounts(state);
    srHtml("sr-sets", Object.keys(G.SR_SETS).map(function (id) {
      var S = G.SR_SETS[id], n = cnt[id] || 0;
      return "<div class='sr-set sr-c-" + id + (n >= 2 ? " on2" : "") + "'><div class='sr-set-name'>" + esc(S.name) + " <span class='small muted'>" + n + "/3 worn</span></div>" +
        "<div class='small'><span class='" + (n >= 2 ? "on" : "") + "'>2 pc: " + bonusText(S.two) + "</span> · <span class='" + (n >= 3 ? "on" : "") + "'>3 pc: " + bonusText(S.three) + "; " + esc(S.fx) + "</span></div></div>";
    }).join(""));
    var L = s.last;
    $("sr-last").classList.toggle("hidden", !L);
    if (L) {
      var R = G.findSrRealm(L.realm);
      srHtml("sr-last", "<div><strong>Last delve:</strong> " + esc(R.name) + " · Tier " + fmt(L.tier) + " · " + SR_OUT[L.outcome][1] + "</div>" +
        "<div class='small'>+" + L.qiPills + " qi pills (+" + fmt(L.qi || 0) + " qi) · +" + L.enhPills + " enhancement pills · +" + L.scrolls + " scrolls</div>" +
        (L.gear && L.gear.length ? "<ul class='small'>" + L.gear.map(function (g) {
          return "<li class='r-" + G.RARITIES[g.rarityIdx].id + "'>[" + esc(g.rarity) + "] " + esc(g.name) + " — " + esc(g.result) + "</li>";
        }).join("") + "</ul>" : ""));
    }
  }
  var SR_STEP = 44, SR_PAD = 26;
  function renderSrMap(run, R) {
    var map = G.srMapOf(run), rows = map.length, live = run.fight && !run.fight.done;
    var ch = live || run.room ? [] : G.srChoices(run);
    var sig = [run.realm, run.tier, run.seed, run.row, run.col, run.path.join("."), ch.join(".")].join("|");
    var box = $("sr-map");
    if (box._sig === sig) return;
    box._sig = sig;
    var H = SR_PAD * 2 + rows * SR_STEP;
    function y(r) { return SR_PAD + (rows - 1 - r) * SR_STEP; }
    function x(n) { return (8 + n.x * 84).toFixed(2); }
    var lines = "", nodes = "";
    map[0].forEach(function (n, c) {
      var cls = run.path[0] === c ? "path" : run.row === -1 && ch.indexOf(c) >= 0 ? "next" : "";
      var l0 = "' x1='50%' y1='" + y(-1) + "' x2='" + x(n) + "%' y2='" + y(0) + "' />";
      if (cls === "path") lines += "<line class='gold" + l0;
      lines += "<line class='" + cls + l0;
    });
    for (var r = 0; r < rows - 1; r++) {
      map[r].forEach(function (n, c) {
        n.to.forEach(function (j) {
          var cls = run.path[r] === c && run.path[r + 1] === j ? "path" : r === run.row && c === run.col && ch.indexOf(j) >= 0 ? "next" : "";
          var ln = "' x1='" + x(n) + "%' y1='" + y(r) + "' x2='" + x(map[r + 1][j]) + "%' y2='" + y(r + 1) + "' />";
          if (cls === "path") lines += "<line class='gold" + ln; // AAA Phase 5: gold brush under the vermilion route
          lines += "<line class='" + cls + ln;
        });
      });
    }
    map.forEach(function (row, r) {
      row.forEach(function (n, c) {
        var T = G.SR_NODE_TYPES[n.t], on = run.path[r] === c, cur = r === run.row && c === run.col;
        var avail = r === run.row + 1 && ch.indexOf(c) >= 0;
        var cls = "sr-node n-" + n.t + (on ? " done" : r <= run.row ? " gone" : "") + (cur ? " cur" : "") + (avail ? " avail" : "");
        var title = n.t === "boss" ? "Realm Lord — " + R.boss.n : T.name + " (room " + (r + 1) + ")";
        nodes += "<button type='button' class='" + cls + "' style='left:" + x(n) + "%;top:" + y(r) + "px' data-col='" + c + "' title='" + esc(title) + "' aria-label='" + esc(title) + "'" + (avail ? "" : " disabled") + "><span>" + T.glyph + "</span></button>";
      });
    });
    nodes += "<span class='sr-entry' style='top:" + y(-1) + "px' title='Entrance'>" + (run.row < 0 ? "▲ 入" : "入") + "</span>";
    box.style.height = H + "px";
    box.innerHTML = "<svg aria-hidden='true' focusable='false'>" + lines + "</svg>" + nodes;
    if (!$("sr-legend") && box.parentNode) { // AAA Phase 5: a node key under the scroll
      var lg = document.createElement("div"); lg.id = "sr-legend"; lg.className = "sr-legend small";
      lg.innerHTML = ["combat", "elite", "shrine", "treasure", "event", "trap", "boss"].map(function (k) { var T = G.SR_NODE_TYPES[k]; return T ? "<span class='sr-lg n-" + k + "'><i>" + T.glyph + "</i>" + esc(k === "treasure" ? "Chest" : k === "boss" ? "Lord" : T.name) + "</span>" : ""; }).join("");
      box.parentNode.insertBefore(lg, box.nextSibling);
    }
  }
  function srOpt(attr, glyph, label, text, disabled, title) {
    return "<button type='button' class='sr-opt' " + attr + (disabled ? " disabled" : "") + (title ? " title='" + esc(title) + "'" : "") + "><span class='sr-opt-label'>" + (glyph ? "<span class='glyph'>" + glyph + "</span>" : "") + esc(label) + "</span><span class='sr-opt-text'>" + esc(text) + "</span></button>";
  }
  function srRoomCard(glyph, title, text, opts) {
    return "<div class='sr-room-card'><div class='sr-room-head'><span class='sr-room-seal' aria-hidden='true'>" + glyph + "</span><span class='sr-room-title'>" + esc(title) + "</span></div>" +
      (text ? "<p class='sr-room-text'>" + text + "</p>" : "") + (opts ? "<div class='sr-opts'>" + opts + "</div>" : "") + "</div>";
  }
  function renderSrRoom(run, R) {
    var room = run.room, h = "", gall = G.srHas(run, "gall") ? 0.7 : 1, cens = G.srHas(run, "censer") ? 0.6 : 1, lamp = G.srHas(run, "lamp") ? 1.5 : 1;
    if (run.last) {
      var L = run.last;
      h += "<p class='sr-last-fight " + (L.won ? "won" : "lost") + "'>" + (L.won ? "✓ Defeated " : "✗ Fell to ") + esc(L.name) + " in " + Math.round(L.t) + " s · lost " + srPct(L.lost) + " HP" + (L.drops.length ? " · found " + esc(L.drops.join(", ")) : "") + "</p>";
    }
    if (room && room.t === "trap") {
      h += srRoomCard("陷", "A trap bars the way", esc(run.log[0] ? run.log[0].msg : "") + " There is no way around it without cost.",
        srOpt("data-opt='force'", "力", "Force through", "−" + Math.round(14 * gall) + "% HP") +
        srOpt("data-opt='circle'", "繞", "Circle around", "+" + Math.round(12 * cens) + " miasma") +
        (room.opts.indexOf("ward") >= 0 ? srOpt("data-opt='ward'", "符", "Warding Talisman", "Pass unharmed (uses the talisman)") : ""));
    } else if (room && room.t === "event") {
      var ev = G.SR_EVENTS.filter(function (e) { return e.id === room.ev; })[0];
      h += srRoomCard(ev.glyph, ev.name, esc(ev.text), ev.opts.map(function (o, i) {
        var ok = G.srEventOptOk(run, ev.id, i);
        return srOpt("data-opt='" + i + "'", "", o.label, o.text, !ok, ok ? "" : "Not possible right now");
      }).join(""));
    } else if (room && room.t === "shrine") {
      var half = run.miasma >= 50 ? " (halved by miasma)" : "";
      h += srRoomCard("祠", "Meditation Shrine", "Incense still smoulders before a weathered statue. You may do one thing here before moving on.",
        srOpt("data-opt='rest'", "息", "Rest", "Heal " + Math.round(35 * lamp) + "% HP" + half) +
        srOpt("data-opt='cleanse'", "淨", "Cleanse", "Miasma −" + Math.round(35 * lamp) + ", clear venom & blood debt") +
        srOpt("data-opt='commune'", "悟", "Commune", "+2 spoils, +3 mastery"));
    } else if (room && room.t === "treasure") {
      h += srRoomCard("寶", "Sealed Treasure Cache", "A long-dead cultivator's cache. Take one boon for the rest of this delve — or strip it for spoils.",
        room.boons.map(function (id) { var b = G.SR_BOONS.filter(function (x) { return x.id === id; })[0]; return srOpt("data-opt='" + id + "'", b.glyph, b.name, b.text); }).join("") +
        srOpt("data-opt='loot'", "財", "Loot the cache", "+" + room.loot + " spoils, +1 " + G.findMat(R.mat).name));
    } else {
      var map = G.srMapOf(run), ch = G.srChoices(run), nr = map[run.row + 1];
      var intro = run.row < 0 ? "The entrance seals behind you. Twelve chambers and the Realm Lord lie ahead; choose each step on the map." :
        "HP carries from room to room — only shrines, talismans and a few encounters heal. Miasma rises with every step.";
      h += srRoomCard(R.glyph, run.row < 0 ? "The " + R.name : "Choose your path", intro, ch.map(function (c) {
        var n = nr[c], T = G.SR_NODE_TYPES[n.t];
        var txt = { combat: "A realm denizen", elite: "Harder foe: more spoils, maybe a treasure", trap: "Pay in HP or miasma", event: "Something unknown", treasure: "A boon or spoils", shrine: "Heal, cleanse or commune", boss: R.boss.n }[n.t];
        return srOpt("data-col='" + c + "'", T.glyph, n.t === "boss" ? "Face the Realm Lord" : T.name, txt);
      }).join(""));
    }
    srHtml("sr-room", h);
  }
  var srSkillSig = "";
  function renderSrFight(run, f, R) {
    var fl = G.srFightFlags(run, f, R), fig = $("sr-portrait"), src = srFoeSrc(R, f);
    fig.className = "portrait sr-portrait " + (f.kind === "boss" && R.boss.own ? "sr-own" : "sr-t-" + R.id) + (f.kind === "boss" ? " boss" : "") + (fig.classList.contains("no-art") ? " no-art" : "");
    var img = $("sr-portrait-img");
    if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; img.alt = f.name; }
    srText("sr-pf-name", f.name); srText("sr-pf-glyph", R.glyph);
    srText("sr-stamp", f.kind === "boss" ? R.boss.glyph : f.kind === "elite" ? "將" : R.glyph);
    var flag = f.ch > 0 ? ["f-channel", "血 BLOOD BLOOM " + f.ch.toFixed(1) + "s"] : fl.window ? ["f-window", "星 ALIGNMENT — strike!"] : fl.stance ? ["f-stance", "劍 SWORD STANCE — hold or guard"] : fl.phased ? ["f-phased", "虛 PHASED"] : null;
    $("sr-flag").classList.toggle("hidden", !flag);
    if (flag) { $("sr-flag").className = "sr-flag " + flag[0]; srText("sr-flag", flag[1]); }
    srText("sr-foe-name", f.name);
    srText("sr-foe-tag", f.kind === "boss" ? "Realm Lord · Phase " + f.phase : f.kind === "elite" ? "Elite" : "Room " + (run.row + 1));
    var boss = f.kind === "boss", th = SR_PHASE_TH[R.id];
    $("sr-phases").classList.toggle("hidden", !boss);
    if (boss) srHtml("sr-phases", R.boss.phases.map(function (p, i) { return "<div class='raid-phase" + (f.phase === i + 1 ? " on" : f.phase > i + 1 ? " done" : "") + "'><span class='rp-n'>Phase " + (i + 1) + "</span><span class='small'>" + esc(p) + "</span></div>"; }).join(""));
    ["sr-pm1", "sr-pm2"].forEach(function (id, i) { $(id).classList.toggle("hidden", !boss); if (boss) $(id).style.left = (th[i] * 100) + "%"; });
    $("sr-foe-bar").style.width = Math.max(0, f.hp / f.max * 100).toFixed(1) + "%";
    var m = [], v = G.srVerdict(f.rel + (run.mr > 0 ? run.mr : 0)); // v9.2: judged with the in-fight worth of realm treasure mechanics
    m.push("<span>Foe: <span class='sr-v " + v.cls + "'>" + v.name + "</span></span>");
    if (R.id === "star") m.push(fl.window ? "<b>Window open</b>" : "<span>window in " + fl.next.toFixed(1) + "s</span>");
    if (R.id === "sword") m.push(fl.stance ? "<b>Stance! blows reflect</b>" : "<span>stance in " + fl.next.toFixed(1) + "s</span>");
    if (R.id === "void") m.push(fl.phased ? "<b>Phased — blows miss</b>" : "<span>phase in " + fl.next.toFixed(1) + "s</span>");
    if (R.id === "blood") m.push(f.ch > 0 ? "<b>Channelling — Strike!</b>" : "<span>bloom in " + Math.max(0, f.chT).toFixed(1) + "s</span>");
    if (R.id === "misty") m.push("<span>venom " + run.venom + " (−" + (0.2 * run.venom).toFixed(1) + "% HP/s)</span>");
    if (f.guard > 0) m.push("<span>護 guard " + f.guard.toFixed(1) + "s</span>");
    if (f.sig > 0) m.push("<span>" + R.sig.glyph + " " + esc(R.sig.name) + " " + f.sig.toFixed(1) + "s</span>");
    if (f.buff) m.push("<span>渦 +50% dmg</span>");
    srHtml("sr-mech", m.join(""));
    var lim = boss ? 180 : 90;
    $("sr-timer-bar").style.width = Math.min(100, f.t / G.SR_FIGHT_MAX * 100).toFixed(1) + "%";
    $("sr-timer-bar").classList.toggle("enraged", f.t > lim);
    srText("sr-timer-text", Math.floor(f.t) + "s" + (f.t > lim ? " · enraged" : ""));
    // skills: Guard, Strike and the realm's signature (+ auto toggles)
    var sig = R.id;
    if (sig !== srSkillSig) {
      srSkillSig = sig;
      var defs = [["guard", G.SR_SKILLS[0]], ["strike", G.SR_SKILLS[1]], ["sig", R.sig]];
      $("sr-skills").innerHTML = defs.map(function (d) {
        return "<div class='skill-btn-wrap'><button type='button' class='skill-btn' data-srskill='" + d[0] + "' title='" + esc(d[1].name + " — " + d[1].text) + "'><span class='sb-seal' aria-hidden='true'><span class='sb-glyph'>" + d[1].glyph + "</span><span class='sb-cd'></span></span>" +
          "<span class='sb-name'>" + esc(d[1].name) + "</span><span class='sb-state small'></span></button><button type='button' class='auto-toggle small' data-srauto='" + d[0] + "'>auto</button></div>";
      }).join("");
    }
    var cdm = G.srHas(run, "bell") ? 0.75 : 1, base = { guard: G.SR_SKILLS[0].cd, strike: G.SR_SKILLS[1].cd, sig: R.sig.cd };
    $("sr-skills").querySelectorAll("[data-srskill]").forEach(function (b) {
      var id = b.dataset.srskill, cd = f.cd[id] > 0 ? f.cd[id] : 0, full = base[id] * cdm;
      b.style.setProperty("--cd", (cd / full).toFixed(3));
      b.classList.toggle("cooling", cd > 0);
      b.classList.toggle("active-buff", (id === "guard" && f.guard > 0) || (id === "sig" && f.sig > 0));
      b.disabled = cd > 0;
      var t = cd > 0 ? Math.ceil(cd) + "" : ""; var ce = b.querySelector(".sb-cd"); if (ce.textContent !== t) ce.textContent = t;
      var st = cd > 0 ? cd.toFixed(1) + "s" : "ready"; var se = b.querySelector(".sb-state"); if (se.textContent !== st) se.textContent = st;
    });
    $("sr-skills").querySelectorAll("[data-srauto]").forEach(function (a) {
      var on = !!state.sr.auto[a.dataset.srauto];
      a.classList.toggle("on", on); a.textContent = on ? "auto ✓" : "auto";
      a.title = on ? "Auto-cast on — press to take manual control" : "Manual — press to auto-cast";
    });
    srHtml("sr-flog", f.log.map(function (l) { return "<li class='tl-" + l.type + "'><span class='muted small'>" + l.t + "s</span> " + esc(l.msg) + "</li>"; }).join(""));
  }
  function renderSrRun() {
    var run = state.sr.run, R = G.findSrRealm(run.realm), f = run.fight, live = !!(f && !f.done), max = G.srMaxHp(run);
    var rc = "sr-run sr-c-" + R.id; if ($("sr-run").className !== rc) $("sr-run").className = rc;
    srHtml("sr-run-head", "<strong>" + esc(R.name) + "</strong><span>Tier " + fmt(run.tier) + "</span><span class='small muted'>room " + Math.max(0, run.row + 1) + " / " + G.srMapOf(run).length +
      (run.danger ? " · loot +" + run.danger : "") + " · " + mmss(run.t) + "</span>");
    renderSrMap(run, R);
    $("sr-fight").classList.toggle("hidden", !live);
    $("sr-room").classList.toggle("hidden", live);
    if (live) renderSrFight(run, f, R); else renderSrRoom(run, R);
    // vitals
    var hpF = Math.max(0, run.hp) / max;
    $("sr-hp-bar").style.width = (hpF * 100).toFixed(1) + "%";
    srText("sr-hp-text", srPct(hpF) + " (" + Math.ceil(Math.max(0, run.hp)) + " / " + Math.round(max) + ")");
    $("sr-mia-bar").style.width = run.miasma.toFixed(1) + "%";
    srText("sr-mia-text", Math.round(run.miasma) + " / 100");
    var fx = [];
    if (run.miasma >= 25) fx.push(run.miasma >= 75 ? "foes +35% damage" : "foes +15% damage");
    if (run.miasma >= 50) fx.push("healing halved");
    if (run.miasma >= 75) fx.push("−5% HP as each battle begins");
    if (run.miasma >= 100) fx.push("your damage −25%");
    srText("sr-mia-fx", fx.length ? "瘴 " + fx.join(" · ") : "The air is still clean enough.");
    var chips = "";
    if (run.venom > 0) chips += chip("c-venom", "毒 venom " + run.venom, "Each stack burns 0.2% HP per second in battle");
    if (run.debt > 0) chips += chip("c-debt", "血 debt " + run.debt, "+6% damage taken per stack");
    if (run.buff) chips += chip("c-buff", "渦 +50% next battle");
    if (run.chart) chips += chip("c-chart", "圖 star chart");
    srHtml("sr-chips", chips);
    srText("sr-tal-count", run.tal.length + " / " + G.SR_TAL_MAX);
    srHtml("sr-tals", run.tal.length ? run.tal.map(function (id, i) {
      var T = G.SR_TALISMANS.filter(function (x) { return x.id === id; })[0], ok = G.srTalismanOk(run, id);
      return "<button type='button' class='sr-tal' data-tal='" + i + "'" + (ok ? "" : " disabled") + " title='" + esc(T.name + " — " + T.text) + "'><span class='sr-tal-seal' aria-hidden='true'>" + T.glyph + "</span><span class='small'>" + esc(T.name.replace(" Talisman", "")) + "</span></button>";
    }).join("") : "<span class='small muted'>No talismans — encounters and elites may give some.</span>");
    srHtml("sr-boons", run.boons.length ? run.boons.map(function (id) {
      var b = G.SR_BOONS.filter(function (x) { return x.id === id; })[0];
      return "<span class='sr-boon' title='" + esc(b.text) + "'><span class='glyph'>" + b.glyph + "</span>" + esc(b.name) + "</span>";
    }).join("") : "<span class='small muted'>None yet — treasure caches hold boons.</span>");
    var mats = Object.keys(run.mats).map(function (id) { return matIcon(id, "xs") + " " + run.mats[id]; }).join(" ");
    srHtml("sr-spoils", "Spoils gathered: <strong>" + Math.floor(run.spoils) + "</strong> · treasures " + run.items.length + (mats ? " · " + mats : "") + " · kills " + run.kills);
    var rb = $("sr-retreat");
    rb.disabled = live;
    rb.title = live ? "You cannot flee mid-battle" : "Leave now with 60% of the spoils (treasures kept)";
    srHtml("sr-rlog", run.log.map(function (l) { return "<li class='tl-" + l.type + "'>" + esc(l.msg) + "</li>"; }).join(""));
  }
  function renderSrClaim() {
    var c = state.sr.claim, R = G.findSrRealm(c.realm), o = SR_OUT[c.outcome] || SR_OUT.defeat;
    var qi = G.srClaimQi(state, c), pot = c.pot || 1;
    var items = c.items.map(function (it) {
      var rr = G.RARITIES[it.rarityIdx], diff = G.compareItem(state, it);
      return "<li class='r-" + rr.id + "-b" + (G.itemFx(it) ? " has-tip" : "") + "' data-tip='" + esc(itemTip(it)) + "'><span class='r-" + rr.id + "'>[" + esc(rr.name) + "] " + esc(it.name) + "</span> <span class='small muted'>(" + it.slot + ")</span>" +
        (it.set ? "<span class='set-tag' title='" + esc(G.SR_SETS[it.set].name) + "'>套 " + esc(G.SR_SETS[it.set].name) + "</span>" : "") +
        "<div class='small'>" + esc(itemStatsText(it, true)) + " " + (diff > 0 ? "<span class='cmp-up'>▲ upgrade</span>" : "<span class='cmp-down'>▼ not better</span>") + "</div>" + itemFxHtml(it) + "</li>";
    }).join("");
    var mats = Object.keys(c.mats).map(function (id) { return "<span>" + matIcon(id, "xs") + " " + c.mats[id] + "× " + esc(G.findMat(id).name) + "</span>"; }).join("");
    srHtml("sr-claim", "<div class='sr-claim-card sr-c-" + R.id + " " + c.outcome + "'>" +
      "<div class='sr-claim-head'><span class='sr-claim-seal' aria-hidden='true'>" + o[0] + "</span><div><div class='sr-claim-title'>" + esc(R.name) + " — " + o[1] + (c.first ? " · new best tier!" : "") + "</div>" +
      "<div class='small muted'>Tier " + fmt(c.tier) + " · " + Math.round(c.share * 100) + "% of " + c.spoils + " spoils · reward ×" + fmtMult(c.mult) + (c.chal ? " <span class='sr-mult-parts'>(tier ×" + (c.tierMult || 1).toFixed(2) + " · challenge ×" + c.chal.toFixed(1) + ")</span>" : "") + " · " + mmss(c.time) + " · miasma " + c.miasma + "</div></div></div>" +
      "<div class='sr-claim-grid'><div class='ach-stat'><span class='res-label'>Qi Pills 聚</span><strong class='jade'>" + c.qiPills + "</strong><span class='small muted'>+" + fmt(qi) + " qi now" + (pot > 1 ? " · potency ×" + pot.toFixed(2) + " (qi rate)" : "") + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Enhancement Pills 洗</span><strong class='vermilion'>" + c.enhPills + "</strong><span class='small muted'>permanent ATK/DEF/HP" + (pot > 1 ? " · potency ×" + pot.toFixed(2) : "") + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Insight Scrolls 卷</span><strong class='gold'>" + c.scrolls + "</strong><span class='small muted'>" + (c.first ? "incl. +" + (c.firstBonus || 3) + " first clear" : "Scroll Pavilion") + "</span></div>" +
      "<div class='ach-stat'><span class='res-label'>Mastery</span><strong>+" + c.mastery + "</strong><span class='small muted'>rank " + G.srMasteryRank(state, R.id) + "</span></div></div>" +
      (mats ? "<h3>Realm spoils</h3><div class='sr-claim-mats small'>" + mats + "</div>" : "") +
      (items ? "<h3>Treasures</h3><ul class='sr-claim-items'>" + items + "</ul>" : c.outcome === "defeat" ? "<p class='small muted'>Treasures found in the realm were lost when you fell.</p>" : "") +
      "<div class='sr-claim-actions'><button type='button' class='btn btn-gold' id='sr-claim-btn'>Claim spoils</button><span class='small muted'>Treasures go through auto-equip / auto-sell / the Spatial Ring like any drop.</span></div></div>");
  }
  function buildSr() {
    $("csub-cult").addEventListener("click", function () { showCult("cult"); });
    $("csub-sr").addEventListener("click", function () { showCult("sr"); });
    document.querySelector(".cult-subtabs").addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      showCult(cultSub === "sr" ? "cult" : "sr");
      $("csub-" + cultSub).focus();
    });
    $("sr-realms").addEventListener("click", function (e) {
      var card = e.target.closest && e.target.closest(".sr-card"); if (!card) return;
      var id = card.dataset.realm, b = e.target.closest("button"); if (!b || b.disabled) return;
      if (b.dataset.tier) {
        var I = G.srRealmInfo(state, id);
        G.selectSrTier(state, id, b.dataset.tier === "max" ? I.tierMax : I.tier + (+b.dataset.tier));
      } else if (b.dataset.enter) {
        if (G.startSrRun(state, id)) $("sr-map")._sig = "";
      }
      render(true);
    });
    $("sr-pavilion").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-ins]");
      if (b && G.buyInsight(state, b.dataset.ins)) render(true);
    });
    $("sr-map").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-col]");
      if (b && !b.disabled && G.srChoose(state, +b.dataset.col)) render(true);
    });
    $("sr-room").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button"); if (!b || b.disabled) return;
      var ok = false;
      if (b.dataset.col !== undefined) ok = G.srChoose(state, +b.dataset.col);
      else if (b.dataset.opt !== undefined) ok = G.srResolve(state, /^\d+$/.test(b.dataset.opt) ? +b.dataset.opt : b.dataset.opt);
      if (ok) render(true);
    });
    $("sr-skills").addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("[data-srauto]");
      if (a) { G.setSrAuto(state, a.dataset.srauto, !state.sr.auto[a.dataset.srauto]); render(true); return; }
      var b = e.target.closest && e.target.closest("button[data-srskill]");
      if (b && G.srCast(state, b.dataset.srskill)) render(true);
    });
    $("sr-tals").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-tal]");
      if (b && !b.disabled && G.srUseTalisman(state, +b.dataset.tal)) render(true);
    });
    $("sr-retreat").addEventListener("click", function () {
      var run = state.sr.run; if (!run) return;
      showModal({ title: "Retreat from the realm?", html: "<p>You leave with <strong>60%</strong> of the " + Math.floor(run.spoils) + " spoils gathered so far and keep the treasures found. The Realm Lord's set piece is only won by clearing.</p>",
        okLabel: "Retreat", cancel: true, onOk: function () { G.srRetreat(state); render(true); } });
    });
    $("sr-claim").addEventListener("click", function (e) {
      if (!(e.target.closest && e.target.closest("#sr-claim-btn"))) return;
      var c = G.srClaim(state);
      if (c) { toastUnlocks(G.checkAchievements(state)); srSelLast = 0; render(true); }
    });
    $("sr-portrait-img").addEventListener("error", function () { $("sr-portrait").classList.add("no-art"); });
    $("sr-portrait-img").addEventListener("load", function () { $("sr-portrait").classList.remove("no-art"); });
  }
  function toastSrUnlock() {
    makeToast("秘", "Your Nascent Soul perceives hidden worlds", "Secret Realms unlocked", "Cultivate → 秘 Secret Realms · " + state.sr.keys + " realm keys", "sr", "toast-sr");
  }
  function toastSrEvents() {
    G.takeSrEvents(state).forEach(function (e) {
      if (e.kind === "mastery") { var R = G.findSrRealm(e.realm); makeToast(R.glyph, "Mastery rank " + e.rank, R.name, "+" + (Math.round(G.MASTERY_FOUND * G.srMasteryTotal(state) * 1000) / 10) + "% ATK & HP in every mode (all realms)", "sr", "toast-sr"); return; }
      var best = e.best >= 0 ? G.RARITIES[e.best].name + "-grade treasure · " : "";
      if (e.kind === "clear") makeToast(e.glyph, "Secret Realm cleared" + (e.first ? " · new best" : ""), e.name + " · Tier " + fmt(e.tier), best + "claim your spoils", "sr", "toast-sr");
      else if (e.kind === "retreat") makeToast(e.glyph, "Retreated", e.name + " · Tier " + fmt(e.tier), "60% of the spoils kept — claim them", "sr", "toast-sr");
      else if (e.kind === "defeat") makeToast(e.glyph, "Fallen in the realm", e.name + " · Tier " + fmt(e.tier), "30% of the spoils salvaged — claim them", "sr", "toast-sr");
    });
  }

  // ------------------------------------------------------------------- loop
  var lastTime = performance.now();
  function loop() {
    var now = performance.now();
    var dt = (now - lastTime) / 1000;
    lastTime = now;
    if (dt > 10) {
      // tab was suspended / machine slept: treat as offline time
      var off = G.computeOffline(state, dt);
      G.applyOffline(state, off);
      showOffline(off);
      toastUnlocks(off.unlocked);
    } else {
      var r = G.tick(state, dt);
      if (r) {
        toastUnlocks(r.unlocked);
        if (r.tribUnlock) toastTribUnlock();
        if (r.ascUnlock) toastAscUnlock();
        if (r.nhUnlock) toastNhUnlock();
        if (r.srUnlock) toastSrUnlock();
        if (r.jhUnlock) toastJhUnlock();
        toastNhEvents();
        toastSrEvents();
        if (r.refined) toastPill(r.refined);
        if (r.breakthrough) { save(); render(true); return; }
      }
    }
    render(false);
  }

  // ---------------------------------------------------------------- Jianghu 江湖 (v9.3, phase J1)
  var jhLoc = null, jhAllyOpen = null, jhSig = {}, jhLastT = 0;
  function jhSet(id, html) { var el = $(id); if (!el || jhSig[id] === html || fieldBusy(el)) return; jhSig[id] = html; el.innerHTML = html; }
  function jhPct(v) { return G.srFxPct(v); }
  function jhRarCls(d) { return "jh-r" + d.rar; }
  function jhFace(d, cls) {
    var inner = d.img ? "<img src='" + esc(d.img) + "' alt='' loading='lazy'>" : "";
    return "<span class='jh-face " + (cls || "") + " " + jhRarCls(d) + (d.img ? "" : " no-img") + " jh-side-" + d.side + "' aria-hidden='true'>" + inner + "<span class='jh-face-glyph'>" + esc(d.glyph) + "</span></span>";
  }
  function jhTags(d) {
    var R = G.JH_ROLES[d.role], E = G.JH_ELEMS[d.elem];
    return "<span class='jh-tag " + jhRarCls(d) + "'>" + G.JH_RARITY[d.rar].name + "</span><span class='jh-tag'>" + R.glyph + " " + R.name + "</span><span class='jh-tag jh-el-" + d.elem + "'>" + E.glyph + " " + E.name + "</span>" +
      (d.side === "demonic" ? "<span class='jh-tag jh-demonic'>魔 Demonic</span>" : d.side === "righteous" ? "<span class='jh-tag jh-righteous'>正 Righteous</span>" : "");
  }
  function jhPassiveTxt(key, v) {
    if (key === "atk" || key === "hp") return "+" + jhPct(v) + " " + (key === "atk" ? "ATK" : "HP") + " in every mode";
    return "+" + jhPct(v) + " " + G.JH_PASSIVE[key].name;
  }
  function jhBtn(act, label, args, dis, cls, title) {
    return "<button type='button' class='btn " + (cls || "btn-ghost") + " btn-sm' data-jh='" + act + "' data-a='" + esc(args === undefined ? "" : String(args)) + "'" + (dis ? " disabled" : "") + (title ? " title='" + esc(title) + "'" : "") + ">" + label + "</button>";
  }
  function jhDur(s) { return G.formatDuration(Math.max(0, s)); }
  function jhRewTxt(r) {
    var p = ["<b>" + fmt(r.taels) + "</b> taels"];
    Object.keys(r.rep || {}).forEach(function (f) { if (r.rep[f]) p.push((r.rep[f] > 0 ? "+" : "") + fmt(r.rep[f]) + " " + G.JH_FAC[f].name); });
    if (r.mat) p.push(r.n + "× " + esc(G.findMat(r.mat).name));
    if (r.bond) p.push("+" + r.bond + " bond");
    return p.join(" · ");
  }
  /* The stat-display line in each mode (like the realm-gear line). */
  var JH_HOW = { main: "residents count in every duel, boss and offline (stage fights are 1–3 blows: no support action)", trib: "the companion acts at the start of every trial, then again every 30 s",
    nh: "the companion acts at the start of every floor, then again every 30 s (raid allies use their own signature timers)", sr: "the companion acts at the start of every realm fight, then again every 30 s" };
  function jhLineHtml(mode) {
    if (!G.jhOn(state)) return "";
    var S = G.jhSummary(state), B = S.B;
    if (!S.on) return "";
    var ex = [];
    ["qi", "stones", "essence", "merit"].forEach(function (k) { if (B[k] > 0) ex.push(k + " +" + jhPct(B[k])); });
    var sup = mode === "main" ? "" : S.supText ? " · <b>Companion:</b> " + esc(S.supText) : "";
    return "<div class='fx-line jh-line small'><span class='glyph' aria-hidden='true'>江</span><span><b>Jianghu allies:</b> ATK ×" + fxMul(S.atk) + ", HP ×" + fxMul(S.hp) +
      (ex.length ? " (" + ex.join(", ") + ")" : "") + (B.dev ? " <span class='jh-warn'>qi deviation −25%</span>" : "") + sup + " <span class='muted'>— " + JH_HOW[mode] + "</span></span></div>";
  }
  function toastJhUnlock() { makeToast("江", "Come down the mountain", "The Jianghu is open", "Allies, bounties, sects · 500 Silver Taels", "jianghu", "toast-jh"); }
  function jhStripHtml() {
    var j = state.jh, B = G.jhBonuses(state), R = G.JH_REGIONS[j.region];
    var h = "<div class='jh-cur'><span class='jh-coin' aria-hidden='true'>銀</span><span><b class='jh-taels'>" + fmt(j.taels) + "</b> Silver Taels <span class='muted small'>+" + fmt(G.jhTaelRate(state)) + "/s</span></span></div>" +
      "<div class='jh-cur'><span class='jh-coin jh-coin-ren' aria-hidden='true'>名</span><span><b>" + B.renown + "</b> Renown <span class='muted small'>(ATK & HP " + logPct(B.renown * G.JH_RENOWN_LOG) + " everywhere)</span></span></div>" +
      "<div class='jh-cur'><span class='jh-coin jh-coin-sect' aria-hidden='true'>" + (j.member ? G.JH_FAC[j.member].glyph : "宗") + "</span><span>" + (j.member ? "<b>" + esc(G.JH_FAC[j.member].name) + "</b> <span class='muted small'>" + esc(G.JH_SECT_PERKS[j.member].text) + "</span>" : "<span class='muted'>No sect — join one in the Sect Mountains</span>") + "</span></div>";
    if (j.travel) {
      var p = 1 - j.travel.t / j.travel.total;
      h += "<div class='jh-travel'><span>On the road to <b>" + esc(G.JH_REGIONS[j.travel.to].name) + "</b> · " + jhDur(j.travel.t) + "</span><div class='bar'><div class='bar-fill jade-fill' style='width:" + (p * 100).toFixed(1) + "%'></div></div></div>";
    } else h += "<div class='jh-travel'><span>You are in <b>" + esc(R.name) + "</b> <span class='muted small'>" + esc(R.text) + "</span></span></div>";
    if (j.devT > 0) h += "<div class='jh-dev'>走火入魔 Qi deviation: −25% ATK & HP everywhere · " + jhDur(j.devT) + "</div>";
    return h;
  }
  /* AAA Phase 5: the Jianghu as an ink-wash map. The pins are the same travel buttons (data-jh='travel' data-a=i). */
  var JH_PIN = [[9, 70], [27, 52], [43, 26], [60, 62], [78, 44], [91, 20]], JH_TIER = ["I", "II", "III", "IV", "V", "VI"];
  var JH_ART = (function () {
    function peak(x, y, w, h, o) { return "<path d='M" + (x - w) + "," + y + " Q" + (x - w * 0.35) + "," + (y - h * 0.55) + " " + x + "," + (y - h) + " Q" + (x + w * 0.3) + "," + (y - h * 0.5) + " " + (x + w) + "," + y + " Z' fill='url(#jhMtn)' opacity='" + o + "'/>" +
      "<path d='M" + x + "," + (y - h) + " Q" + (x + w * 0.08) + "," + (y - h * 0.5) + " " + (x - w * 0.15) + "," + y + "' stroke='rgba(28,20,14,0.35)' stroke-width='1.2' fill='none'/>"; }
    function cloud(x, y, s) { return "<path d='M" + (x - 3 * s) + "," + y + " a" + s + "," + s + " 0 0 1 " + 2 * s + ",-" + s * 0.6 + " a" + s * 1.2 + "," + s * 1.2 + " 0 0 1 " + 2.4 * s + ",-" + s * 0.2 + " a" + s + "," + s + " 0 0 1 " + 1.6 * s + "," + s * 0.8 + " Z' fill='rgba(251,245,230,0.85)' stroke='rgba(200,162,83,0.75)' stroke-width='1.2'/>" +
      "<path d='M" + (x - 1.6 * s) + "," + (y - s * 0.25) + " q" + s * 0.6 + ",-" + s * 0.5 + " " + s * 1.1 + ",0' stroke='rgba(200,162,83,0.6)' fill='none' stroke-width='1'/>"; }
    var a = "<defs><linearGradient id='jhMtn' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#2a211b' stop-opacity='0.85'/><stop offset='1' stop-color='#2a211b' stop-opacity='0'/></linearGradient>" +
      "<linearGradient id='jhSea' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#3d6b7a' stop-opacity='0'/><stop offset='1' stop-color='#3d6b7a' stop-opacity='0.35'/></linearGradient></defs>";
    a += "<rect x='690' y='0' width='310' height='300' fill='url(#jhSea)'/>";
    for (var i = 0; i < 9; i++) a += "<path d='M" + (730 + (i % 3) * 85) + "," + (190 + Math.floor(i / 3) * 34) + " q12,-8 24,0 q12,8 24,0' stroke='rgba(46,91,138,0.35)' stroke-width='1.4' fill='none'/>";
    // far ridges, the sect peaks, river, isles, walls, gate
    a += "<path d='M0,190 Q80,150 160,175 T330,160 T520,170 T700,150 L700,300 L0,300 Z' fill='rgba(70,72,70,0.12)'/>";
    [[300, 200, 70, 70, 0.35], [380, 120, 60, 80, 0.55], [430, 110, 80, 120, 0.8], [500, 120, 55, 85, 0.6], [560, 150, 70, 60, 0.4], [180, 210, 60, 50, 0.3], [640, 250, 60, 45, 0.3], [120, 150, 70, 60, 0.25]].forEach(function (p) { a += peak(p[0], p[1], p[2], p[3], p[4]); });
    a += "<path d='M40,300 C120,250 200,240 260,200 S380,215 470,215 S600,205 690,225 S760,240 790,236' stroke='rgba(46,91,138,0.45)' stroke-width='7' fill='none' stroke-linecap='round'/>" +
      "<path d='M40,300 C120,250 200,240 260,200 S380,215 470,215 S600,205 690,225 S760,240 790,236' stroke='rgba(230,240,240,0.55)' stroke-width='1.5' fill='none'/>";
    [[790, 120, 26], [830, 150, 16], [770, 160, 12]].forEach(function (p) { a += "<ellipse cx='" + p[0] + "' cy='" + p[1] + "' rx='" + p[2] + "' ry='" + p[2] * 0.35 + "' fill='rgba(42,33,27,0.55)'/>"; });
    a += "<path d='M565,205 h70 v-14 h-8 v-8 h-12 v8 h-30 v-8 h-12 v8 h-8 Z' fill='rgba(122,24,16,0.45)'/>";
    a += "<path d='M70,222 l12,-10 l12,10 Z M98,224 l9,-8 l9,8 Z' fill='rgba(42,33,27,0.5)'/>";
    a += "<path d='M902,58 v-28 M938,58 v-28 M896,30 h48 M892,24 q28,-10 56,0' stroke='rgba(200,162,83,0.8)' stroke-width='3' fill='none' stroke-linecap='round'/>";
    a += cloud(70, 40, 16) + cloud(250, 26, 12) + cloud(640, 34, 14) + cloud(880, 80, 18) + cloud(960, 40, 14) + cloud(520, 286, 14) + cloud(200, 292, 12) + cloud(980, 280, 16);
    return a;
  })();
  function jhRegionsHtml() {
    var j = state.jh, P = JH_PIN, sx = function (i) { return P[i][0] * 10; }, sy = function (i) { return P[i][1] * 3; };
    var roads = "", route = "";
    for (var i = 0; i < P.length - 1; i++) {
      var o = G.jhRegionOpen(state, i + 1);
      roads += "<path d='M" + sx(i) + "," + sy(i) + " Q" + ((sx(i) + sx(i + 1)) / 2) + "," + (Math.max(sy(i), sy(i + 1)) + 26) + " " + sx(i + 1) + "," + sy(i + 1) + "' class='jh-road" + (o ? "" : " closed") + "'/>";
    }
    if (j.travel && P[j.travel.to]) { var f = j.region, t = j.travel.to; route = "<path d='M" + sx(f) + "," + sy(f) + " Q" + ((sx(f) + sx(t)) / 2) + "," + (Math.min(sy(f), sy(t)) - 30) + " " + sx(t) + "," + sy(t) + "' class='jh-route'/>"; }
    var pins = G.JH_REGIONS.map(function (R, i) {
      var open = G.jhRegionOpen(state, i), here = !j.travel && j.region === i, going = j.travel && j.travel.to === i, F = G.JH_FAC && G.JH_FAC[R.faction];
      var need = open ? (here ? "you are here" : going ? "travelling…" : "travel " + jhDur(G.jhTravelTime(state, i))) : "opens at " + (R.nh ? "the Nine Heavens / " : "") + G.jhRealmName(R.realm);
      var tip = "Tier " + JH_TIER[i] + " · " + R.name + (F ? " · " + F.name : "") + " — " + (open ? (here ? "you are here" : going ? "travelling now" : "click to travel (" + jhDur(G.jhTravelTime(state, i)) + ")") : "locked: " + need);
      var pos = P[i] || [10 + i * 15, 50];
      return "<button type='button' class='jh-region jh-pin" + (here ? " here" : "") + (open ? "" : " locked") + (going ? " going" : "") + (pos[0] > 75 ? " lbl-left" : "") + "' style='left:" + pos[0] + "%;top:" + pos[1] + "%' data-jh='travel' data-a='" + i + "' data-tip='" + esc(tip) + "' aria-label='" + esc(tip) + "'" + (open && !here && !j.travel ? "" : " disabled") + ">" +
        "<span class='jh-crest' aria-hidden='true'><span class='jh-region-glyph'>" + R.glyph + "</span>" + (F ? "<i class='jh-fac' title='" + esc(F.name) + "'>" + F.glyph + "</i>" : "") + "</span>" +
        "<span class='jh-pin-lbl'><span class='jh-region-name'>" + esc(R.name) + "</span><span class='jh-region-sub small'>" + esc(need) + "</span></span></button>";
    }).join("");
    return "<div class='jh-map'><svg class='jh-map-art' viewBox='0 0 1000 300' preserveAspectRatio='none' aria-hidden='true' focusable='false'>" + JH_ART + roads + route + "</svg>" +
      "<span class='jh-map-seal' aria-hidden='true'>江湖</span>" + pins + "</div>";
  }
  function jhLocsHtml() {
    var j = state.jh, R = G.JH_REGIONS[j.region];
    if (!jhLoc || R.locs.indexOf(jhLoc) < 0) jhLoc = R.locs[0];
    return R.locs.map(function (l) {
      var L = G.JH_LOCS[l], lock = l === "black" && !G.jhBlackOpen(state);
      return "<button type='button' class='jh-locbtn" + (l === jhLoc ? " active" : "") + (l === "black" ? " jh-black" : "") + "' data-jh='loc' data-a='" + l + "'><span class='jh-seal' aria-hidden='true'>" + L.glyph + "</span>" + esc(L.name) + (lock ? " <span class='muted small'>(Blood Lotus Known)</span>" : "") + "</button>";
    }).join("");
  }
  /* A hero you have not recruited yet (inn, sects, board, arena, black market; or one who left you). */
  function jhHeroCard(d) {
    var j = state.jh, a = j.allies[d.id], back = !!(a && a.left), rq = G.jhRecruitReqs(state, d.id);
    var acts = "";
    if (!back) {
      acts += jhBtn("talk", "Talk (+8)", d.id, !G.jhTalkReady(state, d.id), "", "Chat over tea; every 2 minutes");
      acts += jhBtn("round", "Buy a round (" + fmt(G.jhRoundCost(state, d.id)) + ")", d.id, j.taels < G.jhRoundCost(state, d.id));
      ["wine", "tea"].forEach(function (k) { if (j.items[k] > 0) acts += jhBtn("gift", "Gift " + G.JH_ITEMS[k].name + " (" + j.items[k] + ")", d.id + "|" + k); });
      if (d.req.duel && !j.duels[d.id]) acts += jhBtn("duel", "Duel", d.id);
    }
    acts += jhBtn("recruit", back ? "Win back" : "Recruit", d.id, !rq.ok, "btn-gold");
    return "<div class='jh-hero " + jhRarCls(d) + (back ? " jh-left" : "") + "'>" + jhFace(d) + "<div class='jh-hero-body'><div class='jh-hero-name'><b>" + esc(d.name) + "</b> <span class='muted'>" + esc(d.title) + "</span></div>" +
      "<div class='jh-tags'>" + jhTags(d) + "<span class='jh-tag'>" + esc(a ? G.jhRealmName(a.realm, a.prog) : G.jhRealmName(d.realm, 0)) + "</span></div>" +
      "<div class='jh-quote small'>“" + esc(d.trait) + "” " + (back ? "<span class='jh-warn'>Left you over your Blood Lotus ties.</span>" : "<span class='muted'>Affinity " + Math.floor(G.jhAff(state, d.id)) + "</span>") + "</div>" +
      "<ul class='jh-reqs small'>" + rq.list.map(function (x) { return "<li class='" + (x.ok ? "ok" : "no") + "'>" + (x.ok ? "✓ " : "✗ ") + esc(x.t) + "</li>"; }).join("") + (rq.refuse ? "<li class='no'>✗ Refuses a Blood Lotus cultist (member, or Blood Lotus rank ≥ Friendly) — atone first</li>" : "") + "</ul>" +
      "<div class='jh-acts'>" + acts + "</div></div></div>";
  }
  function jhHeroesHtml(loc) {
    var list = G.jhHeroesAt(state, state.jh.region, loc);
    return list.length ? "<div class='jh-heroes'>" + list.map(jhHeroCard).join("") + "</div>" : "";
  }
  function jhMarketHtml(black) {
    var j = state.jh, ri = j.region;
    if (black && !G.jhBlackOpen(state)) return "<p class='muted'>A masked doorman looks through you. <i>Only friends of the Blood Lotus Cult (Known or better) may enter.</i></p>";
    var st = G.jhStock(state, ri, black), next = 14400 - (j.clock % 14400);
    var h = black ? "<p class='jh-warn small'>魔 Forbidden goods and jobs: higher rewards, higher variance, and every deal is noticed by the righteous (−½ of any Blood Lotus gain from each righteous faction).</p>" : "";
    h += "<div class='jh-stock'>" + st.map(function (o) {
      return "<div class='jh-good" + (o.locked ? " locked" : "") + "'><span class='jh-seal' aria-hidden='true'>" + esc(o.glyph) + "</span><div><b>" + esc(o.name) + "</b><div class='small muted'>" + esc(o.text) + (o.locked ? " · needs " + esc(o.locked) : "") + "</div></div>" +
        "<div class='jh-price'>" + fmt(o.price) + " <span class='small muted'>taels · " + o.left + " left</span>" + jhBtn(black ? "buyb" : "buy", "Buy", o.key, !!o.locked || o.left <= 0 || j.taels < o.price) + "</div></div>";
    }).join("") + "</div><p class='small muted'>New stock in " + jhDur(next) + ".</p>";
    var inv = Object.keys(j.items).filter(function (k) { return j.items[k] > 0; });
    if (inv.length) h += "<p class='small'><b>Your bag:</b> " + inv.map(function (k) { return G.JH_ITEMS[k].glyph + " " + esc(G.JH_ITEMS[k].name) + " ×" + j.items[k]; }).join(" · ") + " <span class='muted'>(use them from an ally's page)</span></p>";
    var mn = Object.keys(j.manuals);
    if (mn.length) h += "<p class='small'><b>Manuals kept for the Court Raids:</b> " + mn.map(function (k) { return esc(G.jhManualName(k)) + (j.manuals[k] > 1 ? " ×" + j.manuals[k] : ""); }).join(", ") + "</p>";
    if (black) h += jhBoardHtml("black");
    return h + jhHeroesHtml(black ? "black" : "market");
  }
  function jhBoardHtml(bid) {
    var j = state.jh, b = G.jhBoard(state, bid), party = G.jhBestParty(state, 3), I = bid === "black" ? "Black-market jobs" : bid.indexOf("sect:") === 0 ? G.JH_FAC[bid.slice(5)].name + " missions" : "Bounty board";
    var ptxt = party.length ? party.map(function (id) { return esc(G.JH_ALLY_BY_ID[id].name); }).join(", ") : "";
    return "<div class='jh-board'><h4>" + esc(I) + (bid === "black" ? " <span class='jh-warn small'>payout ×0.3–×3, 10% deviation risk</span>" : "") + "</h4>" + b.map(function (c, k) {
      var od = party.length ? G.jhBountyOdds(state, c, party) : null;
      var odTxt = od ? (od.ok ? "<span class='ok'>success · pays ×" + od.mult.toFixed(2) + "</span>" : "<span class='no'>too strong: partial pay ×" + od.mult.toFixed(2) + ", no materials</span>") + " <span class='muted'>(party " + od.pp.toFixed(2) + " vs " + c.lvl.toFixed(1) + ")</span>" : "<span class='muted'>no idle allies</span>";
      return "<div class='jh-contract'><div><b>" + esc(c.name) + "</b> <span class='jh-tag'>Lv " + c.lvl.toFixed(1) + "</span> <span class='jh-tag'>" + jhDur(c.dur) + "</span><div class='small'>" + jhRewTxt(c.rew) + "</div><div class='small'>" + odTxt + "</div></div>" +
        jhBtn("dispatch", "Send best party", bid + "|" + k, !party.length || !!j.travel, "", party.length ? "Sends " + ptxt + " (works offline)" : "") + "</div>";
    }).join("") + "</div>";
  }
  function jhBoardLocHtml() {
    var h = "<p class='small muted'>Allies go out on contracts on their own (timers run offline too). The outcome is decided by your party power (log2 of Σ 2^power) against the level, shown up front. Hard contracts done raise the board's level.</p>";
    G.jhBoardsHere(state).filter(function (b) { return b.indexOf("sect:") !== 0 && b !== "black"; }).forEach(function (b) { h += jhBoardHtml(b); });
    return h + jhHeroesHtml("board");
  }
  function jhVillageHtml() {
    var j = state.jh, ri = j.region, pow = G.jhQuestPower(state), lr = G.jhFacRank(state, "lotus");
    var qs = G.JH_QUESTS.filter(function (q) { return q.region === ri; });
    var h = "<p class='small muted'>Your power for quests: <b>" + pow.toFixed(2) + "</b> (you, or your best three allies).</p><div class='jh-quests'>";
    h += qs.map(function (q) {
      var done = G.jhQuestState(state, q.id), ok = pow >= q.lvl;
      return "<div class='jh-quest" + (done ? " done" : "") + "'><div><b>" + esc(q.name) + "</b> <span class='jh-tag'>Lv " + q.lvl + "</span>" + (done ? " <span class='ok small'>✓ " + esc(q.choices[done - 1].label) + "</span>" : "") + "<div class='small'>" + esc(q.text) + "</div></div>" +
        (done ? "" : "<div class='jh-acts'>" + q.choices.map(function (c, ci) {
          var cost = G.jhQuestCost(state, q, c), refuse = c.rew.ally && G.JH_ALLY_BY_ID[c.rew.ally].side === "righteous" && (lr >= 2 || j.member === "lotus");
          var tip = []; if (c.rew.taels) tip.push("+" + fmt(c.rew.taels * Math.pow(1.4, G.JH_REGIONS[q.region].realm - 3)) + " taels"); Object.keys(c.rew.rep || {}).forEach(function (f) { tip.push((c.rew.rep[f] > 0 ? "+" : "") + c.rew.rep[f] + " " + G.JH_FAC[f].name); });
          if (c.rew.ally) tip.push(G.JH_ALLY_BY_ID[c.rew.ally].name + " joins you"); if (c.rew.manual) tip.push("a manual");
          return jhBtn("quest", esc(c.label) + (cost ? " (" + fmt(cost) + ")" : ""), q.id + "|" + ci, !ok || refuse || j.taels < cost || !!j.travel, c.rew.rep && c.rew.rep.lotus > 0 ? "btn-ghost jh-dark" : "", tip.join(" · "));
        }).join("") + (ok ? "" : "<span class='no small'>needs power " + q.lvl + "</span>") + "</div>") + "</div>";
    }).join("") + "</div>";
    if (!qs.length) h += "<p class='muted'>All quiet.</p>";
    return h + jhHeroesHtml("village");
  }
  function jhSectsHtml() {
    var j = state.jh, lr = G.jhFacRank(state, "lotus");
    var h = "<div class='jh-sects'>" + G.JH_FACTIONS.filter(function (f) { return f.sect; }).map(function (f) {
      var rk = G.jhFacRank(state, f.id), need = G.jhJoinReq(f.id), mem = j.member === f.id;
      return "<div class='jh-sect" + (f.demonic ? " jh-sect-demonic" : "") + (mem ? " member" : "") + "'><span class='jh-seal big' aria-hidden='true'>" + f.glyph + "</span><div><b>" + esc(f.name) + "</b> <span class='jh-tag'>" + G.jhRankName(rk) + "</span>" +
        "<div class='small'>" + esc(G.JH_SECT_PERKS[f.id].text) + " <span class='muted'>(×1 + 10% per rank)</span></div>" + (f.demonic ? "<div class='small jh-warn'>Risks: qi deviation (8% per arrival, 5% per bounty), bounty hunters on the road, righteous allies below your rank in bond leave, righteous heroes refuse you; every Blood Lotus gain costs each righteous faction half.</div>" : "") +
        "<div class='jh-acts'>" + (mem ? jhBtn("leave", "Leave sect") : jhBtn("join", "Join (" + G.jhRankName(need) + ")", f.id, rk < need || !!j.travel, f.demonic ? "btn-ghost jh-dark" : "")) + "</div></div></div>";
    }).join("") + "</div>";
    h += G.JH_FACTIONS.filter(function (f) { return f.sect && !f.demonic; }).map(function (f) { return jhBoardHtml("sect:" + f.id); }).join("");
    if (G.jhRep(state, "lotus") > 0 || j.infamy > 0 || j.member === "lotus") {
      var c = G.jhAtoneCost(state);
      h += "<div class='jh-atone'><b>Atonement 贖</b> <span class='small'>Clears your Blood Lotus reputation (and membership) and gives back " + fmt(j.infamy) + " righteous reputation.</span> " +
        jhBtn("atone", "Atone (" + (c.merit ? fmt(c.merit) + " Merit" : fmt(c.taels) + " taels") + ")", "", c.merit ? state.nh.merit < c.merit : j.taels < c.taels) + "</div>";
    }
    return h + jhHeroesHtml("sects");
  }
  function jhArenaHtml() {
    var j = state.jh, party = G.jhBestParty(state, 3), pp = party.length ? G.jhPartyPP(state, party) : 0, foe = G.jhArenaFoe(j.arena);
    return "<div class='jh-arena'><span class='jh-seal big' aria-hidden='true'>擂</span><div><b>Grand Arena</b> — rank <b>" + j.arena + "</b> (best " + j.stats.arena + ")<div class='small'>Next challenger: power <b>" + foe.toFixed(1) + "</b> · your best three: <b>" + pp.toFixed(2) + "</b> · win pays " +
      fmt(Math.floor(150 * Math.pow(1.4, foe))) + " taels, +15 Imperial Court, +5 bond each. The ladder never ends.</div>" + jhBtn("arena", "Fight", "", !party.length || pp < foe, "btn-gold") + "</div></div>" + jhHeroesHtml("arena");
  }
  function jhLocHtml() {
    var j = state.jh;
    if (j.travel) return "<p class='muted'>You are on the road. Allies keep training and bounties keep running.</p>";
    if (jhLoc === "market") return jhMarketHtml(false) ;
    if (jhLoc === "black") return jhMarketHtml(true);
    if (jhLoc === "inn") return "<p class='small muted'>Heroes pass through the inn (new faces every 6 hours; a Rumour from the market pins a hidden one here).</p>" + (jhHeroesHtml("inn") || "<p class='muted'>The common room is empty tonight.</p>");
    if (jhLoc === "board") return jhBoardLocHtml();
    if (jhLoc === "village") return jhVillageHtml();
    if (jhLoc === "sects") return jhSectsHtml();
    if (jhLoc === "arena") return jhArenaHtml();
    return "";
  }
  function jhSideParts() {
    var j = state.jh, B = G.jhBonuses(state);
    var res = "", i;
    for (i = 0; i < G.JH_RES_SLOTS; i++) {
      var id = j.res[i], d = id && G.JH_ALLY_BY_ID[id];
      res += "<div class='jh-slot'>" + (d ? jhFace(d, "sm") + "<div><b>" + esc(d.name) + "</b> <span class='small muted'>" + esc(G.jhRealmName(j.allies[id].realm, j.allies[id].prog)) + "</span><div class='small ok'>" + jhPassiveTxt(d.passive, G.jhPassiveVal(state, id)) + "</div></div>" + jhBtn("unres", "×", i, false, "", "Send home") :
        "<span class='jh-face sm empty' aria-hidden='true'>居</span><div class='muted small'>Empty residence — open an ally and choose “Residence”</div>") + "</div>";
    }
    var S = G.jhSupportSpec(state), cd = j.comp && G.JH_ALLY_BY_ID[j.comp];
    var comp = "<div class='jh-slot'>" + (cd ? jhFace(cd, "sm") + "<div><b>" + esc(cd.name) + "</b> <span class='small muted'>" + esc(G.jhRealmName(j.allies[j.comp].realm, j.allies[j.comp].prog)) + "</span>" + (j.allies[j.comp].task ? " <span class='jh-warn small'>(away on a bounty: no support)</span>" : "") + "<div class='small'>" + esc(G.jhSupportText(S)) + "</div><div class='small muted'>+1 bond per minute together</div></div>" + jhBtn("uncomp", "×", "", false, "", "Dismiss") :
      "<span class='jh-face sm empty' aria-hidden='true'>伴</span><div class='muted small'>" + (S && S.demon ? esc(G.jhSupportText(S)) : "No companion yet — it fights beside you in Tribulation, the Nine Heavens and Secret Realms.") + " <button type='button' class='btn btn-ghost btn-sm' data-goto='" + (Object.keys(state.jh.allies || {}).length ? "roster" : "inn") + "'>" + (Object.keys(state.jh.allies || {}).length ? "Pick one" : "Visit the Inn") + " →</button>" + "</div>") + "</div>";
    var jobs = j.bounties.length ? j.bounties.map(function (b) {
      return "<div class='jh-job'><b>" + esc(b.name) + "</b> <span class='muted small'>" + b.party.map(function (id) { return esc(G.JH_ALLY_BY_ID[id].name); }).join(", ") + "</span><div class='bar'><div class='bar-fill " + (b.ok ? "jade-fill" : "") + "' style='width:" + ((1 - b.left / b.dur) * 100).toFixed(1) + "%'></div></div><span class='small muted'>" + jhDur(b.left) + " · " + (b.ok ? "success" : "partial") + " ×" + b.mult.toFixed(2) + "</span></div>";
    }).join("") : "<p class='muted small'>No allies out on contracts.</p>";
    var rep = "<table class='jh-reptab small'>" + G.JH_FACTIONS.map(function (f) {
      var v = G.jhRep(state, f.id), rk = G.jhRank(v), nx = G.jhRankNeed(rk + 1), pv = G.jhRankNeed(Math.max(0, rk));
      return "<tr class='" + (f.demonic ? "jh-demonic-row" : "") + (rk < 0 ? " hostile" : "") + "'><td>" + f.glyph + "</td><td>" + esc(f.name) + "</td><td><b>" + G.jhRankName(rk) + "</b></td><td class='muted'>" + fmt(Math.floor(v)) + (rk >= 0 ? " / " + fmt(Math.ceil(nx)) : "") + "</td><td><div class='bar thin'><div class='bar-fill' style='width:" + (rk >= 0 ? Math.min(100, (v - pv) / (nx - pv) * 100) : 0).toFixed(0) + "%'></div></div></td></tr>";
    }).join("") + "</table>" + (j.infamy > 0 ? "<div class='small jh-warn'>Infamy " + fmt(Math.floor(j.infamy)) + " (righteous reputation lost to the Blood Lotus; atonement returns it)</div>" : "");
    var news = j.news.slice(0, 12).map(function (n) { return "<li class='jh-n-" + esc(n.type) + "'>" + esc(n.msg) + "</li>"; }).join("") || "<li class='muted'>The rivers and lakes are calm.</li>";
    return { res: res, comp: comp, jobs: jobs, rep: rep, news: news };
  }
  function jhRosterHtml() {
    var j = state.jh, ids = Object.keys(j.allies);
    if (!ids.length) return "<p class='jh-empty'><span class='glyph' aria-hidden='true'>俠</span> No allies yet — " + G.JH_ALLIES.length + " heroes wander the Jianghu; the Inn is the place to start. <button type='button' class='btn btn-gold btn-sm' data-jh='loc' data-a='inn'>Visit the Inn →</button></p>";
    ids.sort(function (x, y) { return G.jhAllyE(state, y) - G.jhAllyE(state, x); });
    var known = ids.length + " / " + G.JH_ALLIES.length + " heroes";
    return "<p class='small muted'>" + known + " · allies train on their own (faster in a residence, with bond and pills) and break through realm after realm without limit — they can surpass you.</p><div class='jh-cards'>" + ids.map(function (id) {
      var d = G.JH_ALLY_BY_ID[id], a = j.allies[id], st = a.left ? "left you" : a.task ? "on a bounty" : j.res.indexOf(id) >= 0 ? "resident" : j.comp === id ? "companion" : "idle";
      return "<button type='button' class='jh-card " + jhRarCls(d) + (a.left ? " jh-left" : "") + "' data-jh='ally' data-a='" + id + "'>" + jhFace(d) + "<span class='jh-card-name'>" + esc(d.name) + "</span>" +
        "<span class='jh-card-sub small'>" + G.JH_ROLES[d.role].glyph + " " + esc(G.jhRealmName(a.realm, a.prog)) + (a.prog >= 1 ? " <b class='jh-ready'>突破!</b>" : "") + "</span>" +
        "<span class='bar thin'><span class='bar-fill jade-fill' style='width:" + (Math.min(1, a.prog) * 100).toFixed(0) + "%'></span></span><span class='jh-card-st small st-" + st.replace(/ /g, "-") + "'>" + st + " · bond " + G.jhBondLv(a) + "</span></button>";
    }).join("") + "</div>";
  }
  function jhAllyHtml(id) {
    var j = state.jh, d = G.JH_ALLY_BY_ID[id], a = j.allies[id];
    if (!d || !a) return "";
    var E = G.jhAllyE(state, id), JP = G.jhAllyJP(state, id), bl = G.jhBondLv(a), bn = G.jhBondNeed(bl + 1), bp = G.jhBondNeed(bl);
    var saved = j.comp; j.comp = a.left ? null : id; var S = G.jhSupportSpec(state); j.comp = saved;
    var Q = G.jhAllyQi(state, id), stEnd = Math.min(1, (Q.stage + 1) / 4);
    var trainLeft = a.prog >= 1 ? 0 : (1 - a.prog) * G.jhTrainSec(a.realm) / G.jhTrainMult(state, id), stLeft = a.prog >= 1 ? 0 : (stEnd - a.prog) * G.jhTrainSec(a.realm) / G.jhTrainMult(state, id);
    var chance = G.jhBreakChance(state, id), nextName = G.jhRealmBase(a.realm + 1);
    var bc = G.jhBreakCost(state, id), inRes = j.res.indexOf(id), fx = G.srFxSummary(a.gear);
    var h = "<button type='button' class='jh-close btn btn-ghost btn-sm' data-jh='close' aria-label='Close'>✕</button>";
    h += "<div class='jh-ally-top'>" + jhFace(d, "lg") + "<div><h2 id='jh-ally-name' class='jh-ally-name'>" + esc(d.name) + " <span class='muted'>" + esc(d.title) + "</span></h2><div class='jh-tags'>" + jhTags(d) + "</div>" +
      "<p class='jh-bio'>" + esc(d.bio) + "</p><p class='small muted'>“" + esc(d.trait) + "” · met in " + esc(G.JH_REGIONS[d.region].name) + "</p></div></div>";
    if (a.left) h += "<p class='jh-warn'>" + esc(d.name) + " left you over your Blood Lotus ties. Their gear is still with them. Win them back at " + esc(G.JH_REGIONS[d.region].name) + " (" + esc(G.JH_LOCS[d.where === "village" ? "village" : d.where].name) + ") once your Blood Lotus rank is below Friendly.</p>";
    h += "<div class='jh-ally-grid'><div class='jh-ally-col'>";
    h += "<h3>Cultivation 修</h3><div class='jh-realm'><b>" + esc(G.jhRealmBase(a.realm)) + "</b> · <b>" + esc(Q.stageName) + "</b>" +
      "<div class='jh-stages' aria-hidden='true'>" + G.JH_STAGES.map(function (nm, i) { return "<span class='jh-stage" + (i < Q.stage || Q.ready ? " done" : i === Q.stage ? " on" : "") + "'>" + nm.replace(" Stage", "") + "</span>"; }).join("") + "</div>" +
      "<div class='bar'><div class='bar-fill jade-fill' style='width:" + (Q.inStage * 100).toFixed(1) + "%'></div></div>" +
      "<div class='small'>Qi " + fmt(Q.qi) + " / " + fmt(Q.need) + " · " + (a.prog >= 1 ? "<b class='jh-ready'>Peak reached — ready to break through to " + esc(nextName) + "</b>" + (a.prog > 1 ? " (+" + Math.round((a.prog - 1) * 100) + "% banked)" : "") :
        jhDur(stLeft) + " to " + (Q.stage < 3 ? G.JH_STAGES[Q.stage + 1] : "the Peak's end") + " · " + jhDur(trainLeft) + " to the breakthrough") +
      " · speed ×" + G.jhTrainMult(state, id).toFixed(2) + " · breakthrough odds " + Math.round(chance * 100) + "%" + (a.bf ? " (" + a.bf + " failed)" : "") + "</div></div>";
    h += "<div class='small'>Strength <b>" + E.toFixed(2) + "</b> (" + esc(G.jhRealmName(a.realm, a.prog)) + " = " + (a.realm + Math.min(1, a.prog)).toFixed(2) + " on the realm ladder + " + G.JH_RARITY[d.rar].name.toLowerCase() + " " + G.JH_RARITY[d.rar].r + " + bond + gear) · Jianghu power <b>" + JP.toFixed(2) + "</b></div>";
    h += "<div class='jh-acts'>" + jhBtn("break", "Break through to " + esc(nextName) + (chance < 1 ? " · " + Math.round(chance * 100) + "%" : "") + " (" + fmt(bc.taels) + " taels" + (bc.have ? ", " + bc.have + "× " + esc(G.findMat(bc.mat).name) : "") + ")", id, !bc.ready || j.taels < bc.taels || a.left, "btn-gold",
      "Needs " + bc.need + "× " + G.findMat(bc.mat).name + " (have " + bc.have + "); each missing one costs extra taels") + "</div>";
    var items = Object.keys(j.items).filter(function (k) { return j.items[k] > 0 && ["wash", "jade", "blood", "soul", "wine", "tea"].indexOf(k) >= 0; });
    if (items.length && !a.left) h += "<div class='jh-acts'>" + items.map(function (k) { return jhBtn("use", G.JH_ITEMS[k].glyph + " " + esc(G.JH_ITEMS[k].name) + " ×" + j.items[k], id + "|" + k, false, G.JH_ITEMS[k].black ? "btn-ghost jh-dark" : "", G.JH_ITEMS[k].text); }).join("") + "</div>";
    h += "<h3>Bond 緣</h3><div class='small'>Bond level <b>" + bl + "</b><div class='bar thin'><div class='bar-fill' style='width:" + Math.min(100, (a.bx - bp) / (bn - bp) * 100).toFixed(0) + "%'></div></div>" + fmt(Math.floor(a.bx)) + " / " + fmt(Math.ceil(bn)) +
      " · +5% training per level · grows with bounties, arena wins, gifts and time as your companion</div>";
    h += "<h3>Signature skill 絕</h3><div class='small'><b>" + esc(d.sig.name) + "</b> — " + esc(d.sig.desc) + " <span class='muted'>(fights beside you in the Court Raids)</span></div>";
    h += "</div><div class='jh-ally-col'>";
    h += "<h3>Residence 居</h3><div class='small'>As a resident: <b class='ok'>" + jhPassiveTxt(d.passive, G.jhPassiveVal(state, id)) + "</b> <span class='muted'>(" + G.JH_PASSIVE[d.passive].b * 100 + "% × " + G.JH_RARITY[d.rar].m + (d.side === "demonic" ? " × 1.5 demonic" : "") + " × 1.3^" + E.toFixed(2) + ")</span>, trains 25% faster.</div>" +
      "<div class='jh-acts'>" + [0, 1, 2].map(function (i) { var o = j.res[i]; return jhBtn("res", inRes === i ? "Resident (slot " + (i + 1) + ")" : "Residence " + (i + 1) + (o ? " (replace " + esc(G.JH_ALLY_BY_ID[o].name) + ")" : ""), id + "|" + i, inRes === i || a.left); }).join("") + "</div>";
    h += "<h3>Companion 伴</h3><div class='small'>" + (S ? esc(G.jhSupportText(S)) : "—") + " <span class='muted'>(scales with this ally's realm vs yours — " + esc(G.jhRealmBase(a.realm)) + " vs " + esc(G.REALMS[state.realm].name) + ": ×1.25 per realm of difference, and its own realm-treasure worth)</span></div>" +
      "<div class='jh-acts'>" + jhBtn("comp", j.comp === id ? "Your companion" : "Make companion", id, j.comp === id || a.left) + "</div>";
    h += "<h3>Gear 器 <span class='muted small'>(any item; realm treasures at full tier and full effect)</span></h3>";
    h += G.SLOTS.map(function (sl) {
      var it = a.gear[sl], opts = state.inventory.filter(function (x) { return x.slot === sl; }).sort(function (x, y) { return G.itemScoreLog(y) - G.itemScoreLog(x); }).slice(0, 30);
      return "<div class='jh-gear'><span class='slot-label'>" + sl + "</span>" + (it ? "<div><span class='item-name r-" + it.rarity + "'>[" + esc(rarityName(it)) + "] " + esc(it.name) + "</span><div class='small'>" + esc(itemStatsText(it)) + "</div>" + itemFxHtml(it) + "</div>" + jhBtn("uneq", "Unequip", id + "|" + sl, a.left) : "<span class='muted small'>Empty</span>") +
        (opts.length && !a.left ? "<select class='jh-eq' data-jh-eq='" + id + "' aria-label='Equip a " + sl + " from your bag'><option value=''>Equip from bag…</option>" + opts.map(function (x) { return "<option value='" + esc(x.id) + "'>[" + esc(rarityName(x)) + "] " + esc(x.name) + (x.tier ? " · Tier " + fmt(x.tier) : "") + " · Lv " + x.level + "</option>"; }).join("") + "</select>" : "") + "</div>";
    }).join("");
    if (fx.on) h += "<div class='fx-line small'><span class='glyph'>寶</span><span>Realm gear on " + esc(d.name) + ": ATK ×" + fxMul(fx.atk) + ", HP ×" + fxMul(fx.hp) + (fx.text ? " (" + esc(fx.text) + ")" : "") + "</span></div>";
    h += "</div></div>";
    return h;
  }
  function jhOpenAlly(id) { jhAllyOpen = id; jhSig["jh-ally-card"] = null; $("jh-ally-modal").classList.remove("hidden"); renderJianghu(true); }
  function jhCloseAlly() { jhAllyOpen = null; $("jh-ally-modal").classList.add("hidden"); }
  function renderJianghu(force) {
    if (!G.jhOn(state)) return;
    var now = Date.now();
    if (!force && now - jhLastT < 500) { var tl = document.querySelector("#jh-strip .jh-taels"); if (tl) tl.textContent = fmt(state.jh.taels); return; }
    jhLastT = now;
    jhSet("jh-strip", jhStripHtml());
    jhSet("jh-regions", jhRegionsHtml());
    jhSet("jh-locs", jhLocsHtml());
    jhSet("jh-loc", jhLocHtml());
    var P = jhSideParts();
    jhSet("jh-res", P.res); jhSet("jh-comp", P.comp); jhSet("jh-jobs", P.jobs); jhSet("jh-rep", P.rep); jhSet("jh-news", P.news);
    jhSet("jh-roster", jhRosterHtml());
    if (jhAllyOpen) jhSet("jh-ally-card", jhAllyHtml(jhAllyOpen));
  }
  function jhAct(act, a) {
    var p = String(a || "").split("|"), ok = true, r;
    switch (act) {
      case "travel": ok = G.jhTravel(state, +p[0]); break;
      case "loc": jhLoc = p[0]; break;
      case "buy": ok = G.jhBuy(state, p[0], false); break;
      case "buyb": ok = G.jhBuy(state, p[0], true); break;
      case "talk": ok = G.jhTalk(state, p[0]); break;
      case "round": ok = G.jhBuyRound(state, p[0]); break;
      case "gift": ok = G.jhGiftHero(state, p[0], p[1]); break;
      case "duel": r = G.jhDuel(state, p[0]); if (r && !r.won) makeToast("鬥", "Duel lost", G.JH_ALLY_BY_ID[p[0]].name, "Your power " + r.me.toFixed(2) + " vs " + r.them.toFixed(2) + " — grow stronger and return", "jianghu", "toast-jh"); break;
      case "recruit": ok = G.jhRecruit(state, p[0]); if (ok) makeToast(G.JH_ALLY_BY_ID[p[0]].glyph, "A new ally", G.JH_ALLY_BY_ID[p[0]].name, G.JH_ALLY_BY_ID[p[0]].title, "jianghu", "toast-jh"); break;
      case "dispatch": ok = G.jhDispatch(state, p[0], +p[1], G.jhBestParty(state, 3)); break;
      case "quest": ok = G.jhDoQuest(state, p[0], +p[1]); break;
      case "join": ok = G.jhJoinSect(state, p[0]); break;
      case "leave": ok = G.jhLeaveSect(state); break;
      case "atone": ok = G.jhAtone(state); break;
      case "arena": r = G.jhArenaFight(state); ok = !!r; break;
      case "ally": jhOpenAlly(p[0]); return;
      case "close": jhCloseAlly(); return;
      case "unres": ok = G.jhSetRes(state, +p[0], null); break;
      case "uncomp": ok = G.jhSetComp(state, null); break;
      case "res": ok = G.jhSetRes(state, +p[1], p[0]); break;
      case "comp": ok = G.jhSetComp(state, p[0]); break;
      case "break": ok = G.jhBreak(state, p[0]); if (!ok && state.jh.lastBreak && state.jh.lastBreak.id === p[0] && !state.jh.lastBreak.ok) { state.jh.lastBreak = null; makeToast("劫", "Breakthrough failed", G.JH_ALLY_BY_ID[p[0]].name, "The rite fails — half the taels return; the next attempt is 20% likelier", "jianghu", "toast-jh"); ok = true; } break;
      case "use": ok = G.jhUseItem(state, p[1], p[0]); break;
      case "uneq": ok = G.jhUnequipAlly(state, p[0], p[1]); if (!ok) makeToast("器", "Bag full", "Make room first", "Your bag has no free slot", "jianghu", "toast-jh"); break;
    }
    render(true); renderJianghu(true);
  }
  function wireJianghu() {
    function onClick(e) {
      var b = e.target.closest("[data-jh]");
      if (!b || b.disabled) return;
      jhAct(b.getAttribute("data-jh"), b.getAttribute("data-a"));
    }
    $("view-jianghu").addEventListener("click", onClick);
    $("jh-ally-modal").addEventListener("click", function (e) { if (e.target.id === "jh-ally-modal") { jhCloseAlly(); return; } onClick(e); });
    $("jh-ally-modal").addEventListener("change", function (e) {
      var s = e.target.closest("select[data-jh-eq]"); if (!s || !s.value) return;
      G.jhEquipAlly(state, s.getAttribute("data-jh-eq"), s.value); render(true); renderJianghu(true);
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && jhAllyOpen) jhCloseAlly(); });
    $("tab-jianghu").addEventListener("click", function () { showTab("jianghu"); });
    window.__idleJhAlly = function (id) { if (id) jhOpenAlly(id); else jhCloseAlly(); }; // test hook (ally detail)
    window.__idleJhLoc = function (l) { jhLoc = l; renderJianghu(true); }; // test hook (location)
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    $("meditate").addEventListener("click", function (ev) {
      var g = G.meditate(state);
      var x = ev.clientX || ($("meditate").getBoundingClientRect().left + 85);
      var y = ev.clientY || ($("meditate").getBoundingClientRect().top + 60);
      floatText(x, y - 10, "+" + fmt(g));
      render(false);
    });
    $("breakthrough").addEventListener("click", doBreakthrough);
    $("alch-breakthrough").addEventListener("click", doBreakthrough);
    $("bt-checklist").addEventListener("click", onChecklistClick);
    $("alch-checklist").addEventListener("click", onChecklistClick);
    $("view-alchemy").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".pc-refine");
      if (b && G.startRefine(state, b.dataset.refine)) { pillSig = ""; render(true); }
    });
    $("furnace-cancel").addEventListener("click", function () { if (G.cancelRefine(state)) { pillSig = ""; render(true); } });
    $("stage-prev").addEventListener("click", function () { G.setStage(state, state.combat.stage - 1); state.combat.autoPush = false; render(true); });
    $("stage-next").addEventListener("click", function () { G.setStage(state, state.combat.stage + 1); render(true); });
    $("auto-push").addEventListener("change", function (e) { state.combat.autoPush = e.target.checked; });
    $("stage-best").addEventListener("click", function () {
      if (G.goBestStage(state)) G.addLog(state, "You return to your frontier, stage " + stageNum(state.combat.stage) + (state.combat.autoPush ? " (Push stages on)." : " (Push stages off: holding it)."));
      render(true);
    });
    $("stage-eff").addEventListener("click", function () {
      var r = effStage(true);
      if (G.goEfficientStage(state, r)) G.addLog(state, "You settle in to farm stage " + stageNum(r.stage) + ": ~" + G.formatLog(r.est.rateLog) + " stones/s, the best rate you can hold at your power (Push stages off).");
      render(true);
    });
    // Tribulation automation switches carry their rule as a tooltip (inline and in the Achievements perk list)
    document.querySelectorAll(".switch[data-perk]").forEach(function (sw) {
      var p = G.findPerk(sw.dataset.perk);
      if (p && p.trib) { sw.title = p.name + " — " + p.desc; sw.querySelector("input").setAttribute("aria-description", p.desc); }
    });
    // perk switches (inline + Achievements tab share data-perk and stay in sync)
    document.addEventListener("change", function (e) {
      var sw = e.target.closest && e.target.closest(".switch[data-perk]");
      if (!sw) return;
      var id = sw.dataset.perk;
      if (G.setPerkToggle(state, id, e.target.checked)) {
        G.addLog(state, G.findPerk(id).name + (e.target.checked ? " enabled." : " disabled."));
        render(true);
      }
    });
    $("tab-cultivate").addEventListener("click", function () { showTab("cultivate"); });
    $("tab-achievements").addEventListener("click", function () { showTab("achievements"); });
    $("tab-alchemy").addEventListener("click", function () { showTab("alchemy"); });
    $("tab-tribulation").addEventListener("click", function () { showTab("tribulation"); });
    document.querySelector(".tabs").addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        var vis = visibleTabs(), i = vis.indexOf(currentTab);
        var next = e.key === "Home" ? vis[0] : e.key === "End" ? vis[vis.length - 1] :
          vis[(i + (e.key === "ArrowRight" ? 1 : vis.length - 1)) % vis.length];
        showTab(next, true);
      }
    });
    // Tribulation sub-tabs (Arena / Immortal Ascension)
    $("sub-arena").addEventListener("click", function () { showSub("arena"); });
    $("sub-asc").addEventListener("click", function () { showSub("asc"); });
    $("sub-nh").addEventListener("click", function () { showSub("nh"); });
    document.querySelector("#view-tribulation .trib-subtabs").addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      var subs = ["arena", "asc", "nh"], i = subs.indexOf(tribSub);
      showSub(subs[(i + (e.key === "ArrowRight" ? 1 : 2)) % 3]);
      $("sub-" + tribSub).focus();
    });
    document.querySelector(".asc-tabs").addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      var panes = ["meridians", "physique", "decrees", "awaken"], i = panes.indexOf(ascPane);
      ascPane = panes[(i + (e.key === "ArrowRight" ? 1 : 3)) % 4];
      render(true);
      document.querySelector(".asc-tab[data-pane='" + ascPane + "']").focus();
    });
    // Heavenly Tribulation controls
    $("trib-start").addEventListener("click", function () {
      var f = state.trib.fight;
      if (f && !f.done) G.retreatTribFight(state);
      else { G.startTribFight(state); tribViewTier = 0; }
      render(true);
    });
    $("trib-tier-prev").addEventListener("click", function () { tribViewTier = Math.max(1, curViewTier() - 1); render(true); });
    $("trib-tier-next").addEventListener("click", function () { tribViewTier = Math.min(maxTier(), curViewTier() + 1); render(true); });
    $("trib-auto-retry").querySelector("input").addEventListener("change", function (e) { state.trib.autoRetry = e.target.checked; render(true); });
    $("trib-hold").querySelector("input").addEventListener("change", function (e) { state.trib.holdBack = e.target.checked; render(true); });
    $("trib-portrait-img").addEventListener("error", function () { $("trib-portrait").classList.add("no-art"); });
    $("trib-portrait-img").addEventListener("load", function () { $("trib-portrait").classList.remove("no-art"); });
    // ?dev=1 only: quick unlock for testing (hidden otherwise)
    if (/[?&]dev=1(&|$)/.test(location.search)) {
      $("dev-tools").classList.remove("hidden");
      $("dev-stage").addEventListener("click", function () {
        state.combat.maxStage = Math.max(state.combat.maxStage, G.TRIB_UNLOCK_STAGE);
        if (G.checkTribUnlock(state)) toastTribUnlock();
        toastUnlocks(G.checkAchievements(state));
        render(true);
      });
      $("dev-essence").addEventListener("click", function () { state.trib.essence += 1000; render(true); });
      $("dev-ladder").addEventListener("click", function () {
        state.combat.maxStage = Math.max(state.combat.maxStage, G.TRIB_UNLOCK_STAGE);
        if (G.checkTribUnlock(state)) toastTribUnlock();
        state.trib.ladder = Math.max(state.trib.ladder, G.ASC_UNLOCK_LADDER);
        state.trib.selected = Math.min(state.trib.selected, state.trib.ladder);
        toastUnlocks(G.checkAchievements(state));
        if (G.checkAscUnlock(state)) toastAscUnlock();
        render(true);
      });
      $("dev-marks").addEventListener("click", function () { if (state.trib.asc) { state.trib.asc.marksBonus += 100; render(true); } });
      $("dev-raid").addEventListener("click", function () { // win the selected Court Raid at once (starts it if needed)
        if (!G.raidsUnlocked(state)) { state.nh.unlocked = true; state.nh.best = Math.max(state.nh.best, 10); }
        var f = state.nh.raid && !state.nh.raid.done ? state.nh.raid : G.startRaid(state, G.raid2(state).sel);
        if (f) { f.eHp = 1; f.shield = 0; G.addLog(state, "dev: the Court yields.", "trib"); }
        render(true);
      });
      $("dev-merit").addEventListener("click", function () { state.nh.merit += 10000; render(true); });
      $("dev-mats").addEventListener("click", function () {
        G.MATERIALS.forEach(function (m) { G.addMat(state, m.id, 10); });
        G.addLog(state, "dev: +10 of every material.", "alch");
        toastUnlocks(G.checkAchievements(state));
        render(true);
      });
    }
    $("sell-worse").addEventListener("click", function () {
      var r = G.sellWorse(state);
      if (r.count) G.addLog(state, "Sold " + r.count + " inferior item(s) for " + fmt(r.stones) + " stones.");
      render(true);
    });
    $("btn-save").addEventListener("click", save);
    $("btn-export").addEventListener("click", function () {
      save();
      showModal({ title: "Export Save", html: "<p class='muted'>Copy this jade slip and keep it safe.</p>", text: G.exportSave(state), readOnly: true, okLabel: "Done" });
    });
    $("btn-import").addEventListener("click", function () {
      showModal({ title: "Import Save", html: "<p class='muted'>Paste an exported save string. This replaces your current progress.</p>", text: "", okLabel: "Import", cancel: true,
        onOk: function () {
          try {
            state = G.importSave($("modal-text").value);
            G.addLog(state, "Save imported.");
            if (G.checkTribUnlock(state)) toastTribUnlock();
            toastUnlocks(G.takeEndlessLoaded(state).concat(G.takeTribAutoLoaded(state), G.checkAchievements(state)));
            if (G.checkAscUnlock(state)) toastAscUnlock();
            if (G.checkNhUnlock(state)) toastNhUnlock();
            if (G.checkSrUnlock(state)) toastSrUnlock();
            toastMigrated9();
            save(); render(true);
          } catch (e) { alert("That save string is invalid."); return false; }
        } });
    });
    $("btn-reset").addEventListener("click", function () {
      showModal({ title: "Reset Progress?", html: "<p>This erases <strong>all</strong> progress permanently — qi, realms, stones and gear.</p>", okLabel: "Reset everything", cancel: true,
        onOk: function () {
          try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
          state = G.createState();
          G.addLog(state, "You begin anew beneath the old pine.", "realm");
          save(); render(true);
        } });
    });
    $("modal-ok").addEventListener("click", function () {
      var cb = modalOk;
      if (cb && cb() === false) return;
      hideModal();
    });
    $("modal-cancel").addEventListener("click", hideModal);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !$("modal").classList.contains("hidden")) hideModal();
    });
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", function () { if (document.hidden) save(); });
  }

  // ------------------------------------------------------------------ v9.5 Unified Combat 武: hotbars, companion frame, Combat Book
  var CB_HOSTS = { main: "cb-bar-main", trib: "cb-bar-trib", nh: "cb-bar-nh", sr: "cb-bar-sr" };
  var CB_TABS = ["def", "main", "trib", "nh", "sr", "raid"];
  var cbSig = {}, cbBookOpen = false, cbTab = "def", cbFilter = "";
  function cbEsc(s) { return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function cbModeLabel(m) { return G.CB_MODE_NAME[m] || m; }
  function cbHostVisible(el) { return !!el && el.offsetParent !== null; }
  function cbUpliftText(F) { var l = Math.log10(Math.max(1, F || 1)); return l > 0.0005 ? "+" + l.toFixed(3) + " log (×" + F.toFixed(2) + ")" : "standard"; }
  /* The static bar (no live fight): the loadout this mode would use. */
  function cbStaticSkills(mode) {
    var B = G.cbBuild(state, mode);
    return B.all.map(function (id) { var k = B.sk[id]; return { id: id, g: k.s.g, n: k.s.n, el: k.s.el, role: k.s.role, ult: !!k.s.ult, nat: k.nat, extra: B.extra.indexOf(id) >= 0, lv: k.lv, cd: 0, cdMax: k.cd, cost: k.nat ? 0 : k.cost, ready: false, queued: false }; });
  }
  /* skill-button name size class: long names step down a size so they fit two lines without breaking words */
  /* v9.5 polish: procedural ink-brush icons (fx.js) for skills, companions and statuses; the glyph is the fallback without fx.js */
  var FX = window.InkFX || null;
  var MARK_G = { sword: "劍", star: "星", thunder: "雷", frost: "霜", flame: "炎" };
  var ALLY_ROLE = { blade: "burst", vanguard: "defense", healer: "heal", sage: "debuff", strategist: "buff" };
  function allyIcon(g, sz) { var a = null; (G.JH_ALLIES || []).some(function (x) { if (x.glyph === g) { a = x; return true; } return false; }); if (!FX) return cbEsc(g || "江"); return FX.icon({ id: "ally-" + (a ? a.id : g), g: g || "江", el: a ? a.elem : null, role: a ? (ALLY_ROLE[a.role] || "buff") : "buff", kind: "ally", size: sz || 22 }); }
  function skIcon(id, sz) { var d = G.RAID_SK[id]; if (!d) return ""; return FX ? FX.icon({ id: id, g: d.g, el: d.el, role: d.role, ult: !!d.ult, size: sz || 30 }) : d.g; }
  function stIcons(list) {
    if (!list || !list.length) return "";
    return list.map(function (x) {
      var D = FX && FX.STATUS[x.k] || { n: x.k, s: "good" }, nm = x.k === "aura" ? (FX ? FX.EL_N[x.el] || x.el : x.el) + " aura" : x.k === "mark" ? x.m + " marks" : D.n;
      var ic = FX ? FX.statusIcon(x.k, x.k === "aura" ? { el: x.el, g: "氣" } : x.k === "mark" ? { g: MARK_G[x.m] || "印" } : null) : "";
      var tail = x.n > 1 || x.k === "evade" || x.k === "mark" || x.k === "curse" ? "×" + x.n : x.t > 0 ? Math.ceil(x.t) + "s" : "";
      return "<span class='st-ic st-" + (x.k === "aura" ? "foe" : D.s || "good") + "' title='" + cbEsc(nm + (x.t > 0 ? " — " + x.t.toFixed(1) + " s" : "") + (x.n > 1 ? " ×" + x.n : "")) + "'>" + ic + (tail ? "<i>" + tail + "</i>" : "") + "</span>";
    }).join("");
  }
  function r2NameCls(n) { n = String(n || ""); return n.length > 21 ? " r2-sn-xl" : n.length > 15 ? " r2-sn-l" : ""; }
  function cbRenderBar(mode) {
    var host = $(CB_HOSTS[mode]); if (!cbHostVisible(host)) return;
    var F = G.cbFeat(state);
    if (!F.on) { var lk = "<div class='cb-bar cb-locked'><span class='glyph'>武</span> <b>Combat Book</b> <span class='small muted'>" + cbEsc(G.cbUnlockNext(state)) + "</span></div>"; if (cbSig[mode] !== lk) { cbSig[mode] = lk; host.innerHTML = lk; } return; }
    var V = G.cbView(state, mode), live = !!V, sk = live ? V.skills : cbStaticSkills(mode);
    var isBoss = mode === "main" && G.getEnemy(state.combat.stage).boss, ctl = mode === "main" ? !!state.cb.bossCtl : false;
    var manualOk = live && (mode !== "main" || (ctl && isBoss));
    var autoOn = mode === "main" ? !ctl : state.cb.auto[mode] !== false;
    var head = "<div class='cb-bar-head'><span class='glyph'>武</span><b>" + (mode === "main" ? "Battle Scroll" : "Combat Book") + "</b><span class='small muted cb-mode'>" + cbEsc(cbModeLabel(mode)) +
      (G.cbInherits(state, mode) ? " · Default loadout" : " · own loadout") + "</span>" +
      (mode === "main" ? "<label class='toggle small cb-bossctl' title='Stage farming is Scroll-only; on boss stages you can take the bar'><input type='checkbox' data-cbboss='1'" + (ctl ? " checked" : "") + " /> Take control on boss stages</label>"
        : "<label class='toggle small cb-auto'><input type='checkbox' data-cbauto='" + mode + "'" + (autoOn ? " checked" : "") + " /> Battle Scroll</label>") +
      "<button type='button' class='btn btn-ghost btn-sm' data-cbbook='" + mode + "'>卷 Book</button></div>";
    var struct = mode + "|" + live + "|" + sk.map(function (s) { return s.id + ":" + s.lv; }).join(",") + "|" + ctl + "|" + autoOn + "|" + isBoss + "|" + (V && V.jhs ? V.jhs.n : "") + "|" + G.cbInherits(state, mode);
    if (cbSig[mode] !== struct) {
      cbSig[mode] = struct;
      var btns = sk.map(function (s, i) {
        var k = mode === "main" ? "" : (s.ult ? "U" : String(i + 1));
        return "<button type='button' class='r2-sk cb-sk r2-role-" + s.role + (s.ult ? " r2-ult" : "") + (s.nat ? " cb-nat" : "") + "' data-cbq='" + s.id + "' data-mode='" + mode + "' title='" + cbEsc(s.n + " — Lv " + s.lv + (s.nat ? " · " + cbModeLabel(mode) + " technique (free, own cooldown)" : " · " + s.cost + " HQ") + (s.extra ? " · always at hand" : "")) + "'>" +
          (k ? "<span class='r2-kk'>" + k + "</span>" : "") + "<span class='r2-sg'>" + skIcon(s.id) + "</span><span class='r2-sn" + r2NameCls(s.n) + "'>" + cbEsc(s.n) + "</span><span class='small r2-sc'>" + (s.nat ? "native" : "<b>" + s.cost + "</b><i>HQ</i>") + "</span>" + r2ElTag(s.el) + "<span class='r2-cdt'></span></button>";
      }).join("") || "<p class='hint small'>No techniques slotted — open the Book.</p>";
      host.innerHTML = "<div class='cb-bar cb-bar-" + mode + (live ? " live" : "") + "'>" + head +
        "<div class='cb-tele hidden' data-cbtele='1'><span class='cb-tele-n'>⚠ </span><div class='bar cb-tele-bar'><div class='bar-fill'></div></div><span class='cb-tele-t small'></span></div>" +
        "<div class='r2-hq cb-hq'><span class='r2-bl small'>Heavenly Qi 天氣</span><div class='bar r2-hqbar'><div class='bar-fill'></div></div><span class='r2-bv small'></span></div>" +
        "<div class='cb-st' aria-label='Effects on you and on the foe'><span class='cb-st-me'></span><span class='cb-st-foe'></span></div>" +
        "<div class='r2-hotbar cb-hotbar' role='toolbar' aria-label='" + cbEsc(cbModeLabel(mode)) + " techniques'>" + btns + "</div>" +
        "<div class='cb-foot small'><span class='cb-party hidden'></span><span class='cb-note muted'></span></div></div>";
    }
    // per-frame updates
    var bar = host.firstChild;
    var hqf = bar.querySelector(".cb-hq .bar-fill"), hqt = bar.querySelector(".cb-hq .r2-bv");
    var hq = live ? V.hq : 50; if (hqf) hqf.style.width = Math.max(0, Math.min(100, hq)) + "%"; if (hqt) hqt.textContent = Math.round(hq) + "/100";
    Array.prototype.forEach.call(bar.querySelectorAll("button[data-cbq]"), function (b, i) {
      var s = sk[i]; if (!s) return;
      var frac = s.cd > 0 ? Math.min(1, s.cd / Math.max(s.cdMax, s.cd, 0.1)) : 0;
      b.style.setProperty("--cd", (frac * 360).toFixed(1) + "deg");
      b.querySelector(".r2-cdt").textContent = s.cd > 0.05 ? Math.ceil(s.cd) : "";
      b.classList.toggle("ready", !!s.ready); b.classList.toggle("queued", !!s.queued);
      b.classList.toggle("noqi", live && !s.nat && s.cost > hq && !(s.cd > 0));
      b.classList.toggle("oncd", s.cd > 0.05);
      b.disabled = !manualOk;
    });
    cbViews[mode] = V;
    var stm = bar.querySelector(".cb-st-me"), stf = bar.querySelector(".cb-st-foe"), sm = live ? stIcons(V.me) : "", sf = live ? stIcons(V.foe) : "";
    if (stm && stm.__s !== sm) { stm.__s = sm; stm.innerHTML = sm; }
    if (stf && stf.__s !== sf) { stf.__s = sf; stf.innerHTML = sf; }
    var tel = bar.querySelector("[data-cbtele]"), T = live ? V.tele : null;
    tel.classList.toggle("hidden", !T); tel.classList.toggle("soon", !!(T && T.left < 0.6));
    if (T) { tel.querySelector(".cb-tele-n").textContent = "⚠ " + T.name + (T.unstop ? " (unstoppable — guard!)" : " — interrupt or guard"); tel.querySelector(".bar-fill").style.width = Math.max(0, Math.min(100, 100 * (1 - T.left / Math.max(T.dur, T.left, 0.1)))) + "%"; tel.querySelector(".cb-tele-t").textContent = T.left.toFixed(1) + "s"; }
    var pty = bar.querySelector(".cb-party"), J = live ? V.jhs : null;
    pty.classList.toggle("hidden", !J);
    if (J) { var ph = "<span class='glyph r2-ai'>" + allyIcon(J.g) + "</span> <b>" + cbEsc(J.n) + "</b> — " + cbEsc(J.sn || J.r) + " <span class='muted'>· again in " + Math.ceil(J.next) + "s</span>"; if (pty._h !== ph) { pty._h = ph; pty.innerHTML = ph; } }
    var note = bar.querySelector(".cb-note");
    note.textContent = live ? (mode === "main" ? (ctl && isBoss ? "Boss stage: your bar — click to queue" : "Scroll-driven stream · cooldowns carry between foes") + " · build " + cbUpliftText(V.F) + (V.log && V.log[0] ? " · " + V.log[0].msg : "")
      : (V.auto ? "Scroll casting" : "Manual — click or keys 1–8 / U") + " · build " + cbUpliftText(V.F)) : "Loadout for the next fight";
  }
  var cbViews = {};
  var AUDIO = window.InkAudio || null; // AAA Phase 4: the Wuxia soundscape (render-only)
  var fxMainMv = null, STAGE = window.InkStage || null; // AAA Phase 2: the animated ink stage (render-only)
  function fxR(a, b) { a = Number(a); b = Number(b); return isFinite(a) && isFinite(b) && b > 0 ? Math.max(0, Math.min(1, a / b)) : 1; }
  function fxParty(V) { var J = V && V.jhs; return J ? [{ n: J.n, g: J.g, role: J.r, el: "cycle" }] : []; }
  /* v9.5 polish: the FX surfaces (one per combat mode) diffed by InkFX each frame; only the one on screen draws */
  var fxEls = {};
  function fxEl(k, sel) { var e = fxEls[k]; if (e && e.isConnected) return e; e = document.querySelector(sel); fxEls[k] = e; return e; }
  function fxShown(el) { return !!(el && el.offsetParent !== null); }
  function fxTele(V) { return V && V.tele ? { left: V.tele.left, dur: V.tele.dur, unstop: V.tele.unstop } : null; }
  function fxFrame() {
    if (!FX) return;
    var S = [], c = state.combat, K = c.cbk, rlmF = state.realm / Math.max(1, G.REALMS.length - 1);
    var mf = fxEl("mainFoe", "#enemy-portrait"), mm = fxEl("mainMe", "#view-cultivate .fighter.player");
    var mfast = !G.getEnemy(c.stage).boss && c.kills > 0;
    S.push({ key: "main", mode: "main", f: c, shown: currentTab === "cultivate" && cultSub === "cult" && fxShown(mf), foe: mf, me: mm, bar: $("cb-bar-main"),
      foeHp: c.respawn > 0 ? 0 : c.enemyHp, meHp: c.playerHp, meMax: c.cbx ? c.cbx.pHp : 0, kills: c.kills, evade: K ? K.evade : undefined, tele: fxTele(cbViews.main), fast: mfast,
      foeR: fxMainMv ? fxMainMv.e : 1, meR: fxMainMv ? fxMainMv.p : 1, boss: !!(fxMainMv && fxMainMv.boss), tier: c.stage, realmF: rlmF });
    var tf = state.trib.fight;
    if (tf) S.push({ key: "trib", mode: "trib", f: tf, shown: currentTab === "tribulation" && fxShown(fxEl("tribFoe", "#trib-portrait")), foe: fxEl("tribFoe", "#trib-portrait"), me: fxEl("tribMe", ".trib-player"), bar: $("cb-bar-trib"),
      foeHp: tf.bossHp, shield: tf.shield, meHp: tf.playerHp, meMax: tf.playerMax, evade: tf.cbk ? tf.cbk.evade : undefined, dead: tf.done && tf.won, tele: fxTele(cbViews.trib),
      foeR: fxR(tf.bossHp, tf.bossMax), meR: fxR(tf.playerHp, tf.playerMax), boss: true, major: true, winTitle: "Tribulation Overcome", winSub: tf.n || "", winKey: "trib:" + (tf.n || "") + ":" + (state.trib.ladder || 0), tier: state.trib.ladder || 0, realmF: rlmF, party: fxParty(cbViews.trib) });
    var nf = state.nh.fight;
    if (nf) S.push({ key: "nh", mode: "nh", f: nf, shown: currentTab === "tribulation" && fxShown(fxEl("nhFoe", "#nh-portrait")), foe: fxEl("nhFoe", "#nh-portrait"), me: fxEl("nhMe", "#nh-view .fighter.player") || ($("nh-player-bar") && $("nh-player-bar").closest(".fighter")), bar: $("cb-bar-nh"),
      foeHp: nf.eHp, shield: nf.shield, meHp: nf.pHp, meMax: nf.pMax, phase: nf.phase, dead: nf.done && nf.won, evade: nf.cbk ? nf.cbk.evade : undefined, tele: fxTele(cbViews.nh),
      foeR: fxR(nf.eHp, nf.eMax), meR: fxR(nf.pHp, nf.pMax), boss: nf.enrageAt < nf.limit, major: nf.enrageAt < nf.limit, winTitle: "Heavenly Lord Defeated", winKey: "nh:" + (nf.F || 0), tier: Math.floor((nf.F || 0) / 10), realmF: rlmF, party: fxParty(cbViews.nh) });
    var run = state.sr && state.sr.run, sf = run && run.fight;
    if (sf) S.push({ key: "sr", mode: "sr", f: sf, shown: currentTab === "cultivate" && cultSub === "sr" && fxShown(fxEl("srFoe", "#sr-portrait")), foe: fxEl("srFoe", "#sr-portrait"), me: fxEl("srMe", ".sr-vitals"), bar: $("cb-bar-sr"),
      foeHp: sf.hp, meHp: run.hp, meMax: G.srMaxHp(run), phase: sf.phase, phase0: 1, dead: sf.done && sf.hp <= 0, evade: sf.cbk ? sf.cbk.evade : undefined, tele: fxTele(cbViews.sr),
      foeR: fxR(sf.hp, sf.max), meR: fxR(run.hp, G.srMaxHp(run)), boss: sf.kind === "boss" || sf.kind === "elite", major: sf.kind === "boss", winTitle: "Realm Lord Slain", winSub: sf.name || "", winKey: "sr:" + (run.realm || "") + ":" + (sf.name || ""), tier: 0, realmF: rlmF, party: fxParty(cbViews.sr) });
    var rf = state.nh.raid;
    if (rf) S.push({ key: "raid", mode: "raid", f: rf, shown: currentTab === "tribulation" && fxShown(fxEl("raidFoe", "#raid-portrait")), foe: fxEl("raidFoe", "#raid-portrait"), me: fxEl("raidMe", "#r2-party-wrap"), bar: $("raid-skills"),
      foeHp: rf.eHp, shield: rf.shield, meHp: rf.pHp, meMax: rf.pMax, phase: rf.phase, dead: rf.done && rf.won, evade: rf.evade,
      tele: rf.cast && !rf.done && /nuke|cleave/.test(rf.cast.c) ? { left: Math.max(0, rf.cast.dur - rf.cast.t), dur: rf.cast.dur, unstop: !!rf.cast.unstop } : null,
      teleKind: rf.cast ? rf.cast.c : "", teleSide: rf.cast && rf.cast.c === "cleave" ? rf.cast.side : "", side: rf.side,
      foeR: fxR(rf.eHp, rf.eMax), meR: fxR(rf.pHp, rf.pMax), boss: true, major: true, winTitle: "Court Raid Cleared", winKey: "raid:" + (rf.raidId || rf.id || "") + ":" + (rf.lv || 0), tier: 0, realmF: rlmF,
      party: (rf.allies || []).map(function (a) { return { n: a.n, g: a.g, role: a.role, el: a.el, down: !!a.down }; }) });
    renderBreakdowns();
    if (AUDIO) AUDIO.global({ realm: state.realm, who: state, log: state.log && state.log[0] });
    if (STAGE) STAGE.global({ realm: state.realm, name: G.REALMS[state.realm] ? G.REALMS[state.realm].name : "", who: state });
    FX.frame(S, G);
  }
  function wireFx() {
    if (!FX) return;
    FX.fmt = fmt;
    // engine FX events only from the fights on screen (sims and estimators never draw)
    G.vfxOn(true, function (f) { return !!f && (f === state.combat || f === state.trib.fight || f === state.nh.fight || f === state.nh.raid || !!(state.sr && state.sr.run && f === state.sr.run.fight)); });
    var sel = $("fx-level"), sh = $("fx-shake");
    if (sel) { sel.value = FX.level(); sel.addEventListener("change", function () { FX.setLevel(sel.value); if (sh) sh.disabled = sel.value !== "full"; if (STAGE) STAGE.refresh(); }); }
    if (sh) { sh.checked = FX.shakeOn(); sh.disabled = FX.level() !== "full"; sh.addEventListener("change", function () { FX.setShake(sh.checked); }); }
    window.__idleFx = FX; // test hook
    var stSel = $("stage-mode");
    if (STAGE && stSel) { stSel.value = STAGE.mode(); stSel.addEventListener("change", function () { STAGE.setMode(stSel.value); }); } else if (stSel) stSel.disabled = true;
    window.__idleStage = STAGE; // test hook
    wireAudio();
    wireTel();
    document.addEventListener("click", function (e) { var b = e.target.closest ? e.target.closest("[data-goto]") : null; if (b && !b.disabled) { e.preventDefault(); goTo(b.getAttribute("data-goto")); } });
  }
  function wireAudio() { // AAA Phase 4: footer sound controls (per-browser settings, never the save)
    var A = window.InkAudio, box = $("audio-settings"); if (!box) return;
    if (!A) { box.classList.add("hidden"); return; }
    var st = A.settings(), mute = $("au-mute");
    function paint() { var s = A.settings(); mute.classList.toggle("on", !s.muted); mute.setAttribute("aria-pressed", s.muted ? "true" : "false"); mute.textContent = s.muted ? "Sound off" : "Sound on"; mute.title = s.muted ? "Unmute all sound" : "Mute all sound";
      $("au-sfx-vol").disabled = !s.sfx; $("au-music-vol").disabled = !s.music; ["au-master", "au-sfx-vol", "au-music-vol"].forEach(function (id) { var e = $(id); e.style.setProperty("--v", e.value + "%"); }); }
    $("au-master").value = Math.round(st.master * 100); $("au-sfx-vol").value = Math.round(st.sfxVol * 100); $("au-music-vol").value = Math.round(st.musicVol * 100);
    $("au-sfx").checked = st.sfx; $("au-music").checked = st.music;
    mute.addEventListener("click", function () { A.unlock(); A.toggleMute(); paint(); });
    [["au-master", "master"], ["au-sfx-vol", "sfxVol"], ["au-music-vol", "musicVol"]].forEach(function (p) { $(p[0]).addEventListener("input", function (e) { A.set(p[1], e.target.value / 100); paint(); }); });
    $("au-sfx-vol").addEventListener("change", function () { A.play("metal"); });
    $("au-sfx").addEventListener("change", function (e) { A.unlock(); A.set("sfx", e.target.checked); paint(); });
    $("au-music").addEventListener("change", function (e) { A.unlock(); A.set("music", e.target.checked); paint(); });
    paint();
    window.__idleAudio = A; // test hook
  }
  /* AAA Phase 5: Combat Breakdown — per-fight telemetry kept in memory (never saved; render-only). */
  var TEL = window.InkTel || null, TELS = {}, TEL_MODES = ["trib", "nh", "sr", "raid"], TEL_AFTER = { trib: "trib-log", nh: "nh-log", sr: "sr-flog", raid: "raid-log" };
  var TEL_TITLE = { trib: "Tribulation", nh: "Nine Heavens", sr: "Secret Realm", raid: "Court Raid" }, telLastPaint = 0;
  function telFight(m) { return m === "trib" ? state.trib.fight : m === "nh" ? state.nh.fight : m === "sr" ? (state.sr && state.sr.run && state.sr.run.fight) || null : m === "raid" ? state.nh.raid : null; }
  function telRec(m) {
    var f = telFight(m), r = TELS[m];
    if (!f) return r || null;
    if (!r || r.f !== f) {
      if (r && r.T && (r.T.time > 0 || r.T.dealt > 0)) TELS[m + "$last"] = r; // keep the finished fight for the card
      r = TELS[m] = { f: f, T: TEL.create({ mode: m }), sig: "" };
      var J = f.jhs; if (J && J.open > 0 && J.n && m !== "raid") TEL.opener(r.T, J.n, J.open);
    }
    return r;
  }
  function telHit(x, src, amt, unit) {
    for (var i = 0; i < TEL_MODES.length; i++) { var m = TEL_MODES[i], f = telFight(m); if (f && (x === f || x === f.cbk)) { TEL.hit(telRec(m).T, src, amt, unit); return; } }
  }
  function telTap(ev, S) {
    var i, s, r;
    for (i = 0; i < S.length; i++) { s = S[i]; if (TEL_MODES.indexOf(s.mode) < 0 || !s.f) continue; r = telRec(s.mode); if (!r || r.f !== s.f) continue;
      var f = s.f; TEL.frame(r.T, { foe: s.foeHp, shield: s.shield || 0, foeMax: f.bossMax || f.eMax || f.max || 0, me: s.meHp, meMax: s.meMax, time: f.t }); }
    for (i = 0; i < (ev || []).length; i++) { var e = ev[i]; if (TEL_MODES.indexOf(e.m) < 0) continue; r = telRec(e.m); if (r) TEL.event(r.T, e); }
  }
  function telName(id) { return G.RAID_SK[id] ? G.RAID_SK[id].n : id; }
  function wireTel() {
    if (!TEL || !G.telOn) return;
    G.telOn(telHit);
    if (FX) FX.telTap = telTap;
    TEL_MODES.forEach(function (m) {
      var after = $(TEL_AFTER[m]); if (!after || $("cbd-" + m)) return;
      var d = document.createElement("details"); d.className = "cbd"; d.id = "cbd-" + m;
      d.innerHTML = "<summary><span class='cbd-t'><span class='glyph' aria-hidden='true'>析</span> Combat Breakdown <span class='cbd-caret' aria-hidden='true'>▾</span></span><span class='cbd-sum'></span></summary><div class='cbd-body'></div>";
      after.parentNode.insertBefore(d, after.nextSibling);
      d.addEventListener("toggle", function () { d._sig = ""; telLastPaint = 0; renderBreakdowns(); });
    });
    window.__idleTel = { recs: TELS, summary: function (m) { var r = TELS[m]; return r ? TEL.summary(r.T, telName) : null; } }; // test hook
  }
  function telPct(v) { return (v * 100 >= 10 ? Math.round(v * 100) : Math.round(v * 1000) / 10) + "%"; }
  function renderBreakdowns() {
    if (!TEL) return;
    var t = performance.now(); if (t - telLastPaint < 450) return; telLastPaint = t;
    TEL_MODES.forEach(function (m) {
      var d = $("cbd-" + m); if (!d || d.offsetParent === null) return;
      var r = TELS[m], f = telFight(m), live = !!(f && r && r.f === f && !f.done);
      var S = r ? TEL.summary(r.T, telName) : null, L = TELS[m + "$last"];
      if (L && L !== r && (!S || (!S.rows.length && S.dur < 1.5))) { S = TEL.summary(L.T, telName); live = false; } // fresh auto-retry: show the fight that just ended
      var sum, body;
      if (!S || (!S.total && !S.casts)) {
        sum = "<span class='muted'>No fight recorded yet</span>";
        body = "<p class='cbd-empty'><span class='glyph' aria-hidden='true'>析</span> Fight once in the " + TEL_TITLE[m] + " and this shows which skills, elements and allies carried your build — damage, DPS, crits, blocks and heals.</p>";
      } else {
        sum = (live ? "<span class='cbd-live'>live</span>" : "") + "<span>Damage <b>" + fmt(S.total) + "</b></span><span><b>" + (S.dur > 0 ? S.dur.toFixed(1) : "0") + "s</b></span><span>DPS <b>" + fmt(S.dps) + "</b></span><span>暴 <b>" + S.crits + "</b></span>";
        var rows = S.rows.slice(0, 8).map(function (x) {
          var ic = G.RAID_SK[x.src] ? skIcon(x.src, 24) : "<span class='cbd-gl'>" + (x.src === "basic" ? "擊" : x.src === "dot" ? "毒" : "·") + "</span>";
          return "<div class='cbd-row'><span class='cbd-ic'>" + ic + "</span><span class='cbd-n'>" + esc(x.n) + "</span><span class='cbd-bar'><i style='width:" + (x.pct * 100).toFixed(1) + "%'></i></span><span class='cbd-v'>" + (x.dmg > 0 ? fmt(x.dmg) + " · " + telPct(x.pct) : "utility") + "</span><span class='cbd-c'>×" + x.casts + "</span></div>";
        }).join("");
        var al = S.allies.length ? S.allies.slice(0, 6).map(function (a) {
          return "<div class='cbd-row cbd-ally'><span class='cbd-ic'><span class='cbd-gl'>伴</span></span><span class='cbd-n'>" + esc(a.n) + "</span><span class='cbd-bar'><i style='width:" + (a.pct * 100).toFixed(1) + "%'></i></span><span class='cbd-v'>" + (a.dmg > 0 ? fmt(a.dmg) + " · " + telPct(a.pct) : "support") + "</span><span class='cbd-c'>" + (a.acts ? a.acts + " sig" : "") + "</span></div>";
        }).join("") : "<p class='small muted'>" + (m === "raid" ? "No allies in this raid — pick a party in Loadout &amp; build." : "No companion fought here — choose one in the Jianghu.") + " <button type='button' class='btn btn-ghost btn-sm' data-goto='" + (m === "raid" ? "r2build" : "jianghu") + "'>" + (m === "raid" ? "Loadout &amp; build" : "Jianghu") + " →</button></p>";
        var els = Object.keys(S.els).sort(function (a, b) { return S.els[b] - S.els[a]; }).map(function (k) { return "<span class='cbd-el el-" + k + "'>" + esc(k) + " " + S.els[k] + "</span>"; }).join("");
        body = "<div class='cbd-grid'><div><h4>Top skills <span class='muted small'>(damage share" + (S.exact ? "" : ", by strike weight") + " · casts)</span></h4>" + (rows || "<p class='small muted'>No skill damage yet.</p>") + "</div>" +
          "<div><h4>Companion &amp; allies" + (S.allyPct > 0 ? " <span class='muted small'>" + telPct(S.allyPct) + " of damage</span>" : "") + "</h4>" + al +
          "<div class='cbd-stats'><span>Healed <b>" + fmt(S.healed) + "</b></span><span>Blocked <b>" + fmt(S.blocked) + "</b></span><span>Taken <b>" + fmt(S.taken) + "</b></span><span>Casts <b>" + S.casts + "</b></span></div>" +
          (els ? "<div class='cbd-els'>" + els + "</div>" : "") + "</div></div>";
      }
      var sig = sum + "|" + (d.open ? body : "");
      if (sig === d._sig) return; d._sig = sig;
      d.querySelector(".cbd-sum").innerHTML = sum;
      if (d.open || !d._bodyOnce) { d.querySelector(".cbd-body").innerHTML = body; d._bodyOnce = true; }
    });
  }
  /* AAA Phase 5: one-line empty states jump straight to the fix */
  function goTo(t) {
    if (t === "jianghu") { if (visibleTabs().indexOf("jianghu") >= 0) showTab("jianghu"); return; }
    if (t === "inn") { jhLoc = "inn"; if (visibleTabs().indexOf("jianghu") >= 0) { showTab("jianghu"); renderJianghu(true); } return; }
    if (t === "roster") { showTab("jianghu"); var ro = $("jh-roster"); if (ro) ro.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
    if (t === "r2build") { if (typeof r2OpenBuild === "function") r2OpenBuild(); return; }
    if (t === "nh") { goMode("nh"); return; }
    goMode(t);
  }
  function cbRenderBars() { Object.keys(CB_HOSTS).forEach(cbRenderBar); if (cbBookOpen) cbRenderBook(); }
  // ---- the Combat Book modal (per-mode tabs)
  function cbOpenBook(tab) { cbBookOpen = true; if (tab) cbTab = tab === "asc" ? "nh" : tab; cbSig.book = null; $("cb-book-modal").classList.remove("hidden"); state.cb.seen = true; cbRenderBook(); }
  function cbCloseBook() { cbBookOpen = false; $("cb-book-modal").classList.add("hidden"); cbSig = {}; render(true); }
  function cbCondText(c) { if (c.k === "smart") return "its own timing (native logic)"; if (c.k === "always") return "always"; var d = G.RAID_COND_BY_K[c.k]; var n = d ? d.n : c.k; return n + (c.v !== undefined && !/[≤≥=]/.test(String(c.v)) ? " " + (G.RAID_SK[c.v] ? G.RAID_SK[c.v].n : c.v) : ""); }
  function cbEffLoadout(mode) { var L = G.cbLoadout(state, mode); return { ids: (L.ids || []).slice(), ult: L.ult || null }; }
  function cbRenderBook() {
    var card = $("cb-book-card"), cb = state.cb, F = G.cbFeat(state), sk = G.cbSkills(state), mode = cbTab;
    var tabs = "<nav class='cb-tabs' role='tablist'>" + CB_TABS.map(function (m) { return "<button type='button' role='tab' class='cb-tab" + (m === mode ? " on" : "") + "' aria-selected='" + (m === mode) + "' data-cbtab='" + m + "'>" + cbEsc(cbModeLabel(m)) + (m !== "def" && m !== "raid" && !G.cbInherits(state, m) ? " •" : "") + "</button>"; }).join("") + "</nav>";
    var head = "<div class='r2-bh cb-bh'><h2 id='cb-book-title'><span class='glyph'>卷</span> Combat Book</h2><span class='cb-ins'>Martial Insight <b class='gold'>悟 " + fmt(cb.insight) + "</b></span><span class='small muted'>" + cbEsc(G.cbUnlockNext(state)) + "</span><button type='button' class='btn btn-ghost btn-sm' data-cbclose='1'>Close</button></div>";
    var body;
    if (mode === "raid") {
      var r = G.raid2(state), RB = G.raidBuild(state);
      body = "<div class='cb-raid'><p class='hint'>Court Raids keep their own loadout, Battle Scroll presets and full party (allies with their signature skills). They share this Book's skills and levels.</p>" +
        "<div class='r2-slots'>" + RB.load.map(function (id, i) { var s = G.RAID_SK[id]; return "<div class='r2-slot full r2-role-" + s.role + "'><span class='r2-kk'>" + (i + 1) + "</span><span class='r2-sg'>" + s.g + "</span><span class='small'>" + cbEsc(s.n) + "</span></div>"; }).join("") +
        (RB.ult ? "<div class='r2-slot full r2-ult'><span class='r2-kk'>U</span><span class='r2-sg'>" + G.RAID_SK[RB.ult].g + "</span><span class='small'>" + cbEsc(G.RAID_SK[RB.ult].n) + "</span></div>" : "") + "</div>" +
        "<p class='small'>Party: " + (r.party.length ? r.party.map(function (a) { return cbEsc(G.JH_ALLY_BY_ID[a] ? G.JH_ALLY_BY_ID[a].name : a); }).join(", ") : "<span class='muted'>none</span>") + "</p>" +
        (G.raidsUnlocked(state) ? "<button type='button' class='btn btn-gold btn-sm' data-cbraid='1'>Open raid loadout &amp; build</button>" : "<p class='hint small'>The Heavenly Court opens after Heaven I of the Nine Heavens. <button type='button' class='btn btn-ghost btn-sm' data-goto='nh'>Nine Heavens →</button></p>") + "</div>";
    } else {
      var L = cbEffLoadout(mode), inh = G.cbInherits(state, mode), slots = G.cbSlotsFor(state, mode), nat = G.CB_NATIVE[mode] || {}, M = G.cbModeSummary(state, mode), ultOk = G.cbUltOk(state, mode);
      var pool = G.RAID_SKILLS.filter(function (x) { return (!cbFilter || x.role === cbFilter) && (!x.bookOnly || mode === "trib" || mode === "def" || sk[x.id]); }).sort(function (a, b) { return (sk[b.id] ? 1 : 0) - (sk[a.id] ? 1 : 0); }).map(function (x) {
        var st = sk[x.id], inL = L.ids.indexOf(x.id) >= 0 || L.ult === x.id, cost = st ? G.cbSkillCost(state, x.id) : 0;
        return "<div class='r2-card" + (st ? "" : " unknown") + (inL ? " inl" : "") + (x.ult ? " r2-ult" : "") + " r2-role-" + x.role + "'><div class='r2-ch'><span class='r2-sg'>" + skIcon(x.id, 34) + "</span><b>" + cbEsc(x.n) + "</b>" + r2ElTag(x.el) + "</div>" +
          "<div class='small muted'>" + x.role + (x.ult ? " · ultimate" : "") + (nat[x.id] ? " · <b class='jade'>" + cbEsc(cbModeLabel(mode)) + " technique</b>" : " · " + x.cost + " HQ") + " · " + x.cd + "s</div><div class='small'>" + cbEsc(x.t) + "</div>" +
          (st ? "<div class='small r2-lvl'>Lv " + st.lv + " · " + G.RAID_RARITY[st.rar].n + " ×" + G.raidSkillMult(st).toFixed(2) + (st.m ? " · mastery " + st.m : "") + "</div><div class='r2-cbtn'>" +
            (inL ? "<button type='button' class='btn btn-ghost btn-sm' data-cbunslot='" + x.id + "'>Unslot</button>" : "<button type='button' class='btn btn-ghost btn-sm' data-cbslot='" + x.id + "'" + ((x.ult ? !ultOk : L.ids.length >= slots) ? " disabled" : "") + ">Slot</button>") +
            "<button type='button' class='btn btn-ghost btn-sm' data-cblv='" + x.id + "'" + (cb.insight < cost ? " disabled" : "") + ">Lv up · 悟 " + fmt(cost) + "</button></div>" :
            "<div class='small muted'>Not learned — first clears (every 100 stages past 200, Tribulation tiers, heavens, Secret Realm tiers), raid drops.</div>") + "</div>";
      }).join("");
      var sl = [];
      for (var i = 0; i < Math.max(slots, 1); i++) { var sid = L.ids[i]; sl.push(sid ? "<button type='button' class='r2-slot full r2-role-" + G.RAID_SK[sid].role + "' data-cbunslot='" + sid + "'><span class='r2-kk'>" + (i + 1) + "</span><span class='r2-sg'>" + G.RAID_SK[sid].g + "</span><span class='small'>" + cbEsc(G.RAID_SK[sid].n) + "</span></button>" : "<div class='r2-slot'><span class='r2-kk'>" + (i + 1) + "</span><span class='small muted'>empty</span></div>"); }
      sl.push(L.ult ? "<button type='button' class='r2-slot full r2-ult' data-cbunslot='" + L.ult + "'><span class='r2-kk'>U</span><span class='r2-sg'>" + G.RAID_SK[L.ult].g + "</span><span class='small'>" + cbEsc(G.RAID_SK[L.ult].n) + "</span></button>" : "<div class='r2-slot" + (ultOk ? "" : " locked") + "'><span class='r2-kk'>U</span><span class='small muted'>" + (ultOk ? "ultimate: pick one" : "ultimate — Immortal Ascension") + "</span></div>");
      var rules = M.rules, editable = F.edit, own = cb.scrolls[mode] || (mode !== "def" ? null : null);
      var rl = "<ol class='r2-rules'>" + rules.map(function (ru, j) {
        return "<li class='r2-rule'><span class='r2-ri'>" + (j + 1) + "</span><b>" + G.RAID_SK[ru.s].g + " " + cbEsc(G.RAID_SK[ru.s].n) + "</b><span class='r2-when'>when</span><span class='small'>" + (ru.c || []).map(cbCondText).map(cbEsc).join(" <span class='r2-and'>and</span> ") + "</span>" +
          (editable && cb.scrolls[mode] ? "<span class='r2-rbtns'><button type='button' class='r2-x' data-cbup='" + j + "'" + (j === 0 ? " disabled" : "") + " aria-label='move up'>↑</button><button type='button' class='r2-x' data-cbdel='" + j + "' aria-label='remove'>×</button></span>" : "") + "</li>";
      }).join("") + "</ol>";
      var modeNote = { def: "The Default loadout is used by every mode without its own override (Martial Trials, Tribulation, Nine Heavens, Secret Realms).", main: "Stage farming is Scroll-only: the stream carries Heavenly Qi and cooldowns from foe to foe. Stage bosses (every 10th stage, from Qi Condensation) telegraph a killing technique — interrupt it or guard.",
        trib: "Tribulation techniques (Palm, Guard, Pure Heart, Five-Element Cycle, Heaven-Splitting) are free and keep their own timing. Counter-element hits break shields and attune you automatically — no attunement picker.", nh: "Nine Heavens ascent: floors telegraph surges and healing channels; your companion fights as a party frame.",
        sr: "Iron Guard and Heaven-Splitting Strike stay at hand outside your slots; the realm signature still fires on its own." }[mode];
      body = "<div class='r2-bgrid'><div class='r2-bleft'><div class='r2-filter'><button type='button' class='btn btn-ghost btn-sm" + (!cbFilter ? " on" : "") + "' data-cbf=''>All</button>" + ["burst", "break", "interrupt", "defense", "heal", "debuff", "buff", "utility", "finisher"].map(function (x) { return "<button type='button' class='btn btn-ghost btn-sm" + (cbFilter === x ? " on" : "") + "' data-cbf='" + x + "'>" + x + "</button>"; }).join("") + "</div><div class='r2-pool'>" + pool + "</div></div>" +
        "<div class='r2-bright'><p class='hint small'>" + cbEsc(modeNote) + "</p>" +
        (mode === "def" ? "<div class='cb-inh'>" + (cb.loadouts.def ? "Custom Default loadout <button type='button' class='btn btn-ghost btn-sm' data-cbreset='1'>Reset to automatic</button>" : "Automatic Default loadout (best owned techniques)") + "</div>"
          : "<div class='cb-inh'>" + (inh ? "Uses the <b>Default</b> loadout <button type='button' class='btn btn-ghost btn-sm' data-cbover='1'>Override for " + cbEsc(cbModeLabel(mode)) + "</button>" : "<b>Own loadout</b> for this mode <button type='button' class='btn btn-ghost btn-sm' data-cbreset='1'>Revert to Default</button>") + "</div>") +
        "<h3>Slots <span class='small muted'>" + L.ids.length + "/" + slots + "</span></h3><div class='r2-slots'>" + sl.join("") + "</div>" +
        "<div class='r2-pred cb-pred'><b>Build strength:</b> " + cbUpliftText(M.F) + " <span class='small muted'>(rotation " + M.phi.toFixed(2) + " vs standard " + M.std.toFixed(2) + " strike units per beat; soft cap +0.12 log)</span></div>" +
        (M.build.res.length ? "<ul class='r2-reslist small'>" + M.build.res.map(function (x) { return "<li><b>" + cbEsc(x.n) + "</b> — " + cbEsc(x.t) + "</li>"; }).join("") + "</ul>" : "") +
        "<h3>Battle Scroll <span class='small muted'>" + (editable ? (cb.scrolls[mode] ? "custom" : "suggested") + " · " + F.rules + " rules · " + F.conds + " cond." : "fixed until Qi Condensation stage 100") + "</span></h3>" + rl +
        (editable ? "<div class='r2-sbtns'><button type='button' class='btn btn-ghost btn-sm' data-cbrules='custom'>Customise</button><button type='button' class='btn btn-ghost btn-sm' data-cbrules='suggest'>Use suggestion</button>" + (mode !== "def" ? "<button type='button' class='btn btn-ghost btn-sm' data-cbrules='clear'>Inherit Default Scroll</button>" : "") + "</div>" : "") +
        "</div></div>";
    }
    var html = head + tabs + "<div class='cb-body'>" + body + "</div>";
    if (cbSig.book !== html && !fieldBusy(card)) { cbSig.book = html; card.innerHTML = html; }
  }
  function cbBookClick(e) {
    if (e.target.id === "cb-book-modal") { cbCloseBook(); return; }
    var t = e.target.closest ? e.target.closest("button") : null; if (!t || t.disabled) return;
    var d = t.dataset, mode = cbTab, L = mode !== "raid" ? cbEffLoadout(mode) : null;
    if (d.cbclose) { cbCloseBook(); return; }
    if (d.cbtab) { cbTab = d.cbtab; }
    else if (d.cbf !== undefined) cbFilter = d.cbf;
    else if (d.cbraid) { cbCloseBook(); showTab("tribulation"); nhPane = "raids"; showSub("nh"); r2OpenBuild(); return; }
    else if (d.cbslot) { if (G.RAID_SK[d.cbslot].ult) G.cbSetLoadout(state, mode, L.ids, d.cbslot); else G.cbSetLoadout(state, mode, L.ids.concat([d.cbslot]), L.ult); }
    else if (d.cbunslot) { if (G.RAID_SK[d.cbunslot].ult) G.cbSetLoadout(state, mode, L.ids, null); else G.cbSetLoadout(state, mode, L.ids.filter(function (x) { return x !== d.cbunslot; }), L.ult); }
    else if (d.cblv) G.cbLevelSkill(state, d.cblv);
    else if (d.cbover) G.cbSetLoadout(state, mode, L.ids, L.ult);
    else if (d.cbreset) G.cbSetLoadout(state, mode, null);
    else if (d.cbrules) { if (d.cbrules === "custom") G.cbSetRules(state, mode, G.cbModeSummary(state, mode).rules); else if (d.cbrules === "suggest") G.cbSetRules(state, mode, null); else G.cbSetRules(state, mode, null); }
    else if (d.cbup !== undefined || d.cbdel !== undefined) {
      var rs = (state.cb.scrolls[mode] || []).slice(), i = +(d.cbup !== undefined ? d.cbup : d.cbdel);
      if (d.cbdel !== undefined) rs.splice(i, 1); else if (i > 0) { var x = rs[i]; rs[i] = rs[i - 1]; rs[i - 1] = x; }
      G.cbSetRules(state, mode, rs);
    }
    cbSig.book = null; cbRenderBook();
  }
  function wireCombatBook() {
    Object.keys(CB_HOSTS).forEach(function (mode) {
      var host = $(CB_HOSTS[mode]); if (!host) return;
      host.addEventListener("pointerdown", function (e) {
        var t = e.target.closest ? e.target.closest("button[data-cbq]") : null; if (!t || t.disabled) return;
        e.preventDefault(); G.slQueue(state, t.dataset.mode, t.dataset.cbq); cbRenderBar(mode);
      });
      host.addEventListener("click", function (e) {
        var t = e.target.closest ? e.target.closest("button[data-cbbook]") : null;
        if (t) { cbOpenBook(t.dataset.cbbook); return; }
        var q = e.target.closest ? e.target.closest("button[data-cbq]") : null;
        if (q && !q.disabled && e.detail === 0) { G.slQueue(state, q.dataset.mode, q.dataset.cbq); cbRenderBar(mode); } // keyboard activation
      });
      host.addEventListener("change", function (e) {
        var d = e.target.dataset;
        if (d.cbboss) { G.cbSetAuto(state, "main", !e.target.checked); cbSig.main = null; render(true); }
        if (d.cbauto) { G.cbSetAuto(state, d.cbauto, e.target.checked); cbSig[d.cbauto] = null; render(true); }
      });
    });
    $("cb-book-modal").addEventListener("click", cbBookClick);
    Array.prototype.forEach.call(document.querySelectorAll("[data-cbopen]"), function (b) { b.addEventListener("click", function () { cbOpenBook(b.dataset.cbopen); }); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && cbBookOpen) { cbCloseBook(); return; }
      if (cbBookOpen || r2BuildOpen) return;
      var tg = e.target && e.target.tagName; if (tg === "INPUT" || tg === "SELECT" || tg === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      var mode = currentTab === "tribulation" ? (tribSub === "nh" && nhPane !== "raids" ? "nh" : tribSub === "arena" ? "trib" : null) : currentTab === "cultivate" && cultSub === "sr" ? "sr" : null;
      if (!mode) return;
      var V = G.cbView(state, mode); if (!V) return;
      var k = e.key.toLowerCase(), ids = V.skills.filter(function (s) { return !s.ult; }), sid = null;
      if (/^[1-8]$/.test(k)) sid = ids[+k - 1] && ids[+k - 1].id; else if (k === "u") { var u = V.skills.filter(function (s) { return s.ult; })[0]; sid = u && u.id; }
      if (!sid) return;
      e.preventDefault(); G.slQueue(state, mode, sid); cbRenderBar(mode);
    });
  }

  // ------------------------------------------------------------------- init
  /* ------------------------------------------------------------ docked tabs
     When the main tab bar scrolls under the sticky header, a compact copy slides out of the header's lower edge
     (and the Tribulation sub-tabs join it while that tab is open). An IntersectionObserver watches the real bars
     (no scroll handler); a MutationObserver mirrors their state (active, hidden, badges, locks) into the copies.
     The dock is absolutely positioned under the header, so showing it never shifts the page layout. */
  var dockOn = false;
  function initDock() {
    var header = document.querySelector("header.top"), bar = document.querySelector("nav.tabs"), subBar = document.querySelector("#view-tribulation .trib-subtabs"), cBar = document.querySelector(".cult-subtabs");
    if (!header || !bar || !subBar || !cBar) return;
    var dock = document.createElement("div");
    dock.className = "dock"; dock.id = "tab-dock"; dock.inert = true;
    dock.innerHTML = "<nav class='dock-row' role='tablist' aria-label='Views (docked)' id='dock-main'></nav>" +
      "<span class='dock-sep hidden' id='dock-sep' aria-hidden='true'>·</span>" +
      "<nav class='dock-row dock-subs hidden' role='tablist' aria-label='Tribulation sections (docked)' id='dock-sub'></nav>" +
      "<nav class='dock-row dock-subs hidden' role='tablist' aria-label='Cultivate sections (docked)' id='dock-csub'></nav>";
    header.appendChild(dock);
    var mainRow = dock.querySelector("#dock-main"), subRow = dock.querySelector("#dock-sub"), cRow = dock.querySelector("#dock-csub"), sep = dock.querySelector("#dock-sep");
    var pairs = [];
    function mirror(orig, row, extra) {
      var b = document.createElement("button");
      b.type = "button"; b.setAttribute("role", "tab"); b.id = "dock-" + orig.id; b.dataset.for = orig.id;
      if (orig.getAttribute("aria-controls")) b.setAttribute("aria-controls", orig.getAttribute("aria-controls"));
      row.appendChild(b);
      pairs.push({ o: orig, d: b, extra: extra, html: null });
      return b;
    }
    TABS.forEach(function (n) { mirror($("tab-" + n), mainRow, "dock-tab"); });
    ["arena", "asc", "nh"].forEach(function (n) { mirror($("sub-" + n), subRow, "dock-tab dock-subtab"); });
    ["cult", "sr"].forEach(function (n) { mirror($("csub-" + n), cRow, "dock-tab dock-subtab"); });
    function sync() {
      pairs.forEach(function (p) {
        var cls = p.o.className + " " + p.extra;
        if (p.d.className !== cls) p.d.className = cls;
        var sel = p.o.getAttribute("aria-selected") || "false";
        if (p.d.getAttribute("aria-selected") !== sel) p.d.setAttribute("aria-selected", sel);
        p.d.tabIndex = p.o.tabIndex;
        var html = p.o.innerHTML;
        if (html !== p.html) { // copy content without duplicate ids; only when it changed (keeps the badge animation calm)
          p.html = html; p.d.innerHTML = html;
          Array.prototype.forEach.call(p.d.querySelectorAll("[id]"), function (el) { el.removeAttribute("id"); });
        }
      });
      update();
    }
    new MutationObserver(sync).observe(bar, { subtree: true, attributes: true, childList: true, characterData: true });
    new MutationObserver(sync).observe(subBar, { subtree: true, attributes: true, childList: true, characterData: true });
    new MutationObserver(sync).observe(cBar, { subtree: true, attributes: true, childList: true, characterData: true });

    var mainOut = false, subOut = false, cOut = false;
    function update() {
      var showSub = mainOut && subOut && currentTab === "tribulation", showC = mainOut && cOut && currentTab === "cultivate";
      subRow.classList.toggle("hidden", !showSub); cRow.classList.toggle("hidden", !showC); sep.classList.toggle("hidden", !showSub && !showC);
      if (mainOut !== dockOn) {
        dockOn = mainOut;
        dock.classList.toggle("on", dockOn); dock.inert = !dockOn;
        document.body.classList.toggle("tabs-docked", dockOn);
      }
    }
    // A bar counts as "out of view" once it is fully under the header + dock strip (constant margin → no flicker).
    var io = null;
    function observe() {
      if (io) io.disconnect();
      var top = Math.round(header.offsetHeight + dock.offsetHeight);
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          var out = !e.isIntersecting && e.boundingClientRect.bottom <= top + 1 && e.boundingClientRect.height > 0;
          if (e.target === bar) mainOut = out; else if (e.target === cBar) cOut = out; else subOut = out;
        });
        update();
      }, { rootMargin: "-" + top + "px 0px 0px 0px", threshold: 0 });
      io.observe(bar); io.observe(subBar); io.observe(cBar);
    }
    observe();
    if (window.ResizeObserver) new ResizeObserver(function () { observe(); }).observe(header);
    else window.addEventListener("resize", observe);

    // Bring the start of the newly opened view up to just under the header + dock.
    function scrollToView(el) {
      if (!el) return;
      var y = el.getBoundingClientRect().top + window.pageYOffset - header.offsetHeight - dock.offsetHeight + 2;
      window.scrollTo(0, Math.max(0, y));
    }
    mainRow.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-for]");
      if (!b) return;
      var name = b.dataset.for.replace(/^tab-/, "");
      showTab(name);
      scrollToView($("view-" + currentTab));
    });
    subRow.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-for]");
      if (!b) return;
      showSub(b.dataset.for.replace(/^sub-/, ""));
      scrollToView($("view-tribulation"));
    });
    mainRow.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      var vis = visibleTabs(), i = vis.indexOf(currentTab);
      var next = e.key === "Home" ? vis[0] : e.key === "End" ? vis[vis.length - 1] : vis[(i + (e.key === "ArrowRight" ? 1 : vis.length - 1)) % vis.length];
      showTab(next);
      var d = $("dock-tab-" + next); if (d) { d.focus(); d.scrollIntoView({ block: "nearest", inline: "nearest" }); }
    });
    cRow.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-for]");
      if (!b) return;
      showCult(b.dataset.for.replace(/^csub-/, ""));
      scrollToView($("view-cultivate"));
    });
    subRow.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      var subs = ["arena", "asc", "nh"], i = subs.indexOf(tribSub);
      showSub(subs[(i + (e.key === "ArrowRight" ? 1 : 2)) % 3]);
      var d = $("dock-sub-" + tribSub); if (d) { d.focus(); d.scrollIntoView({ block: "nearest", inline: "nearest" }); }
    });
    sync();
  }

  function toastMigrated9() { // one toast summarising the v8 → v9 migration (the Chronicle has the details)
    var m = state.migrated9;
    if (!m) return;
    state.migrated9 = null;
    var bits = [];
    if (Object.keys(m.tiers).length) bits.push("Secret Realm tiers renumbered");
    if (m.essence > 0) bits.push("+" + fmt(m.essence) + " essence refunded");
    if (m.srRuns) bits.push("unfinished run banked");
    makeToast("道", "The Dao reshapes (v9)", "Unified power", bits.length ? bits.join(" · ") : "Every mode now feeds one power", "cultivate", "toast-sr");
  }
  function wirePath() {
    $("path-toggle").addEventListener("click", function () { setPathCollapsed(!pathCollapsed); });
    $("res-path").addEventListener("click", function () { if (pathCollapsed) setPathCollapsed(false); showCult(cultSub); var el = $("path-panel"); if (el.scrollIntoView) el.scrollIntoView({ block: "start", behavior: "smooth" }); });
    $("path-panel").addEventListener("click", function (e) { var b = e.target.closest ? e.target.closest(".path-go") : null; if (b) goMode(b.dataset.go); });
    $("qicond-btn").addEventListener("click", function () { if (G.condenseQi(state)) render(true); });
    $("forge-btn").addEventListener("click", function () { if (G.buyForge(state)) render(true); });
    $("forge-max").addEventListener("click", function () { if (G.buyForgeBulk(state, "max")) render(true); });
  }
  function init() {
    state = load();
    buildUpgrades("qi-upgrades", G.QI_UPGRADES, "qi", function (id) { G.buyUpgrade(state, id); },
      function (id, n) { G.buyUpgradeBulk(state, id, n); });
    buildUpgrades("stone-upgrades", G.STONE_UPGRADES, "stone", function (id) { G.buyStoneUpgrade(state, id); },
      function (id, n) { G.buyStoneUpgradeBulk(state, id, n); });
    buildAchievements();
    buildPouch();
    buildTrib();
    buildAsc();
    buildNh();
    buildSr();
    wire();
    wireJianghu();
    wirePath();
    wirePortrait();
    wireCombatBook();
    wireFx();
    initDock();
    var elapsed = (Date.now() - (state.lastSaved || Date.now())) / 1000;
    var loadUnlocks = G.takeEndlessLoaded(state).concat(G.takeTribAutoLoaded(state)); // v6 migration: endless milestones credited on load; Tribulation automation perks already earned
    if (elapsed > 10) {
      var off = G.computeOffline(state, elapsed);
      G.applyOffline(state, off);
      G.addLog(state, "Returned from seclusion (" + G.formatDuration(elapsed) + "): +" + fmt(off.qi) + " qi, +" + fmt(off.stones) + " stones.");
      showOffline(off);
      loadUnlocks = loadUnlocks.concat(off.unlocked);
    }
    var tribNow = G.checkTribUnlock(state); // old saves already past stage 1000 unlock on load
    G.checkJhUnlock(state); // a save already at Core Formation or beyond opens the Jianghu on load (before the achievement batch: "Down the Mountain" joins it)
    toastUnlocks(loadUnlocks.concat(G.checkAchievements(state))); // e.g. an old save already meets some targets (one batch → one endless summary)
    // (a save that already qualifies gets the tab badge, the chronicle line and the "Down the Mountain" achievement toast — no extra unlock toast on load)
    if (tribNow) toastTribUnlock(); // last, so the achievement toasts never push it out
    if (G.checkAscUnlock(state)) toastAscUnlock(); // a save already past 120 clears ascends on load
    if (G.checkNhUnlock(state)) toastNhUnlock(); // a save already past 10,000 stages opens the Nine Heavens on load
    if (G.checkSrUnlock(state)) toastSrUnlock(); // a save already at Nascent Soul or beyond finds the Secret Realms on load
    toastMigrated9();
    render(true);
    save();
    setInterval(loop, TICK_MS);
    setInterval(save, AUTOSAVE_MS);
    window.__idleState = function () { return state; }; // debugging hook
    window.__idleShowTab = showTab; // test hook
    window.__idleShowSub = showSub; // test hook (tribulation sub-tab)
    window.__idleShowNh = function (p) { nhPane = p; showSub("nh"); }; // test hook (Nine Heavens pane)
    window.__idleShowCult = showCult; // test hook (Cultivate sub-tab: "cult" | "sr")
    window.__idleOpenBook = function (tab) { if (tab === false) cbCloseBook(); else cbOpenBook(tab || "def"); }; // test hook (Combat Book tab)
    window.__idleRender = function () { cbSig = {}; render(true); }; // test hook
  }
  init();
})();
