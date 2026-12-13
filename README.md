# Idle Cultivation — Path of the Jade Immortal

A small, self-contained incremental (idle) RPG with a wuxia / xianxia theme.
Plain HTML + CSS + JS — no build step, no external dependencies or CDNs.

## How to run

**Option A — just open it:** double-click `index.html` (or open it via `file://` in any modern browser).

**Option B — local web server:**

```bash
cd /workspace/idle-cultivation
python3 -m http.server 8765
```

Then open <http://localhost:8765/>.
**To stop the server, press `Ctrl+C`** in the terminal where it is running.

Progress is saved in your browser's `localStorage` (per browser and per origin — `file://` and
`http://localhost:8765` keep separate saves). Use **Export / Import** to move a save between them.

## How to play

| System | Details |
| --- | --- |
| **Qi** | Click **Meditate** for qi; techniques give passive qi/sec. Clicks also channel 5% of your qi/sec. |
| **Techniques & Treasures** (8 qi upgrades) | Breathing technique, meditation mat, herb garden, jade slip library, gathering array, pill furnace, spirit vein cave, Dao Heart (+10% compounding). Costs scale ×1.15 (Dao Heart ×1.6). |
| **Martial Trials** | Auto-battle up an endless ladder of stages. Enemy HP ×1.17 / ATK ×1.155 per stage; every 10th stage is a boss (×3 HP, guaranteed drop). Wins give spirit stones. Losing = 3 s recovery, then the fight restarts at the same stage (with **Push stages** on, a defeat at your best stage drops you back one stage so the idle loop keeps farming instead of stalling). Toggle **Push stages** or use ◀ ▶ to farm an earlier stage. Beyond stage 4001 the per-stage growth (enemies, gear power, stone rewards) softens smoothly and levels off, so every number stays finite (boss HP never passes ~2.5e298). |
| **Enemy portraits** | The Martial Trials card shows an ink-painted portrait of the current foe in a rough ink frame (bosses get a vermilion 魁 seal). `game.js` maps each name to `assets/enemies/<slug>.jpg` (`getEnemy(stage).image` / `.imageSrc`); the `<img>` src only changes when the slug changes, and the next foe's art is preloaded. If an image is missing, an ink placeholder with the name is shown. |
| **Gear** | Weapon / armor / talisman drops with 5 rarities (Mortal, Spirit, Earth, Heaven, Immortal). Items are auto-compared against your equipped piece (▲ upgrade / ▼ worse). Equip, sell, or *Sell all worse*. Bag holds 12 (expandable via achievements); overflow drops auto-sell. |
| **Body & Sword Arts** (5 stone upgrades) | +ATK, +DEF, +HP, compounding Killing Intent, and Heavenly Fortune (+stones & drop chance). |
| **Realms** | Mortal → Qi Condensation → Foundation Establishment → Core Formation → Nascent Soul → Spirit Severing → Immortal Ascension → **Dao Seeking → True Immortal → Dao Ancestor → Heavenly Sovereign → Dao Origin** (12 realms; the last two also need Heavens conquered in the Nine Heavens). A **Breakthrough** needs qi, the realm's **pill** (refined in the Alchemy furnace from materials) and, for later realms, a best stage and/or number of tribulation trials passed (see *Breakthrough requirements* below). It resets qi and qi upgrades but keeps spirit stones, stone upgrades, gear, stage progress and materials. Each realm permanently grants ×4 qi and ×1.6 combat stats; realms beyond Immortal Ascension also give +10% tribulation ATK & HP each. Every qi upgrade owned also gives +0.5% to combat stats. The realm box shows a compact checklist (✓/✗, have/need, where-to-find hints, *Hunt* / *Refine* buttons). |
| **Materials** (Alchemy tab → Materials Pouch) | 26 stackable materials (24 + 2 Nine-Heavens treasures) in a separate pouch (not the gear bag): 10 herbs/ores from normal foes by stage band, 9 beast cores & souls from bosses, 5 tribulation relics. The first clear of each stage guarantees one band material; repeat kills drop one at 15%·√fortune (max 40%). Beasts favour herbs, bandits/cultivators/undead favour ores. Bosses always drop their core/soul; the Ghost General soul is 10% per kill (sure on first clear). Tribulation wins drop relics (1 + ⌊(tier−1)/3⌋, doubled on first clear). Offline time grants materials in proportion to the kills it simulates. Material rolls use their own seeded RNG, so gear drops are unchanged. |
| **Alchemy** (tab 丹) | The **furnace** refines one pill at a time on a short timer (5–60 s; costs are paid up front and **Put out the fire** refunds everything, so there is no failure and nothing is ever destroyed). Breakthrough pills cost qi + materials; the three auxiliary pills cost spirit stones (priced by your best stage) + materials, are held at most 1 each and are consumed at the next breakthrough: **Qi-Sealing Pill** 蘊 (keep 25% of qi, max half the new threshold), **Wind-Chasing Pill** 疾 (×3 qi for 10 minutes), **Profound Heaven Pill** 玄 (that realm gives ×5 qi instead of ×4, permanently). The Breakthrough panel shows the full checklist, a progress bar and **The Realm Road** (every realm's pill, gates and materials). The furnace keeps working offline. |
| **Offline progress** | On load (or after the tab was suspended >10 s) you get qi/sec × elapsed time plus stones from farming the best stage you can reliably beat (50% efficiency). Capped at 8 hours (12 h / 24 h via achievements). Offline qi, stones and kills count toward achievement stats. |
| **Achievements** (tab) | 113 achievements in nine categories: **Endless 無盡** (6 infinitely tiered achievements, shown first — see below) plus 107 regular ones in Cultivation, Combat, Realms, Treasures, **Alchemy**, Tribulation once unlocked, **Nine Heavens 九天** (9) and **Secret Realms 秘境** (11). 43 of them are Tribulation: 21 from the Immortal Ascension era and 9 automation perks (see *Tribulation automation*), each with a progress bar and a permanent reward: +% qi, +% spirit stones, Spatial Ring slots (12 → 16 → 20 → 24 → 32 → 40), longer offline cap, a perk, or (Ascension era) Dao Marks, extra Decree slots, respec discounts, a skill slot and main-game qi/stone bonuses. They track lifetime stats that breakthrough never resets. A vermilion badge on the tab counts unseen unlocks; each unlock stamps a seal toast and a Chronicle line. Old saves are credited retroactively (bosses / items found / techniques are backfilled from the save). |
| **Perks** | Buy ×10 and Buy Max buttons (qi techniques & stone arts), Auto-sell worse drops, Auto-equip strictly better drops, Auto-buy qi techniques (cheapest first, ≤5 per ½ s, pauses to save when a breakthrough is <1 min away), Auto-buy stone arts, Auto-breakthrough (off by default; waits until every checklist item is met), **Furnace Spirit / Auto-alchemy** (from the *Furnace Keeper* achievement — refine 5 pills: refines the next breakthrough pill as soon as materials, gates and qi allow, keeping enough qi for the breakthrough). Automation perks have ink toggle switches in the Achievements tab and next to the relevant UI (Spatial Ring header, upgrade headers, breakthrough box); they switch on when first unlocked. **Tribulation automation** (劫, nine more perks from the Tribulation ladder: ×10 / Max and auto-buy for every Tribulation-side sink) — see *Tribulation automation* below. |
| **Heavenly Tribulation** (tab 劫) | Unlocks when your lifetime best stage reaches **1000** (it stays unlocked through breakthroughs, and old saves past 1000 unlock on load). A lightning-seal toast, a Chronicle line and a 新 badge on the tab mark the moment. It is an auto-fought **boss rush** of 8 tribulation bosses: Nine Heavens Thunder Cloud (lightning surges that pierce defence), Myriad Sword Sovereign (Metal shield), Thornvine Ancestor (Wood shield, heavy regeneration unless burst-withered), Abyssal Flood Dragon (Water shield, tide slows), Vermilion Flame Phoenix (Fire shield, burn, rebirth unless a Thunder Palm just landed), Mountain-Bearing Titan (Earth shield, ×8 DEF while shielded), Mirror Heart Demon Lord (reflect phases, Will drain) and Heavenly Dao Arbiter (cycles every mechanic). After the 8th boss the ladder loops as Tier II, III and onward (HP ×3, ATK ×2, essence ×2.5 per tier; from Tier XVI — only reachable after Immortal Ascension — HP ×2.2, ATK ×1.6, essence ×3.2 per tier). Each fight lasts 60 s and enrages from 45 s (a DPS check). Losing still pays essence in proportion to the damage you dealt; Auto-challenge retries. Mechanic seals on the boss card explain each threat (hover them). |
| **Tribulation growth** | **Tribulation Essence (劫)** buys three trees that breakthrough never resets. **Body Tempering** gives lightning resistance, HP/DEF and attack. **Dao Comprehension** gives five element attunements: the attuned element deals more damage, and a shield is only broken quickly by the element that overcomes it (Fire→Metal, Metal→Wood, Earth→Water, Water→Fire, Wood→Earth). **Divine Soul** gives Will, Will regen and debuff resistance. Costs grow ×1.4 to ×1.5 per level. **Skills** fire automatically on cooldown and can be upgraded; you start with 2 slots: Thunder Palm (burst), Guard Stance (soaks surges and reflect), Purify (clears burn/tide, restores Will and HP) and Five-Element Cycle (unlocks after 7 clears). **Artifacts**: each boss drops a themed artifact on first clear into the new Artifact slot, which also appears in the Equipment panel. Each ladder clear, plus the equipped artifact, gives a modest bonus to main-game qi, stones or ATK (shown in Heaven's Mandate). Fights never progress offline; only the *Lightning Rod* achievement adds a small offline essence trickle. A killing blow always wins, even if its reflected damage would have been lethal in the same tick. Auto Thunder Palm (and *Hold back* for normal strikes) waits out a mirror phase unless Guard is up **and** the guarded reflection is survivable, or the strike finishes the boss. |
| **Immortal Ascension** (Tribulation → 昇 sub-tab) | Unlocks when **120 trials are cleared** (`trib.ladder ≥ 120` = Tier XV complete; ladder index 120 is the first Tier XVI boss). Before that the sub-tab shows a locked *Complete Tier XV* teaser with a ladder/120 bar. Unlocking fires a lightning-seal toast, a Chronicle line and a 新 badge (on the tab and sub-tab); saves already past 120 unlock on load/import. Nothing here resets on breakthrough. The new currency is **Dao Marks (道)**: first clears of Tier XVI+ pay 3 (+1 per two tiers), repeat Tier XV+ clears a trickle (0.15+), both × Decree heat, plus achievement grants. Four systems: **Meridian Map** — an SVG body diagram with the 12 classical meridians (Lung … Liver), each 5 acupoints with small stat bonuses (1/1/2/2/3 marks + essence 1e8 × 1.08^owned) ending in a **keystone** (5 marks, essence ×3) that changes a fight mechanic; four keystone pairs are mutually exclusive (⚔; selecting a keystone draws a dashed link to its rival). Respec returns all node Dao Marks minus a 6-mark fee (achievements cut it up to −90%); essence is not refunded. **Divine Physique** — pick 1 of 5 constitutions (Thunder Tribulation Body, Five-Element Chaos Body, Sword Bone, Undying Blood Body, Heart of Stillness); each has its own level track (level = ⌊√(xp/2)⌋, +1 xp per win while active, +10% per heat point) with perks at 5/10/25/50. The first pick is free; switching costs 5 marks unless 10 minutes passed since the last change. **Heaven's Decrees** — 10 opt-in modifiers (3 slots, +1 each from Tier XX, Heat 12 and 1T essence feats) for Tier XV+ trials: each adds heat; heat multiplies essence ×(1 + 0.15·heat) and Dao Marks ×(1 + 0.1·heat), drops **engravings** (20% + 6%/heat, max 90%; stronger with heat and tier) and records the best heat per boss. **Artifact Awakening** — artifacts at refinement level ≥ 13 awaken (1e9 × 1.6^k essence + 8 + 2k marks) for a unique second effect while equipped, 1 engraving socket (2 from level 16) and +3% tribulation ATK/HP resonance each. Engravings (10 stats, 4 grades) are socketed from a 24-slot pouch or dissolved for Dao Marks. A new skill, **Heaven-Severing Sword** (斬), unlocks with the layer; the Tier XV feat adds its slot. Keystones, physiques, decrees and awakenings write their own lines in the Trial Log. |
| **Nine Heavens** (Tribulation → 九天 sub-tab) | Unlocks when **10,000 stages are cleared** (sticky; a v6 save already past it unlocks on load with a toast). See *Nine Heavens* below. |
| **Docked tabs** | The header stays pinned while you scroll. Once the tab bar has scrolled under it, a compact copy of the tabs slides out of the header's lower edge, and slides back when the real bar comes into view again. The copy has the same active highlight, badges (新 / achievement count / 丹), hidden and locked states and arrow keys. While Tribulation is open, its sub-tabs (Arena / Ascension / Nine Heavens) join the row once their own bar is out of view. Picking a tab from the docked row also scrolls to the start of that view, just under the header. The row scrolls sideways within itself on narrow screens, so the page never scrolls horizontally. It uses an IntersectionObserver (no scroll handler) and a MutationObserver that copies the real tabs' state. The row is absolutely positioned, so showing it never shifts the layout. |
| **Dev mode** | Open `index.html?dev=1` to show hidden debug buttons in the footer: set best stage to 1000 (unlocks Tribulation), +1000 essence, **Trib ladder 120** (unlocks Immortal Ascension), **+100 Dao Marks**, **+10 of every material**, **Next raid boss** (overrides the daily Court Raid rotation) and **+10K Merit**. There is deliberately no button to jump to stage 10,001 (tests use `devNhState`). Without the URL parameter they stay hidden. |
| **Saving** | Autosave every 5 s, on tab hide and on unload. Manual Save, Export/Import (base64 string), Reset (with confirmation). Save version 8 adds `sr` (Secret Realms: keys, bank, mastery, best tiers, insight, pills, stats, the live run incl. its map RNG, and an unclaimed reward); v7 saves migrate with Secret Realms locked and unlock at once (3 keys) if past Nascent Soul, and junk `sr` data is sanitised (unknown realms/ids, bad numbers, broken runs — a run that cannot be restored returns its key). Save version 7 adds `nh` (Nine Heavens: unlock flag, Merit, Comprehension, best floor, Domain nodes / paths / Merit spent, raid day / attempts / resets / levels / best times, relics, relic RNG seed, stats); live fights are never saved. A v6 save migrates with Nine Heavens locked and unlocks at once if it is past 10,000 stages; junk `nh` data is sanitised (bad types, negatives, Infinity, unknown ids, duplicate relics, affix caps). On load, an enemy HP ≤ 0 with no respawn or recovery pending (e.g. the real save's −6.1e303 with a forced respawn of 0) is treated as a dead foe and respawns in 0.5 s. Save version 6 adds `endless` (rank reached per endless achievement); v5 and older saves are credited every milestone they already passed on load (announced by one summary toast), and stored ranks above what the stats earn are clamped down. Save version 5 adds `alch` (pouch, held pills, furnace, empowered count, boost timer, material RNG seed, stats); v4 and older saves keep their realm, start with an empty pouch and — if past Mortal — receive a one-time starter bundle of half the next pill's non-tribulation materials. Export/Import carries the pouch and furnace. Save version 4: older saves migrate with neutral Ascension defaults (locked, no marks spent); corrupt Ascension data is sanitised on load (broken node chains, both keystones of a pair, unknown engravings, too many decrees). |
| **Huge numbers** | Doubles overflow past ~1.8e308, so the game keeps every number finite: late-game player stats that multiply out past 1e300 are soft-capped in log space (asymptote ~1e306), `damage()` avoids the atk² overflow, qi/stones clamp at 1e300, overflowing upgrade costs just read ∞ (unaffordable), and a save whose combat HP overflowed to `null` (older versions stalled at stage ~4031) is repaired on load with a fresh duel, keeping all progress. Large values display as e.g. `8.84e239`. |

Balance target: first breakthrough ≈ 10–15 minutes of active play. The smoke test's pacing sim
(3 clicks/s, auto-buying, farming a boss when a core/soul is missing) reaches Qi Condensation at
≈9.5–10.5 min, Foundation Establishment at ≈16–17 min and Core Formation at ≈20.5–21.5 min (v5 before
the endless achievements: ≈10–11 / 17–18.5 / 22–23 min; old game: 8.3 / 15.3 / 19.8 min). The endless
stage achievement's first ranks (stages 1 and 10: +6% qi & stones) account for the ~0.5–1 min. A player
who never goes back to farm waits for the second Bandit Chief (stage 90): ≈11 / 60 / 64 min. Later realms need pushing noticeably further (stage gates
20/40/120/400/1000) and farming bosses; realms 6+ need tribulation trials.

## Breakthrough requirements

| → Realm | Qi threshold | Pill (refine cost, time) | Materials | Gate |
| --- | --- | --- | --- | --- |
| 1 Qi Condensation | 40K | Qi Condensation Pill 凝 (25K qi, 5 s) | 4 Spirit Grass, 3 Cold Iron | — |
| 2 Foundation Establishment | 2.5M | Foundation Establishment Pill 基 (500K qi, 8 s) | 8 Spirit Grass, 8 Cold Iron, 2 Bandit Chief's Soul | stage 20 |
| 3 Core Formation | 160M | Golden Core Pill 金 (32M qi, 12 s) | 6 Blood Ginseng, 6 Jade Marrow, 2 Python King Core, 2 Ghost General's Soul | stage 40 |
| 4 Nascent Soul | 5B | Nascent Soul Pill 嬰 (1B qi, 15 s) | 15 Blood Ginseng, 15 Jade Marrow, 2 Blood Elder's Soul, 2 Jiangshi Corpse Core, 1 Nine-Tailed Fox Core | stage 120 |
| 5 Spirit Severing | 150B | Spirit Severing Pill 神 (30B qi, 20 s) | 20 Nine-Leaf Lingzhi, 20 Starfall Iron, 2 Heart Demon Soul, 2 Thunder Beast Core, 1 Fallen Immortal's Soul | stage 400 |
| 6 Immortal Ascension | 5T | Heavenly Ascension Pill 昇 (1T qi, 25 s) | 25 Red Flame Lotus, 25 Dragon-Vein Crystal, 3 Fallen Immortal's Soul, 5 Ghost General's Soul, 2 Heavenly Thunder Essence | stage 1000, 1 trial |
| 7 Dao Seeking (new) | 200T | Dao Seeking Pill 問 (40T qi, 30 s) | 40 Immortal Moon Dew, 40 Void Stone, 5 Fallen Immortal's Soul, 10 Heavenly Thunder Essence, 15 Five-Element Essence | stage 1500, 16 trials (Tier II) |
| 8 True Immortal (new) | 8e15 | True Immortal Pill 真 (1.6e15 qi, 40 s) | 80 Moon Dew, 80 Void Stone, 6 Heart Demon Soul, 10 Heart Demon Crystal, 5 Dao Fragment | stage 3000, 64 trials (Tier VIII) |
| 9 Dao Ancestor | 3e17 | Dao Ancestor Pill 祖 (6e16 qi, 60 s) | 150 Moon Dew, 150 Void Stone, 30 Thunder Essence, 20 Heart Demon Crystal, 20 Dao Fragment, 5 Primordial Chaos Stone | stage 4000, 120 trials (Tier XV) |
| 10 Heavenly Sovereign (v7) | 1.2e19 | Heavenly Sovereign Pill 帝 (2.4e18 qi, 80 s) | 200 Moon Dew, 200 Void Stone, 10 Chaos Stone, 10 Nine-Heavens Dao Crystal, 3 Celestial Court Seal | stage 10001, 120 trials, **Heaven III conquered** |
| 11 Dao Origin (v7) | 5e20 | Dao Origin Pill 源 (1e20 qi, 120 s) | 20 Chaos Stone, 40 Dao Fragment, 40 Dao Crystal, 12 Court Seal | stage 12000, 160 trials, **Heaven IX conquered** |

## Materials

| Glyph | Material | Source |
| --- | --- | --- |
| 草 / 鐵 | Spirit Grass / Cold Iron | normal foes, stages 1–29 (Foothill Wilds) |
| 參 / 髓 | Blood Ginseng / Jade Marrow | stages 30–149 (Misty Peaks) |
| 芝 / 星 | Nine-Leaf Lingzhi / Starfall Iron | stages 150–499 (Sunless Marsh) |
| 蓮 / 晶 | Red Flame Lotus / Dragon-Vein Crystal | stages 500–999 (Burning Wastes) |
| 露 / 虛 | Immortal Moon Dew / Void Stone | stages 1000+ (Heaven's Edge) |
| 匪 蟒 血 屍 狐 魔 霆 仙 | Bandit Chief's Soul, Python King Core, Blood Elder's Soul, Jiangshi Corpse Core, Nine-Tailed Fox Core, Heart Demon Soul, Thunder Beast Core, Fallen Immortal's Soul | the boss at stage 10/20/30/…/80 (repeating every 80 stages) — always |
| 鬼 | Ghost General's Soul | Ghost General (stages 9, 18, 27 …) — 10%, sure on first clear |
| 雷 | Heavenly Thunder Essence | tribulation: Nine Heavens Thunder Cloud |
| 行 | Five-Element Essence | tribulation: the five elemental bosses |
| 心 | Heart Demon Crystal | tribulation: Mirror Heart Demon Lord |
| 道 | Dao Fragment | tribulation: Heavenly Dao Arbiter |
| 沌 | Primordial Chaos Stone | any Tier XV+ trial (incl. post-Ascension tiers) |
| 穹 | Nine-Heavens Dao Crystal | Nine Heavens: Heaven Lords (3 on first defeat, 1 on repeats) |
| 璽 | Celestial Court Seal | Nine Heavens: Court Raid wins (2 + 1 per 3 raid levels) |

Every material has a flavour line (hover a pouch tile).

### Alchemy achievements (category 丹)

| Achievement | Goal | Reward |
| --- | --- | --- |
| First Fire of the Furnace | refine 1 pill | +5% qi |
| Herb Gatherer | 100 materials | +5% stones |
| Furnace Keeper | refine 5 pills | **Furnace Spirit** perk (Auto-alchemy) |
| Master of Auxiliary Pills | refine all 3 auxiliary pills | +10% qi & stones |
| Bottomless Pouch | 1,000 materials | +10% qi |
| Keeper of Souls | all 9 boss cores & souls | +10% qi & stones |
| Thunder in a Gourd | first tribulation material | +10% essence |
| Ten Thousand Herbs | 10,000 materials | +15% stones |
| Relics of Every Heaven | all 5 tribulation materials | +25% essence, +15% qi |

### Endless achievements (category 無盡, save v6; two more in v7)

Five achievements that never finish. Each ranks up along its own unbounded milestone ladder, and every rank adds its
reward once more (additive, through the same bonus pipeline as every other achievement). The Tribulation ladders are
denser than the stage ladder, because trials and tiers come far more slowly than stages.

| Achievement | Tracks | Milestones | Reward per rank |
| --- | --- | --- | --- |
| 路 Ten Thousand Li Road | stages cleared = best stage − 1 (`combat.maxStage` is the next uncleared stage) | 1, 10, 50, 100, 500, 1K, 5K, 10K, … (1, then 1·10ⁿ / 5·10ⁿ) | +3% qi & spirit stones |
| 霆 Endless Thunder | Tribulation Trials won, repeats included (`trib.stats.clears`) | 1, 5, 10, 25, 50, 100, 250, 500, 1K, 2.5K, … (1, 5, then 1 / 2.5 / 5 ·10ⁿ) | +3% Tribulation Essence |
| 昇 Ninefold Ascent (v7) | Heavens conquered in the Nine Heavens (⌊best floor / 10⌋) | tier ladder (1, 2, 3, 5, 8, 10, then every 5) | +4% Heavenly Merit, +1% Heavens might |
| 庭 Court of Ten Thousand Raids (v7) | Court Raids won | 1, 5, 10, 25, 50, 100, 250 … | +3% Merit, +3% raid damage |
| 天 Heavens Beyond Heavens | Tribulation Tiers complete = ⌊`trib.ladder` / 8⌋ (ladder 120 = Tier XV complete = 15) | 1, 2, 3, 5, 8, 10, 15, 20, 25, … (every 5 after 10) | +5% essence, +2% tribulation ATK & HP |

Ranks are computed in closed form (`log10` for the decimal ladders, a division for the tier ladder; at most a couple of
float-correction steps, never a loop over milestones). Inputs are clamped at 1e300, so the ranks top out at 600 / 900 /
≈2·10²⁹⁹ and every threshold and bonus stays finite (ranks above 3,999 display as ×N instead of Roman numerals).
Stored ranks are re-derived from the stats on every load, so a save from before the ladder change moves up at once. Each card shows the rank (Roman numerals), the
current count, a bar to the next milestone, the next threshold, the per-rank reward and the running total. A rank-up
stamps one toast per achievement (however many ranks it jumped) or, when several rank up together — e.g. loading an
old save — a single *Endless milestones* summary toast. Ranks update on every tick, offline return and import.
The real stage-4031 save loads at **Rank VI / XII / VI** (4,030 stages, 11,609 trials won, 12 tiers):
+18% qi & stones, +66% essence (+36% trials, +30% tiers) and +12% tribulation ATK & HP.
The real stage-10258 save (`test-fixtures/user-save-10258.txt`) loads at **Rank VIII / XII / X** (10,257 stages → next 50K;
12,281 trials → next 25K; 32 tiers → next 35), announced as one *Endless milestones* toast (trials 8→12, tiers 2→10),
with 66 regular achievements kept: 69 / 92 unlocked.

## Nine Heavens 九天 (save v7)

Endgame layer for players past stage 10,000, in the Tribulation tab's third sub-tab (locked teaser with a
stages/10,000 bar before). All numbers are relative, in log space, so nothing overflows whatever the save holds.

**Dao Power (道力)**, shown in the header: `max(0, cleared − 4000)/400 + (log10 ATK − 300)/2 + (log10 HP − 300)/2 + relic DP`
(ATK/HP logs are the uncapped products of the main-game factors, so the 1e306 soft ceiling doesn't flatten them).
The real save has **DP 49.7** = 15.6 (stages) + 17.0 (ATK, log 334.07) + 17.1 (HP, log 334.12). Pushing stages adds about 6 DP per hour.

**Ascent**: 9 Heavens × (9 floors + a Heaven Lord); after IX the Heavens cycle with rising numbers.

| # | Heaven | Mechanic | Lord |
| --- | --- | --- | --- |
| I 青 | Azure Cloud | cloud shield (half damage until broken) | Azure Dragon Lord |
| II 赤 | Crimson Flame | burn stacks | Vermilion Bird Sovereign |
| III 雷 | Thunder Court | surges | Nine-Bolt Thunder Lord |
| IV 鏡 | Mirror Lake | reflect | Moon-Mirror Empress |
| V 春 | Verdant Spring | regeneration | Evergreen Sage-King |
| VI 心 | Heart Demon | clouding (misses) | Thousand-Face Demon Lord |
| VII 虛 | Void Abyss | spikes | Void-Swallowing Emperor |
| VIII 業 | Karma Wheel | karma stacks | Wheel-Turning Judge |
| IX 元 | Primordial Chaos | all of them | Primordial Heavenly Emperor |

- Fights are 60 s (a Lord enrages at 40 s). You have 1000 HP and strike for 70 each second; a foe has 1000 HP (a Lord 2500) and strikes for 80 every 1.5 s. Both sides are scaled by 10^(relative power). Relative power = your power log − the floor's log. Your power log is 0.006·DP + log10(1 + Comprehension/40) + Domain / relic / achievement might. A floor's log is 0.04·floor, +0.2 for a Lord. The relative power is clamped to ±3.
- **Heavenly Pressure** of Heaven h is 1 − 0.9^h. Resistance is (C + DP) / (C + DP + 40h), and the Void Domain ignores part of what's left. The remaining pressure weakens ATK and HP.
- **Comprehension (悟)**: +3 per first floor clear, +15 per Lord. **Heavenly Merit (功)**: 25 × 1.3^(h−1) per clear, ×5 for a Lord, ×3 for a first clear. Lords drop Dao Crystals.
- **Auto-climb** steps up after a win. After three losses at the frontier it drops back one floor to farm, then tries the frontier again.
- **Offline**: the best floor it reliably wins is repeated at 50% efficiency, within the normal offline cap (only after unlock and a first clear).
- Ink portraits reuse the tribulation and enemy art with a per-Heaven colour tint.

**Dao Domains** (域): 5 paths (劍 Sword: crits and execute; 霆 Thunder: chain lightning as true damage; 空 Void: ignore pressure and pierce shields; 生 Life: regen and undying; 業 Karma: return damage and reverse mechanics).
- Each path has 9 nodes costing 100 × 1.9^i Merit, bought in order, plus a capstone at 4 × the 9th node's cost (≈104K Merit for a full path). The capstones are Heaven-Severing Verdict, Nine Heavens Chain, Emptiness Beyond Heaven, Undying Spring and Karmic Reversal.
- Only the **active path** works. Respec refunds the Merit spent minus 15%. After Heaven IX a **second path** runs at 50%.
- Domains also work in the Heavenly Tribulation: Sword crits and executes bosses below 12% HP, Thunder chains ignore shields, Void pierces shields, Life regenerates and refuses death once, and Karma returns blows and halves reflection.

**Court Raids** (庭): open once Heaven I is conquered.
- One boss per local day, rotating: 將 Erlang Shen (shield / reflect / shield+surge), 母 Queen Mother of the West (heal / demon / heal+demon), 雷 Leigong (surge / surge+reflect / surge+shield+fast) and 紫 Ziwei (shield+heal / reflect+demon / surge+demon+heal).
- Each boss has 3 phases, 30,000 HP, a 180 s limit and enrages at 150 s.
- Skills: **Heavenly Guard** (cd 9 s, 3 s guard), **Court-Breaking Strike** (cd 15 s, ×5 hit that shatters shields and interrupts healing) and **Pure Heart Mantra** (cd 13 s, clears the demon DoT). Each can be cast by hand or set to auto.
- 3 attempts per day, plus up to 3 resets for 300 / 600 / 1,200 Merit. A live climb pauses without penalty during a raid.
- Every win raises that boss's level (+0.25 log per level) and pays 400 × 1.35^(lv−1) Merit, Court Seals and a **Celestial Relic**. A loss pays a share of Merit for the damage dealt. Best time is kept per boss.
- **Celestial Relics** go in a new gear slot (1 worn; the pouch holds 12, and a full pouch salvages the weakest). Each has 2–4 affixes (might, pressure resistance, Merit, Comprehension, crit, Dao Power, raid damage, Tribulation ATK & HP) that scale with your DP at drop time. Grades are Jade / Golden / Star / Primordial (×1 / 1.25 / 1.6 / 2), and higher raid levels roll better grades. Salvaging gives Merit.

**Pacing on the real save** (`node tools/nh-pacing.js 24 <path|none> <autoPush 0/1>`; raids only when the forecast wins):

| Milestone | Sword path, auto-push on | No Domain, auto-push on | Sword path, auto-push off |
| --- | --- | --- | --- |
| Heaven I | 51 s | 56 s | 51 s |
| Heaven II | 1 m 30 s | 1 m 49 s | 1 m 31 s |
| Heaven III | 2 m 26 s | **3 h 40 m** (wall → Domains) | 2 m 27 s |
| first raid win | 11 m 45 s | 4 h 37 m | 51 m |
| Heaven IV | **1 h 22 m** (wall) | 6 h 59 m | 5 h 36 m |
| Heaven V | 8 h 45 m | 18 h 12 m | not reached in 24 h |
| first capstone | 9 h 44 m | — | 11 h 23 m |
| after 24 h | Heaven VII (floor 79), DP 199 | Heaven V (floor 59) | Heaven IV (floor 49), DP 50 |

In short: the first Heavens fall within minutes. The Heaven III Lord stops a player without a Domain and falls within
seconds once a few Sword nodes are bought. Heaven IV is the real wall, climbed through DP from pushing stages, Domain
nodes, raids and relics.

Realm achievements were extended: Seeker of the Dao (+25% qi, +15% essence), True Immortal (+30% qi & stones, +20% essence), Ancestor of Ten Thousand Daos (+50% qi, stones & essence). Saves migrated from v4 get `pillsRefined = max(breakthroughs, realm)`, so veterans unlock First Fire / Furnace Keeper (and the Auto-alchemy perk) on load.

## One power, every mode (save v9)

Every mode now reads one **power profile**: your raw main power (gear, realm, arts, pills and so on) plus **foundation** from every mode. Foundation comes from tribulation trees, ladder tempering, Ascension, physique, Secret Realm mastery, Domains and relics, Qi Condensation and the Celestial Forge. Each foundation source counts at full strength in every mode except its own, where it already counts. Growth in any mode therefore shows up everywhere, and nothing auto-scales to erase it.

- **Path of Cultivation.** The panel at the top of Cultivate shows your next goal, what blocks it, up to 4 best moves (each with a *Go* button to that mode) and a power breakdown table (raw, and each foundation source, per mode). The header chip (right of Realm) shows the goal and its progress. Click it to jump to the panel. The panel can be collapsed and remembers that choice.
- **Main stages: Heavenly Depth.** Past stage 4,000, foes grow faster than gear, so the main road walls again. On the real 10258 save it clears 10,258 at once, reaches 12,000 (the last breakthrough) in about 47 min and walls around 14,300. Combat runs in a shifted log frame, so there is no 1e308 overflow. A duel lasting over 180 s counts as a loss. Item comparison is log-based, so item level beats rarity past the soft cap.
- **Martial Trials jump buttons.** Under the stage selector:
  - **極 Best** jumps to your frontier (the "best" stage shown next to the stage number) and leaves Push stages as it is. With Push on you keep pushing from there; with Push off you hold that stage.
  - **效 Most efficient** jumps to the stage with the most spirit stones per second you can farm forever at your current power, and turns Push off so you stay there.
  - **How it picks:** it replays the real duel rules for every stage up to your best: your blows vs the foe's HP and DEF, the foe's blows that land before yours kills it, the 0.6 s respawn and the 30% heal between foes. It keeps only stages where one fight costs no more than that heal and never hits the 180 s stalemate, so you never lose there. Among those it takes the highest stones/s.
  - **What it shows:** the subtitle gives the stage and rate; the tooltip gives blows per kill, HP lost per fight and item drops per minute.
  - **Cost:** the scan takes a few ms, is cached, and reruns when your power, best stage or stone bonus changes (at most once a second, plus a 5 s refresh). Frontiers past 6,000 stages use a coarse pass and then a full pass around the leader.
 Each realm and tier has a ceiling, shown as a cultivation realm. How much of your raw power above that ceiling gets through depends on how many major realms you stand above it: gap 0 → 0%, 1 → 2%, 2 → 12%, 3 → 35%, 4 → 65%, 5+ → 100%. Foundation always passes in full, and harder tiers raise the ceiling. Each card shows the ceiling realm, the gap, the share that gets through, raw → suppressed power, foundation and the resulting verdict. Tiers are renumbered to 10 stages each (old bests are remapped up, never lowered). The default is the *recommended* tier, the highest at a Comfortable verdict, which you clear reliably while +2 tiers is already a push, and every lower tier stays open. Mastery ranks now give +0.2% ATK & HP everywhere per rank.
- **Tribulation.** Main power enters as frontier × overpower: your best stage, plus how far your raw power exceeds par for that stage. Foundation from every other mode adds on top. The ladder stays a challenge at your frontier, and main growth, forge levels and condensed qi push it on (10258 save: first loss about trial 316 → 412 after +2,000 stages, a full forge and 1e30 qi condensed).
- **Nine Heavens.** Dao Power reads raw main power (with depth), and 3% of foreign foundation adds to Heaven ATK/HP. Comprehension gains +2 per Insight owned, and first clears grant Insight Scrolls (1 per floor, 5 per Heaven lord). Raid resets are unchanged (the rule sits in `RAID_RESET_POLICY` so it can be changed later).
- **Qi Condensation** (from Immortal Ascension, realm 6): press surplus qi into your Dao Core for permanent ATK & HP everywhere. Leftover qi condenses on its own when you break through.
- **Celestial Forge** (past stage 4,001): one level per 25 stages cleared, each costing stones, +1.16% ATK/DEF/HP per level everywhere. Auto-buy uses it when it is cheaper than the arts.
- **Ascension** acupoints and awakenings cost Dao Marks only. Essence already spent is refunded on load (+449B on the 10258 save).
- **New realm alchemy:** Mist-to-Dew Transmutation (Moon Dew + Void Stone), a Chaos Stone recipe, a Dao Fragment recipe and a physique body pill.
- **Migration.** v8 saves load with nothing lost. SR tiers are remapped up, a run in progress is banked at full share with its key returned, the essence is refunded, and a toast and Chronicle line explain it. Design notes are in `OVERHAUL-PLAN.md` (section 00).

**Pacing** (`node tools/overhaul-pacing.js fresh|main|trib|sr|nh`):

| Check | Result |
| --- | --- |
| Fresh save | same as v8 early on. Nascent Soul at ~1 h 30 m (stage ~1,680); first Secret Realm recommended at Misty T~150 |
| 10258 main | 10,258 at once → 12,000 in ~47 min → walls ~14,300 |
| 10258 Secret Realms | Misty T1 gap 4, rel ~410 (trivial). Void T1 gap 0, rel ~14. Recommended Misty 475 / Void 166 (100% wins), +2 tiers 0–67% |
| 10258 Tribulation | first loss ~trial 316 (v8: 308); with growth ~412 |
| 10258 Nine Heavens | DP 52.9 (v8 49.7). 5 min of play: floor 39 (v8 29) without a Domain |

## Secret Realms 秘境 (save v8, retuned in v9)

Open it from the **Cultivate** tab using the *秘 Secret Realms* sub-tab. The sub-tabs are mirrored in the docked header while you scroll. Secret Realms unlock when you reach **Nascent Soul** (realm 4). The unlock comes with a toast, a Chronicle line and 新 badges, and gives you 3 keys. Before that, the sub-tab shows a locked teaser with a realm progress bar.

**Keys 鑰.** Each run costs 1 key. You get 1 key per 40 min, up to 5, and keys keep regenerating offline. Keys earned beyond the cap go into a bank of up to 20. Achievements raise the cap and the regen rate.

**The five realms.** Each realm unlocks at its own cultivation realm and has its own hazard, signature skill and three-phase Realm Lord:

| Realm | Opens at | Hazard | Signature skill | Realm Lord |
| --- | --- | --- | --- | --- |
| 霧 Misty Herb Valley | Nascent Soul | Venom stacks (0.2% HP/s each) that carry over between rooms | Purging Breath (clear venom, heal 2%/stack) | Lingzhi Matriarch: regenerates at 4+ venom, then spore bursts |
| 劍 Sunken Sword Tomb | Spirit Severing | 3 s sword stance every 9 s; your blows reflect 2.5% HP | Returning Sword (reflect ×1.5 back) | Sword Wraith: sword volleys, then longer stances |
| 血 Blood Lotus Cavern | Immortal Ascension | Blood debt (+6% dmg taken per stack, persists); Blood Bloom heals | Blood Pact (+120% dmg, reverses drains) | Blood Lotus Ancestor: HP drain, then double debt |
| 星 Starfall Ruins | Dao Seeking | 3 s alignment window every 10 s (×2 both ways); −25% dmg outside it | Starfall Strike (×3 in window) | Fallen Star Sovereign: star shield, then meteors |
| 虛 Void Palace | True Immortal | Foes phase out 4 s of every 11 (untouchable, +30% dmg) | Void Sight (hit phased foes, +50%) | Void Palace Empress: longer phases, then collapse drain |

**The delve.**
- **Map.** A run is a seeded, branching map of 12 rows followed by the Realm Lord. Room types are Battle 38%, Encounter 22%, Elite 12%, Trap 12%, Treasure 8% and Shrine 8%. You pick the next node from the connected choices. The map RNG is stored in the save, so a run restores exactly after a reload.
- **HP carries over.** HP is not refilled between rooms. You can heal only at shrines (Rest heals, Cleanse lowers miasma, Commune gives mastery), with talismans, and through a few encounters.
- **Miasma** rises with every room:
  - 25+: foes deal +15% damage.
  - 50+: healing is halved.
  - 75+: foes deal +35% damage and you lose 5% HP at the start of each fight.
  - 100: your damage drops by 25%.
- **Fights run in real time.** They use your real combat power relative to the tier, computed in log space, so they are overflow-safe at 1e306. You have three skills (Iron Guard, Heaven-Splitting Strike and the realm's signature skill), and each can be cast by hand or set to auto. Foes enrage at 90 s (the Lord at 180 s).
- **In-run pickups.** You can hold up to 3 talismans (Rejuvenation, Purifying, Five-Thunder, Warding). There are 11 boons, such as Jade Heart, Blood Oath, Lucky Coin and Echo Bell. There are 10 encounters (5 shared, 1 per realm), each with a real trade-off.
- **Leaving early.** You can retreat at any time and keep 60% of your spoils plus your treasures. A defeat keeps 30% of the spoils and half the materials, and the treasures are lost.

**Tiers and mastery.**
- **Tiers (v9).** One tier equals 10 stages' worth of foe growth, and harder tiers raise the realm's ceiling (see *suppression by realm gap* above). The default is the recommended tier (Comfortable). Each card shows a verdict (Trivial to Hopeless) and the loot bonus for pushing. The real 10258 save is recommended at Misty 475, Sword 428, Blood 348, Star 257 and Void 166.
- **Mastery.** Each realm has mastery ranks up to 25. In v9 every rank gives +0.2% ATK & HP in every mode (all realms' ranks summed).

**Rewards.**
- **Qi pills 聚.** Each pill gives instant qi (600 s of qi income, at least 2% of the next breakthrough; past 40 pills in one claim the instant qi is √-tapered) and a permanent qi rate multiplier: 1 + 3·(1 − e^(−n/300)), which saturates at ×4, × the potency term below.
- **Enhancement pills 洗.** Permanent ATK/DEF/HP multiplier: 1 + 2·(1 − e^(−n/200)), which saturates at ×3, × the potency term below.
- **Potency (v9.1).** Pills carry the potency of the tier they came from, 1 + tier/250 (Tier 100 ×1.4, 251 ×2.0, 561 ×3.24, 1000 ×5). Each pill adds (potency − 1) points to `sr.qiPot` / `sr.enhPot`, and each point is worth +0.05% on top of the saturating term, so high-tier pills keep counting after the count term has capped.
- **Insight Scrolls 悟.** Spend these in the *Scroll Pavilion* on "insight levels" (max 10 per upgrade, level L+1 costs L+1 scrolls) for all 13 qi techniques and Body & Sword Arts:
  - Linear upgrades gain +10% of their per-level value per insight level.
  - Dao Heart gains +1% of its rate and Killing Intent +0.25% (compounding, so they are kept small).
  - Upgrade cards show "悟 N".
- **Grades above Immortal.** Three new rarities: **Primordial ×7.5, Chaos ×11, Dao ×16** (Immortal is ×5). They drop only from realm elites and Lords, never in the main game.
  - Each Lord drops a piece of the realm's **set** (1 per clear, 2 on a first clear).
  - The 5 sets are Verdant Mist Regalia, Tomb-Warden's Arms, Blood Lotus Vestments, Fallen Star Panoply and Void Empress Raiment. Each has a 2-piece and a 3-piece stat bonus plus a realm effect.
  - The items go through the normal inventory, auto-equip, auto-sell and Spatial Ring flow, and the set name is shown in tooltips.
- **Realm materials.** Mistcap Lingzhi, Tomb Sword Shard, Blood Lotus Seed, Fallen Star Iron and Void Pearl appear in the Materials pouch. They feed 5 repeatable **Alchemy** recipes: Qi-Gathering, Marrow-Washing, Enlightenment Incense, Star-Gathering and Void-Marrow.

### Rewards and realm treasures scale with the tier (v9.1)

Before this, Tier 251 and Tier 561 paid almost the same per run (~25 qi pills), so a 30 s clear of an easy tier beat a 2–3 min frontier clear ~4–9× per minute. Now:

- **Spoils multiplier** = realm base × **tier depth** (1 + (tier − 1)/100, so Tier 561 pays 1.9× Tier 251) × **challenge** ÷ 2.5 × achievement bonuses. Challenge depends on how hard the tier is for you when you enter (rel, judged once at entry): ×1 when it is trivial (rel ≥ 10), rising geometrically to **×25 at the recommended tier** (rel ≤ 4.5). The tier you may enter is capped at max(best + 1, recommended), so a low rel always means a real fight. Qi pills, enhancement pills, scrolls, realm materials and mastery (8 × tier depth × challenge on a clear) all use it; the first-clear scroll bonus is 3·√(tier depth).
- **Result** (`node tools/sr-rewards-sim.js 24993|10258 [runs] [old game.js]`, smart play, 1.5 s per room decision). On the 24993-type save, the recommended Misty tier 561 (141 s) pays 407 qi pills, 198 enhancement pills (potency ×3.24), 296 scrolls and 1,320 mastery per run. That is 173 qi pills/min, against 37–40/min for the 30 s trivial tiers (~4.5×) and 55/min for the rel-8 tier just below (3.1×). Tier 251 now pays 9 qi pills per run (19/min). On the real 10258 save, recommended tier 475 pays 172 qi pills/min against 18–28/min at the trivial tiers. Going one tier above the recommendation (Fair, with some defeats) pays less per minute, so the recommended tier is the best choice.
- **Realm treasures.** A treasure records its source **tier** and **realm** (`item.tier`, `item.realm`; shown as "Tier N"):
  - **Realm Temper:** its stats count ×10^(0.005 · tier) (T100 ×3.2, T251 ×18, T561 ×646, T1000 ×10⁵), read in log space like Heavenly Depth. At best stage 24,993, a Tier 561 Chaos piece out-scores an Immortal stage drop from the same stage by 3.7 orders of magnitude. A stage drop only beats it on stats around +3,700 stages deeper (T251: +2,150, T1000: +5,900), and that is before its effect and set bonus are counted.
  - **Grades:** Lord / elite grade odds shift by 3·t/(t + 300). Lord odds for Immortal / Primordial / Chaos / Dao are 39 / 43 / 16 / 2.3% at T100 and 26 / 49 / 21 / 3.3% at T561. The old cap was 35 / 45 / 17 / 2.6% from about Misty T500.
  - **Set bonuses** scale with the mean tier of the equipped pieces: × (1 + tier/250).
  - **Effects (very powerful, uncapped):** each piece has its realm's effect with strength v = 0.2 · (tier/100)^0.9: 0.2 at T100, 0.46 at T251, 0.94 at T561 and 1.59 at T1000, and it keeps growing past that. The pieces of one realm add up. Three pieces of that realm's set **resonate ×2.5**. A realm's total V is worth exactly **×(1 + V)** in a duel: Misty and Blood on HP, Sword and Starfall on ATK, Void √(1 + V) on each. A full set is therefore worth ×2.5 at T100, ×4.4 at T251, ×8.1 at T561, ×12.9 at T1000 and ×33 at T3000. No mechanic wastes value at a limit:
    - evasion stops at 90% and the rest becomes damage reduction;
    - armour pierce past 100% of enemy DEF becomes bonus damage;
    - crit chance past 100% becomes crit damage;
    - lifesteal (v9.2: V × max HP per whole foe's health struck away) overflows into a shield of up to 100% max HP;
    - the Void bypass (1 − 1/(1 + V/6)) is 54% for a full T561 set and approaches, but never reaches, 100%.

| Realm | Per piece T100 / T251 / T561 / T1000 | Full 3-piece set T100 / T251 / T561 / T1000 | Set combat worth (ATK×HP) |
| --- | --- | --- | --- |
| 霧 Misty — Mist-Veil Evasion (HP) | 16.7 / 31.4 / 48.6 / 61.4% evasion | 60 / 77.4 / 87.6% evasion; T1000 90% + 22.6% damage reduction | ×2.5 / 4.4 / 8.1 / 12.9 |
| 劍 Sword — Sword-Intent Pierce (ATK) | ignore 20 / 46 / 94% DEF; T1000 100% + 59% damage | 100% DEF ignored + 50 / 243 / 608 / 1,091% bonus damage | ×2.5 / 4.4 / 8.1 / 12.9 |
| 血 Blood — Crimson Lifesteal (HP) | a foe's whole health struck away heals 20 / 46 / 94 / 159% max HP (shield 5 / 11 / 24 / 40% max HP) | heals 150 / 343 / 708 / 1,192% (shield 37.5 / 86 / 100 / 100%) | ×2.5 / 4.4 / 8.1 / 12.9 |
| 星 Starfall — Critical (ATK) | 17.9 / 27.1 / 38.9 / 50.4% crit, ×2.12 / 2.69 / 3.43 / 4.15 | 49% ×4.06 / 74% ×5.63 / 100% ×8.08 / 100% ×12.9 | ×2.5 / 4.4 / 8.1 / 12.9 |
| 虛 Void — Hollow-Moon Transcendence (ATK & HP) | bypass 3.2 / 7.1 / 13.6 / 20.9% (×1.10 / 1.21 / 1.39 / 1.61 each) | bypass 20 / 36 / 54 / 66.5% (×1.58 / 2.11 / 2.84 / 3.59 each) | ×2.5 / 4.4 / 8.1 / 12.9 |

  Effects from different realms multiply, so a mixed layout still counts, but a full set adds resonance and its set bonus (× (1 + tier/250)). The table comes from `node tools/sr-rewards-sim.js`.
- **Where the effects count (v9.2 — every mode, at full strength).** v9.1 put the effects into the power profile as one foundation part. That reached main stages, the Tribulation and the Secret Realms, but the Nine Heavens read all foundation at 3%, so a full T561 set gave them only about +0.03 log (×1.07) and no floor changed. In the Secret Realms the effects only moved rel, which scales damage as 10^(0.1 · rel), so ×8 of worth became ×1.23 damage. Now each mode uses exactly one approach (no double counting):

| Mode | How the effects apply | Void |
| --- | --- | --- |
| Martial Trials (stages, bosses, Best / Most efficient, offline kills) | as duel worth: ATK ×(1+V_sword)(1+V_star), HP ×(1+V_misty)(1+V_blood) in the power profile. This is the exact average of the mechanics; kept because combat and its estimators replay a deterministic duel | √(1+V) ATK & HP (no ceiling here) |
| Heavenly Tribulation (ladder, trials) | mechanics inside the fight; the trial stats leave the mech half out | √(1+V) + bypass releases that share of the raw power the tribulation compresses, read at 2% (four times the normal 0.5%) |
| Nine Heavens Ascent, Court Raids, NH offline | mechanics inside the fight (also: pierce cuts through shields); no longer read at 3% | √(1+V) in full + bypass lowers Heavenly Pressure (×(1 − bypass)) |
| Secret Realms | mechanics inside the fight; the realm judges you (rel, recommended tier, challenge, verdict) with their in-fight worth: +5 rel per log10 of ATK·HP they add | √(1+V) + bypass on the realm ceiling |
| Dao Domains | not a fight (a passive tree read by the Heavens and the Tribulation) | — |
| Header / Path of Cultivation power | the total includes all effect worth; a "Realm gear effects" line shows it | — |

  The mechanics use deterministic accumulators, so their averages are exact: damage ×(1 + V_sword); a crit every 1/crit blows for ×cd (average ×(1 + V_star)); every 1/evade foe blows evaded and the rest −dr (average taken ÷(1 + V_misty)); undodgeable burns, bolts and hazards are cut by the evade share instead; striking away a foe's whole health heals V_blood × max HP, with overflow going into the shield. Smoke tests measure every mode with and without a full T561 set (V = 7.08, worth ×8.08):
  - **Tribulation:** Sword dealt ×13.3 = stats ×1.65 · 8.08; Mist-Veil taken ×0.16; first lost trial 310 → 345 (Sword), 350 (Void).
  - **Nine Heavens:** wins on floors 40–90 go from 20 to 29–34; floor 61 is lost without Misty and won with it.
  - **Raids:** a stuck raid goes from 2% to 18–34%.
  - **Offline floor:** 59 → 66.
  - **Secret Realms:** realm-fight damage ×8.7; damage taken ×0.12; recommended tier +3 (SR tiers are steep).
  - **Martial Trials:** first lost stage +114 to +189 on the 10258 save.
  Each mode's stat display (Martial Trials, Tribulation, Nine Heavens, Secret Realms, Path panel, header tooltip) shows "Realm gear effects: ATK ×a, HP ×b (evade …, crit …)".
- **Auto-equip / auto-sell / "▲ upgrade"** compare whole layouts once a realm treasure is involved: summed item scores (with temper) + set factor + effect worth. A stage drop that breaks a set or drops an effect has to beat all of that.
- **Old treasures and saves.** Still save v9: new fields have defaults, nothing is lost. Realm items from before the rework (set pieces, Primordial/Chaos/Dao grades or realm-named items without `tier`) get `realm` = their set (otherwise your best realm) and an estimated tier = half your best clear there (at least 1), shown as "Tier ~N". Their set bonus and effect are only ever stronger than before. Pre-rework claims and runs load and pay as before (no potency).

**Achievements.** A new 秘 category with 11 achievements. **Wayfinder** (25 clears) unlocks the **Wayfinder's Compass** perk (auto-explore), and Five Worlds Walked and Dao Treasure each give +1 key cap. There is also a new endless card, **Ten Thousand Hidden Worlds** (realms cleared).

**Offline.** Keys regenerate while you are offline. A run in progress pauses, and its fight clock does not advance.

**Pacing** (`node tools/sr-pacing.js ns|4031|10258 [runs]`):

| Save | Runs | First clear | 10 clears |
| --- | --- | --- | --- |
| Fresh Nascent Soul (stage ~400, Heaven gear) | 3.8–4.6 min each, 100% at attuned +0, ~60% at +4 | Run 1, ~3 min of delving (reaching NS itself takes ~27 min) | 35 min of delving, ~6.7 h of key regen: qi ×1.6, ATK ×1.31, 49 scrolls |
| Real 10258 save (v9) | 2.6–3.5 min, 100% at the recommended tier, 0–67% at +2, 0% at +4 | Run 1 | qi ×3.1, +5.6 log power, 183 scrolls |

### Torn edges (Firefox, Chrome, Edge, Safari)

The torn parchment outline on panels, header tags, seals, badges, portraits and toasts used to be
`-webkit-mask-box-image`, which Firefox doesn't support (everything showed as plain rectangles there). It is now a
9-slice built from standard multi-layer `mask`, so it looks the same in Firefox and in Chromium browsers:
- The 8 corner and edge pieces of `torn-mask.png` (slice 32) are stored with their alpha **inverted**, as inline
  data URIs (`--torn-tl` … `--torn-br` in `:root`). Nothing is loaded from a separate file, so `file://` works.
- One shared rule (`*, *::before, *::after`) paints a solid layer and subtracts the pieces from it
  (`mask-composite: subtract, add…`). The corners are `tw × tw`, and the edges are `6tw × tw` tiles repeating with `round`.
- An element opts in by setting `--tw` (the old border width: 6/8/10/14/18/30px). `--tw` is reset on every element so
  it never inherits, and without it the mask is invalid, which means none. `--tw: initial; mask: none` switches it
  off (locked and empty seals).
- Each piece has an extra quarter-width of opaque margin and sits that far outside the box, and the solid layer is
  inset by 1px. Together these stop resampling and anti-aliasing from leaving a hairline outline. Small rotated seals
  and tags also get `will-change: transform`, because Chrome otherwise draws a faint outline around a rotated
  element with a multi-layer mask. The new mask also removes the faint seam lines the old 9-slice left inside the
  header cards in Chrome.
- Requires unprefixed `mask` / `mask-composite` support: Chrome/Edge 120+, Firefox 53+, Safari 15.4+.

### Ribbon title banners
Panel titles sit on `assets/ui/ribbon.webp` stretched to the banner (fixed 640:196 aspect ratio). The title box is inset to the
ribbon's flat front band with padding that is a fraction of the ribbon width (`--rw`). Plain `%` padding resolves against the
*parent's* width, so on full-width views (Achievements, Immortal Ascension, The Nine Heavens) it squeezed the text to the top
edge of the band. To resize a banner, set `--rw` on it, not `width`. `ribbon-check.js` (run by both browser checks) asserts that
every ribbon title on every tab, pane, modal and portrait fallback is centred on the band.

## Tribulation automation 劫 (perks from the Tribulation ladder)

Nine Tribulation achievements unlock bulk buying and automation for the Tribulation-side sinks. They all count trials passed (`tribLadder`), so they arrive in this order. They are ordinary achievements: existing saves are checked the moment they load (no need to wait for a tick), with one summary toast. The perks are meant to carry over into the planned rebirth expansion.

| Achievement | Needs | Unlocks |
|---|---|---|
| Ten Strikes of Thunder | Tier III complete (24 trials) | **Tenfold Thunder** — ×10 on every Paths of Growth node and learned skill scroll |
| The Storm Without Measure | Tier VIII (64) | **Boundless Tribulation** — Max on the same, plus Max on each Dao Domain (its next nodes while Merit lasts) |
| Paths That Walk Themselves | Tier XX (160) | **Self-Tempering Paths** — auto-level Paths of Growth |
| Scrolls That Turn Themselves | Tier XXV (200) | **Self-Honing Scrolls** — auto-upgrade skill scrolls |
| The Dao Core Breathes | Tier XXXIII (264) | **Breathing Dao Core** — auto Qi Condensation of surplus qi (off by default) |
| Meridians Open Unbidden | Tier XXXV (280) | **Self-Opening Meridians** — auto-open acupoints (Dao Marks) |
| The Engraver's Hand | Tier XL (320) | **Engraver's Hand** — auto-fill empty engraving sockets |
| Relics Wake Unbidden | Tier XLV (360) | **Waking Relics** — auto-awaken artifacts (Dao Marks) |
| Domains Unfold Themselves | Tier LV (440) | **Domains Unfold** — auto-buy Dao Domain nodes (Merit) |

The real stage-10258 save (260 trials, Tier XXXIII) already has the first four. The Dao Core is 4 trials away and the Meridians 20.

**Rules.** Each auto-buy has an ink switch next to what it controls: Paths of Growth, Skill Scrolls, Twelve Meridians (next to Respec), Awakening, Engraving Pouch, Dao Domains and the Qi Condensation box. It also has a switch in the Achievements perk list, and the two stay in sync. Hovering a switch shows its rule. Automation runs once per second (qi condensing every 5 s). Each category makes at most 5 purchases per pass, and a pass takes well under 1 ms.
- **Paths of Growth:** levels the cheapest node you already own (level 1+). It never learns a new node. Thunder-Forged Bones and Unshakable Mind are skipped once the path alone gives their 90% cap (shown as "· cap").
- **Skill scrolls:** upgrades the cheapest scroll you have learned. It never learns a scroll and never changes what is equipped.
- **Acupoints:** opens the cheapest acupoint that can be opened (fewest Dao Marks, then meridian order). It only opens keystones with no mutually exclusive rival (Cleansing Rend, Earth-Shaking Break, Harvest of the Centre, Separating Pure from Turbid); rival keystones stay your choice.
- **Awakening:** awakens the equipped artifact first, then the most refined. When both are on, acupoints are bought first.
- **Engravings:** fills empty sockets (equipped artifact first) with your strongest loose engraving (value ÷ stat base). It never swaps, unsockets or dissolves.
- **Dao Domains:** buys the next node of your active path, then your second path, cheapest first. It does nothing until you choose a path, and never switches or respecs one.
- **Qi Condensation:** condenses only the qi above a reserve. The reserve is the next breakthrough's qi plus its pill's refining qi, plus 10× your cheapest technique while technique auto-buy is on. So a pending breakthrough is never starved.
- **Reserves:** the Dao Mark buyers always leave 5 Marks (the price of a paid physique switch). Essence and Merit gate nothing else, so they are spent freely.
- **Never automated:** respecs, dissolving engravings, salvaging relics, physique switches, path changes, raid resets.
- Ascension buys (acupoints, awakenings, sockets) wait for the gap between trials, never mid-fight.
- **Offline:** when offline gains are applied, one catch-up pass (up to 200 per category) spends what the absence brought, such as Merit from Heaven farming.
- **Sinks with nothing to automate:** Divine Physique levels come from wins, and switching is a choice. Artifacts refine from boss drops. Relics drop from raids, and salvaging them is destructive. Raid resets are consumables. The Celestial Forge was already part of stone auto-buy.

**Save.** Still v9. The only new optional field is `tribAuto` (throttle timers + lifetime counts per category), with defaults when missing. The new perk toggles live in the existing `perkToggles`.

## The Jianghu 江湖 (v9.3, raids plan phase J1)

The martial world below your mountain: a top-level **江 Jianghu** tab that unlocks at **Core Formation** (realm 3; older saves past it open on load with a 新 badge). It feeds every mode, and the planned Court Raids v2 will draw their allies from it (`RAIDS-PLAN.md` §10).

- **Regions:** six regions open by realm. Qingshi Village (Core Formation), Riverbend Market Town (Nascent Soul), Sect Mountains (Spirit Severing; 5 sects and the black market), Imperial Capital (Immortal Ascension; Grand Arena), Isles of the Immortals (Dao Seeking), Heavenly Gate Outskirts (Dao Ancestor or the Nine Heavens).
  - Travel takes real minutes and rolls a seeded event: a stranger in need, a ruined cave, bandits, a campfire with a hero, or righteous bounty hunters for Blood Lotus cultists.
- **Places:**
  - **Market:** pills, gifts, local materials, skill manuals, rumours and Realm Keys. Stock resets every 4 h.
  - **Inn:** up to three wandering heroes, rotating every 6 h. You can talk, buy a round, give gifts, duel and recruit.
  - **Bounty Board:** three contracts (15 min / 1 h / 4 h) done by sending your best three idle allies. They run offline, and the outcome and pay are shown up front.
  - **Streets & Quests:** 12 one-time quests and rescues with choices.
  - **Sects:** join one (a passive everywhere). Sect missions and atonement are here too.
  - **Black Market:** forbidden goods and high-variance jobs.
  - **Arena:** an uncapped ladder.
- **Currencies:** **Silver Taels** (a trickle from your realm and stage frontier, plus bounties, quests and arena), **reputation** with 10 factions (Stranger → Exalted → Exalted +n, uncapped), and **Renown** (the sum of your ranks: +0.005 log ATK & HP each, everywhere).
- **24 allies** (5 Common, 7 Rare, 6 Epic, 4 Legendary, 2 Immortal):
  - Each has a role (Blade, Healer, Vanguard, Sage, Strategist), an element, a signature skill (for the Court Raids), a backstory, a recruitment path, bond and gear (any item; realm treasures at full tier and full effect).
  - **An ally's power is its own cultivation realm** on the **same ladder as yours** (Mortal … Dao Origin, then Dao Origin II, III … without cap), each realm in four minor stages: **Early / Middle / Late / Peak Stage**. Every card, inn list, residence, companion panel, tooltip and raid party frame shows e.g. *Nascent Soul · Middle Stage*.
  - Allies gather their own qi (need = the player's breakthrough qi for that realm, ×40 per realm past the ladder) by training over time (600·1.45^r s per realm since v9.5, ⅓ of before; faster in a residence, with bond, pills and the Herb / Blood Lotus sects). A full Peak Stage waits for the **major breakthrough** (taels + regional materials). From Immortal Ascension on it can fail: 60% + 5% per bond level + 20% per earlier failure; a failure refunds half the taels and drops the ally back to Peak (90%).
  - Power E is still realm + progress (+ rarity, bond, gear), so every formula is unchanged; old E values migrate to the nearest realm/stage. Allies can surpass you.
- **3 Residence slots:** each resident gives its passive everywhere: base (ATK/HP 4%, qi/stones 5%, essence/Merit 4%, taels 10%, training 5%) × rarity (×1–2.8) × 1.3^(ally strength).
  - ATK/HP go into the shared power profile as the `jianghu` part, at full strength in every mode. The rest multiply qi / stones / essence / Merit.
  - A "江 Jianghu allies" line sits in the Martial Trials, Tribulation, Nine Heavens and Secret Realms stat displays.
- **Companion:** a support action in Tribulation, Nine Heavens (Ascent and raids) and Secret Realms, scaled ×1.25 per realm the ally stands above you. Since v9.5 it is a party frame that re-casts its signature every 30 s outside raids (see *Unified Combat*):
  - Blade: an opening strike.
  - Healer: a heal once below 50%.
  - Vanguard: takes the first blows (at least 2 since v9.5).
  - Sage: a 12 s ward.
  - Strategist: +damage.
  
  It is never added as stats, so nothing is counted twice. Stage fights get residents only.
- **The Blood Lotus Cult (demonic):**
  - Rewards: +50% ATK and training, the Heart-Burning Blood Art (−10% HP at the start of a fight for +40–90% damage), the black market, three demonic allies with ×1.5 passives, and richer dark quest choices.
  - Risks: every gain costs the righteous factions half. Righteous allies below your rank in bond leave, and righteous heroes refuse you. Bounty hunters ambush you on the road (20% + 5%/rank). Qi deviation (−25% ATK & HP for 10 min) and heart demons strike at random. Black-market jobs pay ×0.3–×3.
  - Atonement (Merit or taels) washes it all away.
- **Achievements:** a Jianghu category with 12 achievements, plus the endless *Ten Thousand Contracts* card.
- **Save:** still v9. A defaulted `jh` block, sanitized on load.

## Court Raids v2 庭 (v9.4, raids plan R1–R6)

The Nine Heavens' third pane (庭 Court Raids) was rebuilt from scratch; the old daily-rotation raids and their data are reset once on load (save stays v9).

- **Access:** all 6 bosses and every level are open once Heaven I is conquered. No attempt limits, no resets, no offline raids. Pick a boss in the roster, set any level (−10 / −1 / +1 / +10 / *frontier*), enter.
- **Bosses:** Erlang Shen, Queen Mother of the West, Leigong, Ziwei Emperor, Nezha, Ao Guang. Each has a fixed "savage" script (3 phases, telegraphed casts: nukes, unstoppable nukes, healing channels, side cleaves, summons, shields, curses, mirrors, burns). Levels alternate between 2–3 fixed **pathways**, which change clear time only a little (erlang 4%, aoguang 3%, nezha 13%, leigong 17%, xiwangmu and ziwei ~20%).
- **Skills:** 24 techniques + 4 ultimates, in 8 roles and the five elements. Casting costs **Heavenly Qi** (HQ). Features: marks and finishers, poise → **Stagger**, interrupts, shield breakers, guards, cleanses, heals, a side-step. Five-element **reactions** (generating and overcoming) and **resonances** (2/3/4 skills of one element or role). Skills do ≈70–90% of the damage in a good build. Hotkeys: 1–8 skills, U ultimate, S side-step, Esc closes the build screen. Loadout slots grow from 4 to 8.
- **The Battle Scroll 戰卷:** ordered "skill *when* condition(s)" rules that play the fight for you. 3 rules at unlock. It gains rules without cap (+1 per band cleared, per tactics achievement, per 10 Mandate, relic affixes) plus condition slots. Three presets and *Suggest* (a sensible chain for the current loadout).
- **Party:** your Jianghu allies (`jhAllyCombat`): each one's realm, role, element and signature skill. The party frames show their cultivation realms.
- **Heavenly Mandate 天命:** M = Σ best level per boss + 5 × best edict heat. It applies **in every mode**: per M, ATK·HP ×10^0.01, qi/stones +3%, essence +2%, Merit +2%, Secret Realm loot +1%, Dao Power +0.25 (e.g. M 60 → qi +180%, DP +15). A "命 Heavenly Mandate" line appears in the Martial Trials, Tribulation, Nine Heavens and Secret Realms stat displays.
- **Imperial Edicts:** 12 opt-in modifiers. Each adds +25% rewards and +5 Mandate per +100% heat at the frontier.
- **Rewards (uncapped):** Heavenly Merit, Court Seals, boss materials (Heavenly Peach 桃, Thunder Jade 震, Heaven-Forged Iron 鍛, Court Jade 玉, Realm Key Shards 匙), Edict Scrolls (new or better skills) and **Celestial Relics** (3 slots: Crown / Seal / Mirror; affixes scale with the raid level). The first clear of each new level pays ×3. A weekly chest (clear 3 different bosses) is a bonus, never a gate.
  - Examples (repeat / first clear, Merit): L1 1.2K / 3.6K, L10 12.7K / 38.2K, L30 2.42M / 7.26M, L60 6.34B / 19.0B, L100 286T / 858T.
- **Court Treasury:** spend Seals on skill levels, relic reforging and the Seal Exchange.
- **Pacing (tools/raid-sim.js):**
  - About +10 levels per +1 log of power.
  - A good build clears about 3–4 levels higher than a poor one.
  - A good build at parity clears in ~80–100 s.
  - The real 10258 save clears L1 with the starter kit.
- **Achievements:** 12 new ones (Court tactics, perfect interrupts, staggers, reactions, bands, edict heat) plus the endless *Heaven's Mandate* card.

## Unified Combat 武 (v9.5, one skill style for every mode)

Every combat mode uses the Court Raid skill system: Martial Trials (stages, bosses, the Best / Most efficient estimators and offline kills), the Heavenly Tribulation, the Nine Heavens Ascent and the Secret Realms. Raids play exactly as before. Design and final decisions are in `UNIFIED-COMBAT-PLAN.md` (§11 *Decisions (final)*).

- **One Combat Book 武** (open it with the 武 button on any hotbar, or *Techniques* in the Tribulation Arsenal):
  - Shared skills, levels, rarity and mastery.
  - A **Default loadout + Battle Scroll** that every mode inherits.
  - Optional **per-mode overrides** (tabs: Default · Martial Trials · Tribulation · Ascent · Secret Realms · Raids). An override is marked •, and *Revert to Default* removes it.
  - Build strength is shown per mode.
- **Martial Insight 悟** is the one currency for skill levels, earned in every mode. Skills also gain mastery from use. Court Seals and Merit no longer buy skill levels.
- **Unlock curve:**
  - First skill at the Mortal stage-10 boss (1 slot, auto-cast), then more slots by realm.
  - The editable Battle Scroll at Qi Condensation stage 100.
  - Ultimates at Immortal Ascension.
- **Hotbars:** the stage fight, Tribulation, Ascent and Secret Realms each show a skill bar with:
  - cooldowns, Heavenly Qi and the queued skill;
  - the boss's telegraphed cast;
  - the companion party frame.
  
  Keys 1–8 cast and U casts the ultimate. Casting by hand is optional: with *Battle Scroll* on, the Scroll fills the gaps.
- **Stage farming** is a live stream: cooldowns and Heavenly Qi carry from foe to foe. It is Scroll-only, with a **Take control on bosses** toggle. From Qi Condensation, stage bosses telegraph a killing technique.
  - Estimators and offline read a cached rotation table (constant time; offline still at 50%). The estimator is within 2% of live fights.
- **Balance:**
  - The standard loadout keeps every mode's clear times within ±5% of v9.4.
  - A good build (Lv 40 Star skills) clears 15–30% faster, about +0.10–0.15 log of power.
- **Tribulation:**
  - The attunement picker is retired. Element shields are answered by counter-element skills (×3 into the shield) and by **Five-Element Cycle**, which attunes to the counter.
  - Palm / Guard / Purify / Cycle / Sever became the Book's Palm of the Five Mountains / Heavenly Guard / Pure Heart Mantra / Five-Element Cycle / Heaven-Splitting Sword (ultimate). Their levels carried over (rounded up, so nothing was lost) and they are the Tribulation tab's override.
- **Companion party frame** (Tribulation, Ascent, Secret Realms): your Jianghu companion casts its signature every 30 s (Blade strike, Healer heal, Vanguard blocks, Sage ward, Strategist buff). Residences stay passive everywhere. Raids keep the full party.
- **Save:** still v9, with a defaulted `cb` block. The old Tribulation skill data is kept read-only in `cb.legacy` for one version. Achievements keep every unlock (*An Unguarded Heart* is reworded to "no defensive technique in the loadout").
- **Jianghu tuning** (same build):
  - Ally training is ⅓ as long (600·1.45^r s per realm).
  - A Vanguard always blocks at least 2 blows.
  - Residence growth stays uncapped and travel is unchanged.

## Visual polish: InkFX 墨 (v9.5)

All combat modes (stages, Tribulation, Nine Heavens, Secret Realms, Court Raids) share one render-only effects layer (`fx.js`). It is fed by events from the unified engine plus the HP changes seen each frame.

- **Floating numbers:** normal, crit (暴), heal, shield, evade, element and damage taken, in big-number format. Rapid hits merge (×N), and at most 40 numbers are on screen.
- **Cast effects:** per-element ink VFX for metal, fire, water, wood and earth, plus heal, defense, interrupt, break and control families. Ultimates stamp a seal.
- **Hit feedback:** hit flash, light shake and a short visual hit-stop on crits, boss hits and ultimates.
- **Deaths and phases:** enemies dissolve in ink on death; boss phase changes show a banner.
- **Telegraphs:** a wind-up ring plus a striped bar that pulses faster near the end.
- **Status:** buff/debuff icon rows under every skill bar.
- **Icons:** every skill, ultimate, companion and status has a procedural brush icon: an element-coloured ink ring, a brushed character and a role motif.
- **Settings (footer):** Effects Full / Reduced / Off, and Screen shake. They are stored per device in localStorage, not in the save. `prefers-reduced-motion` defaults to Reduced.
- **Background and offline:** effects stop while the tab is hidden and cost nothing offline or in simulators. Combat results are identical with effects on or off (smoke-tested, raid snapshot included).

See `VISUAL-POLISH-PLAN.md` for the audit, the decisions and the icon count.

**Open dropdowns survive refreshes (v9.5.1).** Panels that rebuild on the refresh loop now skip the rebuild while a select or text/number field inside them is focused, or while a select pressed less than 8 s ago hasn't been changed or left yet. This covers the Jianghu ally card, the Court Raid panels (level box, Battle Scroll editor, build modal) and the Combat Book. The panel catches up once you leave the control, and a select loses focus as soon as you pick a value, so the result shows at once. `browser-check-firefox.js` checks this in Firefox: it opens an ally gear dropdown, waits through more than 2 s of refreshes, then equips from the same element. It also types in the raid level box and opens a Scroll select across forced refreshes.

## Files

- `index.html` — layout
- `style.css` — parchment & sumi-ink theme matching the enemy portraits (torn parchment panels on charcoal, ribbon-banner titles, enso Meditate button, brush-stroke buttons and HP/qi bars, vermilion seal buttons, ink-wash rarity colours, ledger-style Chronicle, scroll modal)
- `game.js` — all game rules as pure functions (UMD: `window.IdleGame` in the browser, `module.exports` in Node)
- `ui.js` — DOM rendering, input, game loop (100 ms `setInterval` with delta time), save handling
- `fx.js` — InkFX (v9.5): render-only combat effects, floating numbers, procedural brush icons, effects settings (`window.InkFX`)
- `VISUAL-POLISH-PLAN.md` — visual polish audit, decisions and icon count
- `assets/tribulation/<slug>.jpg` — 8 tribulation boss portraits (800×450)
- `assets/secret/<slug>.jpg` — 5 Secret Realm Lord portraits (800×450 JPEG, ~105–110 KB: `lingzhi-matriarch`, `sword-wraith`, `blood-lotus-ancestor`, `star-sovereign`, `void-empress`), generated for this project in the same sumi-ink-on-parchment style, no baked text. Used untinted on the realm cards and the Realm Lord fight (zoomed ×1.07 so the art's own torn edge sits under the portrait frame); room foes and elites keep the shared enemy art with per-realm CSS tints.
- `assets/enemies/<slug>.jpg` — 17 ink-wash enemy portraits (720×480, one per enemy/boss); `assets/enemies-contact.jpg` — contact sheet
- `assets/ui/` — theme textures: `parchment.webp` (stained sheet, header tags + modal scroll), `paper-tile.webp` (seamless mirrored paper for panels), `ribbon.webp` (white sketched banner, alpha), `brush.webp` (dry-brush stroke, alpha; buttons/underlines), `enso.webp` (Meditate), `splatter.webp` (ink splatter accents), `torn-mask.png` (the torn-edge source; its 9-slice pieces are inlined in `style.css`, see *Torn edges* below). The bar/header masks use a tiny inlined data-URI copy of the brush because Chrome blocks `mask-image: url()` over `file://` (CORS).
- `assets/fonts/` — Caveat Brush (headings/buttons), Caveat (Chronicle handwriting), Crimson Text (body); Latin subsets as WOFF2, SIL OFL 1.1 — see `assets/fonts/OFL.txt`. No network fonts are used.
- `smoke-test.js` — headless logic tests: `node smoke-test.js`
- `test-fixtures/user-save-4031.txt` — a real late-game export (stage 4031, overflowed combat HP) used by the regression tests
- `test-fixtures/user-save-10258.txt` — the real current save (v6, realm 8 True Immortal, best stage 10258, ladder 260, 12,281 trials, enemyHp −6.1e303): the main Nine Heavens fixture
- `tools/overhaul-pacing.js` (v9 pacing: fresh / main / trib / sr / nh), `tools/overhaul-firefox-shots.js` (Firefox 1920×1080 file:// shots: `screenshot-v9-*.png`)
- `tools/trials-buttons-shots.js [firefox|chromium]` (Martial Trials Best / Most efficient buttons at 1920×1080 over file://: `screenshot-trials-buttons.png`)
- `tools/sr-pacing.js` (Secret Realms pacing sim), `tools/sr-firefox-shots.js` (Firefox walk-through that writes `screenshot-secret-realms-*.png`)
- `tools/sr-rewards-sim.js [24993|10258] [runs] [old game.js]` (v9.1: rewards per run and per minute by tier, 251 vs frontier, realm treasure vs stage drops; optional before/after column), `tools/sr-fixture.js` (loads `test-fixtures/user-save-<n>.txt`; for 24993 without the file, a synthetic stand-in built from the 10258 save with the 24993 save's key facts), `tools/sr-rewards-v2-shots.js` (Firefox 1920×1080 file://: `screenshot-sr-rewards-v2.png` frontier claim, `screenshot-sr-item-effects.png` treasures with effect lines and a hovered tooltip)
- `tools/nh-effects-shot.js` (v9.2: Firefox 1920×1080 file:// shot of the Nine Heavens tab with a live floor fight and the "Realm gear effects" line → screenshot-nh-effects.png).
- `tools/jianghu-shots.js` (v9.3: Firefox 1920×1080 file:// shots of the Jianghu tab on the real 10258 save → screenshot-jianghu-main.png, -inn.png, -ally.png, -trib.png)
- `tools/raid-sim.js [--quick]` (v9.4: Court Raid sim: build quality vs power, max level, pathway spread, Merit/min, reward table, Mandate), `tools/raid-shots.js` (Firefox 1920×1080 file:// on the real 10258 save → screenshot-raid-fight.png live fight with a telegraph, -build.png loadout & build screen, -scroll.png Battle Scroll / edicts / rewards / relics)
- `tools/nh-pacing.js` (Nine Heavens pacing sim), `tools/synthetic-save.js` (builds a synthetic past-10,000 save from the 4031 fixture)
- `tools/combat-sim.js` (v9.5: clear times per mode for the standard / good / as-is loadouts; `CB_VARIANT=std|good|save`, `CB_KEYS=<file>` reuses a baseline's stages, `CB_DT=0.02` finer live steps, `CB_ONLY=main|trib|nh|sr`, `--compare a.json b.json`), `tools/raid-snapshot.js` (raid regression: 108 fixed configs vs `test-fixtures/raid-snapshot.json`), `tools/nan-scan.js` (NaN / Infinity scan of the 10258 and 4031 saves through every mode and 1000 h offline), `tools/polish-audit.js [before|after]` (skill-name fit audit on every combat surface → `screenshot-polish-<tag>-*.png`), `tools/polish-shots.js` (crit burst, telegraph, skill bar, raid, ult/phase, Book → `screenshot-polish-*.png`), `tools/unified-shots.js` (Firefox 1920×1080 file:// → `screenshot-unified-stage.png`, `-trib.png`, `-nh.png`, `-sr.png`, `-book.png`)
- `ribbon-check.js` — shared ribbon-title centring assertion used by both browser checks
- `browser-check-firefox.js` — Firefox + Chrome check of the torn edges and ribbon-title centring (1920 + 1024 wide) on the real 10258 save at 1920×1080 (needs a Playwright Firefox: `npx playwright@<playwright-core version> install firefox`); writes `screenshot-firefox-cultivate.png`, `screenshot-firefox-nine-heavens.png`, `screenshot-chrome-cultivate.png`, `screenshot-chrome-nine-heavens.png` (`screenshot-chrome-before-*.png` = the old `-webkit-mask-box-image` look, for comparison)
- `tools/trib-autobuy-shots.js` — Firefox 1920×1080 over file:// on the real 10258 save: checks the Tribulation automation achievements, perk cards, inline switches (and that they stay in sync with the perk list), ×10 / Max buttons, ribbon centring and console errors; writes `screenshot-trib-autobuy.png` (perk list + new achievement cards) and `screenshot-trib-autobuy-paths.png` (Tribulation tab with the inline switches and bulk buttons)
- `browser-check.js` — optional headless Chrome check (needs `playwright-core` + Chrome); writes `screenshot.png`
- `screenshot-ascension-meridians.png`, `screenshot-ascension-physique.png`, `screenshot-ascension-decrees.png`, `screenshot-ascension-awaken.png` (the four Immortal Ascension panes), `screenshot-ascension-locked.png` (teaser at ladder 102), `screenshot-ascension-1024.png`, `screenshot-ascension-toast.png`
- `screenshot-alchemy.png` (furnace mid-refine, checklist, Realm Road, pouch), `screenshot-breakthrough-checklist.png` (realm-box checklist, one Cold Iron short), `screenshot-materials.png` (the real save's pouch with starter bundle), `screenshot-alchemy-1024.png`
- `screenshot-endless-achievements.png` (the Endless cards on the real save at 1024px)
- `screenshot-v9-path-panel.png`, `screenshot-v9-header-chip.png`, `screenshot-v9-power-breakdown.png`, `screenshot-v9-sr-suppression.png`, `screenshot-v9-main-duel.png`, `screenshot-v9-path-collapsed.png` (v9, Firefox 1920×1080, real 10258 save)
- `screenshot-secret-realms-select.png`, `screenshot-secret-realms-map.png`, `screenshot-secret-realms-fight.png`, `screenshot-secret-realms-rewards.png` (Firefox 1920×1080, real 10258 save)
- `screenshot-nine-heavens.png` (Ascent on the real 10258 save after Heaven I), `screenshot-domains.png` (Dao Domains, Sword path), `screenshot-raid.png` (Court Raid v2 vs Leigong mid-fight, 1280px), `screenshot-docked-tabs.png` (docked tabs + Tribulation sub-tabs in the header while scrolled, 1024px)
- `screenshot.png`, `screenshot-offline.png`, `screenshot-boss.png` (boss portrait at 1024px), `screenshot-achievements.png` (Achievements tab), `screenshot-toast.png` (unlock toast), `screenshot-tribulation.png` (mid-fight), `screenshot-tribulation-trees.png` (growth trees & arsenal), `screenshot-tribulation-1024.png`, `screenshot-tribulation-toast.png` — captured by the browser check

## Tests

```bash
node smoke-test.js      # 809 logic tests (v9.5: incl. the Unified Combat and InkFX suites), exits non-zero on failure
node browser-check.js   # optional; skips gracefully if playwright/Chrome is unavailable
node browser-check-firefox.js   # optional; torn edges in Firefox + Chrome (skips if Playwright Firefox is missing)
node tools/sr-firefox-shots.js final sword   # optional; Secret Realms walk-through in Firefox
```

### Immortal Ascension reference

**Keystones** (the ⚔ pairs are mutually exclusive):

| Meridian | Keystone | Effect |
| --- | --- | --- |
| Lung | Echoing Thunder ⚔ Hundred Rivers | Thunder Palm echoes a second time for 40% |
| Large Intestine | Cleansing Rend | Purify also strips 35% of the boss shield |
| Stomach | Earth-Shaking Break | A shield break stuns the boss for 2.5 s |
| Spleen | Harvest of the Centre | +10% damage every 6 s of the trial (max 8 stacks) |
| Heart | Overflowing Heart ⚔ Undying Root | Will is active in every trial; Will overflow powers your next strike |
| Small Intestine | Separating Pure from Turbid | 30% of each strike bypasses the shield |
| Bladder | Hundred Rivers ⚔ Echoing Thunder | Strikes 45% faster, Thunder Palm −40% |
| Kidney | Undying Root ⚔ Overflowing Heart | The first death of each trial is refused (back at 30% HP) |
| Pericardium | Mirror Ward ⚔ Lightning Conduit | While guarding, half the reflected damage soaked becomes healing |
| Triple Burner | Lightning Conduit ⚔ Mirror Ward | Each surge survived charges the next Palm +60% (max 3) |
| Gallbladder | Decisive Turn ⚔ Verdant Retaliation | Instant re-attune (auto-snaps to the counter element) + 2 s crit window |
| Liver | Verdant Retaliation ⚔ Decisive Turn | Every boss hit lashes back for 100% attack (never reflected) |

**Decrees** (heat): Twin Shields 3, Sealed Purity 2, Early Wrath 2, Devouring Heart 2, Undying Heavens 3, Cursed Attunement 3, Lightning Storm 2, Iron Heavens 3, Wrathful Sky 4, Hasty Verdict 3.

**Awakenings**: Storm Heart (Thunder-Cloud Pearl), Ten Thousand Swords (Myriad-Sword Talisman), Evergreen Seed (Thornvine Heart-Seed), Tidal Reversal (Abyssal Dragon Pearl), Nirvana Flame (Vermilion Phoenix Plume), Immovable Mountain (Mountain-Bearing Seal), Mirror Return (Heart-Mirror Shard), Balance of Heaven (Scale of the Dao Arbiter).

Balance note (v6): the endless achievements are a deliberate, small across-the-board buff (qi & stones from stage 1, essence and tribulation ATK/HP once trials are won), so the v5/v4 guarantees below hold with every endless rank at 0. Balance guarantees (v5): at or below Immortal Ascension, without auxiliary pills, the tribulation and combat numbers are unchanged — material rolls use their own RNG, `getAlchQiMult` is 1 and the post-Ascension trib bonus is 1. The only behaviour change is the push-mode fall-back after a defeat at the best stage. Balance guarantees (v4): while Ascension is locked every number is bit-identical to save version 3. The tests compare fingerprints of the main game and pre-Tier-XVI tribulation, and fights carry `f.asc = null`. All new maths goes through the existing `finiteOr` / soft-ceiling guards.
