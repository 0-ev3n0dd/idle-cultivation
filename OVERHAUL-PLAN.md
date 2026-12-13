# Overhaul Plan: One Power, Every Mode

*Originally an audit and plan (v8 baseline). **Status: built as SAVE_VERSION 9.** The player's answers and the final design as built are in section 00 below. Sections A–D are the original audit and proposal, kept for reference. Where they differ from section 00, section 00 wins.*
Code baseline: `game.js` (SAVE_VERSION 8), `ui.js`, smoke suite 515/515.
Measurements come from the real saves `test-fixtures/user-save-10258.txt` (Realm 8 True Immortal, best stage 10,258) and `user-save-4031.txt` (Realm 6, stage 4,031). The scratch measurement scripts live in `/workspace/tmpsr/audit/` (`m1.js`, `m2.js`, `m3.js`, `proto.js`, `proto2.js`). They are not shipped and are not part of the repo.
All line numbers refer to `game.js` unless marked `ui.js`.

---

## 00. Player decisions and the v9 build (as shipped)

### Answers to the open questions (D10)
| # | Question | Player's answer | As built |
|---|---|---|---|
| 1 | Main stages past 4,000 | Yes, harder again, so power matters. A wall around 14–15K on the 10258 save is fine, but stage 12,000 (the last breakthrough) must stay reachable. | **Heavenly Depth.** Past stage 4,000, foes gain an extra exponent `DEPTH_ENEMY = 0.096` per stage-exponent step and gear gains `DEPTH_GEAR = 0.0165`. Combat runs in a shifted log frame (`mainFrame`), so there is no 1e308 ceiling. 10258 save: clears 10,258 at once, reaches 12,000 in about 47 min, walls around 14,300. |
| 2 | Suppression above a Secret Realm's ceiling | **Changed.** How much power gets through depends on how many major realms you stand ABOVE the realm's ceiling. At 0–1 above it bites hard; several above makes low realms trivial. Foundation passes in full. Harder tiers raise the ceiling. The UI shows the gap and the pass-through share. | See the gap table below. `srSuppression()` returns ceiling, ceiling realm, gap, pass, effective log and withheld log. Each SR card shows "Ceiling ⟨realm⟩ · gap N · X% through", raw → suppressed, foundation and rel. |
| 3 | Renumber SR tiers | Yes, map old bests to the new scale and never lower them. | `srRemapTier(t) = 1 + ceil(2(t−1)/10)`, so an old tier is never harder than its new number (for example 776 → 156). Selected tiers, the last-run tier and claim tiers are remapped too. |
| 4 | Late-game qi and stones | Yes. | **Qi Condensation** (from realm 6): press qi into the Dao Core for permanent ATK & HP everywhere, `0.2·sqrt(log10 qi − 14)` log. Leftover qi condenses on its own at each breakthrough from realm 6. **Celestial Forge** (past stage 4,001): one level per 25 stages cleared, each costing 200× the stones of its stage, +0.005 log10 (≈ +1.16%, compounding) ATK/DEF/HP per level (foundation, all modes). Auto-buy spends stones here when it is the cheaper option. |
| 5 | Refund essence for Ascension nodes | Yes. | Nodes and awakenings now cost Dao Marks only. `ascLegacyEssence()` re-prices what you own at v8 costs and refunds it on load. The 10258 save gets +449B essence. The estimate assumes keystones were bought last, so it errs generous. |
| 6 | Raid resets | UNDECIDED: leave exactly as is. | Unchanged (3 per day, 300 merit doubling). The logic now lives in one place, `RAID_RESET_POLICY` / `raidResetsMax()`, so a cap or removal is a one-line change later. |
| 7 | Philosophy | Become powerful enough to trivialise content. Each mode should be a challenge at your frontier, then dominated as you grow from all modes. No auto-scaling that erases growth. | The SR default tier is the *recommended* one (the highest tier at rel ≥ 3, Comfortable, and it wins reliably while +2 tiers is already a push), but low tiers stay selectable and are crushed. Tribulation scales with main power (frontier × overpower) plus foundation from every other mode. Nine Heavens gets DP from raw power plus 3% of foreign foundation. Nothing rescales the enemy to you. |
| 8 | Trib trees as universal foundation | Yes, full strength. | The Fist/Marrow/… trees (and Ascension, physique, achievements) are foundation parts at full strength in main, SR and NH. |
| 9 | Path panel | Top of Cultivate plus a header chip, collapsible. | `#path-panel` shows the goal and blockers, up to 4 best moves (with Go buttons) and a power breakdown table. `#res-path` is the header chip. The collapsed state is kept in localStorage `idleCultivation.pathCollapsed`. |

### Secret Realm gap table (`SR_GAP_PASS`)
Share of your **raw** power above the realm's ceiling that gets through. Foundation always passes in full.

| Realms above ceiling | 0 | 1 | 2 | 3 | 4 | ≥5 |
|---|---|---|---|---|---|---|
| Share through | 0% | 2% | 12% | 35% | 65% | 100% |

Formula: if `x = rawLog − C` is above the ceiling C, the effective log is `C + p·x + (1−p)·ln(1+x)`. The ceiling rises with tier: `SR_TIER_STAGES = 10` stage-equivalents per tier, 40 tiers per major realm of ceiling. On the 10258 save (True Immortal): Misty T1 is gap 4, 65% through, rel ≈ 410 (trivial), while Void T1 is gap 0 and rel ≈ 14. Recommended tiers (rel ≥ 3) are Misty 475 / Sword 428 / Blood 348 / Star 257 / Void 166. The sim wins 100% at the recommended tier, 0–67% at +2 and 0% at +4, so the frontier is steep. Secret Realm mastery is now +0.2% ATK & HP everywhere per rank (foundation).

### Final constants and formulas
- **Power profile.** `getPowerProfile()` = raw logs + foundation parts. Each part has a `native` mode and is **not** re-added inside its own mode. Artifact bonus is `only:"main"`. Ladder tempering (+0.5% per trial passed, linear, `LADDER_TEMPER`) is native to trib, so it counts in main, SR and NH but not twice in trib. `MASTERY_FOUND = 0.002`, `QI_COND_BASE = 14`, `QI_COND_K = 0.2`, `FORGE_BASE = 200`, `FORGE_LOG = 0.005`, `FORGE_STAGES = 25`.
- **Tribulation** main-power factor (the old `stageFactor` slot) = frontier × overpower. frontier = `1.002^(best − 1000)`. overpower = `10^(0.005 × (raw ATK·HP log − par at the best stage))`. Capped at 1e200. Foundation not native to trib is added at full strength. Physique now stacks with realm tempering instead of replacing it (a v8 bug).
- **Nine Heavens.** DP reads raw logs (with Heavenly Depth). `NH_FOUND_K = 0.03` of foreign foundation adds to NH ATK/HP. **Deviation from D5:** Comprehension was *not* merged into Insight Scrolls. Instead Comprehension gains +2 per Insight owned, and first clears grant Insight Scrolls (1 per floor, 5 per Heaven lord). Insight can be bought once SR *or* NH is unlocked.
- **Main stages.** `DEPTH_ENEMY = 0.096`, `DEPTH_GEAR = 0.0165`, `DEPTH_STONES = 0.1` (stone drops grow with depth so the forge stays fed). New **stalemate rule** `MAIN_DUEL_LIMIT = 180 s`: a duel lasting longer counts as a loss, and you step back a stage if you were pushing at your best. This stops endless 0-damage duels at the new wall. Item comparison uses log scores, so level beats rarity past the soft cap (a Mortal Lv 10,259 beats a Legendary Lv 7,170).
- **Celestial Forge** is per 25 stages (not a flat art tier), so it stays tied to main progress and can't be bought ahead.
- **New SR alchemy** (old recipes kept): Mist-to-Dew (Moon Dew + Void Stone), Chaos, Dao Fragment, and a body pill (physique XP, needs physique).

### Save migration v8 → v9 (`migrateV9`)
- Pending SR claims are collected. A live v8 SR run is banked as a retreat at full share and its key returned.
- SR tiers (best, selected, last and claim) are remapped upward.
- Ascension essence is refunded, a Chronicle line explains the changes and a one-time toast shows on load.
- DP is recomputed. `dpBest` never goes down.
- Tested (smoke): on both fixtures, a deep diff against the v8 loader changes only `version`, the combat frame and HP, DP, the essence refund and the new `power` block. Inventory, gear, stages, marks, materials and achievements are identical. A fresh save plays an hour bit-for-bit like v8.

### Build phases (done)
1. Profile and foundation. 2. Secret Realm suppression by gap and renumbering. 3. Tribulation. 4. Nine Heavens. 5. Main Heavenly Depth and log-space combat. 6. Sinks, recipes and refund. 7. Path panel and header chip. 8. Migration, tests, README and zip.

---

## 0. The short version

Today the game has **four separate power calculations** that barely talk to each other:

| Stat block | Function | Who reads it | What it ignores |
|---|---|---|---|
| Main stats | `getPlayerStats` l.1165-1196 | main stages, breakthroughs; indirectly SR and NH | trib trees, Ascension, physique, Domains, relics, achievement might and trib power |
| Tribulation stats | `getTribStats` l.1719-1754 | the trib ladder, Tier XV+ Ascension trials, the Mirror boss | gear, realm, Killing Intent, qi body, SR pills, sets and insight, Domain might, relic might |
| Nine Heavens stats | `getNhStats` l.3233-3245 | the NH Ascent, Court Raids | nearly everything except Dao Power (DP), Domains, relics and NH achievements. Main power enters only at 0.006 per DP. |
| Secret Realm "attunement" | `srPowerLog` l.3844, `srAttuned` l.3855 | Secret Realms | power *does* enter, but the default tier auto-scales to it, which cancels it out |

On top of that, three things throw power away:
1. **The 1e300 soft ceiling** (`softCeil` l.44-54) discards about 28 orders of magnitude of the 10258 save's ATK.
2. **The enemy stage cap** (`stageExp` l.39-43, `STAGE_SOFTCAP 4000`): enemies stop growing past about stage 4,350, so main-game power is pure overkill (×10^7.5 on the 10258 frontier boss).
3. **SR attunement**: removing all gear, or all Killing Intent, changes neither SR fights nor SR rewards.

The plan below adds **one power profile** that every mode reads. Each mode then applies its own **suppression ceiling** and **sensitivity**. Rewards are rerouted so each mode's output strengthens a *different* mode, a few overlapping currencies are merged, and a **Path of Cultivation** panel tells the player what to do next.

---

## A. Audit: how each mode computes player power

### A1. Global constants, caps and helpers
| Item | Where | Effect |
|---|---|---|
| `SAVE_VERSION = 8` | l.13 | migration target will be 9 |
| `STAGE_SOFTCAP 4000`, `STAGE_SOFTCAP_SPAN 350`, `stageExp()` | l.35-43 | the stage exponent used for enemy HP/ATK, gear level, stone drops and sell value approaches about 4,350. **Stages past about 5,000 are cosmetic.** Max boss HP ≈ 2.5e298. |
| `SOFT_CEIL_LOG 300`, `SOFT_CEIL_SPAN 6`, `softCeilLog/softCeil` | l.37, l.44-54 | player ATK/DEF/HP above 1e300 is compressed toward 1e306. 10258: uncapped ATK log 334.07 becomes **305.98**. |
| `NUM_CAP 1e300` | l.38 | currencies (qi, stones) are clamped |
| `REALM_COMBAT_MULT 1.6`, `REALM_QI_MULT 4` | l.82-83 | realm multipliers apply to main only |

### A2. Main stages and bosses
- **Player:** `getPlayerStats` l.1165-1196.
  - ATK = (6 + Sword Arts + gear ATK) × 1.6^realm × Killing Intent × qi-body (1 + 0.5% per qi-upgrade level) × (1 + equipped trib artifact's *main* ATK) × `srStatMult` (SR enhancement pills × set bonuses).
  - DEF and HP are built the same way, except DEF has no intent.
  - Above 1e300 the function switches to log space and soft-ceils.
- **Enemy:** `getEnemy` l.1211-1227. HP 25·1.17^ge, ATK 4·1.155^ge, stones 3·1.145^ge, where ge = `stageExp(stage)`.
- **Combat:** `damage` l.1230, `combatStep` l.1404-1448.
- **Ignored here:** trib skill trees (fist/marrow), Ascension meridians, engravings and resonance, physique, Domains, relics, achievement `might`/`tribPower`, Dao Power.
- **Resets:** qi upgrades (and therefore the qi-body multiplier) reset on `breakthrough` l.897. The 10258 save has every qi upgrade at 0.
- **Gear:** `generateItem` l.1262 scales by 1.15^stageExp, so gear also stops growing past about stage 4,350.
- **Measured (10258):**
  - The frontier boss has 3.04e298 HP and is one-shot with **7.5 orders of overkill**.
  - Killing Intent +100 levels moves *capped* ATK by +0.009 log (×1.02). ×3 enhancement pills: +0.002. Void set: 0. Full insight: +0.005.
  - **Upgrades are almost invisible in the main game once past the soft ceiling.**

### A3. Qi, breakthroughs, alchemy and furnace
- `getQiMultiplier` l.778-781 = 4^realm × Dao Heart × achievements × `getTribMainBonus` (+2% per ladder clear, plus artifact qi) × alchemy empower × SR qi pills and set.
  - This is the one place where several modes already feed in, and it works well.
- `BREAK_REQS` l.217-231 plus `getBreakthroughReqs` l.1119: late realms require trib materials, `minLadder`, heavenCrystal, courtSeal and `minHeaven`. **This is already the cross-mode spine** that the plan builds on.
- `AUX_PILLS` l.235 and the furnace feed breakthroughs only (good, not a self-loop).
- `SR_PILLS` l.3778 turn SR spoils into SR qi pills, enhancement pills and scrolls. These are the same three things SR already drops, so they form a **redundant loop**.
- **Dead end:** at Realm 9 (Dao Origin) the next qi threshold is Infinity, so qi has nowhere to go.

### A4. Heavenly Tribulation (ladder, Tier XV+, Mirror boss)
- Header comment l.1504-1508: *"trib uses its own normalised stat block."*
- `getTribStats` l.1719-1754: ATK = 100 × **sf** × 1.1^fist × artifact trib stats × (1 + asc ATK) × physique × (1 + 10% per realm beyond Immortal Ascension, l.1728) × endless tribPower × relic trib affix.
  - sf = `TRIB_STAGE_GROWTH`^(best stage − 1000) = 1.002^(stage − 1000), capped by `TRIB_SF_MAX_EXP` (l.1513-1514).
  - **The stage factor is the only link to main progress**, and it measures stages *cleared*, not power.
- Bosses: `getTribBoss` l.1774-1791 (Tier XVI+ uses the gentler `TRIB_ASC_SOFT_TK` l.1518).
- The Mirror Heart Demon Lord (boss index 6, reflect + will drain) uses the same `getTribStats`.
- **Domains** reach trib only as mechanics: `startTribFight` l.1919 stores `f.dom`, and `strikeBoss` l.2090-2094 applies crit, chain, pierce and execute. Domain *might* never reaches trib.
- `getTribMainBonus` l.1707-1717 is trib's gift to main: +2% qi and stones per clear, plus the artifact's main stats. This is good cross-feed.
- **Measured (10258):**
  - Trib ATK 1.75e15. The stage factor is 1.08e8, which is **53% of the trib ATK exponent**.
  - Unequipping all gear, Killing Intent 0, realm, SR pills and insight all give trib ATK **×1.000**.
  - Fist +50 levels gives ×117.
  - The frontier trial (n=260, Tier 33 Vermilion Phoenix) **dies to one Thunder Palm in 0.1 s**. Trials stay trivial up to about Tier 38; the first loss is around n≈308 (Tier 39).
  - With best stage reset to 1000 (sf=1), n=260 is lost, so the entire margin comes from *stages cleared*.

### A5. Immortal Ascension
- `getAscMods` l.2880-2900 (meridians, engravings, resonance +3% per awakened, physique) is **read only by trib**.
- `nodeCost` l.2711 / `buyAscNode` l.2730 and `awakenCost` l.2799 charge **both Dao Marks and Tribulation Essence**. This double-currency cost overlaps with the trib trees.
- `marksForClear` l.2691 pays marks. Decrees (heat modifiers) raise marks. Engravings dissolve into marks (l.2846).
- **Loop:** trial → marks → nodes → trib-only stats → trial. This is a pure self-loop.
- 10258: 68 of 72 nodes owned, physique thunder level 22, asc ATK +0.49, HP +0.69. **Zero effect outside trib.**

### A6. Nine Heavens Ascent and Heavenly Court Raids
- `getPlayerStatLogs` l.3058-3068 gives uncapped main logs. It excludes DEF, trib, Ascension and Domains.
- `getDaoPowerParts` l.3070-3076: DP = (cleared − 4000)/400 + ½ per ×10 of uncapped ATK above 1e300 + ½ per ×10 of HP above 1e300 + relic dp. `updateDaoPower` l.3078.
  - This is **the only place the 28 lost orders of magnitude count**, at a rate of ½ DP per order.
- `getNhStats` l.3233-3245: atkLog = 0.006·DP + log10(1 + comprehension/40) + Domain might + relic might + NH-achievement might. Pressure resistance uses comprehension + DP.
- `nhRel` is clamped to ±3 (l.3246). `nhMakeFight` l.3254.
- Rewards:
  - `meritForClear` l.3247.
  - `endAscent` l.3431: comprehension on first clears (l.3443), an SR key on a Heaven Lord kill (l.3451), heavenCrystal.
  - `endRaid` l.3512: merit, courtSeal, relics. `raidResetCost` l.3488 is paid in merit.
- Spending: `domainNodeCost` l.3102 → `getDomainMods` l.3144 (NH might plus trib mechanics). `relicBonus` l.3168 / `rollRelic` l.3183.
- **Measured (10258):**
  - DP 49.7 = stage 15.6 + excess ATK 17.0 + excess HP 17.1. NH atkLog 0.298, all of it from DP.
  - ×10 main ATK → +0.5 DP → **×1.007 NH damage**. Killing Intent +100 → ×1.047. All gear removed → ×0.62. +1,000 stages → ×1.035.
  - Maxing the Sword Domain → **×3.40**.
  - Trib trees, Ascension and physique contribute **nothing**.
  - A fresh unlock wins up to floor 23.

### A7. Secret Realms
- Constants l.3634-3647: `SR_REL_K 0.1`, `SR_ATTUNE 2`, `SR_STAGE_LOG = log1.17 + log1.155 = 0.1307`. Realm anchors in `SR_REALMS` l.3649: 440 / 900 / 1700 / 2600 / 3500.
- `srPowerLog` l.3844 = main atkLog + hpLog (DEF ignored). `srRel` l.3849.
- `srAttuned` l.3855 is the tier where rel = 2. `srSelTier` l.3862 **defaults to the attuned tier**.
- `srDanger` l.3872 = tier − attuned.
- `srRewardMult` l.3890 depends on danger, mastery and achievements only, **not on absolute tier**.
- `srMakeItem` l.3929 sets item level = maxStage + 2·danger.
- `srStartFight` l.4232, `srDmgMul` l.4262, `srFoeDmgFrac` l.4289, rewards in `srEndRun` l.4430-4435.
- SR enhancement pills and qi pills (`srEnhMult`/`srQiPillMult` l.3894-3895, saturating at ×3 / ×4) and sets (l.3905-3919) feed **main** stats. They raise `srPowerLog`, which only moves the attuned tier.
- **Measured (10258):**
  - SR power log 668.2. Attuned tiers: Misty 2321, Sword 2087, Blood 1684, Star 1230, Void 776.
  - At the attuned tier, rel ≈ 2.0-2.25 and the reward multiplier equals the realm base (1.00 / 1.25 / 1.5 / 1.8 / 2.2), *always*.
  - Killing Intent 0: attuned −510, rel 2.22, **same rewards**.
  - All gear removed: attuned −1,997, rel 2.01, **reward ×1.00, same as fully geared**.
  - The 4031 save gets identical rel and reward multipliers.
  - SR's own enhancement pills have **no effect inside SR**; they only move the tier number.
  - Power matters only below the lowest anchor: a naked, intent-0 save sits at tier 1 with 0% wins.
  - Geared at tier 2321: 97% wins, 4.0 min per run, about 6.7 qi pills, 3.2 enhancement pills and 7.7 scrolls per run.

### A8. Achievements and endless
- `getAchievementBonuses` l.578-621 collects rewards: qi/stones (universal), `tribPower`, `essence`, `marks`, `decreeSlot`, `skillSlot`, `artifactPower`, `respecDisc` (trib and Ascension only), `merit`, `comp`, `might`, `raid` (NH only), `srLoot`, `keyMax`, `keyRegen` (SR only).
- Most late achievements reward only the mode that earned them.
- `nhDp` (l.422, "Reach 100 Dao Power") reads `nh.dpBest`, so its threshold must be rescaled if DP changes meaning.

### A9. Every place where power is NOT shared
| # | Disconnect | Evidence |
|---|---|---|
| 1 | Trib ignores all main power (gear, realm, intent, pills, sets, insight) | `getTribStats` l.1719; unequip-all gives ×1.000 |
| 2 | Trib is linked to main only through *stages cleared* | sf l.1513, 53% of the trib exponent; sf=1 loses n=260 |
| 3 | Trib trees, Ascension and physique never leave trib | `getAscMods` read only in `getTribStats`; main and NH ×1.000 |
| 4 | Domain and relic might never reach main, trib or SR | `getNhStats` l.3233 is the only reader of `might` |
| 5 | SR attunement cancels power | `srSelTier` l.3862 defaults to attuned; rewards `srRewardMult` l.3890 depend on danger |
| 6 | SR's own pills and sets do nothing in SR | they only move `srAttuned` |
| 7 | The 1e300 soft ceiling throws away ~28 orders (10258) | `softCeil` l.44; ATK 334.07 → 305.98 |
| 8 | Main enemies stop at ~stage 4,350, so power is pure overkill | `stageExp` l.39; 7.5 orders of overkill |
| 9 | DP salvages lost power only at ½ per order, and NH uses it at 0.006 per DP | l.3070, l.3235: ×10 ATK = ×1.007 in NH |
| 10 | DEF counts almost nowhere outside main | `srPowerLog` and DP exclude DEF |
| 11 | Gear stops scaling past the cap too | `generateItem` l.1262 uses `stageExp` |
| 12 | Mode-only multipliers | trib realm-beyond-ASC +10% (l.1728), SR mastery damage, Domain trib mechanics, endless `tribPower`, NH achievement `might` |

---

## B. Currency and reward map

| Currency / reward | Earned in | Spent on | Strengthens | Flag |
|---|---|---|---|---|
| Qi | main idle, pills | qi upgrades, realm thresholds | main (qi upgrades reset on breakthrough) | **Dead end at Realm 9** (threshold Infinity) |
| Spirit stones | main kills, trib main bonus | Sword Arts, Killing Intent, alchemy fees | main only | **Walled by the cap**: income is fixed at stage ~4,350 while costs grow ×1.15/level, stalling around level ~4,900 (NUM_CAP). 10258 earns 9.3e259/kill vs a 1.5e262 next cost. |
| Gear | main drops, SR (`srMakeItem`) | equip, sell | main only (not trib, barely NH) | level capped by `stageExp` |
| Stage materials, boss cores and souls | main | breakthrough pills, aux pills | main | fine |
| Trib materials (thunderEssence…chaosStone) | trib wins | breakthrough pills | main | **good cross-feed** |
| Tribulation Essence | trib | trib trees, skills, **Asc nodes**, awakening | trib only | overlaps with marks on nodes |
| Artifacts | trib | equip | trib + a little main (qi/stones/ATK) | good |
| Dao Marks | Tier XV+ trials, decrees, engravings | Asc nodes, awakening | trib only | **self-loop** |
| Engravings | Tier XV+ | equip or dissolve into marks | trib only | self-loop |
| Physique XP | Tier XV+ | physique levels | trib only | self-loop |
| Heavenly Merit | NH, raids | Domains, raid resets | NH + trib mechanics | raid reset is a **self-loop** |
| Comprehension | NH first clears | nothing; passive NH ATK + resistance | NH only | **overlaps Insight Scrolls**, self-loop |
| Nine-Heavens Dao Crystal (heavenCrystal) | Heaven Lords | Heavenly Sovereign / Dao Origin pills | main breakthrough | good |
| Court Seal | raids | same pills | main breakthrough | good |
| Relics | raids | equip | NH (might, dp) + trib affix | should be universal |
| Dao Power | derived | nothing | NH | should become *the* unified power |
| SR keys | regen, trib ladder (1 per 4 first clears, l.2465), Heaven Lord (l.3451) | SR runs | SR | good inbound feed |
| SR spoils (mistcap…voidPearl) | SR | `SR_PILLS` → qi pills, enhancement pills, scrolls | main (via pills) | **redundant**: the recipes give what SR already drops |
| SR qi pills | SR | qi rate | main qi | good |
| SR enhancement pills | SR | main ATK/DEF/HP | main only | should be universal foundation |
| Insight Scrolls | SR | Scroll Pavilion (qi upgrades, arts) | main only | good; absorb Comprehension |
| SR mastery | SR runs | SR damage/loot | SR only | **self-loop** |
| Achievement rewards | everywhere | passive | mostly own mode | convert some to universal |

---

## C. Key numbers (10258 unless noted)
| Measurement | Value |
|---|---|
| ATK exponent, uncapped vs after soft ceiling | 334.07 vs 305.98 (**28 orders discarded**) |
| Frontier boss overkill | ×10^7.5 (one hit) |
| Main-game effect of +100 Killing Intent / ×3 enh pills / Void set | ×1.02 / ×1.005 / ×1.00 |
| Trib ATK change from removing all gear | 0% |
| Share of the trib exponent from stages cleared | 53% |
| Trib frontier (Tier 33) boss survival | one hit, 0.1 s; trivial up to about Tier 38 |
| NH damage from ×10 main ATK | ×1.007 |
| NH damage from maxing one Domain | ×3.40 |
| SR rel / reward multiplier at default tier, geared vs naked | 2.2 / 1.00 vs 2.0 / 1.00 |
| SR, 4031 vs 10258 (rel and reward) | identical |
| Trib trees + Ascension + physique outside trib | 0 |
| 4031: uncapped vs capped ATK | 308.5 vs 304.55; overkill 27.4 orders; DP 8.8 |

---

## D. The plan

### D1. Unified power profile
A new pure function, `getPowerProfile(state)`, works entirely in **log10 space**, so it never overflows. It returns:

```
{ raw:  { atk, def, hp },          // "magnitude" from main progression (can be huge)
  found:{ atk, def, hp },          // foundation: multiplicative, universal, never suppressed
  cp,                               // Combat Power = raw.atk+raw.hp + found.atk+found.hp (log units)
  parts: [ {id, label, cls:"raw"|"found", atk, def, hp} … ] }  // breakdown for UI and tests
```

**Raw** (magnitude that scales with stage and realm; suppressible):
- base 6
- Sword Arts / Iron Skin / Vitality
- gear (main slots, including SR gear)
- realm ×1.6^realm
- Killing Intent
- qi-body

**Foundation** (technique-like and permanent; passes every ceiling at full strength):

| Source | Today read by | 10258 ATK log | 10258 HP log |
|---|---|---|---|
| Trib trees (fist 1.1^L, marrow 1.1^L) | trib | 4.14 | 1.66 |
| Ascension meridians, engravings, resonance | trib | 0.17 | 0.23 |
| Physique | trib | 0.09 | 0.09 |
| Equipped artifact (trib stats) | trib | 0.73 | – |
| Achievements (tribPower, might) | trib/NH | 0.08 | – |
| **New:** ladder mastery +0.5% per trial cleared | – | 0.36 | 0.36 |
| SR enhancement pills, set bonuses | main | small | small |
| Domain might / vitality | NH | 0 (NH unplayed) | 0 |
| Relic might / trib affix | NH/trib | 0 | 0 |
| SR mastery (converted, see D5) | SR | 0 | 0 |
| **Total** | | **5.57** | **2.32** |

- 4031: foundation 3.08 / 1.88.
- **CP (the new Dao Power, header display) for 10258: 676.1**, versus today's capped main 612.0.

**Big-number cap:**
- Combat is computed from log differences (player log − enemy log), so nothing overflows and `softCeil` no longer discards combat power.
- `softCeil` stays only for *displayed* raw numbers and for currencies (NUM_CAP).
- DP's special "½ per order above 1e300" rule disappears, because the whole exponent now counts.

**Mode-local mechanics stay mode-local** and are treated as techniques, not power: trib elements, skills, will, talismans and Domain mechanics (crit/chain/pierce/execute), SR signature skills and boons, NH pressure resistance.

**Per-mode sensitivity (K):** how strongly one order of magnitude changes the fight. K preserves each mode's feel.

| Mode | Reads | Ceiling | K |
|---|---|---|---|
| Main stages | raw + found | none (log-space combat) | 1 (literal numbers) |
| Tribulation | Supp(raw excess, tier ceiling) + found | per tier | 1 (literal numbers) |
| Nine Heavens / Raids | CP-based DP + found | per Heaven (via floor eLog) | 0.1 on foundation |
| Secret Realms | Supp(raw, realm/tier ceiling) + found | per realm × tier | 0.1 (today's `SR_REL_K`) |

### D2. Suppression formula
```
Supp(x; C, D) = x                         if x ≤ C
              = C + D · ln(1 + (x − C)/D) if x > C
```
- It is continuous with slope 1 at the ceiling, and unbounded but ever-diminishing. Doubling the excess always adds about D·0.69.
- This is "compressed, not discarded": stronger always helps a little.
- Foundation is added **after** suppression.

#### Secret Realms
Ceiling = the peak of the realm's lore cultivation level, expressed as a stage-equivalent:
```
stageLog(s) = 2 + (s − 1) · 0.1307          // SR_STAGE_LOG, same scale as srPowerLog
C(R,T)     = stageLog(anchor_R + 10·(T − 1))
rel        = Supp(P, C) − C + F + 1         // P = raw atk+hp log, F = found atk+hp, D = 1
dmg/taken  = 10^(K·rel) as today (K = 0.1)
```

| Realm | Lore ceiling | Anchor (stage-eq) | T1 ceiling (log) |
|---|---|---|---|
| Misty Herb Valley | peak Nascent Soul | 400 | 54.2 |
| Sunken Sword Tomb | peak Spirit Severing | 1000 | 132.6 |
| Blood Lotus Cavern | peak Immortal Ascension | 1500 | 197.9 |
| Starfall Ruins | peak Dao Seeking | 3000 | 393.9 |
| Void Palace | peak True Immortal | 4000 | 524.9 |

Each tier raises the ceiling by 10 stage-equivalents (1.3 log).

**Example, 10258 save** (P = 668.2, F = 7.9):

| Realm | rel at T1 | Raw fully suppressed until | Frontier (rel ≥ 1) |
|---|---|---|---|
| Misty | 15.3 (dmg ×34) | T470 | **T476** |
| Sword | – | – | T416 |
| Blood | – | – | T366 |
| Star | – | – | T216 |
| Void | – | T110 | T116 |

- 4031 frontiers: Misty T435, Sword T375, Blood T325.
- A fresh Nascent Soul save: Misty T8 (today's attuned tier is 10, so early SR stays the same).
- **What changes:**
  - Low tiers are now crushable (the player feels strong).
  - The push past the raw-equal point is decided by **foundation**: trib trees, Domains, relics, pills and sets. Each +1 log of foundation is about +8 tiers.
  - Gear and intent matter wherever raw sits below the ceiling, and a little above it.
- **Rewards scale with absolute tier**, not danger:
  - `srRewardMult = base_R × (1 + 0.02·(T−1))`
  - item level = the tier's stage-equivalent (anchor + 10·(T−1)), not `maxStage + 2·danger`
- The attuned tier, `srAttuned` and danger are removed. The UI shows `Realm suppression: your might 10^668 → 10^60.6 (ceiling 10^54.2) · Foundation +7.9 · Verdict: Overwhelming`.

#### Tribulation (replaces the stage factor)
```
excess = raw.atk − par1000        // par1000 = log(4·1.155^999): a stage-1000 enemy, today's trib entry point
tribAtkLog = 2 + Supp(max(0,excess), C_t = 0.2·(tier−1), D = 0.25) + found.atk
```

| Save / tier | Today (stage factor + trib-only mults) | Proposed (suppressed + foundation) | Change |
|---|---|---|---|
| 10258, Tier 33 (frontier) | 2 + 8.03 + 5.21 = 15.24 | 2 + 8.14 + 5.57 = 15.71 | ×3 (+0.47 log) |
| 10258, Tier 40 | 15.24 | 17.11 | wall moves from ~Tier 39 to ~Tier 41 |
| 4031, Tier 13 (frontier) | 2 + 2.63 + 2.90 = 7.53 | 2 + 4.12 + 3.08 = 9.20 | ×47 (it gets credit for its 245 orders of overkill) |
| New trib player, stage 1000, Tier 1 | sf = 1 | excess ≈ 0, identical | none |

- Constants 0.2 and 0.25 are the calibration knobs. The acceptance test is that the 10258 wall stays within ±2 tiers of today (~Tier 39) and is never below ladder + 8.
- The Tier XVI+ gentle loops (`TRIB_ASC_SOFT_TK`) are untouched.
- Gear, intent and realm now count in trib: fully below the ceiling, and compressed above it.

#### Nine Heavens and Raids
- DP is redefined from the profile: `DP = (cleared − 4000)/400 + ½·(CP − 600)`.
  - 10258: 15.6 + 38.05 = **53.7** (today 49.7). The foundation now counts.
- NH ATK log = 0.006·DP + **0.1 · found.atk** + Domain/relic might (kept at weight 1; they also count in other modes via foundation) + comprehension replacement (D5).
- 10258: +0.56 log (×3.6 damage) is about +14 floors, moving the frontier from floor 23 to about floor 37.
- NH gets easier for strong trib players (they earned it), but not trivial. The ±3 clamp stays.

#### Main stages: "Heavenly Depth" (optional, open question)
- Past stage 4,350, enemy HP/ATK gain +0.004 log per stage, and gear/stone level uses the same depth.
- 10258 frontier boss: HP log 322.1 vs player ATK log 339.6 (raw + foundation), still cleared with ~17 orders to spare.
- The new wall sits around stage ~14-15K. The Dao Origin requirement is 12,000.
- This makes power matter in main again and un-walls stones and gear.
- The alternative (safer) is to keep enemies capped and turn overkill into bonus loot instead.

### D3. Foundation vs raw: the rule
- A source is **foundation** if it is a trained technique, body or permanent insight that the lore says cannot be suppressed: trees, meridians, physique, artifacts, Domains, relics, pills, sets, mastery and achievements.
- A source is **raw** if it scales with stage and realm magnitude: gear, arts, realm, intent and qi-body.
- Foundation is additive in log space (multiplicative in real numbers) and capped per source where it compounds:
  - Trib trees contribute at most 1.1^L up to L=150, then linearly.
  - This prevents runaway foundation (balance risk R1).

### D4. Reward flow (each mode feeds a different mode)
```mermaid
flowchart LR
  Main[Main stages] -->|stones, gear, materials| BT[Breakthroughs + Raw power]
  Main -->|stage cleared gates| Trib
  Trib[Tribulation] -->|trib materials| BT
  Trib -->|essence -> trees = Foundation| All((Power Profile))
  Trib -->|artifacts = Foundation + qi/stones| Main
  Trib -->|keys| SR
  Asc[Immortal Ascension] -->|marks -> meridians, physique = Foundation| All
  NH[Nine Heavens] -->|merit -> Domains = Foundation| All
  NH -->|Dao Crystal| BT
  NH -->|Heaven Lord key| SR
  Raid[Court Raids] -->|relics = Foundation| All
  Raid -->|Court Seal| BT
  SR[Secret Realms] -->|qi pills| Main
  SR -->|scrolls -> insight| Main
  SR -->|enh pills = Foundation| All
  SR -->|spoils -> cross recipes| Trib
  SR -->|spoils| Asc
  BT --> All
  All --> Main & Trib & NH & Raid & SR
```

| Mode | Gate (unchanged unless noted) | Output | Now strengthens |
|---|---|---|---|
| Main | – | stones, gear, materials | breakthroughs, raw power in every mode |
| Tribulation | 1,000 stages | materials, essence (trees), artifacts, keys | breakthroughs, foundation, SR |
| Ascension | ladder 120 (+ realm 6 Immortal Ascension, sticky for existing unlocks) | marks → meridians/physique | foundation (all modes) |
| Nine Heavens | 10,000 stages | merit → Domains, Dao Crystal, keys | foundation, breakthroughs, SR |
| Raids | NH | relics, Court Seal | foundation, breakthroughs |
| Secret Realms | Nascent Soul | qi pills, scrolls, enh pills, spoils | main qi, insight, foundation, and trib/Ascension via spoils |

**Cross recipes for SR spoils** (these replace `srQi`/`srStar`, which duplicated drops):
- Tomb Sword Shard → artifact refinement (+artifact level)
- Blood Lotus Seed → physique XP
- Fallen Star Iron → relic reforge (reroll one affix)
- Void Pearl → counts as 5 Dao Fragments for breakthrough pills
- Mistcap → aux pills
- `srMarrow`, `srIncense` and `srVoid` stay.

### D5. Currency merges and cuts
1. **Comprehension → Insight Scrolls.**
   - NH first clears pay scrolls.
   - NH pressure resistance reads *lifetime* scrolls earned.
   - Migration converts comprehension 1:1 into lifetime-scroll credit, plus spendable scrolls.
2. **Ascension nodes and awakening cost Dao Marks only.** Essence is reserved for trib trees and skills.
   - Migration refunds nothing by default, since removing a cost is a pure gain (open question Q5).
3. **Dao Power = CP.** One number, shown in the header (`ui.js` l.318 `dp-val`) and in every mode card. The `nhDp` achievement threshold is rescaled so it stays earned.
4. **SR mastery:** remove the realm-only damage/loot bonus and replace it with a universal foundation of +0.2% ATK/HP per rank across all realms.
5. **Raid resets (merit → raid):** keep them but cap them at 1 per day, or cut them (open question Q6).
6. **Achievement rewards:** mode-only `might`/`tribPower` become foundation; `merit`, `srLoot` and keys stay.
7. **Qi at Realm 9 / stones past the cap:** flagged as dead ends. The proposed sink is "Qi Condensation": qi above the last threshold converts to a small foundation stat (log-scaled). Stones are un-walled by Heavenly Depth, or converted to a log-cost art tier (Q4).

### D6. Path of Cultivation panel
- **Where:** a slim collapsible strip at the top of the Cultivate tab, full width at 1920px, plus a one-line summary chip in the header next to Dao Power.
- **Content:**
  1. **Next goal:** the next realm, from `getBreakthroughReqs` l.1119 (already a checklist with hints).
  2. **Blocker:** the first unmet requirement, mapped to the mode that supplies it:
     - material → `matSource` l.986 / `huntStage` l.999
     - ladder → Tribulation
     - minHeaven → Nine Heavens
     - Court Seal → Raids
     - stage → main
     - qi → techniques and qi pills
  3. **Best move now:** a rules list, first match wins:
     - SR keys full
     - raid attempts unused
     - an affordable tree node, Domain node or insight level
     - a trib trial that is winnable (cached simulation, re-run every 10 s at most)
     - NH next floor winnable
     - otherwise "push stages"
  4. **Power:** CP with a raw/foundation bar and the top 5 sources. Clicking opens the breakdown.
- Each line is a button that switches to the right tab. Nothing runs automatically.

### D7. Save migration v8 → v9 (no progress lost)
1. Keep every currency, material, item, artifact, relic, Domain node, Asc node, tree level, achievement, endless rank, ladder clear and sticky unlock.
2. Comprehension → scroll credit (D5.1).
3. SR best tiers: map by stage-equivalent, `newT = max(1, ceil((oldAnchor + 2·(oldT−1) − newAnchor)/10) + 1)`, and never lower the displayed mastery. Unclaimed SR runs in progress end with rewards granted.
4. `nh.dpBest`: recompute under the new formula and take the max with the old value. Unlocked achievements stay unlocked.
5. Ascension stays unlocked if it already was, even below realm 6.
6. `version: 9`. Old saves import. Export and import round-trip tests on both fixtures.

### D8. Balance risks
| # | Risk | Mitigation |
|---|---|---|
| R1 | Compounding trib trees (1.1^L) make foundation dominate SR and NH | per-source cap/linearisation (D3); K=0.1 in SR and NH |
| R2 | Trib becomes too easy or too hard after the stage factor is removed | calibrate C_t and D on both fixtures; test that the wall stays within ±2 tiers |
| R3 | NH trivialised by foundation | K=0.1 on foundation plus the ±3 clamp; frontier test (10258 ≤ floor 40) |
| R4 | Heavenly Depth walls a save | acceptance: every fixture still clears its current best stage with ≥3 orders of margin |
| R5 | SR tier renumbering confuses players | a one-time notice; best tiers mapped up, never down |
| R6 | Dao Origin minStage 12,000 becomes slower if Depth is on | Depth wall ~14-15K for 10258 |
| R7 | Log-space main combat changes early-game feel | below 1e300, numbers stay identical (test) |
| R8 | Currency overflow or NaN at extreme saves | fuzz tests with 1e308 or Infinity inputs |
| R9 | Key economy (more tiers winnable means more demand) | rewards per key scale gently (2% per tier) |

### D9. Phased build order (each phase ships green)
| Phase | Work | Tests |
|---|---|---|
| 1 | `getPowerProfile` + CP read-only; header and breakdown UI; no balance change | profile parts sum exactly; bit-identical combat on fixtures; no NaN at extremes |
| 2 | SR suppression, absolute-tier rewards, remove attunement, SR UI | `tools/sr-pacing.js`: frontiers match D2 within ±5%; a naked save is worse than a geared one; the fresh NS save still wins Misty T1-T8 |
| 3 | Trib: replace the stage factor with suppressed raw + foundation | new `tools/trib-pacing.js`: 10258 wall at Tier 37-41, 4031 ≥ Tier 13; gear now changes trib |
| 4 | NH/Raids on the new DP + 0.1·foundation | `tools/nh-pacing.js`: fresh-unlock floor ≥ 23 and ≤ 40 |
| 5 | Main log-space combat (+ optional Heavenly Depth) | fixtures clear their best stage; under-1e300 parity |
| 6 | Currency merges, cross recipes, mastery conversion | currency conservation tests |
| 7 | Path of Cultivation panel | blocker → mode mapping unit tests; `browser-check.js` at 1920px in Firefox from file:// |
| 8 | v9 migration, README, zip | round-trip both fixtures; nothing lost (count and sum of every currency ≥ before) |

The existing 515 smoke tests must stay green throughout; new tests are added per phase.

### D10. Open questions only the player can answer (ANSWERED, see section 00)
1. **Main stages past 4,000:** should they get harder again ("Heavenly Depth", a new wall around stage 14-15K for this save) so power matters there, or stay easy with overkill turning into bonus loot?
2. **How much should power above a Secret Realm's ceiling help?** The proposal lets low tiers be crushed (×34 damage at Misty T1) while the push is decided by foundation. Is that stronger or weaker than you want?
3. **Is it OK to renumber SR tiers** (the current tier 2,321 becomes roughly tier 470 on the new scale, with rewards growing per tier)?
4. **Late-game qi and stones:** add a sink (qi condensing into permanent power, stones into a new art tier), or leave them?
5. **Ascension nodes cost Marks only:** should spent essence be refunded?
6. **Raid resets:** keep, cap or remove?
7. **Tribulation difficulty:** the frontier boss currently dies in one hit. Keep trib roughly as easy as now (the plan's default), or make the ladder a real challenge again?
8. **Trib trees as universal foundation at full strength**, or capped harder?
9. **Path panel:** top of Cultivate plus a header chip, or somewhere else? Always open or collapsible?
