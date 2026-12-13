# Unified Combat — one skill style for every mode

Status: **BUILT (v9.5, phases U0–U7), 2026-09-26.** All ten recommendations in §10 were accepted; see **§11 Decisions (final)** for what was built and where it deviates. The plan text above §11 is kept as written (against v9.4, save v9, 772 smoke tests).
User request: *"it would be nice if all the combat content had a similar attack skill style"*: the Court Raids skill system becomes the combat style of Martial Trials (stages and bosses, including the Best / Most efficient estimators and offline kills), the Heavenly Tribulation, the Nine Heavens Ascent and the Secret Realms. Raids stay as they are.
Target stays Firefox, about 1920 px, over `file://`, with deterministic fights (no rng inside a fight; seeded loot).

---

## 0. Summary of the direction (refined)

1. **One Combat Kernel.** The v9.4 raid engine is split into a mode-agnostic kernel: HQ, cooldowns/GCD, the 24 skills + 4 ultimates, marks, poise/Stagger, reactions, resonances, CDR/refunds, the Battle Scroll and a *telegraph* interface. Each mode adds a thin **adapter** that turns its own mechanics into telegraphs and states that the Scroll can read (`casting nuke`, `shield`, `curses ≥ n`, `mirror`, `burning`, `adds`, `window`, …).
2. **One Skill Book, per-mode loadouts.** Skills, levels, rarity and mastery are shared. A **Default loadout + Scroll** is inherited by every mode, and each mode can *override* it (Main / Tribulation / Ascent / Secret Realms / Raids). The raid build screen becomes the Skill Book, with mode tabs.
3. **The Battle Scroll plays every mode by default**, live and offline, with the same deterministic rules. Manual casting is optional in every mode except the stage stream (see Q6).
4. **Stage farming uses a "stream" kernel plus an analytic rotation table.** Live stage fights run the real kernel (cheap: about 2 µs per 0.1 s step), with cooldowns and HQ carrying across foes. Estimators and offline use a cached **rotation table** D(t) (damage in basic-swing units vs time) computed once per build signature. The Best / Most efficient scan stays about 10 ms.
5. **Each mode keeps its identity.** Tribulation surges, element shields, regen, tide, burn, rebirth, reflect and heart demons, NH pressure, shields and karma, and SR venom, stance, blood, star and void all become *telegraphs that skills answer*. Guard / Break / Purify / Palm / Cycle / Sever / Iron Guard / Heaven-Splitting Strike become **skills in the shared book** (migrated, not deleted).
6. **Early unlock with a curve.** One skill at Mortal (stage 10 boss). Slots, Scroll rules, marks, reactions, resonances and ultimates open realm by realm, so the early game gets one new idea per realm.
7. **Power stays in one place.** Skills scale *action damage*, not stats. `getPowerProfile` (realm gear, Jianghu residences, Mandate, Domains, relics …) is unchanged and is read once. The Jianghu companion moves from a one-shot `jhsInit` action into a party frame, and the old one-shot is removed so nothing counts twice.
8. **Balance anchor:** at each unlock step a *par* loadout reproduces today's clear times within ±5%. A good build is worth ≈ +0.10–0.15 log of power in every mode (raids measure +0.30 poor vs good). Existing pacing is kept.

---

## 1. Audit — how each mode fights today (v9.4 code)

| Mode | Model | Tick | Player actions | Estimator / predictor | Offline |
|---|---|---|---|---|---|
| **Martial Trials (main stages)** `combatStep` | Tick duel on huge numbers: you hit `damage(p.atk, e.def)` every 0.8 s, foe every 1.2 s; respawn 0.6 s (+30% heal); recovery 3 s; 180 s stalemate guard; auto-push/fall-back | 0.1 s sub-steps in `tick` | none (auto) | `estimateFight` (win/time); `mainStageEstimate` replays the duel analytically (hits, kill, loss, reliable ≤ 30% HP, stones/s); `findEfficientStage` scans ≤ 6000 stages (coarse + fine): **~11 ms, 3,097 evaluations** on the 10258 save | `computeOffline`: highest winnable stage by `estimateFight`, kills = t / cycle × 0.5, stones + expected materials |
| **Heavenly Tribulation** `tribStep` | Normalised stat block; 60 s limit, enrage at 45 s (+15%/s); 8 bosses × tiers; attunement (5 elements, 1.5 s channel), artifacts, trees, Ascension keystones/decrees | 0.1 s | 5 skills (Thunder Palm, Guard Stance, Purify, Five-Element Cycle, Heaven-Severing), 2 base slots, per-skill autocast toggles, "hold back" in reflect; levels bought with essence | `simulateTribFight` (~1.3 ms) | **never** (only the Lightning Rod essence trickle) |
| **Nine Heavens Ascent** `nhFightStep` | Relative-power duel: `nhRel(atkLog − eLog + 0.7)` damage/hurt multipliers (clamped ±3 log), fixed HP 1000; floor mechanics shield / burn / surge / reflect / regen / spike / demon / karma / chaos | 0.1 s | Guard / Break / Purify buttons (`f.cds`), auto flags | `simulateAscent` (~0.4 ms) | `nhOffline`: best winnable floor (≤ 12 sims), clears × 0.5 eff., Merit, crystals |
| **Secret Realms** `srFightStep` | Map run; relative power `rel` (suppression + row + elite/boss); run HP carries between rooms; hazards per realm (misty venom, sword stance-reflect, blood debt + Blood Bloom channel, star window, void phasing); talismans/boons/sets | 0.1 s | Iron Guard, Heaven-Splitting Strike, signature (per realm); `auto` flags; `srSmartCast` | `simulateSrRun` (+ `srAutoPick` for paths) | paused (keys regenerate only) |
| **Court Raids v2** `raidFightStep` | Fixed savage scripts, pathways, telegraphs, poise/Stagger, adds, HQ, marks, reactions, resonances, party of allies | 0.1 s | 24 skills + 4 ults, 4–8 slots, Scroll (uncapped), presets, Suggest, side-step | `simulateRaid` (~2 ms / 100 s fight), `raidMaxLevel`, `raidPredict` | none (decision 8) |

Shared hooks already in place: `getPowerProfile` (one power for every mode), `fxOut` / `fxIn` (realm-gear per-hit effects), `jhsInit` / `jhsOut` / `jhsIn` (companion, Blood Art), the Mandate (`raidMandateFx`) in every mode.
**Measured cost:** the kernel steps at ≈ 2 µs per 0.1 s. A main stage fight at the frontier is 1 swing (0.8 s kill + 0.6 s respawn = 1.4 s cycle, 14 steps ≈ 30 µs), so running the kernel live is essentially free. The real cost is **estimators and offline**, which must stay analytic.

Things that reference the old skills and must be remapped: achievement `tMirror` ("without Guard Stance equipped"), `stats.mirrorNoGuard`, `trib.skillLv / equippedSkills / autoCast / holdBack`, the Trib skill-slot achievements (tXV slot for Sever), the NH `cds {guard, break, purify}`, SR `cd {guard, strike, sig}` + `sr.auto`, relic/artifact stats `guard` (Guard soak) and `cdr`, the Ascension keystones that modify Palm/Guard/Purify, SR talismans ("bell" CDR, "Returning Sword", "Void Sight", "Purging Breath"), and browser checks that click those buttons.

---

## 2. The Combat Kernel (shared)

- **State per fight:** `hq, hqMax, gcd, cd{}, queue[], marks{}, poise, stag, auraEl, buffs, shields on you, side (L/R)`, the loadout, the Scroll, and the party.
- **Adapter interface:** `adapter.init(f)`, `adapter.step(f, dt)` (foe script: emits `f.cast = {c: nuke|heal|cleave|summon|channel|window|phase, dur, unstop, side, el}`, sets `f.shield`, `f.curses`, `f.burning`, `f.mirror`, `f.adds`, `f.window`, `f.phased`), `adapter.hitFoe(f, dmg, meta)`, `adapter.hitMe(f, dmg, meta)`, `adapter.end(f)`. Kernel calls: `kernelStep(state, f, dt)` → Scroll → cast → damage → marks/reactions.
- **Damage units:** every mode expresses damage as *basic-swing units* × the mode's own scale (main: `damage(p.atk, e.def)`; Trib: normalised ATK; NH/SR: `rel` multipliers). Skills are multipliers on the unit (Sword Qi Slash ×4 …), so the same skill numbers work everywhere.
- **Basic swing re-tune:** in raids skills ≈ 70–90% of damage. Elsewhere the basic swing is scaled down by the loadout's par factor so that the *par* loadout at that point in the game reproduces today's DPS (see §6, Q3).
- **Condition vocabulary** (Scroll) is extended with mode-neutral keys: `window` (star alignment, trib enrage-free, void visible), `phased`, `channel` (Blood Bloom, regen channel), `rebirth`, `pressure ≥ n` (NH spike), `will ≤ n` (heart demon), `venom ≥ n`, `debt ≥ n`, `stageBoss`, `firstBlow`. Unknown keys in a mode are simply false, so one Scroll can serve all modes.
- **Resource carry:** in the *stage stream*, HQ, cooldowns and marks carry from foe to foe (marks decay on death: half kept). Everywhere else each fight starts fresh, with HQ at 50% (raids unchanged).

## 3. How each mode converts

### 3.1 Martial Trials (stages, bosses, estimators, offline)
- **Live:** `combatStep` becomes the *stream*: the kernel runs across foes. Normal foes have no telegraphs (the Scroll just rotates damage). **Every 10th (boss) stage** gets one light script from a pool of 6 (a nuke at 60%, a shield at 50%, a heal channel, a cleave, adds, a curse), picked by `stage mod 60`, so stage bosses teach the vocabulary early.
- **Kill time:** 1-swing farms stay 1 swing (the opener always fires a ready skill, and the cycle floor stays 1.4 s). Skills matter at the push frontier and on bosses, which is where they should.
- **Estimators:** a **rotation table** per build signature (loadout, levels, Scroll, CDR, HQ gains, the party): simulate 120 s of the stream against a no-telegraph dummy and the 6 boss scripts. Store cumulative damage D(t) in swing units at 0.1 s resolution from a *steady-state* start (and from a cold start for bosses), plus damage-taken multipliers. Then:
  `hitsEq = e.hp / damage(p.atk, e.def)`, `kill = D⁻¹(hitsEq)` by binary search, `taken` uses the table's mitigation profile.
  `mainStageEstimate` / `estimateFight` / `findEfficientStage` keep their shape and cost: the table costs about 2–4 ms and is rebuilt only when the signature changes, and each lookup is O(log n).
- **Offline:** the same table gives the steady-state kill rate. `kills = t / cycle × 0.5` as today, so hours of catch-up stay O(1). Boss stages use their script's table.
- **Accuracy gate:** tests compare live stream vs estimator on 40 stages × 3 saves; the kill-time error must be ≤ 3% and "reliable" must never be true for a stage that loses live.

### 3.2 Heavenly Tribulation
- Mechanic → telegraph mapping:
  - **surge** → `nuke` (unstoppable at Tier XV+) → answered by Guard, Golden Bell or a shield.
  - **element shield** → `shield` with an element → answered by a breaker, or by a skill of the countering element (×3). This replaces attunement.
  - **regen** → `heal` channel with its floor → answered by an interrupt or Court-Breaking Strike.
  - **tidal** → `curses` (slow stacks) and **burn** → `burning` → answered by Pure Heart Mantra.
  - **rebirth** → a `rebirth` window: a finisher inside it denies the rebirth (Thunder Palm's old job).
  - **reflect** → `mirror` → answered by holding off, Guard or Void-Step. The old "hold back" becomes a default Scroll rule.
  - **will / heart demon** → a `will` meter → Pure Heart restores Will.
  - **cycle** → `auraEl` changes, which reactions use.
- **Old skills become Book skills:** Thunder Palm, Guard Stance, Purify, Five-Element Cycle and Heaven-Severing Sword map onto `palm`, `guard`, `pureHeart`, a new `cycle` (the utility skill "attune to counter + 25% for 4 s") and `heavenSplit` (or a new `sever` ultimate; Q7). Essence-bought levels convert to Book levels (§7).
- **Keystones / decrees / physiques** that touched Palm/Guard/Purify retarget the mapped skill ids. Artifact `guard` soak adds to Guard's reduction; artifact `cdr` adds to kernel CDR (capped at 40% as today).
- Still **never offline**. `simulateTribFight` → kernel sim; auto-retry unchanged.

### 3.3 Nine Heavens Ascent
- Floor mechs become telegraphs:
  - shield → `shield`;
  - burn → `burning`;
  - surge → `nuke`;
  - reflect → `mirror`;
  - regen / heal → `heal` channel;
  - spike → `pressure` window (the Guard answer);
  - demon → `curses` + `will`;
  - karma → a debuff that stacks on your casts (a reason to vary skills);
  - chaos → two of the above.
- Lord floors get a 3-phase script (reusing raid phase machinery). The Guard / Break / Purify buttons are replaced by the hotbar.
- `simulateAscent` / `nhOffline` use the kernel sim (≈ 2 ms × ≤ 12 floors = ≤ 25 ms at load, fine).

### 3.4 Secret Realms
- Hazards become telegraphs and conditions:
  - misty venom → `venom ≥ n` (Pure Heart or Purging Breath clears it);
  - sword stance → `mirror` window;
  - blood debt → `debt ≥ n`, and the Blood Bloom → a `heal` channel to interrupt;
  - star alignment → `window` (burst skills ×2, a natural "hold finisher for the window" rule);
  - void phasing → `phased` (skills miss unless Void Sight; the rule "step/guard while phased").
- Run HP carry stays; HQ carries between rooms (a run resource, like HP).
- Iron Guard / Heaven-Splitting Strike / realm signature → `guard` / `needle`+`courtBreak` / a per-realm *boon skill* that appears in the loadout for that run only (a 9th slot).
- Talismans stay: "bell" → CDR 25%, "Returning Sword" → mirror reflect-back.
- `srSmartCast` / `srAutoPick` / `simulateSrRun` use the kernel. Offline stays paused.

### 3.5 Court Raids
- Unchanged gameplay. Their skill state moves from `nh.r2.skills` into the shared Book. Their loadout and Scroll become the *Raid* override (the default when migrating).

## 4. Performance plan

| Case | Approach | Budget |
|---|---|---|
| Live stage stream | Real kernel, 0.1 s sub-steps (as now) | ≈ 2 µs/step; ≤ 1 ms per 100 ms frame with all modes live |
| Large frame (tab hidden 10 min) | Sub-steps are capped at 600 s of stream (6,000 steps ≈ 12 ms); beyond that the analytic table is used (as offline, 100% eff. while the page is open) | ≤ 20 ms per catch-up |
| Best / Most efficient | Rotation table + O(log n) lookup inside the existing scan | stays ≈ 10–15 ms (+ 2–4 ms table rebuild on build change) |
| Offline hours | Table steady-state rate × 0.5 | O(1) main; ≤ 25 ms NH (≤ 12 floor sims) |
| Predictions in UI (Trib/NH/SR/raid) | Kernel sim, memoised by (build signature, target), recomputed at most every 2 s | ≤ 3 ms each |

Build signature = hash of the loadout, skill levels and rarity, Scroll, CDR/HQ sources, party and relevant power logs rounded to 0.01. The cache holds 8 entries.

## 5. Skill unlock pacing (from the start)

| When | Unlocks | Why here |
|---|---|---|
| Mortal, stage 10 boss | Book + **Sword Qi Slash** (1 slot), HQ bar; the Scroll auto-casts it | one button, visible damage spikes |
| Mortal → Qi Condensation (breakthrough) | slot 2 + **Heavenly Guard** + side-step on boss stages; first boss script (a nuke) | first answer to a telegraph |
| Qi Condensation, stage 100 | Battle Scroll *editable* (2 rules); Palm of the Five Mountains (shield boss) | automation is shown before it's needed |
| Foundation Establishment | slot 3, **marks** (Slash marks, Thousand Swords finisher), 3 rules | first combo |
| Core Formation (Jianghu opens) | slot 4, **elements & reactions**, ally party frame (1 companion) | ties to allies |
| Nascent Soul (SR open) | **resonances**, Pure Heart, interrupts; 1 run-boon slot in SR | hazard answers |
| Spirit Severing (Trib at stage 1000) | slot 5, poise / Stagger, presets | Trib needs it |
| Immortal Ascension | **ultimates** (1 slot), slot 6 | matches raid/Trib XV |
| Dao Seeking + | slots 7–8 (also via achievements / bands), more rules (uncapped as raids) | endgame build depth |

**Where skills come from:**
- the first clears of stage bosses every 100 stages (a Technique Scroll from a pool weighted to the mode's needs);
- Tribulation tier clears;
- SR shrines and treasure;
- Jianghu manuals and sect techniques (already exist);
- raid Edict Scrolls;
- achievements.

The 24 raid skills are sorted into 4 "circles" of 6 (Mortal–Foundation, Core–Spirit, Ascension, Dao) so drops follow progress. **Skill levels / rarity:** one currency, *Insight 悟* (Q5), earned in every mode ∝ time played there, plus mastery XP from use. Raid Seals keep relics and the Exchange.

## 6. UI per mode (1920 px, parchment)

Shared components (from the raid UI):
- a **hotbar** (HQ bar, up to 8 skill buttons with conic cooldown sweep, ult, side-step, key badges);
- a **cast bar + warning overlay** (colour-coded telegraph);
- **condition chips**;
- a **Scroll drawer** (collapsed: the active preset name + the last fired rule; expanded: the rule editor);
- the **Skill Book** modal (the raid build screen with tabs `Default · Trials · Tribulation · Ascent · Secret Realms · Raids`; each tab shows "inherits Default" / "override");
- a **"Skills: 78% of damage · downtime 22%"** readout.

- **Martial Trials:** the duel panel gets a slim hotbar row (read-only in the stream, pulses on casts) and the cast bar appears only on boss stages. Best / Most efficient buttons unchanged; their tooltip adds "rotation: ×D". No new column is needed.
- **Tribulation:** the arena's skill-slot block and attunement picker are replaced by hotbar + cast bar. Mechanic chips become telegraph chips. The element picker is gone; the loadout's element resonance is shown instead.
- **Ascent:** Guard / Break / Purify buttons → hotbar. Lord floors show phase pips like raids.
- **Secret Realms:** the fight card inside the map run gets the hotbar (+ run-boon slot), a hazard chip row and HQ in the run header.
- **Raids:** unchanged apart from the Book tab.
- Hotkeys 1–8 / U / S work in whichever mode's fight is visible. No horizontal overflow at 1920 / 1024 / 420 (browser checks).

## 7. Save migration (stay v9, new defaulted block)

New `cb` block (Combat Book):
`{ v: 1, skills: {id: {lv, rar, xp, m}}, insight, loadouts: {def: {ids[], ult}, main|trib|nh|sr|raid: null | {ids[], ult}}, scrolls: {def: presets[3], …same override shape}, preset: {mode: idx}, unlocked: {circle, slots, rules}, stats: {} }`.

Migration on load (idempotent, junk → defaults, no NaN):
1. `nh.r2.skills` → `cb.skills` (raid levels kept). `nh.r2.loadout / ult / presets` → the `raid` override; the Default loadout = Suggest for the player's unlock state.
2. **Trib skills:** `trib.skillLv` palm/guard/purify/cycle/sever → the Book level of the mapped skill (max with an existing raid level). Essence spent beyond the Book's level curve is refunded as essence. `equippedSkills` → the `trib` override. `autoCast` false flags → Scroll rules left out. `holdBack` → the rule "no damage skills while mirror".
3. NH / SR auto flags → Scroll rules in their overrides (Guard on `nuke`, Break on `shield`, Purify on `curses ≥ 3`).
4. Skills the player's progress should already own (by the §5 table) are granted at level 1, so a 10258 save starts with circles 1–3.
5. Remapped achievements: `tMirror` becomes "…with no defensive skill in the Trib loadout"; already-unlocked ones stay unlocked.
6. `nh.r2.skills` is kept read-only for one version (rollback safety) and then dropped.
7. Fresh saves = v9 defaults; the "fresh save identical to v8" smoke test excludes `cb`.

## 8. Risks

- **Balance shifts (high):** every mode's clear times move. Mitigation: the par-loadout anchor (Q3); `tools/combat-sim.js` runs every mode on fresh / 4031 / 10258 saves before and after, and fails when par clear times move more than ±5% or reward rates more than ±10%.
- **Estimator accuracy (high):** the rotation table vs live stream (cooldown phase at fight start, carry-over). Mitigation: steady-state + cold tables, the ≤ 3% gate, and "reliable" stays conservative (uses the cold-start table).
- **Performance (medium):** hidden-tab catch-up and per-frame multi-mode kernels. Mitigation: the §4 budgets are pinned by a smoke timing test (generous thresholds).
- **Early-game overload (medium):** one idea per realm, the Scroll plays by default, a tutorial toast per unlock.
- **Mode identity loss (medium):** each adapter keeps its own mechanics, and only the *answers* are unified. Tribulation's element attunement is the biggest loss (Q9).
- **Test churn (high):** 87 lines of smoke-test.js call the Trib/NH/SR skill or main-duel APIs directly (an estimated 100–150 of the 772 checks depend on them); browser checks click the old buttons. Mitigation: phase-by-phase rewrites, keeping the kernel raid tests green throughout.
- **Double counting (medium):** the companion one-shot vs party frame, realm-gear per-hit procs on multi-hit skills. Rule: a skill cast = one `fxOut` hit, and the companion acts only through the party.
- **Save rollback:** keep old keys for one version.

## 9. Phased build order

| Phase | Content | Exit criteria |
|---|---|---|
| **U0 Kernel** | Extract the kernel + adapter interface from the raid engine; raids run on it | all raid tests + raid-sim numbers identical |
| **U1 Book & save** | `cb` block, migration, Skill Book modal with mode tabs, inheritance, Insight, unlock table | migration tests on 4031/10258/fresh; no NaN |
| **U2 Tribulation** | adapter, skill remap, keystone/artifact retargets, UI | Trib clear times of par builds ±5%; achievements remapped |
| **U3 Ascent** | adapter, lord phases, offline via kernel sim | NH offline Merit ±10% |
| **U4 Secret Realms** | adapter, hazards, run boons, smart cast/auto pick on kernel | SR run sims ±10% |
| **U5 Martial Trials** | stream kernel, boss scripts, rotation table, estimators, offline | estimator ≤ 3%; findEfficientStage ≤ 20 ms; offline ±5% |
| **U6 Early game** | unlock curve, skill sources, tutorial toasts, pacing sim (first breakthrough still ≈ 10–15 min) | overhaul-pacing within targets |
| **U7 Polish** | `tools/combat-sim.js`, achievements, screenshots (`screenshot-combat-*.png`), docs, zip | all tests + both browser checks green |

---

## 10. Design questions (with recommended answers)

1. **One shared Skill Book, or separate skills per mode?**
   *Recommended:* one shared Book (skills, levels, rarity, mastery), with a Default loadout + Scroll that every mode inherits and an optional per-mode override.
2. **How should stage farming run skills?**
   *Recommended:* the live stage "stream" runs the real kernel, with cooldowns and HQ carrying across foes. Estimators and offline use a cached rotation table (analytic, O(log n) per stage). Offline efficiency stays 50%.
3. **Should skills shift the balance or just re-express it?**
   *Recommended:* re-express it. A par loadout at each unlock step matches today's clear times within ±5%, and good builds give up to ≈ +0.10–0.15 log of power per mode (so building matters but doesn't break pacing).
4. **When do skills start?**
   *Recommended:* Mortal, stage 10 boss (Sword Qi Slash, 1 slot, auto-cast), then one new idea per realm (§5). The editable Scroll opens at Qi Condensation stage 100, ultimates at Immortal Ascension.
5. **What pays for skill levels?**
   *Recommended:* one universal currency, Insight 悟, earned in every mode plus mastery from use. Raid Seals / Merit stop paying for skill levels (Seals keep relics + Exchange). This avoids "grind raids to level Trib skills".
6. **Manual play?**
   *Recommended:* optional manual casting in Tribulation, Ascent, Secret Realms and raids (hotkeys; the Scroll fills gaps when *Scroll* is on). The stage stream is Scroll-only, with a "take control on boss stages" toggle.
7. **What happens to the old mode skills and their investments?**
   *Recommended:* they become Book skills (Palm → Thunder Palm/palm, Guard → Heavenly Guard, Purify → Pure Heart, Cycle → a new utility skill, Sever → a Trib-flavoured ultimate that shares the heavenSplit slot rules). Essence-bought levels convert to Book levels, and any surplus is refunded as essence. Achievements tied to them are remapped; unlocked ones stay unlocked.
8. **Save version?**
   *Recommended:* stay v9 with a defaulted `cb` block (as every v9.x step), keeping the old raid/Trib skill keys read-only for one version for rollback.
9. **Tribulation's element attunement?**
   *Recommended:* retire the manual attunement picker. Element shields are answered by skills of the countering element (×3 into the shield) or by breakers. The loadout's element resonance replaces the attunement bonus, and Five-Element Cycle keeps an "attune to counter" skill for players who liked it.
10. **Allies outside raids?**
    *Recommended:* the companion becomes one party frame (it casts its signature skill on its own Scroll logic) in Tribulation, Ascent and Secret Realms. The old one-shot `jhsInit` action is removed so it isn't counted twice. Residences stay passive in `getPowerProfile`. Raids keep the full party.

---

## 11. Decisions (final)

Accepted by the user on 2026-09-26: **all ten recommendations of §10**, plus a Jianghu tuning pass. Built in v9.5 (save stays v9), phases U0–U7.

| # | Decision (final) | As built |
|---|---|---|
| 1 | One shared **Combat Book** (skills, levels, rarity, mastery) with a **Default loadout + Scroll** every mode inherits, and an optional **per-mode override** | `state.cb` (+ the skill store `nh.r2.skills`, shared with raids). Book modal with tabs Default · Martial Trials · Tribulation · Ascent · Secret Realms · Raids. An override is shown with •, "Revert to Default" drops it. |
| 2 | The live stage fight is a **stream** with cooldowns and HQ carried across foes. Estimators and offline read a **cached rotation table**. Offline stays at **50%** | `combatStep` runs the kernel. `cbTable`/`cbMainTable` are cached per Book revision. `cbKillBeats` follows the stream chain (mean) and uniform offsets (max). Offline stays O(1). |
| 3 | Re-express, don't rebalance: the **standard loadout keeps clear times within ±5%**. A good build gives **up to ≈ +0.10–0.15 log** | λ normalisation per mode against the standard loadout (`cbNorm`), soft cap `CB.UCAP_LOG = 0.12`. NH/SR use par anchors (below). |
| 4 | Skills start at the **Mortal stage-10 boss**. The editable Scroll opens at **Qi Condensation stage 100**. **Ultimates** open at **Immortal Ascension** | `cbFeat` / `cbUnlockNext`, grants in `cbCheckSources` (stage hundreds, trials, floors, realms). |
| 5 | One currency, **Insight 悟**, plus **mastery** from use | Named **Martial Insight 悟**, because "Insight Scrolls" already exists. It is earned in every mode. Court Seals / Merit no longer buy skill levels (Seals keep relics + the Exchange). |
| 6 | **Manual casting is optional**. Stage farming is **Scroll-only** with a **take control on boss stages** toggle | Hotbars in Trials / Tribulation / Ascent / Secret Realms (keys 1–8, U = ultimate, click = queue). The Battle Scroll toggle is per mode. The stage bar has "Take control on bosses" (`cb.bossCtl`). |
| 7 | Old skills map to Book skills and **surplus is refunded**. Achievements are reworded, **no unlock lost** | Tribulation Palm/Guard/Purify/Cycle/Sever → Book palm/guard/pureHeart/cycle/heavenSplit. Levels convert **rounding up**, so the refund is 0 on both fixture saves. The one reworded achievement is `tMirror`, and every unlock is kept (70/70 on 10258, 45/45 on 4031). |
| 8 | Save **stays v9** with a defaulted `cb` block. The old skill data stays **read-only for one version** | `cb.legacy` holds the old `trib.skillLv` / `equippedSkills` / attunement. `loadCb` sanitises the block, and round-trips are idempotent (`raidSanitize` with `book: true`). |
| 9 | The Tribulation **attunement picker is retired**, replaced by **counter-element skills + Five-Element Cycle** | The picker is hidden (kept in `#trib-legacy` for rollback). Counter-element skills deal ×3 into a shield, and Five-Element Cycle attunes to the counter. The Fire/Water/… trees still power their element. |
| 10 | The **companion becomes a party frame** in Tribulation / Ascent / Secret Realms. Residences stay passive. Raids keep the full party | The frame casts its signature every 30 s (`jhsRearm`: Blade opening strike, Healer heal, Vanguard blocks, Sage ward, Strategist buff). The old one-shot companion action is not counted twice. Stage fights get residents only. |

### Implementation notes and deviations

- **Kernel split (U0):** raids run on the shared kernel. `tools/raid-snapshot.js` shows 108 fixed raid configs (6 bosses × 6 levels × 3 kits) bit-identical to the pre-split engine. This is also a smoke test.
- **Par anchors (NH / SR):** these modes' old fights had no skill layer to match, so the standard loadout is anchored to the old duel:
  - `nhParK` returns **k**, a clear-time par, and **h**, a survival anchor. h is the smallest foe-damage multiplier in [1, 3] at which the standard loadout is no safer than the old duel on floors where that duel dies or loses ≥ 30% HP.
  - `srParK` uses k only.
- **Stage estimator:** mean kill time from the stream chain, where cooldowns carry from kill to kill. Measured against live fights at 0.02 s steps, the error is at most 0.00% (standard), 1.97% (good build) and 0.69% (migrated save).
  - At the game's 0.1 s tick, a kill lands one frame late in both the old and new engine (float accumulation).
- **Boss telegraph on stages:** from Qi Condensation, stage bosses telegraph a killing technique. "Take control" lets you answer it yourself. Otherwise the Scroll does.
- **Grants on huge jumps:** more than 200 pending stage-hundreds roll into Insight instead of 200+ grants, and trib / NH / SR grant gaps are capped at 200.
- **Basic strike floor:** a skill-less build is never weaker than the pre-v9.5 duel on stages.

### Jianghu tuning (same build, reversible constants)

- Residence growth **stays uncapped**.
- Ally training is **600·1.45^r s** per realm (`JH_TRAIN_SEC` 1800 → 600, about ⅓). A Marrow-Washing Pill is still 2 h of training.
- A Vanguard companion blocks at least **2** blows (`max(2, 1 + ⌊1.5·s⌋)`, cap 12).
- Travel times are unchanged.
- Main-stage support: residences stay passive, and the companion frame is not on stages.

### Results (v9.5 build)

| Check | Result |
|---|---|
| Raid regression | 108/108 identical |
| Standard loadout vs v9.4 | Trials 0.0% on all 15 rows, Secret Realms 0.0%. Tribulation 0% except one row −14% (4031 trial 110: 11.3 → 9.7 s, one beat). Ascent 0% except 10258 floor 10 −5.5% (one beat). Every NH win/loss outcome is unchanged. |
| Good build (Lv 40 Star skills) | Trials −20…−26% clear time (≈ +0.10–0.13 log); mid-game stage 7 −41% (its deaths vanish). Tribulation 0…−28%. Ascent −16…−32% (10258 floor 20 flips loss → win). Secret Realms −15…−25%. |
| Estimator vs live | ≤ 1.97% (kill time), well inside 3% |
| Performance | `combatStep` 34.8 → 39.3 µs (10258), 22.2 → 25.8 µs (4031). `findEfficientStage` ≈ 7.7 ms (unchanged). `computeOffline` ≈ 0.3–1 ms for 1 h … 1000 h (constant). |
| Saves | 10258 and 4031: no NaN / Infinity through load, round-trip, 600 s stage play, Tribulation, Ascent, Secret Realm, raid and 1000 h offline (`tools/nan-scan.js`) |

