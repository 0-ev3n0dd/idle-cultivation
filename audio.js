/* Idle Cultivation — AAA Phase 4: the Wuxia soundscape (zero-dependency Web Audio synthesis).
   Every sound is synthesised at play time: no audio files, so it works the same on GitHub Pages and file://.
   Render-only: it hears the same read-only engine events InkFX/InkStage get (live fights only — never offline
   catch-up or simulators), never touches game state, RNG or the save. Settings live in localStorage
   (idleCultivation.audio.v1). The AudioContext is created on the first click/key, so browsers never warn about autoplay.
   Loads cleanly in Node (no DOM, no AudioContext). */
(function (root) {
  "use strict";
  var KEY = "idleCultivation.audio.v1";
  var doc = root && root.document ? root.document : null;
  var LS = null; try { LS = root && root.localStorage ? root.localStorage : null; } catch (e) { LS = null; }
  var DEF = { master: 0.8, muted: false, sfx: true, sfxVol: 0.55, music: false, musicVol: 0.35 };
  var S = {}; Object.keys(DEF).forEach(function (k) { S[k] = DEF[k]; });
  try { var raw = LS && LS.getItem(KEY); if (raw) { var o = JSON.parse(raw); Object.keys(DEF).forEach(function (k) { if (o && typeof o[k] === typeof DEF[k]) S[k] = typeof DEF[k] === "number" ? Math.max(0, Math.min(1, o[k])) : o[k]; }); } } catch (e) {}
  function save() { try { if (LS) LS.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  function nowMs() { return root && root.performance && root.performance.now ? root.performance.now() : Date.now(); }
  function rnd(a, b) { return a + Math.random() * (b - a); } // audio-only randomness (the game RNG is never used)

  /* ---------- gate: settings + per-sound cooldowns + a global voice budget (pure, testable in Node) ---------- */
  var CD = { slash: 220, slashFast: 250, metal: 160, fire: 160, water: 160, wood: 160, earth: 160, crit: 260, guard: 320, heal: 320, buff: 320, tele: 900, ult: 900,
    loot: 260, rare: 600, breakthrough: 2500, win: 1500, achieve: 1200, click: 70, hit: 380, stagger: 400, interrupt: 300, ally: 500, kill: 260 };
  var last = {}, budget = [], stats = { played: 0, gated: 0 };
  var BUDGET_N = 7, BUDGET_MS = 500;
  function gate(name, t) {
    if (t === undefined) t = nowMs();
    if (S.muted || !S.sfx || S.master <= 0 || S.sfxVol <= 0) { stats.gated++; return false; }
    if (doc && doc.hidden) { stats.gated++; return false; }
    var cd = CD[name] || 120;
    if (last[name] !== undefined && t - last[name] < cd) { stats.gated++; return false; }
    while (budget.length && t - budget[0] > BUDGET_MS) budget.shift();
    var vip = name === "breakthrough" || name === "ult" || name === "win" || name === "tele" || name === "achieve";
    if (budget.length >= BUDGET_N && !vip) { stats.gated++; return false; }
    last[name] = t; budget.push(t); stats.played++;
    return true;
  }

  /* ---------- the audio graph (built on the first user gesture) ---------- */
  var ctx = null, master = null, sfxBus = null, musBus = null, verb = null, noiseBuf = null, unlocked = false;
  function AC() { return root && (root.AudioContext || root.webkitAudioContext); }
  function applyGains() {
    if (!ctx) return;
    var t = ctx.currentTime;
    master.gain.setTargetAtTime(S.muted ? 0 : S.master * 0.9, t, 0.03);
    sfxBus.gain.setTargetAtTime(S.sfx ? S.sfxVol : 0, t, 0.03);
    musBus.gain.setTargetAtTime(S.music ? S.musicVol * 0.55 : 0, t, 0.25);
  }
  function build() {
    var C = AC(); if (!C || ctx) return !!ctx;
    try { ctx = new C(); } catch (e) { ctx = null; return false; }
    var comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    master = ctx.createGain(); master.connect(comp); comp.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    musBus = ctx.createGain(); musBus.connect(master);
    // a small generated hall reverb (decaying stereo noise impulse)
    verb = ctx.createConvolver();
    var len = Math.floor(ctx.sampleRate * 2.4), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (var ch = 0; ch < 2; ch++) { var d = ir.getChannelData(ch); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    verb.buffer = ir; var vg = ctx.createGain(); vg.gain.value = 0.32; verb.connect(vg); vg.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); var nd = noiseBuf.getChannelData(0); for (var j = 0; j < nd.length; j++) nd[j] = Math.random() * 2 - 1;
    master.gain.value = 0; sfxBus.gain.value = 0; musBus.gain.value = 0; applyGains();
    return true;
  }
  function unlock() {
    if (!build()) return;
    unlocked = true;
    if (ctx.state === "suspended" && !(doc && doc.hidden)) { try { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
    musicSync();
  }
  function live() { return !!(ctx && unlocked && ctx.state === "running" && !(doc && doc.hidden)); }

  /* ---------- synthesis primitives ---------- */
  function env(g, t, a, peak, dur, curve) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, dur)); }
  function out(node, wet) { node.connect(sfxBus); if (wet) { var s = ctx.createGain(); s.gain.value = wet; node.connect(s); s.connect(verb); } }
  function tone(o) { // {f, f2, type, t, a, dur, g, wet, det, bus}
    var t = o.t || ctx.currentTime, osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || "sine"; osc.frequency.setValueAtTime(o.f, t); if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + (o.glide || o.dur));
    if (o.det) osc.detune.value = o.det;
    env(g, t, o.a || 0.005, o.g || 0.2, o.dur);
    var n = osc;
    if (o.lp) { var f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = o.lp; osc.connect(f); n = f; }
    n.connect(g);
    if (o.bus) { g.connect(o.bus); if (o.wet) { var s2 = ctx.createGain(); s2.gain.value = o.wet; g.connect(s2); s2.connect(verb); } } else out(g, o.wet);
    osc.start(t); osc.stop(t + o.dur + 0.05);
  }
  function noise(o) { // {t, dur, g, type, f, f2, q, a, wet}
    var t = o.t || ctx.currentTime, src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf; src.loop = true; flt.type = o.type || "bandpass"; flt.frequency.setValueAtTime(o.f, t); if (o.f2) flt.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur); flt.Q.value = o.q || 1;
    env(g, t, o.a || 0.01, o.g || 0.2, o.dur);
    src.connect(flt); flt.connect(g); out(g, o.wet);
    src.start(t, Math.random() * 1.5); src.stop(t + o.dur + 0.05);
  }
  function bell(f, t, g, dur, parts, wet) { (parts || [1, 2.76, 5.4]).forEach(function (m, i) { tone({ f: f * m, t: t, a: 0.003, dur: dur / (1 + i * 0.6), g: g / (1 + i * 1.3), type: i ? "sine" : "triangle", wet: wet || 0.25 }); }); }
  function gong(f, t, g, dur) { [1, 1.48, 2.03, 2.74, 3.6].forEach(function (m, i) { tone({ f: f * m, f2: f * m * 0.985, t: t, a: 0.02 + i * 0.01, dur: dur / (1 + i * 0.35), g: g / (1 + i * 0.9), wet: 0.5 }); }); noise({ t: t, dur: 0.25, g: g * 0.25, type: "lowpass", f: 600 }); }
  function pluck(f, t, g, dur, bus) { tone({ f: f, t: t, a: 0.002, dur: dur, g: g, type: "triangle", lp: 3200, bus: bus, wet: 0.3 }); tone({ f: f * 2.005, t: t, a: 0.002, dur: dur * 0.4, g: g * 0.3, type: "sine", bus: bus, wet: 0.2 }); }
  var PENTA = [146.83, 164.81, 196.0, 220.0, 246.94]; // D E G A B
  function pent(i) { var o = Math.floor(i / 5), k = ((i % 5) + 5) % 5; return PENTA[k] * Math.pow(2, o); }

  /* ---------- the curated sounds ---------- */
  var SND = {
    slash: function (t, o) { var s = o && o.soft ? 0.5 : 1; noise({ t: t, dur: 0.13, g: 0.16 * s, f: 2600, f2: 7200, q: 1.6, a: 0.012 }); tone({ f: rnd(2300, 2700), t: t + 0.02, dur: 0.12, g: 0.025 * s, wet: 0.15 }); },
    metal: function (t) { bell(rnd(820, 900), t, 0.11, 1.1); noise({ t: t, dur: 0.1, g: 0.08, f: 5000, f2: 9000, q: 2 }); },
    fire: function (t) { noise({ t: t, dur: 0.38, g: 0.17, type: "lowpass", f: 380, f2: 1800, a: 0.06 }); for (var i = 0; i < 5; i++) noise({ t: t + rnd(0.04, 0.32), dur: 0.02, g: 0.06, f: rnd(2000, 4500), q: 3 }); },
    water: function (t) { [7, 9, 12].forEach(function (n, i) { tone({ f: pent(n), f2: pent(n) * 1.03, t: t + i * 0.07, a: 0.01, dur: 0.45, g: 0.07, wet: 0.45 }); }); noise({ t: t, dur: 0.3, g: 0.04, f: 900, f2: 2400, q: 2 }); },
    wood: function (t) { for (var i = 0; i < 3; i++) noise({ t: t + i * 0.06, dur: 0.09, g: 0.07, f: rnd(1600, 2600), q: 4 }); tone({ f: 620, f2: 540, t: t, dur: 0.12, g: 0.09, type: "triangle", wet: 0.2 }); },
    earth: function (t) { tone({ f: 95, f2: 42, t: t, dur: 0.38, g: 0.32 }); noise({ t: t, dur: 0.25, g: 0.1, type: "lowpass", f: 300 }); },
    crit: function (t) { tone({ f: 120, f2: 40, t: t, dur: 0.22, g: 0.38 }); SND.slash(t); bell(1320, t + 0.03, 0.09, 0.9, [1, 2.4, 4.1], 0.3); },
    guard: function (t) { bell(330, t, 0.12, 1.3, [1, 1.5, 2.2, 3.1], 0.4); noise({ t: t, dur: 0.06, g: 0.08, f: 1800, q: 2 }); },
    heal: function (t) { [10, 12, 14, 15].forEach(function (n, i) { pluck(pent(n), t + i * 0.08, 0.09, 0.9); }); },
    buff: function (t) { [9, 11, 13].forEach(function (n, i) { pluck(pent(n), t + i * 0.07, 0.08, 0.7); }); },
    tele: function (t) { [0, 0.24].forEach(function (d, i) { tone({ f: 78, f2: 48, t: t + d, dur: 0.32, g: 0.34 - i * 0.08 }); noise({ t: t + d, dur: 0.08, g: 0.07, type: "lowpass", f: 500 }); }); bell(587, t + 0.5, 0.05, 0.6, [1, 2.4], 0.3); },
    ult: function (t) { gong(98, t, 0.26, 3.2); noise({ t: t, dur: 0.9, g: 0.09, f: 300, f2: 3200, q: 1.2, a: 0.6, wet: 0.4 }); },
    loot: function (t) { tone({ f: 2093, t: t, dur: 0.18, g: 0.06, wet: 0.3 }); tone({ f: 2637, t: t + 0.06, dur: 0.24, g: 0.05, wet: 0.3 }); },
    rare: function (t) { [2093, 2637, 3136, 4186].forEach(function (f, i) { tone({ f: f, t: t + i * 0.055, dur: 0.4, g: 0.05, wet: 0.5 }); }); },
    breakthrough: function (t) { gong(73.4, t, 0.3, 4); noise({ t: t + 0.15, dur: 2.2, g: 0.16, type: "lowpass", f: 160, f2: 60, a: 0.4, wet: 0.3 }); [0, 7, 10, 11, 14].forEach(function (n, i) { pluck(pent(n + 5), t + 0.5 + i * 0.12, 0.1, 1.6); }); },
    win: function (t) { [12, 13, 15, 17].forEach(function (n, i) { bell(pent(n), t + i * 0.13, 0.07, 1.2, [1, 2.76], 0.4); }); },
    achieve: function (t) { [10, 12, 15].forEach(function (n, i) { bell(pent(n), t + i * 0.1, 0.06, 1.0, [1, 2.76], 0.35); }); },
    click: function (t) { tone({ f: 980, f2: 640, t: t, dur: 0.035, g: 0.07, type: "triangle" }); noise({ t: t, dur: 0.018, g: 0.03, f: 3000, q: 1.5 }); },
    hit: function (t) { tone({ f: 140, f2: 70, t: t, dur: 0.14, g: 0.16 }); noise({ t: t, dur: 0.06, g: 0.05, type: "lowpass", f: 900 }); },
    stagger: function (t) { tone({ f: 70, f2: 38, t: t, dur: 0.4, g: 0.3 }); bell(440, t + 0.02, 0.05, 0.6, [1, 2.2]); },
    interrupt: function (t) { bell(1760, t, 0.06, 0.4, [1, 2.4]); noise({ t: t, dur: 0.05, g: 0.06, f: 4000, q: 2 }); },
    ally: function (t) { [12, 14].forEach(function (n, i) { pluck(pent(n), t + i * 0.06, 0.06, 0.5); }); },
    kill: function (t) { noise({ t: t, dur: 0.22, g: 0.06, type: "lowpass", f: 1200, f2: 300 }); }
  };
  var EL_SND = { metal: "metal", fire: "fire", water: "water", wood: "wood", earth: "earth" };
  function play(name, o) {
    if (!SND[name]) return false;
    if (!live()) return false;
    if (!gate(name)) return false;
    try { SND[name](ctx.currentTime + 0.01, o || {}); } catch (e) { return false; }
    return true;
  }

  /* ---------- generative pentatonic ambience (off by default) ---------- */
  var musT = 0, musNext = 0, musDrone = null, musStep = 7;
  function musicSync() {
    var want = S.music && !S.muted && live();
    if (want && !musT) { musNext = ctx.currentTime + 0.3; musT = setInterval(musicTick, 400); startDrone(); }
    else if (!want && musT) { clearInterval(musT); musT = 0; stopDrone(); }
  }
  function startDrone() {
    if (musDrone || !ctx) return;
    var g = ctx.createGain(); g.gain.value = 0.0001; g.gain.setTargetAtTime(0.05, ctx.currentTime, 2.5);
    var f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 520; f.connect(g); g.connect(musBus);
    var oscs = [73.42, 110.0, 146.83].map(function (hz, i) { var o = ctx.createOscillator(); o.type = i ? "triangle" : "sine"; o.frequency.value = hz; o.detune.value = rnd(-6, 6); o.connect(f); o.start(); return o; });
    var lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 140; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    musDrone = { g: g, oscs: oscs.concat([lfo]) };
  }
  function stopDrone() { if (!musDrone) return; var d = musDrone; musDrone = null; try { d.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.6); setTimeout(function () { d.oscs.forEach(function (o) { try { o.stop(); } catch (e) {} }); }, 2500); } catch (e) {} }
  function flute(f, t, dur) {
    var o = ctx.createOscillator(), g = ctx.createGain(), v = ctx.createOscillator(), vg = ctx.createGain();
    o.type = "sine"; o.frequency.value = f; v.frequency.value = 5.2; vg.gain.value = f * 0.006; v.connect(vg); vg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(musBus); var s = ctx.createGain(); s.gain.value = 0.5; g.connect(s); s.connect(verb);
    o.start(t); v.start(t); o.stop(t + dur + 0.1); v.stop(t + dur + 0.1);
    noise({ t: t, dur: dur * 0.5, g: 0.006, f: f * 2, q: 6, a: dur * 0.2 });
  }
  function musicTick() {
    if (!live() || !S.music) return;
    while (musNext < ctx.currentTime + 1.2) {
      var r = Math.random();
      if (r < 0.62) { // a guzheng phrase: a short stepwise walk with a rolled pluck
        var n = 2 + Math.floor(rnd(0, 4)), t = musNext;
        for (var i = 0; i < n; i++) { musStep = Math.max(3, Math.min(16, musStep + Math.round(rnd(-2, 2)))); pluck(pent(musStep), t, 0.06, 2.2, musBus); t += rnd(0.28, 0.6); }
        musNext = t + rnd(1.6, 3.4); // slow breathing gaps
      } else if (r < 0.85) { var fs = pent(10 + Math.floor(rnd(0, 5))); flute(fs, musNext, rnd(2.2, 3.6)); musNext += rnd(3.2, 5); }
      else musNext += rnd(2.5, 4.5); // rest
    }
  }

  /* ---------- event feed (same read-only stream as InkFX / InkStage) ---------- */
  var SNAP = {}, WON = {}, lastTap = 0, gWho = null, gRealm = -1, gLog = null;
  function tap(ev, surfaces) {
    var t = nowMs(), gap = t - lastTap > 1500; lastTap = t;
    if (!surfaces) return;
    var shownModes = {};
    surfaces.forEach(function (s) {
      if (!s || !s.key) return;
      var prev = SNAP[s.key], same = !!(prev && prev.f === s.f);
      var cur = { f: s.f, tele: !!(s.tele && s.tele.dur > 0), meR: typeof s.meR === "number" ? s.meR : 1, kills: s.kills || 0, dead: !!s.dead };
      SNAP[s.key] = cur;
      if (!s.shown) return;
      shownModes[s.mode] = s;
      if (gap || !same || !live()) return;
      if (cur.tele && !prev.tele) play("tele");
      if (cur.dead && !prev.dead && s.major && !(s.winKey && WON[s.winKey])) { if (s.winKey) WON[s.winKey] = 1; play("win"); }
      if (!s.fast && cur.meR < prev.meR - 0.06) play("hit");
    });
    if (gap || !live() || !ev) return;
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i], s = shownModes[e.m]; if (!s) continue; // only the fight on screen is heard
      if (e.type === "cast") {
        var role = String(e.role || "");
        if (e.ult) play("ult");
        else if (e.crit) play("crit");
        else if (/heal/.test(role)) play("heal");
        else if (/def|guard|shield|ward/.test(role)) play("guard");
        else if (/buff/.test(role)) play("buff");
        else { var es = EL_SND[e.el]; if (!(s.fast && Math.random() < 0.6) && es) play(es); play(s.fast ? "slashFast" : "slash"); }
      } else if (e.type === "stagger") play("stagger");
      else if (e.type === "int") play("interrupt");
      else if (e.type === "ally") play("ally");
    }
  }
  SND.slashFast = function (t) { SND.slash(t, { soft: true }); };
  /* breakthroughs and loot from the UI frame (baseline on first call / new save object) */
  function global(o) {
    if (!o) return;
    var t = nowMs(), fresh = o.who !== gWho || gRealm < 0 || t - (global.lt || 0) > 1500; global.lt = t;
    var top = o.log || null;
    if (fresh) { gWho = o.who; gRealm = o.realm; gLog = top; return; }
    if (o.realm > gRealm) play("breakthrough");
    gRealm = o.realm;
    if (top && top !== gLog && typeof top.type === "string" && /^loot/.test(top.type)) play(/legend|myth|immortal|heaven|epic|rare/.test(top.type) ? "rare" : "loot");
    gLog = top;
  }

  /* ---------- public API ---------- */
  var API = { version: 1, KEY: KEY, DEF: DEF, CD: CD };
  API.settings = function () { var o = {}; Object.keys(S).forEach(function (k) { o[k] = S[k]; }); return o; };
  API.set = function (k, v) {
    if (!(k in DEF)) return false;
    if (typeof DEF[k] === "number") { v = Number(v); if (!isFinite(v)) return false; v = Math.max(0, Math.min(1, v)); } else v = !!v;
    S[k] = v; save(); applyGains(); if (ctx) musicSync(); return true;
  };
  API.toggleMute = function () { API.set("muted", !S.muted); return S.muted; };
  API.gate = gate; API.play = play; API.tap = tap; API.global = global; API.unlock = unlock;
  API.toast = function (kicker) { if (/achievement/i.test(String(kicker || ""))) play("achieve"); };
  API.sounds = function () { return Object.keys(SND); };
  API.state = function () { return { ctx: ctx ? ctx.state : "none", unlocked: unlocked, music: !!musT, played: stats.played, gated: stats.gated }; };
  API._reset = function () { last = {}; budget = []; stats.played = 0; stats.gated = 0; };

  if (doc && doc.addEventListener) {
    var onGesture = function () { unlock(); };
    doc.addEventListener("pointerdown", onGesture, true);
    doc.addEventListener("keydown", onGesture, true);
    doc.addEventListener("click", onGesture, true);
    // soft woodblock tap on tab switches and key buttons
    doc.addEventListener("click", function (e) { var el = e.target && e.target.closest ? e.target.closest(".tab, .subtab, .btn, .cb-tab, .nh-tab") : null; if (el && !el.disabled) play("click"); }, true);
    doc.addEventListener("visibilitychange", function () {
      if (!ctx) return;
      try { if (doc.hidden) { var p = ctx.suspend(); if (p && p.catch) p.catch(function () {}); } else if (unlocked) { var q = ctx.resume(); if (q && q.then) q.then(musicSync, function () {}); } } catch (e) {}
      if (doc.hidden && musT) { clearInterval(musT); musT = 0; stopDrone(); }
    });
  }
  if (root && root.InkFX) root.InkFX.audioTap = tap;
  if (root) root.InkAudio = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : this);
