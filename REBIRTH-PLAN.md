# Rebirth Plan: Return to Origin 歸元 (save v10)

*This is a plan only. No game code, tests or the zip were changed while writing it. Code baseline: v9 (`SAVE_VERSION 9`, smoke 578/578). Line numbers refer to `game.js` as of this writing. Another worker is changing `game.js` in parallel (the Tribulation auto-buy achievements), so re-check line numbers before building.*

Measurement scripts (scratch, not shipped): `/workspace/tmpsr/rebirth/do.js` (a 7-day idle run from the 10258 save to Dao Origin) and `/workspace/tmpsr/rebirth/origin.js` (Origin formula prototype).

---

## 0. The short version

- **When.** At **Dao Origin** (realm index 11, the last entry of `REALMS`, threshold `Infinity`) a new **Origin 源** tab offers **Return to Origin 歸元**.
- **What resets.** This life's progress: stages, realm, gear, qi, stones, and the per-life parts of Tribulation, Nine Heavens, Secret Realms, alchemy and the v9 sinks.
- **What is kept.** Achievements, endless ranks, perks and every automation toggle, lifetime stats, the Origin tree, Origin pills, Dao Seals, collections (artifacts owned, relics, physiques unlocked, recipes and materials discovered), and a **Remnant** share of this life's foundation.
- **Origin 源** is gained on rebirth from progress in **every** mode: stages, Tribulation ladder, Heavens, Secret Realm tiers, alchemy and the Karmic ladder.
  - You **spend** Origin on the tree.
  - **Lifetime Origin** (every Origin ever gained, never reduced by spending or respec fees) drives permanent boosts. It enters the v9 power profile as a universal foundation part, plus qi, stone and material multipliers.
- **The Origin tree.** A Path of Exile-style passive web of **361 nodes** in 8 Dao regions around one central start (the data model already allows more starts).
  - Node types: small nodes, 64 notables that change systems, 16 keystones with real trade-offs, and 24 sockets for **Dao Seals** (dropped by Secret Realm lords, Court Raids and the Karmic ladder).
  - Drawn on a single `<canvas>` with pan and zoom, and DOM tooltips.
  - Respec is paid: a 10% fee on the Origin being refunded.
- **Each life is faster.** Target time from rebirth to Dao Origin:

  | Life | Target time |
  |---|---|
  | 1 (fresh save) | ~6–8 days |
  | 2 | ~30 h |
  | 5 | ~9 h |
  | 10 | ~3.5 h |
  | 25 | ~50 min |

  Lifetime boosts compound, the tree adds speed and QoL notables, automation persists, and a few gates (seals, crystals, early pills) are waived for reborn cultivators.
- **Tabs grow with rebirth count.**
  - Cultivation: realm **Steps** 初/中/後 and **Origin-grade techniques** whose levels survive breakthroughs.
  - Alchemy: **furnace grades**, **pill quality**, **Origin pills** that persist, and **recipe mastery** that persists.
  - Tribulation: a **Karmic Tribulation 業劫** ladder each life, with chosen modifiers, paying Seals and Origin.
- **New realms beyond Dao Origin:** 混元 Hunyuan, 大羅 Daluo, 鴻蒙 Hongmeng and 無極 Wuji, gated by rebirth count **or** lifetime Origin.
- **Rebirths are endless.** A declarative `PRESTIGE_LAYERS` reset engine leaves a clean slot for a future "true reset" layer above Origin (not built).
- **Automation:** the new Tribulation auto-buy perks (being built now by another worker) and every existing perk **persist through rebirth**. The rebirth-era sinks get matching toggles: tree path presets with auto-allocate, Karmic auto-climb, Furnace Spirit II, and an optional auto-rebirth rule.

---

## 1. Grounding: what v9 looks like today

| System | Where | What matters for rebirth |
|---|---|---|
| Realms | `REALMS` l.76-91 (12 entries, Mortal … Dao Origin; Dao Origin `threshold: Infinity`) | `nextReq` (l.1125) and many checks use `REALMS.length - 1` as "the peak". Realm multipliers are `REALM_QI_MULT = 4` and `REALM_COMBAT_MULT = 1.6` per realm. |
| Breakthrough gates | `BREAK_REQS` l.226-242: `R(name, glyph, qiCost, mats, dur, minStage, minLadder, minHeaven)` | Dao Ancestor needs stage 4,000 and ladder 120. Heavenly Sovereign needs stage 10,001, ladder 120, Heaven III, 10 Dao Crystals and 3 Court Seals. **Dao Origin** needs stage 12,000, ladder 160, **Heaven IX**, 40 Dao Crystals, 12 Court Seals, 20 Chaos Stones, 40 Dao Fragments and 1e20 qi. |
| Breakthrough reset | `breakthrough()` l.~1100 | Resets qi and qi techniques and keeps the rest. v9 condenses surplus qi from realm 6. Rebirth reuses the same pattern at a bigger scale. |
| Power | `getPowerProfile` (raw logs + `foundationParts`) l.1334-1400 | Parts carry `native` (`trib`/`nh`/`main`/`null`) and are re-added in every other mode. **Origin parts plug in here** with `native: null`. |
| Main combat | `mainFrame`/`combatStep`, Heavenly Depth past 4,000, stalemate 180 s | Rebirth resets the stage. Lifetime power makes early stages one-shot. |
| Alchemy | `createAlchState` (pouch, pills, furnace, empowered, boostT, stats), `AUX_PILLS` (retain, swift, empower), `SR_PILLS` (9 recipes) | Needs grades, quality, mastery and a persistent Origin pill slot. |
| Tribulation | `createTribState` (ladder, essence, levels of the 3 `TRIB_TREES`, skills, 8 `TRIB_ARTIFACTS`, asc = Immortal Ascension with 72 meridian nodes, 5 `PHYSIQUES`, decrees, engravings, awakenings) | The ladder, trees and essence reset. Collections are kept. The Karmic ladder is new. |
| Nine Heavens | `createNhState` (floors `best`, merit, comp, 5 `DOMAINS`, 4 `RAIDS`, relics ≤ 12, raid day, attempts and resets via `RAID_RESET_POLICY`) | Floors, merit and domains reset. Relics are kept. Raid resets stay untouched (user decision in v9). |
| Secret Realms | `createSrState` (keys, `best`/`sel` tiers, mastery, scrolls, insight, qi/enh pills, stats), 5 `SR_REALMS` at realms 4–8, suppression by realm gap | Tiers, mastery and pills reset. The key bank is kept. **`srCeilRealm` clamps at `REALMS.length - 1`** (l.4280), so adding realms changes high-tier ceilings (see §8). |
| Achievements / perks | 98 `ACHIEVEMENTS` + 6 `ENDLESS` ladders = 104, 9 `PERKS` (buyX10, buyMax, autoSell, autoEquip, autoBuyQi, autoBuyStone, autoBreak, autoAlch, autoExplore), `perkToggles` | Perks come **from achievements**, so keeping achievements keeps perks. The new Tribulation auto-buy perks follow the same pattern. |
| v9 sinks | `state.power = { qiLog, forge }` | Qi Condensation and Celestial Forge are per life. Part of them survives through the Remnant. |

### The 10258 save today (loaded in v9)

| Field | Value |
|---|---|
| Realm | 8, True Immortal (Dao Origin is 3 breakthroughs away) |
| Stage | best 10,258, 11,101 kills |
| Tribulation | ladder 260 (Tier 33 next), 12,281 clears, essence 3.96e18, trees Fist 100 / Marrow 40 / …, 8 artifacts refined 32–33 |
| Ascension | 68 nodes, 2,607 marks earned, Thunder physique, heat 15 |
| Nine Heavens | unlocks on load (DP 52.9), nothing climbed yet |
| Secret Realms | unlocks on load, no runs yet |
| Alchemy | 8 pills refined, 16 materials discovered, a full pouch (1,902 Chaos Stones, 169 Dao Fragments …) |
| Achievements | 69/104, all 6 automation perks on (autoBuyQi toggled off) |
| Power profile | raw ATK 10^336.4, HP 10^338.1; foundation ATK 10^6.09, HP 10^2.40 (trees 4.14, artifact 0.73, ladder 0.36, Ascension 0.17 …) |

### What the 10258 player needs to reach Dao Origin

`do.js` plays idle from the save: perks on, 1 meditation per second, auto-push, Nine Heavens climb, a greedy Sword Domain, raids when the forecast says they win, and an auto-forge.

| Time | Milestone |
|---|---|
| 2 min 41 s | Heavens I–IV conquered (DP 59) |
| 42 min | stage 12,000 |
| 3 h 17 min | Heaven V (stage 14,520, DP 81) |
| 21 h | **Dao Ancestor** (qi-bound: 3.6e17 qi with techniques reset) |
| 63 h | Heaven VI. Walls at **floor 69** (Heaven VII's 10th floor) |
| 101 h | **Heavenly Sovereign** (1.44e19 qi) |
| 168 h | still realm 10, stage 14,850, floor 69, 8 Dao Crystals, 53 Court Seals, qi 1e19–5e19 |

**Still missing for Dao Origin after a week of pure idling:**
- **Heaven IX conquered** (floors 70–90). The idle bot walls at floor 69, so this needs more Nine Heavens power: Comprehension from Insight, more Domain nodes, relics, and more DP from stages past the 14.8K wall.
- **Dao Crystals: 8 → 40.** Heaven Lords give 3 on the first clear and 1 on a repeat. Heaven VII–IX first clears give 9, so about 23 repeat lord kills remain.
- **Qi: 5e20 + 1e20** for the pill. The idle bot stalls around 1e19–5e19 because auto-buy keeps spending it, so the player has to save or condense deliberately.
- Already met: stage 12,000, ladder 160, 12 Court Seals (53 by day 7), Chaos Stones and Dao Fragments.

Realistically an active player needs **about 7–10 more days** from this save. That is life 1 for them.

---

## 2. Return to Origin: availability, flow, reset/keep lists

### 2.1 Availability and flow
- **Available** when `state.realm >= ORIGIN_REALM (11)`, and in later lives at any realm ≥ 11, including the new realms.
- **The Origin tab** (tab id `tab-origin`, glyph 源) appears once you first reach Dao Origin, with the usual toast, Chronicle line and 新 badge. Before that, it shows a locked teaser under Cultivate.
- **Rebirth panel** in the Origin tab:
  - a live **Origin preview** with a per-mode breakdown and the gain multiplier
  - the new **lifetime** total, and the boost before → after
  - the keep/reset summary
  - "What reborn cultivators skip" (waived gates this life)
- **Confirmation:** a two-step modal. The first press arms the button for 5 s, and the modal lists everything that resets. A setting can skip the modal after life 3.
- **Rebirth performs** `resetLayer(state, "origin")` (§11), then sets `origin.lives++`, `origin.points += gain` and `origin.lifetime += gain`, applies starting grants (tree notables, Origin pills), writes a Chronicle entry and an `origin.history` row, and saves immediately.
- **Offline:** rebirth never happens offline. The auto-rebirth perk (§9) only fires while the page is open.

### 2.2 Exact reset / keep list per state field (v9 `createState` and sub-states)

R = reset to `createState` defaults. K = kept. P = partial (rule given).

**Top level**

| Field | Rule | Notes |
|---|---|---|
| `version`, `lastSaved` | K | |
| `qi`, `totalQi` | R / K | `qi = 0` plus "Origin Breath" grants (tree). `totalQi` is lifetime (achievements read it). |
| `stones` | R | plus tree grant "Hoarded Stones" (0.1% of this life's peak stones, capped at stage-500 prices) |
| `realm` | R | 0. `origin.bestRealm` records the peak. |
| `qiUpgrades`, `stoneUpgrades` | R | Origin-grade techniques are new, separate fields (§6.1). |
| `equipped`, `inventory`, `nextItemId` | R / R / K | Gear resets. `nextItemId` keeps counting so ids stay unique. |
| `combat` | R except `kills` K | `stage`/`maxStage` = 1. `autoPush` is kept (a preference). |
| `stats` | K | lifetime. `realmTime` is set to 0, and a new `stats.lifeTime` is set to 0. |
| `achievements`, `achUnseen`, `endless` | K | Endless ladders keep reading lifetime counters. |
| `perkToggles` | K | **All automation persists**, including the new Tribulation auto-buy perks (§9). |
| `power.qiLog`, `power.forge` | R | They feed the Remnant (§2.3). |
| `autoBuyTimer`, `log` | R / K | The log gets a "Returned to Origin (life N)" entry. |

**`trib` (Heavenly Tribulation)**

| Field | Rule | Notes |
|---|---|---|
| `unlocked`, `unseen` | R | Re-unlocks silently at stage 1,000 in later lives (no toast after life 1). |
| `essence` | R | Tree "Karmic Essence" grants a start stock. |
| `ladder`, `selected` | R | Notable "Heaven's Drumbeat" lets you start at a share of the last life's ladder (§5). |
| `levels` (3 trees) | R | They feed the Remnant. |
| `skillLv`, `equippedSkills` | R / K | Levels reset. Loadout and `autoCast`, `holdBack`, `autoRetry` are kept (preferences). |
| `attune` | K | preference |
| `artifacts` | P | **Ownership kept, refinement reset to +1.** `artifact` (equipped id) kept. |
| `stats` | K | lifetime (achievements read them) |
| `fight`, `last`, `retryTimer` | R | |
| `asc.unlocked`, `unseen` | R | re-unlocks at 120 clears |
| `asc.marksEarned/Spent/Bonus`, `nodes`, `respecs` | R | Ascension is per life. Achievement mark grants re-apply automatically. |
| `asc.physique`, `physXp` | P | **Unlocked physiques are kept** (a new `asc.physOwned` set). XP resets. |
| `asc.decrees`, `bestHeat` | R / K | `bestHeat` feeds achievements |
| `asc.engravings`, `awakened`, `sockets` | R | |
| `asc.stats` | K | |

**`alch` (Alchemy)**

| Field | Rule | Notes |
|---|---|---|
| `pouch` | P | Reset, except the **Heaven materials** `heavenCrystal` and `courtSeal`, which are kept up to the next Dao Origin pill's need (40 / 12) × (1 + tree). Everything else resets. |
| `pills` (bt1–bt11, aux) | R | Origin pills live in `origin.pills` (kept). |
| `furnace` | R | Refunds the materials if a refine is in progress. |
| `empowered`, `boostT` | R | |
| `seed`, `recent` | K / R | |
| `stats` | K | `seen` (discoveries) is kept, so starter bundles do not re-fire. |
| **new** `grade`, `mastery`, `quality` | K | §6.2 |

**`nh` (Nine Heavens)**

| Field | Rule | Notes |
|---|---|---|
| `unlocked`, `unseen`, `dp`, `dpBest`, `dpT` | R / R / R / **K** / R | `dpBest` feeds achievements. |
| `merit`, `comp`, `best`, `sel`, `view`, `losses` | R | |
| `nodes`, `path`, `path2`, `spent`, `respecs` | R / K / K / R / R | Domain nodes reset. The chosen paths are kept so auto-buy resumes. |
| `raidDay`, `raidUsed`, `raidResets` | **K** | Raid limits are real-time. Rebirth must not refresh them. `RAID_RESET_POLICY` is untouched. |
| `raidLv`, `raidBest`, `raidAuto`, `raidOverride` | R / K / K / K | |
| `relics`, `relicEq`, `nextRelic`, `seed` | K | Relics are a collection. Their bonus is foundation, native `nh`. |
| `stats` | K | |

**`sr` (Secret Realms)**

| Field | Rule | Notes |
|---|---|---|
| `unlocked`, `unseen` | R | re-unlocks at Nascent Soul |
| `keys`, `keyT` | K | Keys are real-time. Rebirth neither grants nor removes them. |
| `run`, `claim` | must be empty | Rebirth is blocked while a run is live (the button says why). A pending claim is auto-claimed first. |
| `best`, `sel` | R | Karmic notable "Remembered Paths" restores a share. |
| `mastery` | R | feeds the Remnant |
| `scrolls`, `insight` | R | |
| `qiPills`, `enhPills` | R | |
| `auto`, `stats`, `last` | K / K / R | |

**New `origin` object:** always K, except `life` sub-fields, which reset (§12).

### 2.3 The Remnant 餘蘊 (the kept share of foundation)
At rebirth, compute this life's foundation logs `F = getPowerProfile(state).found` (atk/hp/def), excluding the Origin parts themselves.

Store `origin.remnant = max(origin.remnant, s × F)` component-wise, with **s = 0.25 base, up to 0.50** through Karma notables.

- It is a universal foundation part (`native: null`), so it counts in every mode including Tribulation.
- The `max` means a bad life never lowers it and it does not compound runaway. The next life's trees then have to beat it to raise it.
- **10258 example:** at today's foundation (ATK 6.09 / HP 2.40 / DEF 1.15 log), the life-2 Remnant is ATK 10^1.52 (×33), HP 10^0.60, DEF 10^0.29.

---

## 3. Origin 源: gain formula

Evaluated live for the preview, and once at rebirth. Every input is this life's progress, taken from existing fields:

```
B  = 100 × 1.5^(realm − 11)                 realm ≥ 11 only (Dao Origin 100, Hunyuan 150, Daluo 225 …)
Ps = 25 × (stagesCleared / 10,000)²         stagesCleared = combat.maxStage − 1
Pt = 20 × (trib.ladder / 160)²              Dao Origin's ladder gate = 20
Ph = 4 × H^1.25                             H = Heavens conquered + (best floor within the next Heaven)/10
Pr = 10 × (Σ sr.best[realm] / 1,000)^1.5    sum over the 5 realms
Pa = 2·√(pills refined this life) + 0.5·(distinct recipes refined this life) + 1·(mastery ranks gained this life)
Pk = 8 × K^1.3                              K = Karmic ladder tiers cleared this life (§6.3)

Origin gained = floor( (B + Ps + Pt + Ph + Pr + Pa + Pk) × (1 + treeGain + sealGain) )
```

- **Why this shape.** Power laws keep every mode worth pushing (all exponents > 1, except alchemy, which is volume-based and uses √). Each part is about 20–120 at the Dao Origin gate, so no single mode dominates.
- **No auto-scaling.** Going further always pays more.
- **Counters are per life.** They live in `origin.life` (snapshot at rebirth start), so lifetime counters never double-count.

### Example numbers (`origin.js`)

| Case | B | Stages | Trib | Heavens | SR | Alch | Karmic | **Origin** |
|---|---|---|---|---|---|---|---|---|
| 10258 save **today** (realm 8, not eligible; preview only) | 0 | 26.3 | 52.8 | 0 | 0 | 6.2 | 0 | 85 (greyed out) |
| 10258 reaching Dao Origin (stage 14,800, ladder 300, Heaven IX, no SR) | 100 | 54.8 | 70.3 | 62.4 | 0 | 8.4 | 0 | **295** |
| … plus recommended SR tiers (Σ 1,674) and some alchemy | 100 | 54.8 | 70.3 | 62.4 | 21.7 | 25 | 0 | **334** |

Projected later lives (tree gain included; §10):

| Life | Reach | Origin that life | Lifetime after |
|---|---|---|---|
| 1 | Dao Origin, stage 14.8K, ladder 300, Heaven IX | 334 | 334 |
| 2 | stage 17K, ladder 380, Heaven XI, Karmic 4 | 533 | ~870 |
| 5 | Hunyuan, stage 21K, ladder 480, Heaven XIV, Karmic 9 | 1,052 | ~3.5K |
| 10 | Daluo, stage 26K, ladder 620, Heaven XVIII, Karmic 16 | 2,133 | ~12K |
| 25 | Wuji, stage 36K, ladder 900, Heaven XXVI, Karmic 30 | 5,961 | ~60K |

---

## 4. Lifetime Origin boost and how it plugs into the power profile

`L = origin.lifetime`. It only ever goes up. Spending and respec fees never touch it.

| Boost | Formula | L = 334 | 1K | 12K | 60K | 1M |
|---|---|---|---|---|---|---|
| **Origin Might**: ATK & HP log, universal foundation | `0.6 × log10(1+L)^1.5` | +2.4 (×250) | +3.1 | +4.9 | +6.1 | +8.8 |
| DEF log (half) | `0.3 × log10(1+L)^1.5` | +1.2 | +1.5 | +2.5 | +3.1 | +4.4 |
| Qi gain | `× (1+L)^0.35` | ×7.6 | ×11 | ×27 | ×47 | ×126 |
| Stone gain | `× (1+L)^0.30` | ×5.7 | ×7.9 | ×17 | ×27 | ×63 |
| Material drops (all sources) | `× (1 + 0.25·log10(1+L))` | ×1.63 | ×1.75 | ×2.0 | ×2.2 | ×2.5 |
| Essence / Merit / SR spoils | `× (1+L)^0.25` | ×4.3 | ×5.6 | ×10 | ×16 | ×32 |

### Plugging in (small, contained edits)
- **`foundationParts()`** gets these new parts, all native `null` unless noted, so they count in main, Tribulation, Secret Realms and Nine Heavens alike. Nine Heavens adds 3% of foreign foundation, as in v9.
  - `originLife`: Origin Might
  - `remnant`: §2.3
  - `originTree`: the summed tree stat nodes. A node can declare `only: "main"` or a `native` mode.
  - `originSeals`: socketed Seal stat affixes
  - `originPills`: Origin Body Pills
- **Secret Realms:** foundation passes suppression in full, so Origin power makes low realms trivial and the top tiers still push. This matches v9's philosophy.
- **Multiplier hooks:** qi, stones, materials and essence go into the existing multiplier functions as one factor each:
  - `getQiMultiplier` × `originQiMult(state)`
  - `getStoneMultiplier` × `originStoneMult`
  - `rollEnemyMaterials` / NH / SR drop counts × `originMatMult`
  - essence, merit and spoils × `originGainMult`
- **Identity:** all of these are exactly 1 (or 0 in log) when `origin.lifetime === 0` and no nodes are owned, so v9 saves play bit-identically until the first rebirth. This gets a smoke test.
- **Why logs:** Might is sub-polynomial in L, so gains keep feeling bigger each life, but a 1,000× jump in lifetime is "+6 orders", not "+1000×". That is a guard against runaway (§14).

---

## 5. The Origin tree 源樹

### 5.1 Structure: 361 nodes

| Type | Count | Cost multiplier | Effect scale |
|---|---|---|---|
| Start: **Origin Heart 源心** | 1 | free | +2% ATK/HP, shows the rebirth summary |
| Small nodes | 256 (30 per region × 8, plus a 16-node inner ring) | ×1 | one stat line, e.g. +4% ATK, +6% qi, −3% refine time |
| Notables | 64 (8 per region) | ×3 | change a system (examples below) |
| Keystones | 16 (2 per region, at the outer rim) | ×5 | big effect with a real drawback |
| Seal sockets | 24 (2 per region mid-way, plus 8 on the inner ring between regions) | ×2 | hold one Dao Seal |

- **Node cost** in Origin: `cost = typeMult × ceil(5 × 1.04^owned)`, where `owned` counts allocated nodes.
  - Buying everything costs about 1.5e8 Origin, so the tree is an endless sink.
  - Expected nodes owned after each life (using the lifetime estimates above and a 10% respec loss):

    | Life | Nodes owned |
    |---|---|
    | 1 | ~33 |
    | 2 | ~53 |
    | 5 | ~86 |
    | 10 | ~117 |
    | 25 | ~157 |
- **Allocation rule:** a node is allocatable if it is adjacent to an owned node, or it is an unlocked start. Refunding a node is only legal if every owned node stays connected to an owned start. This is a BFS over the graph, like PoE.
- **More starting points later.** `ORIGIN_STARTS = [{ id: "heart", pos: [0,0], unlock: () => true }]`. A future start (say "Karmic Gate" at the Karma rim, unlocked by rebirth 30) is just another entry. The BFS and the renderer already treat starts as a set.

### 5.2 Region layout
Eight 45° wedges radiate from the Heart. Each wedge holds a main spine (small → notable → small … → keystone at radius ~1,800), two side branches with a socket each, and cross-links to neighbouring wedges on the inner ring (radius 400) and a middle ring (radius 1,100). Opposite regions are thematically opposed (Sword ↔ Alchemy, Body ↔ Void …), so hybrid builds have to travel.

| Wedge | Region | Theme | Small-node pool |
|---|---|---|---|
| N | **Sword 劍** | main ATK, Killing Intent | +4% ATK, +1% crit-like "overkill carry", +2% Intent value |
| NE | **Thunder 雷** | Tribulation | +5% trib ATK, +4% essence, +3% Karmic ladder damage |
| E | **Heaven 天** | Nine Heavens, raids, fortune | +3% Merit, +2 Comprehension/Heaven, +3% stones |
| SE | **Void 虛** | Secret Realms | +4% spoils, +2% key regen, +3% SR damage |
| S | **Alchemy 丹** | furnace, pills | −3% refine time, +2% quality roll, +5% material drops |
| SW | **Karma 業** | rebirth economy | +2% Origin gain, +1% Remnant share, −2% respec fee |
| W | **Qi 氣** | cultivation speed | +6% qi, +3% meditation, +1% qi kept at breakthrough |
| NW | **Body 體** | HP, DEF, physique | +4% HP, +3% DEF, +5% physique XP |

### 5.3 Example notables (8 of 64, one per region)

| Region | Notable | Effect |
|---|---|---|
| Sword | **Ten Thousand Swords Return 萬劍歸宗** | Main-stage overkill carries to the next foe (up to 1 extra kill per blow at ≥10× overkill). Killing Intent levels count 1.1×. |
| Thunder | **Heaven's Drumbeat 天鼓** | Each life starts the Tribulation ladder at 25% of the last life's best ladder, auto-cleared once Tribulation unlocks. Essence for the skipped trials is not paid. |
| Heaven | **Mandate Remembered 天命** | Nine Heavens starts at the last life's best Heaven − 3 (first-clear rewards are not repeated). The Heavenly Sovereign Heaven III gate is waived. |
| Void | **Emptiness Sees Further 空觀** | Secret Realm gap table shifted one step: gap 1 = 12%, 2 = 35% … Keys +1 max. |
| Alchemy | **Remembered Recipes 憶方** | Breakthrough pills bt1–bt6 need no materials and refine in 1 s. The bt11 seal/crystal need drops 40/12 → 20/6. |
| Karma | **Karmic Echo 業響** | +15% Origin gained. The Remnant share goes 25% → 35%. |
| Qi | **Returning Tide 回潮** | Each breakthrough keeps 5% of qi (stacks with the Qi-Sealing Pill). Qi ×3 while in a realm below your best-ever realm − 2. |
| Body | **Marrow of Stars 星髓** | Tribulation Fist/Marrow levels start each life at 10% of the last life's levels. |

The other 56 notables follow the same rule: each touches one system's rules, not just a stat. Examples:
- Sword: Intent levels cost 15% less.
- Heaven: raid attempts carry over one day. This touches attempts, not the untouched resets, and needs the user's OK.
- Alchemy: furnace grade +1.
- Void: an elite room reveals the map.
- Qi: an Origin-grade technique slot.
- Karma: the first 3 rebirths of a day give +10% Origin.

The full list goes in the data file.

### 5.4 Keystones (16, two per region)

| Region | Keystone | Upside | Drawback |
|---|---|---|---|
| Sword | **Blade Without Sheath 無鞘** | main ATK ×10 (+1 log) | main DEF counts as 0 |
| Sword | **Single Thought 一念** | Intent compounding +50% | qi techniques cost ×3 |
| Body | **Iron Mountain 鐵山** | HP ×10 in every mode | ATK ×0.3 in every mode |
| Body | **Undying Vessel 不滅** | heal between foes 30% → 60%; Tribulation surges halved | Might from lifetime Origin −25% |
| Thunder | **Invite the Heavens 招劫** | essence ×3; Karmic Seal drops +1 grade | Tribulation boss HP ×2 |
| Thunder | **Lightning Body 雷體** | trib ATK +1 log | cannot equip an artifact |
| Heaven | **One Heaven 一天** | Nine Heavens power +0.5 log | only one Domain path (no dual) |
| Heaven | **Court Favour 朝恩** | raid Seals +50% | Merit −50% |
| Void | **Hollow Self 虛己** | SR raw power passes at gap-5 strength everywhere | your foundation passes at 50% in SR |
| Void | **Folded Realms 摺界** | SR runs 8 rows instead of 12 (faster) | spoils −30% |
| Alchemy | **Pill Glutton 丹癡** | hold 3 of each aux pill, all consumed together | qi from techniques −40% |
| Alchemy | **Ninefold Furnace 九轉** | quality rolls twice (keep the best) | refining takes ×3 |
| Karma | **Wheel Unbroken 輪迴** | +100% Origin gained | lifetime boosts count 50% this life |
| Karma | **Severed Past 斷念** | Remnant share 60% | no Karmic ladder modifiers allowed |
| Qi | **Starve the Body 辟穀** | qi ×10 | stones ×0.1 |
| Qi | **Breath of Chaos 混息** | qi ×(1 + realm) | breakthroughs cost 2× qi |

### 5.5 Dao Seals 道印 (socket items)
**Name clash:** an existing material is already called *Celestial Court Seal* (璽, `courtSeal`). The socket items are called "Dao Seals" with glyph 印, and the UI always says "Dao Seal" (open question Q5).

- **Families and sources.** Each Seal has a family by source, a **grade** (reusing the 8 `RARITIES`, Mortal → Dao), and 1–3 affixes. Grade scales the numbers ×1 … ×16 like gear.

  | Family | Source | Radius effect ("Heart") | Example affixes |
  |---|---|---|---|
  | **Realm Seals** 境印 (Mist, Sword, Blood, Star, Void) | Secret Realm lords (tier ≥ 100 from life 1; 1 per clear, 3 on first clear of a tier band) | allocated small nodes within radius 300 of the socket get +40% effect | +x% SR spoils, +gap step in one realm |
  | **Court Seals** 朝印 (Erlang, Xiwangmu, Leigong, Ziwei) | Court Raid wins (1 per win, grade by raid level) | small nodes in radius count as notables for costs (cheaper, not stronger) | +x% Merit, +x Comprehension |
  | **Karmic Seals** 業印 (Thunder, Heart-Demon, Arbiter) | Karmic ladder tier clears (grade by tier and modifiers) | keystone in radius: drawback −30% | +x% Origin gain (max +10% per Seal), +x% trib ATK |

- **Storage.** `origin.seals` holds up to 60, with auto-salvage of the lowest into **Seal Dust** (used to reroll one affix or upgrade a grade at 10:1). Socketing is free; unsocketing returns the Seal.
- **Seals are kept through rebirth.**

### 5.6 Respec
- **Single node** (leaf only, connectivity-checked): refund its cost minus a **10% fee**.
- **Full respec:** refund everything minus 10%. Karma small nodes reduce the fee (floor 3%). "Mirror of Karma" is one free full respec per rebirth, a Karma notable.
- Fees are burned from `points`, never from `lifetime`.

### 5.7 Automation and presets (matching the Tribulation auto-buy perks)
- **Path presets.** Three saved plans, each an ordered list of node ids. The planner lets you click nodes in order, and paths auto-extend with the shortest connecting path.
- **Auto-allocate** is a `perkToggles.autoOrigin` toggle. It buys the next affordable node of the active preset after each rebirth and whenever `points` changes.
- Unlocked by an Origin achievement ("Ten Rebirths" … see §9). Before that the Plan button still works, but buying is manual.

### 5.8 Rendering (canvas, pan/zoom, Firefox 1920×1080 over file://)
- **One `<canvas id="origin-canvas">`** sized to the panel, with a device-pixel-ratio backing store (capped at 2). It is drawn on demand only: a `dirty` flag and one `requestAnimationFrame` per change, never a continuous loop.
  - Edges are batched into three `Path2D` groups (owned / allocatable / locked) and stroked once each, in ink-brush colours.
  - Nodes are circles by type (small r 9, notable r 16, keystone r 24 with a seal-red ring, socket as a hexagon) with a glyph via `fillText`.
  - Fonts: the canvas draws only after `document.fonts.ready`, so Caveat Brush and Crimson are loaded.
  - The parchment is a CSS background on the wrapper, not drawn into the canvas. That avoids any image-into-canvas taint question over file:// (we never read pixels back anyway).
- **Pan:** pointer drag, arrow keys, or middle-drag. **Zoom:** wheel toward the cursor (0.3×–2.5×), +/− keys, and a "Centre on Heart" button. Momentum is off, for Firefox smoothness.
- **Level of detail:** below 0.6× zoom, glyphs and small-node labels are skipped. Only nodes inside the viewport (with padding) are drawn.
- **Hit-testing:** a uniform grid (cell 120 units) maps pointer → node in O(1).
- **Tooltips** are DOM, not canvas, so text stays crisp and readable:
  - a parchment `.origin-tip` div following the cursor, clamped inside the viewport, at a 15–16 px Crimson body size
  - it shows the name, type, effect lines with current → with-this values, cost, the path cost from your nearest owned node, and a Seal preview for sockets
- **Accessibility and search:**
  - a **search box** highlights matching nodes and cycles with Enter
  - a hidden `<ol>` mirror of allocatable nodes for keyboard and screen readers (Tab moves between allocatable nodes, Enter allocates)
- **Performance budget:** 361 nodes and ~430 edges take under 2 ms per redraw at 1920×1080 in Firefox. A browser-check measures 60 simulated pan frames and asserts a median under 8 ms, no console errors, and no horizontal overflow at 1920 and 1024.

---

## 6. Per-tab expansions (gated by `origin.lives`)

### 6.1 Cultivation
- **Realm Steps 初/中/後** (from life 2). Each realm from Qi Condensation on gains three **Steps**, at 25% / 50% / 80% of the realm's qi threshold, reached automatically while you gather qi.
  - Each Step gives qi ×1.3 and combat ×1.15 in that realm, compounding. It is main raw power, like the realm multiplier.
  - They give reborn players small milestones inside realms, and "deeper steps" for long realms.
  - Stored as `state.step` (0–3), reset at each breakthrough.
- **Origin-grade techniques 源功** (from life 1). New entries in a separate `ORIGIN_TECHS` list (not `QI_UPGRADES`, so v9 math is untouched).
  - Costed in qi like techniques, but their **levels survive breakthroughs within a life**. They reset at rebirth unless the Qi notable "Unforgotten Breath" keeps 10%.
  - Examples:
    - **Origin Breathing**: +0.5% qi per level, compounding, cap 200 levels
    - **Heart of Returning**: +1% Step bonus per level
    - **Void-Sealed Meridians**: −1% breakthrough qi cost per level, cap −40%
  - Unlock one per rebirth tier (lives 1 / 3 / 6 / 10 / 15).

### 6.2 Alchemy
- **Furnace grades:** Iron → Bronze → Jade → Spirit → Origin furnace (`alch.grade` 0–4, kept through rebirth).
  - Each upgrade costs Origin (50 / 250 / 1,000 / 5,000) plus life materials.
  - Each grade: refine time −15%, +1 quality step, and the next pill tier is unlocked.
- **Pill quality:** Low / Mid / High / Perfect (effect ×0.8 / 1 / 1.25 / 1.6) for aux pills, SR pills and Origin pills.
  - A Perfect breakthrough pill gives +1 `empowered` (a free Profound Heaven effect) and waives 25% of the breakthrough qi.
  - The quality roll uses the alchemy RNG (`alchRng`), weighted by grade, mastery and tree.
- **Recipe mastery** (`alch.mastery[recipeId]`, kept): +1 XP per refine, ranks at 10/30/100/300/1,000. Each rank gives −8% materials, −5% time and +quality weight. Mastery ranks gained this life feed `Pa` in the Origin formula.
- **Origin pills 源丹** (kept through rebirth, `origin.pills`), refined from life-end materials plus Seal Dust:
  - **Origin Qi Pill**: qi ×(1 + 3·(1 − e^(−n/50)))
  - **Origin Body Pill**: +0.2 log ATK/HP per pill, cap 25 pills (+5 log)
  - **Origin Insight Pill**: +2% Origin gain each, cap 10
  - **Origin Memory Pill**: keep one extra material stack (by id) through the next rebirth, consumed on use
- **Furnace Spirit II** (`perkToggles.autoAlch2`, unlocked by the Alchemy Origin achievement): queues aux, SR and Origin pills by a priority list you set, beyond the existing Furnace Spirit's breakthrough-pill logic.

### 6.3 Heavenly Tribulation: Karmic Tribulation 業劫 (from life 1)
- **A ladder that exists only for the current life.** It resets at rebirth; the best depths are recorded.
  - 9 trials per tier. Karmic bosses reuse the 8 `TRIB_BOSSES` art and mechanics with karmic affixes.
  - Uses the existing `simulateTribFight` engine, with a modifier hook added.
  - Scaling: tier k boss power = frontier boss at your **main ladder best** × 10^(0.4·k) × 1.15^lives, so it always starts near your own frontier and climbs. The 1.15^lives term keeps later lives honest; it is a new frontier, not auto-scaling to your power.
- **Modifiers** (choose up to 3 per climb before starting; locked for that climb):

  | Modifier | Effect | Reward |
  |---|---|---|
  | **Heart-Demon Echo** | bosses copy your strongest skill | +1 Seal grade |
  | **Scorched Earth** | no healing from Cycle/Purify | Origin gain (Pk) ×1.3 |
  | **Karmic Weight** | boss HP ×(1 + 0.2·lives) | Seal drop ×2 |
  | **Severed Heavens** | foundation from other modes counts 50% | Pk ×1.5 |
  | **Nine Suns** | surges every 6 s | Seal grade +1, Pk ×1.2 |

- **Rewards per tier clear:** one Karmic Seal (grade by tier and modifiers), Karmic Essence (spent on this life's trib trees, feeding the normal trees), and `Pk` in the Origin formula.
- **Auto-climb** (`perkToggles.autoKarmic`): retries the next Karmic trial with the same modifiers, like trib `autoRetry`. Unlocked by a Tribulation achievement in the new trib auto-buy family.

### 6.4 Nine Heavens and Secret Realms
- **Nine Heavens.** Heavens past IX already exist (floors continue). Rebirth-era gates just use them: new realms require Heavens XII / XV / XVIII / XXII. The Heaven notable "Mandate Remembered" skips replay. Raid limits stay real-time, and `RAID_RESET_POLICY` stays untouched.
- **Secret Realms.** Lords at tier ≥ 100 drop Realm Seals. A sixth realm, **Primordial Rift 源隙**, opens at Hunyuan: its hazard is "Origin drain" (your lifetime Might passes at 50%), and it drops the best Realm Seals.

---

## 7. New realms beyond Dao Origin
The user said yes. Each is available in a life once its **permanent gate** is met (either condition), and then needs the usual breakthrough.

| # | Realm | Gate (rebirths **or** lifetime Origin) | Breakthrough needs | Qi threshold |
|---|---|---|---|---|
| 12 | **Hunyuan 混元** (Primordial Unity) | 3 rebirths or 5,000 L | stage 16,000, ladder 400, Heaven XII, Karmic tier 5, pill materials from Karmic and Rift | 2e22 |
| 13 | **Daluo 大羅** (Great Luo) | 6 or 50,000 | stage 20,000, ladder 500, Heaven XV, Karmic 10 | 1e24 |
| 14 | **Hongmeng 鴻蒙** (Before Heaven) | 10 or 500,000 | stage 25,000, ladder 650, Heaven XVIII, Karmic 16 | 5e25 |
| 15 | **Wuji 無極** (the Limitless) | 15 or 5e6 | stage 31,000, ladder 800, Heaven XXII, Karmic 24 | Infinity (the new peak) |

Code impacts:
- **`REALMS` grows.** Dao Origin's threshold becomes finite (1e21). "Peak" checks that use `REALMS.length - 1` (`nextReq`, auto-buy save, Profound Heaven, Path "peak", migration clamp) switch to `realmPeak(state)` = the highest realm whose gate is met. A player whose gates are not met sees Dao Origin as the peak, exactly like v9.
- **`REALM_QI_MULT`^realm and `REALM_COMBAT_MULT`^realm continue naturally.** Realm tempering in Tribulation (`POST_REALM_TRIB`) continues too.
- **Secret Realm ceilings (important):** `srCeilRealm` clamps at `REALMS.length - 1`. Growing `REALMS` would move the ceiling realm of existing high tiers (and so the gap and pass-through). Fix: clamp at a constant `SR_CEIL_MAX_REALM = 11` for the five v8 realms. Only the new Rift uses realms 12+. A test locks every v9 tier's suppression readout.
- The Origin gain `B` grows ×1.5 per realm past 11.

---

## 8. Each rebirth is faster: target pacing and the sim

### Why each life is faster
1. **Lifetime Might (+2.4 log at life 2 up to +6 at life 25) plus the Remnant.** Early stages are one-shot. Every 1 log of ATK is about 15 stages of enemy HP growth, so life 2 starts about 40 stages ahead, and life 25 about 100. Heavenly Depth and 4K+ stay a real wall, but you arrive much earlier.
2. **Qi ×7.6 → ×47 (plus Qi notables and Origin Qi Pills).** Realm thresholds grow about ×40 per realm, so qi-bound realms (the v9 bottleneck, `do.js`: Dao Ancestor at 21 h, Heavenly Sovereign at 101 h) shrink proportionally.
3. **Waived gates.** Remembered Recipes (bt1–bt6), kept Heaven materials, Mandate Remembered, Heaven's Drumbeat and Marrow of Stars.
4. **Automation from minute one.** All perks persist, the new Tribulation auto-buy perks keep trees, physique, engravings, Ascension and Nine Heavens purchases running, and tree presets auto-allocate.

### Targets (time from rebirth to Dao Origin, active-idle play)

| Life | Lifetime at start | Might | Qi × | Target to Dao Origin | Target life length (rebirth when Origin/h peaks) |
|---|---|---|---|---|---|
| 1 | 0 | 0 | 1 | 6–8 days (fresh v9 save) | = time to Dao Origin |
| 2 | ~330 | +2.4 | 7.6 | ~30 h | ~40 h |
| 5 | ~2.5K | +3.8 | 15 | ~9 h | ~14 h |
| 10 | ~10K | +4.7 | 25 | ~3.5 h | ~6 h |
| 25 | ~55K | +6.0 | 46 | ~50 min | ~2.5 h (new realms past Dao Origin take the rest) |

Each row must be strictly faster than the previous one. The sim asserts time(life n+1) < 0.9 × time(life n) until life 10, and non-increasing after.

### Sim approach: `tools/rebirth-pacing.js` (built in phase 7)
- **A policy bot**, extending `overhaul-pacing.js fresh` and `do.js`:
  - meditates, buys techniques, refines and breaks through, auto-pushes, regears
  - pushes the trib ladder with `simulateTribFight`
  - climbs Nine Heavens with a greedy Domain
  - raids when the forecast says they win (real-time 3/day, honouring `RAID_RESET_POLICY` without using resets)
  - spends SR keys at the recommended tier
  - uses the forge and Qi Condensation
  - climbs the Karmic ladder with a fixed modifier set
  - buys tree nodes along a preset per build ("Sword rush", "Qi rush", "Balanced")
- **Speed:** 1 s ticks, with an **idle fast-forward** when only qi is pending (jump analytically to the next affordable technique or threshold). A 7-day life 1 already runs in about 8 minutes at 1 s ticks (`do.js`); fast-forward brings a 25-life run under about 15 minutes.
- **Rebirth rule:** rebirth when (Origin gained this life)/(life time) falls below 90% of its peak, but never before Dao Origin.
- **Output:** a per-life table (time to each realm, time to Dao Origin, Origin, lifetime, nodes owned, Might) for 3 build presets. Plus a check that no single mode supplies more than 45% of Origin (every mode matters) and that the Karmic ladder frontier stays at a win rate of 40–70% at the bot's chosen tier (a push, not trivial).

---

## 9. Automation and achievements

- **Persistence.** Every perk comes from achievements, and achievements are kept, so every perk and its `perkToggles` value persists through rebirth. That includes the 9 v9 perks and **the new Heavenly Tribulation achievements another worker is adding right now**, which unlock auto-purchasing of trib trees, physique, engravings, Ascension nodes and Nine Heavens purchases. Those are not planned or built here; the reset engine simply lists `perkToggles` and `achievements` as kept, and a smoke test asserts that every perk active before rebirth is active after.
- **New rebirth-era automation.** Same model: an achievement unlocks a toggle perk (`toggle: true`), the toggle lives in `perkToggles`, and it appears in the existing perk UI.

  | Perk | Unlocked by (new 源 achievement category) | Does |
  |---|---|---|
  | `autoOrigin` **Heart Follows the Path** | 3 rebirths | auto-allocates the active tree preset |
  | `autoKarmic` **Wheel of Karma** | clear Karmic tier 5 | Karmic ladder auto-climb with saved modifiers |
  | `autoAlch2` **Furnace Spirit II** | 300 pills refined (lifetime) | priority queue for aux, SR and Origin pills |
  | `autoSeal` **Seal Keeper** | socket 10 Seals | auto-socket better Seals, auto-salvage the worst into Dust |
  | `autoRebirth` **Endless Return** | 10 rebirths | optional: rebirth when Origin/h < X% of the life's peak (default 90%, never below Dao Origin, off by default, page must be open) |

- **New achievement category 源 Origin**, about 16 achievements. Examples: first rebirth, 5/10/25/100 rebirths, lifetime Origin 1K/10K/100K/1M, 50/150/300 nodes, first keystone, a Dao-grade Seal, Karmic tier 10/25, each new realm. Rewards: the perks above, +Origin gain %, Seal slots, and a free respec.
- **New endless ladder** `eRebirth` ("Wheel of Ten Thousand Lives"): ranks for lifetime Origin, reward +2% Origin per rank.

---

## 10. Save v10 migration
- **`SAVE_VERSION = 10`.** A new `state.origin` object:

  ```
  origin = {
    lives: 0, points: 0, lifetime: 0, spent: 0, respecs: 0, freeRespec: 0,
    start: "heart", nodes: {}, presets: [[], [], []], preset: 0,
    seals: [], socketed: {}, dust: 0, nextSeal: 1, seed: 20261001,
    pills: {},
    remnant: { atk: 0, hp: 0, def: 0 },
    bestRealm: <state.realm>,
    life: { startT: <playTime>, snap: {...} },   // per-life counters (pills, recipes, mastery, karmic)
    karmic: { tier: 0, best: {}, mods: [], fight: null },
    history: [],
    unlocked: <realm >= 11>
  }
  ```

  Plus `alch.grade = 0`, `alch.mastery = {}`, `state.step = 0`, `state.originTech = {}`, `asc.physOwned` built from `physXp` keys and the current `physique`, and `stats.lifeTime = playTime`.
- **`migrateV10`** (oldVersion < 10) only **adds** fields. No value changes, so zero lost progress. A save already at Dao Origin gets `origin.unlocked = true` and a toast "Return to Origin is open". `life.snap` is taken at migration, so v9 progress counts toward the first rebirth's per-life counters (counters start from zero, so the whole v9 life counts).
- **Tests** on `user-save-10258.txt`, `user-save-4031.txt` and a fresh save:
  - a deep diff against the v9 loader changes only `version` and the new fields
  - `getPowerProfile`, `getQiMultiplier`, `getStoneMultiplier`, `getTribStats`, `getNhStats` and `srSuppression` are bit-identical
  - the fresh-save one-hour identity run (as in v9) stays identical
  - a synthetic Dao Origin save rebirths and round-trips
- **Deserialize** sanitises `origin`:
  - unknown node ids are dropped with a refund
  - disconnected nodes are refunded (BFS)
  - Seals are clamped (grade 0–7, ≤ 3 affixes, ≤ 60 stored)
  - numbers are clamped: `lifetime ≥ points`, `lifetime ≥ spent + points − fees`

---

## 11. The reset engine and the "true reset" hook
- **`PRESTIGE_LAYERS`** is a declarative list, bottom to top:

  ```
  [{ id: "origin", name: "Return to Origin", currency: "origin", available: s => s.realm >= 11,
     gain: originGain, reset: ORIGIN_RESET_SPEC, keep: ORIGIN_KEEP_SPEC, after: originAfterRebirth }]
  ```

  `ORIGIN_RESET_SPEC` / `KEEP_SPEC` are the §2.2 tables as data: paths → rule, where the rule is `"reset"`, `"keep"` or a function for partial rules. `resetLayer(state, id)` rebuilds a fresh `createState()`, then copies every kept path and runs the partial functions. That makes the reset list auditable and testable, with one test per path.
- **The true-reset hook** (not built): a future layer object `{ id: "<future>", … }` appended after `origin`.
  - It keeps everything above it, and its reset spec includes `origin.*`: tree, lifetime, Seals and pills.
  - Its currency comes from lifetime Origin and rebirth count. Its reward is a multiplier applied to the Origin layer (for example lifetime-boost exponents), and it is stored in `state.prestige.<future>`.
  - The engine already iterates layers, so adding it is a data change plus UI. Deliberate restriction: nothing in the Origin layer may read a higher layer's fields except through one `layerMult(state, "origin")` function (identity = 1 today).

---

## 12. Phased build order (each phase ships green)

| Phase | Content | Tests |
|---|---|---|
| 0 | `state.origin` + v10 migration, all multipliers identity | fixture and fresh identity diffs; round-trip; junk sanitising |
| 1 | Reset engine (`PRESTIGE_LAYERS`, specs), Origin gain, lifetime boosts wired into profile, qi, stones, mats and gain; Origin tab with rebirth panel, preview and confirmation | one test per reset/keep path; gain formula numbers on fixtures (as §3 table); boost identity at L = 0; no NaN at L = 1e12; perks persist; SR run blocks rebirth |
| 2 | Tree data (generator with stable ids, 361 nodes), allocation, refund, respec, presets, `originMods` aggregator | node counts per type; graph connected; every node reachable; every notable/keystone changes a measurable output; connectivity-safe refunds; fee math; lifetime never drops |
| 3 | Canvas renderer, tooltips, search, keyboard, auto-allocate | browser-check (Chrome) + Firefox 1920×1080 file:// shots of the tree (zoomed out, zoomed in, tooltip, search), redraw median < 8 ms, no overflow |
| 4 | Dao Seals: drops, sockets, radius, Dust, auto-socket | drop sources; radius math; save round-trip; clamps |
| 5 | Tab expansions: Steps and Origin techniques; furnace grades, quality, mastery, Origin pills, Furnace Spirit II; Karmic ladder with modifiers and auto-climb | per feature: effect present, persists or resets per spec; Karmic frontier win-rate window in sim |
| 6 | New realms 12–15 with gates, `realmPeak`, SR ceiling clamp fix, Primordial Rift | v9 SR readouts locked; gates respected; peak checks |
| 7 | `tools/rebirth-pacing.js`, tuning, README, zip | pacing table (§8) asserts each life faster; per-mode Origin share ≤ 45% |

The existing smoke suite (578 now) and both browser checks stay green in every phase.

---

## 13. Balance risks

1. **Runaway compounding.** Lifetime boosts feed Origin gain, which feeds lifetime. Guarded by log/power forms, only additive gain multipliers (tree + Seals + Insight pills + Karma keystone, summed not multiplied), Seal gain capped at +10% each and +50% total, and node cost growing ×1.04 per node. The sim watches Origin per life, which should grow roughly quadratically, not exponentially.
2. **The frontier philosophy (v9).** Rebirth power trivialises early content, which is intended. Each life still needs a new frontier: the Karmic ladder (scales with lives), new realms and Heavens past IX, the SR Rift, and Heavenly Depth past 4K (which rebirth does not remove).
3. **Reset pain for existing investment.** The 10258 save has 12k Tribulation clears and artifacts at +33. Resetting refinement and trees is harsh, softened by the Remnant, Marrow of Stars, Heaven's Drumbeat and kept collections. See Q1: the user may want more kept.
4. **Real-time gates:** raid attempts (3/day) and SR keys (40 min). The bt11 need of 12 Court Seals means life ≥ 2 cannot be faster than about 2–4 days unless seals carry over or are waived. The plan keeps Heaven materials and halves the bt11 need via Remembered Recipes; without that, the life 5/10/25 targets are impossible.
5. **SR ceilings with more realms** (§7). Needs the constant clamp, or v9 readouts shift.
6. **Keystone traps.** Iron Mountain (ATK ×0.3 everywhere) or Blade Without Sheath (DEF 0) can soft-lock a life at the main wall. Tooltips show the effect on current stats, and a free respec is granted once per life after a keystone is taken.
7. **Save growth.** 361 node ids, 60 Seals and history: about +20 KB JSON. Fine, but `history` is capped at 50 rows.
8. **Stat-log stacking.** Might and Remnant plus tree nodes can push raw + foundation well past 1e300. The v9 log-space frames (`mainFrame`, NH relative logs, SR logs) already handle this. Tests at extreme L are needed.
9. **Offline:** lifetime qi ×47 also multiplies offline qi (capped 24 h). This is acceptable; rebirth itself never happens offline.

---

## 14. Open questions only the user can answer

1. **How hard should the reset be for Tribulation, Nine Heavens and Secret Realms?** Default in this plan: progress resets (ladder, trees, essence, Ascension, floors, domains, SR tiers and mastery) while collections stay (artifacts owned at +1, relics, physiques unlocked, SR key bank), plus the 25% Remnant. Would you rather keep, say, artifact refinement or Domains?
2. **Remnant share:** 25% base up to 50% via the tree, taking the best life (not summed). OK?
3. **Heaven materials (Dao Crystals, Court Seals) kept through rebirth**, and the Dao Origin pill's seal need halved by a notable. Without something like this, raid days cap how fast later lives can be. OK, or should a tree node add raid *attempts* instead (raid *resets* stay untouched as decided)?
4. **Tree costs:** Origin cost rising ×1.04 per node owned (an endless sink, about 150 nodes by life 25), or PoE-style "1 point per node" earned from lifetime-Origin milestones?
5. **Name clash:** socket items "Dao Seals 道印" vs the existing material "Celestial Court Seal 璽". Keep "Dao Seal", or rename (e.g. "Dao Sigil")?
6. **Karmic ladder modifiers:** optional (the plan) or some mandatory per life?
7. **New realm names and gates:** Hunyuan / Daluo / Hongmeng / Wuji at 3/6/10/15 rebirths (or 5K/50K/500K/5M lifetime). Happy with these?
8. **Auto-rebirth perk:** wanted at all (off by default, unlocked at 10 rebirths)?
9. **Pacing:** is life 25 in about 50 minutes to Dao Origin the right "flying" feel, or should late lives be even faster or slower?
10. **Early rebirth:** strictly at Dao Origin (your spec), or also allow an early "Minor Return" at True Immortal for reduced Origin (e.g. ×0.25) to help players like the 10258 save who are days away?
