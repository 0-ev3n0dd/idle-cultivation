# Visual Polish Plan: InkFX (v9.5)

Status: **built.** The user said "go ahead and push what you think would work, we can adjust after", so every question below is recorded with my recommendation as the **final decision**. Each one can be reversed cheaply.

## 1. Audit: the state before this work (10258 save, Firefox 1920×1080, `tools/polish-audit.js before`)

- **Skill names were broken or clipped.** 25 of 45 visible skill buttons (stage, Tribulation, Nine Heavens, Secret Realm, Raid, Book) had a word broken mid-word or a name clipped by the 2-line clamp, e.g. "Thousa nd Swords…". The cause: the name shared a row with the glyph and cost, which left ~43 px for it. Every button did have a tooltip.
- **Feedback that already existed:**
  - `floatText()`, used only for meditation gains;
  - a 0.18 s `.fighter.hit` shake on the enemy card;
  - a conic cooldown overlay, with a centred number that covered the name;
  - ready (jade) and queued (gold) borders;
  - a pulsing `cb-tele` telegraph line.
- **Icons:** skill "icons" were a bare glyph (`RAID_SK[id].g`).
- **Status:** raid buffs showed as a text line, with elements as text chips. The other modes had no status display.
- **Missing entirely:** damage numbers, crit/heal/shield/dodge feedback, cast VFX, death and phase effects, and any FX setting.
- **Motion:** some `prefers-reduced-motion` rules existed.
- **Not fixed (copy only):** the Nine Heavens "Jianghu allies" line still says the companion "acts once in every floor & raid fight". Since v9.5 re-arms the companion every 30 s, that text is out of date.

## 2. System as built

**Engine events (`game.js`, render-only)**
- API: `vfxOn(on, pred)`, `vfxDrain()`.
- The queue is capped at 128 and is filtered by a predicate. The UI accepts only the fights on screen: stage, Tribulation, Nine Heavens, raid, Secret Realm.
- Every emit sits behind `VFXQ !== null`, and sims and dummies never emit. With FX off, or in any simulator or offline catch-up, the cost is one null check.
- Events:
  - `cast`, with element, role, crit, ult, and whether it did damage;
  - `int` (interrupt, with perfect);
  - `stagger`;
  - `react` (element reaction);
  - `crit` (raid basics);
  - `ally` (companion signature).
- Nothing in the engine reads the queue.

**Statuses:** `cbStatusList` gives every kernel mode (stage, Tribulation, Nine Heavens, Secret Realm) a `me`/`foe` status list in `cbView`.

**`fx.js` (`window.InkFX`, no assets)**
- Floating numbers by type:
  - normal;
  - crit (暴 prefix, large);
  - heal (+, jade);
  - shield (◈);
  - dodge ("evade");
  - element (element colour);
  - damage taken.
- Numbers use the game's big-number format (`G.formatNumber`). Hits on the same anchor and type within 350 ms merge into one number with a ×N count (900 ms on fast stage farms or Reduced). At most 40 numbers exist at once.
- VFX families: metal (twin sword slashes), fire (ink-flame bloom), water (ripple rings), wood (vine sweep), earth (cracked seal), plus heal, defense, buff, interrupt, break, control and neutral.
  - All are CSS/SVG in the sumi-ink palette.
  - Reduced mode swaps them for a soft ink wash.
- Ultimates stamp a vermilion seal wash with the skill's glyph.
- Hit feedback: a hit flash, a light shake (2–4 px) and a ~90 ms **visual** hit-stop on crits, boss hits and ults.
- Enemy death: an ink dissolve. Fast stage farms get a plain flash instead.
- Boss phase changes: a "Phase II/III" banner with a shake.
- Telegraph: a ring on the portrait during a wind-up, plus a striped bar that pulses faster in the last 0.6 s (`soon`).
- Diffing: each frame compares the foe's HP and shield, your HP, evades, kills and phase for the visible surface, and pairs that with the engine events.
- After a gap over 1.5 s (tab switch, offline) it re-baselines instead of replaying.
- Hidden tab or Off clears everything and does no work.

**Icons (hybrid procedural)**
- Each icon has: a jittered brush-stroke ring in the element colour, a paper wash, the skill's brushed character, a role motif badge (burst / heal / defense / interrupt / break / debuff / buff / utility / finisher), and a dashed gold ring on ultimates.
- Icons are generated in code, seeded by id so they're stable, and cached.
- Used on the stage, Tribulation, Nine Heavens and Secret Realm bars, the raid hotbar, the side-step button, the Book and raid-build cards, raid party frames and the companion line. Status icons are used in the status rows.

**Skill buttons**
- Layout: row 1 is icon + cost ("40 HQ" or "native"), with the element tag top-right. Row 2 is the full name: up to 2 lines, breaking only between words, with smaller type for long names.
- States:
  - cooldown sweep with the seconds shown in the icon, not over the name;
  - queued (gold);
  - ready (jade);
  - not enough Qi (`noqi`, cost shown in red);
  - on cooldown (`oncd`, dimmed);
  - a flash when a skill fires.

**Settings (footer)**
- Effects: Full / Reduced / Off, plus a "Screen shake" toggle (only available on Full).
- Stored in localStorage (`idleCultivation.fx.v1`), not in the save.
- `prefers-reduced-motion` makes Reduced the default.

## 3. Icon options and count

Icon count:

| Group | Count |
|---|---|
| Raid/Book skills | 29 (24 regular, the Book-only Five-Element Cycle, 4 ultimates: Heaven-Splitting Sword, Nine-Dragon Seal, Undying Lotus, Primordial Chaos) |
| Per-mode native techniques | 0 extra (they reuse those skill ids) |
| Side-step | 1 |
| Jianghu allies / companion signatures | 24 |
| Status effects (buffs/debuffs incl. aura) | 31 |
| **Total** | **85** |

| Option | What it is | Pros | Cons |
|---|---|---|---|
| (a) Procedural | Code-drawn SVG glyph seals | Zero assets, instant, matches the brush UI, scales to any size, new skills get icons for free | Less painterly than the portraits |
| (b) AI-painted | 85 raster paintings | Richest look, matches the enemy art | ~85 images to prompt and curate (~2–4 MB), style drift, have to redo for every new skill, harder to read at 30 px |
| (c) Hybrid (**chosen**) | Procedural element-coloured ink frame + brushed character + role motif | Readable at 30 px, consistent, no assets; a painted centre can be dropped in per skill later | Glyphs need the CJK web font (already loaded) |

## 4. Questions, recorded as final decisions

1. **Which icon approach?** Decision (final): (c) the hybrid procedural approach for all 85. Painted centres can come later as an optional upgrade.
2. **Art style for the VFX?** Decision (final): sumi-ink on parchment, with element colours from the existing palette (metal gold, fire vermilion, water indigo, wood jade, earth ochre). No glows or particles beyond ink.
3. **How dense should damage numbers be?** Decision (final): numbers on every surface. Hits on the same target and type within 350 ms merge (900 ms on fast farms or Reduced), with a ×N count. At most 40 on screen. Big-number formatting always.
4. **Crit presentation?** Decision (final): a large vermilion number with the 暴 prefix, a flash, a light shake and a ~90 ms hit-stop. Boss hits and ultimates get the same treatment.
5. **Screen shake by default?** Decision (final): on for Full, with its own toggle. Off for Reduced/Off and under `prefers-reduced-motion`.
6. **Default intensity?** Decision (final): Full, or Reduced when the OS asks for reduced motion.
7. **Hit-stop: real or visual?** Decision (final): visual only (a CSS pause on the portrait). The engine clock is never paused, so combat results can't change.
8. **Which modes first?** Decision (final): all modes at once through one shared layer driven by the unified engine: stages, Tribulation, Nine Heavens, Secret Realms, Raids.
9. **Hidden tab and offline?** Decision (final): FX pause and clear when the tab is hidden. Offline catch-up and simulators emit nothing. On return the layer re-baselines instead of replaying.
10. **Where do FX settings live?** Decision (final): footer controls, stored in localStorage. They are a per-device preference and never touch the save or export strings.
11. **Sound?** Decision (final): not now. Revisit with a separate mute setting.
12. **Buff/debuff display?** Decision (final): a status icon row under each skill bar (yours on the left, the foe's on the right), plus the raid party frames. Each icon has a tooltip naming the effect.

## 5. Guarantees and verification

- FX never changes results:
  - `smoke-test.js` compares FX on vs off with a seeded RNG and gets identical results for the live stage, Tribulation, Nine Heavens and raid, and for the Tribulation and Ascent sims;
  - the 108-fight raid snapshot is identical with FX on;
  - sims emit nothing.
- Performance: `combatStep` on the 10258 save is ~39 µs before and after (with FX on and events drained it is also ~39 µs).
- Screenshots: `tools/polish-audit.js after` (skill-name fit, 0 of 45 bad) and `tools/polish-shots.js` produce `screenshot-polish-*.png`.
