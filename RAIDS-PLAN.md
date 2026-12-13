# Heavenly Court Raids v2 + the Jianghu (江湖) world tab — design plan

Status: **decisions final (2026-09-26). Phase J1 (Jianghu + allies) is built (v9.3); raid phases R1–R6 are built (v9.4, see §13).** Save stays **v9** (new sub-blocks with defaults, like every earlier v9.x step).
The final answers to the 16 design questions are in **§0 Decisions (final)**; where they differ from the original recommendations, the affected sections below are rewritten and marked *(final)*.
Target: Firefox ~1920 px via `file://`; the same deterministic-sim rules as the rest of the game (no rng inside a fight; seeded rolls for loot).
Build order (§12): Jianghu core first (allies must be found naturally), then the raid fight engine, then skills/combos/automation, then rewards.

---

## 0. Decisions (final)

| # | Question | Final decision | Sections changed |
|---|---|---|---|
| 1 | Skills vs basic strikes | Skills deliver **~70% of damage**. Builds must be able to cut downtime drastically (cooldown reduction, Qi refunds, reset/chain procs, combo refunds), so a good build casts almost nonstop; basic attacks only fill small gaps. | §4, §5 |
| 2 | Boss choice | **All bosses and all levels open at any time.** No daily featured boss, no gating: if you can clear it, you get the reward. | §2, §8.4, §11 |
| 3 | Resets / attempts | **No resets and no attempt limits at all** (no petitions, no daily cap). | §9, §7 |
| 4 | Heavenly Mandate | As planned (+0.01 log10 ATK/HP per M, +3%/M qi & stones, etc.). Beta; tune later. | §8.1 |
| 5 | Difficulty curve | As planned: foe ×1.26/level, Merit ×1.30/level, mechanic bands. Beta. | §2, §3 |
| 6 | Mechanics | **Fixed, learnable scripted encounters** (FFXIV-savage style) with a few set variations/pathways (which side an attack comes from, which add spawns first). They change handling but **not** clear time materially, and are never random in clear time. | §3.1 |
| 7 | Battle Scroll | As planned (3 rules at unlock, grows uncapped, presets, Suggest). Beta. | §7 |
| 8 | Offline raids | **No offline raids for now.** (Jianghu bounties/missions still run offline.) | §7, §9 |
| 9 | Save / migration | **Reset raid data**: no migration credits from old raid levels; old raid fields are cleared cleanly at R1; the save stays loadable (v9) with no NaN. The one-time Court Seal "veteran" bonus is dropped. | §12 |
| 10 | Relics | As planned (3 slots, level-scaled, raid-only affixes, reforge). | §8.3 |
| 11 | Jianghu | Unlocks at **Core Formation** and is woven into the **entire game** (allies, residences, support actions and rewards touch every mode), not just raids. | §10 |
| 12 | Allies outside raids | **Yes:** 3 Residence slots with passives everywhere + **one ally support action per fight** in Secret Realms, Nine Heavens and Tribulation. | §10.4, §10.9 |
| 13 | Ally power model | Ally power comes from **the ally's own cultivation realm** (pills, bond, training, time), not a % of the player's power. Recruits appear at realms fitting their region, can be cultivated upward **without cap** and can surpass the player. | §10.5 |
| 14 | Demonic sect | Keep the Blood Lotus Cult (righteous-reputation penalty + Merit atonement) with **real risk vs reward**: stronger demonic techniques (HP-for-power), faster growth, a black market with forbidden items and unique demonic allies; risks: heart-demon / qi-deviation setbacks, righteous bounty hunters, righteous allies refusing or leaving at low bond, higher-variance rewards. | §10.10 |
| 15 | Realm treasures on allies | **No restrictions:** full tier strength and full realm effect. | §10.5 |
| 16 | Art | Reuse existing portraits / ink-seal glyphs now; new art later. | — |

**Downtime-cutting toolkit (decision 1), to be built in R1/R3:** every skill line gets at least one of: cooldown reduction (−x% all CDs, gear/resonance/relic affixes, uncapped but with diminishing form 1 − 1/(1 + x)), **Qi refunds** (reactions refund 10–25 HQ, finishers refund 5 HQ per mark consumed), **reset procs** (crits have a chance-free accumulator that resets the shortest cooldown every N crits), **chain procs** (Interrupt → the next Burst is free and instant), **combo refunds** (a completed element cycle refunds all cooldowns by 3 s). Target for a good build: ≥ 85% of GCDs spent on skills, basic strikes ≤ 30% of damage.

**Scripted encounters (decision 6):** each boss phase is a fixed timeline; a boss has 2–3 named *pathways* chosen by a visible, deterministic rule (e.g. which side you stood on at the last cast, or the level parity), so a player can learn them. Pathways only change *which* counter is needed and when; the total damage window per phase is identical, so clear time does not depend on the pathway.

---

## 1. Audit of the current raids (v9.2 code)

**Code paths:** `RAIDS`, `RAID_MECH_TEXT` and `RAID_SKILLS` (game.js ≈3598–3620). Raid logic is in `raidsUnlocked`, `todaysRaid`, `raidRoll`, `raidAttemptsLeft`, `RAID_RESET_POLICY` / `resetRaidAttempts`, `raidLevel` / `raidInfo`, `startRaid` / `endRaid` / `retreatRaid` and `simulateRaid` (≈4096–4162). The fight uses the shared Ascent core: `nhMakeFight`, `nhFightStep`, `nhStrike`, `nhHurt`, `nhRaidAuto` and `castRaidSkill`. Relics live in `relicBonus` / `rollRelic` / `salvageRelic` / `equipRelic`. The save block is `loadNh`, and the UI is `renderRaids` (ui.js ≈1988) plus the `#nh-pane-raids` panel.

| Area | Today |
|---|---|
| Unlock | Clear Heaven I in the Ascent (floor 10). |
| Roster | 4 bosses: Erlang, Queen Mother, Leigong, Ziwei. **One boss per local day**; you cannot choose. |
| Structure | Fixed 30,000 HP, 3 phases at 2/3 and 1/3 HP. Each phase is 1–3 of the Ascent's floor mechanics (shield, reflect, heal, surge, demon, fast). Timeout 180 s, enrage from 150 s. |
| Difficulty | One level per boss, +1 per win. Foe log = 1.5 + 0.25·(L−1), i.e. **×1.78 per level**. The fight is judged by relative power, clamped at ±3 orders. |
| Player kit | 3 skills (Guard 9 s, Break 15 s, Purify 13 s), each with an auto toggle. There is **no resource, no loadout and no choice**. Basic strikes do most of the damage. |
| Attempts | 3 per local day. Up to **3 Merit-bought resets per day** (`NH_RAID_RESETS = 3`), costing 300·2^n Merit. So resets are *capped* today (3/day), not uncapped. `RAID_RESET_POLICY` is isolated for retuning. |
| Rewards | A win pays 400·1.35^(L−1) Merit, 2+⌊L/3⌋ Court Seals and one Celestial Relic. A loss pays 10% Merit × progress. |
| Where rewards go | Court Seals are used only by 2 alchemy recipes. Relics: one equipped slot, 2–4 affixes scaled by **Dao Power at roll time**. Affixes are might, pressure resistance, merit, comprehension, crit, DP, raid damage and trib ATK/HP. Pouch holds 12 relics; the weakest is auto-salvaged for Merit. |
| Offline | **None**. Raids never run offline, and `nhOffline` only farms floors. |
| Achievements | Court Challenger (1 win), Every Court Bows (all 4 bosses), endless "Court of Ten Thousand Raids". |
| Realm gear | Since v9.2, raids run the realm-treasure mechanics inside the fight (evade/DR, pierce + shield cut-through, crits, lifesteal/shield, Void cuts Heavenly Pressure). A stuck raid goes from 2% to 18–34% progress with a T561 set. |
| Art | Reuses Tribulation portraits (`TRIB_BOSSES[R.art]`). |

**Measured on the 24993-type stand-in** (NH best floor 58, DP 108, no realm set):
- Every boss tops out at **level 4**, and wins take 100–140 s.
- A level-4 win pays about 984 Merit. Floor 58 pays 92 Merit in about 6 s, so **floors pay ~1.7× more Merit per minute than raids**, and raids are also limited to 3/day.
- Relics add a few % to a few tens of % in NH-only stats.

**Why it doesn't feel like a raid:**
1. There is nothing to *react* to. Mechanics are timers with no telegraph, no cast bar, no interrupt window, no adds and no stagger. Three auto-toggled skills play the fight for you.
2. There are no build decisions: no skill pool, loadout, resource, combos or party.
3. Each boss is a floor fight with more HP. The phases just stack floor mechanics.
4. The difficulty curve (×1.78 per level) is a wall after 3–4 levels. Levels are the only progression, and there is no difficulty *choice* (no edicts or affixes).
5. You can't pick the boss (daily lock), and attempts are scarce.
6. Rewards are weak and inward-facing: NH-only relics, a Merit rate below floors, and seals with almost no sinks. They do **not** feed overall progression.
7. There is no offline or automation depth, and no companions despite the "court" theme.

---

## 2. Raid v2 overview

- **Roster (final):** 6 bosses, **every boss and every level open at any time** (§3). No featured boss, no daily gating. Edicts are optional affixes you pick freely.
- **Difficulty:**
  - Each boss has an uncapped **Court Level L**.
  - New curve: foe log = 2.3 + **0.10·(L−1)** (×1.26 per level instead of ×1.78). Mechanics intensify by bands.
  - Rewards grow faster than difficulty (§8), so a higher level always pays clearly better.
  - The enemy never scales with the player, so nothing erases progress.
- **Fight:** the same relative-power core (`nhRel`), but the player's damage now comes mostly from **skills**. The boss follows a readable, deterministic **timeline** of telegraphed casts per phase.
- **Party:** you plus up to 2 allies (3 later), recruited in the **Jianghu** tab (§10). They are never granted by the raid screen.
- **Loop:**
  1. Pick a boss, level and edicts.
  2. Choose a skill loadout, a Battle Scroll (automation chain) and party.
  3. Fight manually or automatically.
  4. Earn Mandate, materials, relics and scrolls, which strengthen every mode.

---

## 3. Bosses, mechanics and roster

### 3.1 Mechanic toolkit (all deterministic, shown on the boss panel)

| Mechanic | Telegraph | Counter | If ignored |
|---|---|---|---|
| **Charge-up nuke** ("Judgement") | cast bar 3–5 s, red glyph | any *Interrupt* skill; or *Guard* (−80%); or Stagger | 60–120% max HP |
| **Court shield** | shield bar + element tint | *Break* damage (×4 into shields); the counter element does ×2 | boss takes 20% damage until broken; re-forms |
| **Poise / Stagger** | yellow poise bar | *Break* and *Interrupt* fill poise; full → **Stagger 5 s**: boss takes ×2.5, casts cancel, marks detonate for ×1.5 | — |
| **Adds** (2–4 minions) | add tokens under the HP bar | *Sweep* (AoE) skills, companions | each add buffs the boss (+15% dmg) or heals it (1%/s) |
| **Curses** (stacking) | purple stack counter | *Cleanse* skills; Wood/Water reactions | +6% damage taken per stack; at 10 stacks you are silenced for 3 s |
| **Mirror stance** | silver aura 3 s | *Guard*; or stop striking; the Void set halves it | reflects 40% of damage dealt |
| **Healing channel** | green cast bar | *Interrupt* | heals 3%/s |
| **Enrage** | timer turns red at 150 s | burst windows | +10% boss damage per second (soft; the 180 s timeout still ends the fight) |

Timelines are fixed per phase, e.g. Erlang P2: 0 s shield, 6 s Judgement (4 s cast), 14 s summon 2 hounds, repeat every 20 s. Timeline speed rises by band, so a replay is learnable and automatable.

*(final, decision 6)* Encounters are **scripted like FFXIV savage**: each phase has 2–3 named pathways (e.g. Erlang's third eye opens left or right; Queen Mother spawns the peach adds before or after the curse). The pathway is chosen by a visible deterministic rule, needs a different counter, and never changes the damage window, so clear time is the same on every pathway. No randomness in clear time.

### 3.2 Roster (4 existing + 2 new; art: reuse existing portraits now, replace later)

| Boss | Element | Theme / signature | Phases (3–4) |
|---|---|---|---|
| Erlang Shen | Metal | shields + Heavenly Hound adds + third-eye Judgement | Shield → Hounds + Judgement → Mirror + Shield → (L≥30) all |
| Queen Mother of the West | Wood | peach heal channels, heart-demon curses | Heal → Curse → Heal + Curse + adds |
| Leigong | Thunder (Metal/Water) | fast Judgements, thunder mirror | Bolts → Mirror + Bolts → Storm shield + fast |
| Ziwei, Purple Star Emperor | Earth | star alignment windows (×2 damage both ways), all mechanics | 4 phases, mixes everything |
| **Nezha** (new) | Fire | 3 flaming-ring adds, fire curse DoT, fast casts | Rings → Wheels of Fire (DoT) → Heaven-shaking Judgement |
| **Ao Guang, Dragon King of the East Sea** (new) | Water | tide cycle: shield in high tide, adds in low tide | Tide → Adds → Tsunami Judgement |

**Bands** (per boss level L; they add mechanics, and the step doesn't grow):

| Band | Levels | Adds |
|---|---|---|
| Audience | 1–9 | 3 phases, slow timeline |
| Tribunal | 10–29 | +adds, timeline ×1.15 |
| Imperial | 30–59 | 4th phase, curses stack faster |
| Celestial | 60–99 | Judgements chain (2 casts back to back) |
| Primordial | 100+ | every 10 levels one permanent extra edict (a rewards multiplier too) |

**Edicts** (optional affixes, like Tribulation Decrees):
- 12 edicts, for example: Iron Court (shields +50%), Swarm (+2 adds), Haste (casts −25%), Venom (curses ×2), Mirror Hall, No Retreat (no healing skills), and others.
- Each chosen edict adds **+25% rewards heat**. Up to 4 can be picked; more slots open by achievement.
- *(final)* No weekly rotation: all edicts are always available.

---

## 4. Active skill system

*(final, decision 1)* Skills are **~70% of damage**. Builds must be able to cut downtime to near zero (see the toolkit in §0): cooldown reduction, Qi refunds, reset/chain procs and combo refunds. Basic strikes only fill the small gaps and feed HQ.

**Resource: Heavenly Qi (HQ)**, 0–100:
- Regenerates 6/s; basic strikes give +4 and crits +4 more.
- Starts each fight at 50.
- Every skill costs HQ and has a cooldown. There is a 0.8 s shared global cooldown.
- The Stillness physique and Tranquil tree add regen.

**Loadout:** 4 active slots at raid unlock, then +1 each at "Court Tactician I/II/III" and the first Imperial clear, up to **8**. There is also 1 **Ultimate** slot (unlocked by the first Tribunal clear).

**Pool (24 skills + 4 ultimates)**:
- Every skill has a role tag, an element (or none) and optionally a *mark* it applies or consumes.
- Damage multipliers are relative to one basic strike (NH_P_DMG).
- Skill levels add +8%/level (linear, uncapped).
- Riders arrive at levels 10/25/50/100 (§6).

| # | Skill | Role | Elem | Cost / CD | Effect |
|---|---|---|---|---|---|
| 1 | Sword Qi Slash | Burst | Metal | 15 / 4 s | ×4 dmg, applies **Sword Mark** |
| 2 | Thousand Swords Descend | Burst/Finisher | Metal | 40 / 14 s | ×3 + ×3 per Sword Mark consumed (max 5) |
| 3 | Palm of the Five Mountains | Break | Earth | 25 / 8 s | ×3, ×4 vs shields, +25 poise |
| 4 | Court-Breaking Strike | Break | – | 30 / 12 s | ×5, shatters any shield ≤ its damage ×4, +35 poise (upgraded v1 Break) |
| 5 | Silencing Needle | Interrupt | Metal | 20 / 10 s | interrupts a cast, +20 poise |
| 6 | Thunder Seal | Interrupt | Water* | 30 / 16 s | interrupt + 2 s stun, applies **Thunder Mark** |
| 7 | Heavenly Guard | Defense | – | 15 / 9 s | 3 s: nukes −80%, reflect −80%, hits −50% (v1 Guard) |
| 8 | Golden Bell Body | Defense | Earth | 35 / 20 s | 6 s shield of 40% max HP; converts overflow heal to shield |
| 9 | Cloud-Step | Defense | Wood | 20 / 12 s | next 2 blows evaded (feeds Misty evade stacks) |
| 10 | Pure Heart Mantra | Cleanse/Heal | Water | 20 / 13 s | removes all curses and possession, heals 15% (v1 Purify) |
| 11 | Spring Rain | Heal | Wood | 30 / 15 s | heal 35% over 5 s, applies **Life Mark** to self |
| 12 | Blood-Drinking Art | Heal/Burst | Fire | 25 / 10 s | ×3; heals 100% of damage as a fraction of foe HP × Blood lifesteal ×2 |
| 13 | Flame Lotus | Burst/DoT | Fire | 20 / 6 s | ×2 + burn 1%/s of foe HP for 6 s (capped vs raid HP pool), **Flame Mark** |
| 14 | Frost Lotus | Debuff | Water | 20 / 8 s | boss −20% dmg 6 s, **Frost Mark**; +50% cast time on the current cast |
| 15 | Rootbind | Debuff | Wood | 25 / 14 s | adds rooted (no buff/heal) 6 s, **Wood Mark** |
| 16 | Sweeping Moon Blade | Sweep | Metal | 25 / 8 s | ×2 to boss, kills/damages all adds (×6 to adds) |
| 17 | Star-Plucking Hand | Burst | – | 30 / 12 s | ×4; guaranteed crit if the boss has ≥ 3 marks |
| 18 | War Drum of Heaven | Buff | Earth | 30 / 25 s | party +40% dmg 8 s, allies act twice as often |
| 19 | Void Step | Utility | – | 25 / 18 s | 3 s immune to reflect and pressure spikes; next skill costs 0 HQ |
| 20 | Heart-Piercing Gaze | Debuff | – | 20 / 12 s | boss takes +25% from skills 8 s (+50% during Stagger) |
| 21 | Qi Tide | Resource | Water | 0 / 20 s | +40 HQ, cooldowns −2 s |
| 22 | Five-Element Wheel | Combo | cycles | 30 / 10 s | applies the element that reacts with the boss's current aura |
| 23 | Karmic Echo | Burst | – | 35 / 16 s | deals 30% of the damage taken in the last 10 s ×(1 + Karma Domain) |
| 24 | Ascendant Charge | Burst/Break | Fire | 40 / 18 s | ×6, +50 poise, costs 10% HP |
| U1 | Heaven-Splitting Sword (ult) | Finisher | Metal | 100 / 90 s | ×25, ×2 during Stagger |
| U2 | Nine-Dragon Seal (ult) | Control | Earth | 100 / 90 s | instant Stagger 6 s |
| U3 | Undying Lotus (ult) | Heal | Wood | 100 / 120 s | full heal + 30% shield; the next lethal blow within 20 s is refused |
| U4 | Primordial Chaos (ult) | Combo | all | 100 / 120 s | triggers every element reaction present at once |

(*Thunder counts as Water for the element cycle, matching Leigong.)

---

## 5. Combos, synergies and build variety

1. **Marks** (on the boss, max 5 of each kind, 10 s each): Sword, Thunder, Flame, Frost, Wood, Star, Life (self).
   - Finishers (Thousand Swords, Star-Plucking, ultimates) consume marks for multipliers.
   - Stagger **detonates** all marks: ×1.5 each, as bonus damage.
2. **Element reactions:**
   - The boss carries an *aura* (its element, overwritten by your last element skill for 6 s).
   - Applying a different element triggers a reaction on the five-phase cycle. Generating (生) pairs give buffs; overcoming (克) pairs give damage or control.

| Pair | Reaction | Effect |
|---|---|---|
| Wood → Fire | Wildfire | DoT ×2 for 6 s, boss healing −50% |
| Fire → Earth | Molten Ground | adds take 3%/s, poise +15 |
| Earth → Metal | Tempering | your next Burst ×1.6 |
| Metal → Water | Resonance | +15 HQ, cooldowns −1 s |
| Water → Wood | Renewal | heal 10% and cleanse 2 curses |
| Metal ⚔ Wood | Splinter | boss DEF/shields −30% for 8 s |
| Wood ⚔ Earth | Rootquake | interrupt the current cast (!), +25 poise |
| Earth ⚔ Water | Mire | casts +50% longer for 8 s |
| Water ⚔ Fire | Steam | boss accuracy −30% (stacks with Misty evasion) |
| Fire ⚔ Metal | Meltdown | shield takes ×3 for 5 s |

3. **Skill resonance (set-like):** having 3/5/7 skills of one element in the loadout grants a resonance bonus, and 3 skills of one role grants a role resonance. Examples: Metal 3 = Sword Marks max 7; Wood 5 = heals also cleanse; Break 3 = poise ×1.3.
4. **Tie-ins to realm gear** (on top of the v9.2 mechanics, which stay):

| Set | Raid tie-in |
|---|---|
| Misty | Defense skills grant +1 evade charge each |
| Sword | Break skills ×(1 + pierce), shield damage ignores the 20% rule for pierce share |
| Blood | Heal skills scale ×(1 + V/4), overflow shield cap 150% |
| Starfall | crits apply Star Marks, finishers crit at ×cd |
| Void | Interrupts also drain 10 poise-equivalent of Heavenly Pressure, Mirror halved, edict penalties −bypass share |

5. **Tie-ins to the cultivation path:**
   - **Dao Domain path:** Sword → crit riders on Metal skills; Thunder → reactions chain once; Void → shield pierce + Void Step cost −50%; Life → heals +50%, Undying Lotus CD −30 s; Karma → Karmic Echo ×2.
   - **Divine Physique:** Sword → Burst ×1.2; Thunder → Interrupt CD −20%; Blood → Heal-from-damage; Stillness → HQ regen +50%; Chaos → reactions ×1.5.
   - **Ascension keystones:** 2–3 map to raid riders.
6. **Example builds:**

| Build | Skills / gear | Plan |
|---|---|---|
| Sword-Mark burst | Metal ×4 + Star-Plucking + Sword set | stack marks → Stagger → Thousand Swords |
| Tide Controller | Water/Earth: Mire + Thunder Seal + Qi Tide | never lets a Judgement land |
| Immortal Bloodline | Blood set + Blood-Drinking + Spring Rain + Golden Bell | outlasts enrage |
| Five-Phase Sage | Five-Element Wheel + 1 skill per element + Chaos physique | reaction every 2 s |

---

## 6. Skill acquisition and progression

- **Obtained naturally, not handed out:**
  - Starting kit: Guard / Court-Breaking / Pure Heart (the v1 skills) + Sword Qi Slash.
  - **Imperial Edict Scrolls** (raid drops; the first clear of each band guarantees one), **skill manuals** in the Jianghu Market and **sect techniques** (sect reputation rewards, §10).
  - Ultimates come from band first-clears and from Legendary allies' teaching (bond 10).
- **Rarity of a copy:** Jade / Golden / Star / Primordial = ×1 / ×1.2 / ×1.45 / ×1.8 base multiplier. Higher rarities unlock the rider tier early. Duplicates become skill XP (never wasted).
- **Levels:** cost Court Seals + Merit, ×1.22 per level. Effect +8%/level (linear, uncapped). Riders at Lv 10 / 25 / 50 / 100 (e.g. Silencing Needle Lv 25: an interrupt refunds 50% CD).
- **Mastery:** using a skill in winning fights builds mastery ranks, giving +1% global raid damage per 10 ranks across all skills (uncapped, small, steady).

---

## 7. Automation: the Battle Scroll (戰卷)

- **Rules:** an ordered priority list, in the form "Cast **[skill]** when **[condition]** (and **[condition]**)". Evaluated top-down every 0.1 s; the first castable rule fires (respecting HQ, cooldown and GCD).
- **Conditions:**
  - Boss: casting {any / nuke / heal / summon}, cast remaining ≤ X s, shield up (and its element), poise ≥ X%, staggered, aura = element, marks of kind ≥ N, adds alive ≥ N, phase = N, enrage active.
  - Self: HP ≤ X%, HQ ≥ X, curse stacks ≥ N, possessed, buff X missing.
  - Other: skill X ready, time ≥ X s.
- **Rule slots:** 3 at unlock; +1 per "Court Tactician" achievement tier and per band first-clear, growing without a hard stop (practical UI of 16, scrolling). Every 4 rules beyond 8 also add a second AND-condition to each rule.
- **Presets:** 3 saved Scrolls (more via achievements). "Suggest Scroll" auto-builds a sensible chain from the loadout.
- **Fallback:** the v1 auto toggles become the default preset (Guard on nuke/reflect, Break on shield/heal, Purify on possession/HP < 35%).
- **Deterministic:** the same chain + loadout + party + level always gives the same result, so `simulateRaid` stays exact.
- *(final, decision 8)* **No offline raids for now.** Raids only run while the game is open (manual or Battle Scroll auto). No petitions.
- **Manual play:** hotkeys 1–8 + U. Casting manually on a telegraphed window gives a "Perfect" bonus (+20% effect on interrupts cast in the last 1 s of a cast), so active play is rewarded but not required.

---

## 8. Rewards — extremely beneficial to overall progression

### 8.1 Heavenly Mandate (天命): the account-wide, uncapped multiplier

M = Σ over bosses of (highest level cleared) + 5 × (edict heat bests / 100%). It is permanent and never decays. Every mode reads it through a new foundation part `raidMandate` (native to no mode, full strength like realm gear):

| Effect | Formula | M = 24 (6 bosses × L4) | M = 120 (L20) | M = 600 (L100) |
|---|---|---|---|---|
| ATK & HP everywhere | +0.01·M log10 | ×1.74 | ×15.8 | ×10^6 |
| Qi & spirit stones | ×(1 + 0.03·M) | ×1.7 | ×4.6 | ×19 |
| Tribulation essence | ×(1 + 0.02·M) | ×1.5 | ×3.4 | ×13 |
| Secret Realm spoils | ×(1 + 0.01·M) | ×1.24 | ×2.2 | ×7 |
| Heavenly Merit | ×(1 + 0.02·M) | ×1.5 | ×3.4 | ×13 |
| Dao Power | +0.25·M flat | +6 | +30 | +150 |

The rates are linear in levels, so progression is steady with no plateau. They are tunable in one constant block (`RAID_MANDATE`).

### 8.2 Per-clear rewards (all scale with level and edict heat, all uncapped)

- **Merit:** 400 · **1.30^(L−1)** · heat (no featured multiplier — final decision 2). Merit grows ×1.30 per level while the foe grows ×1.26, so each level pays clearly more per minute.
- **Court Seals:** 3 + L/2 (×heat).
  - Sinks: skill levels, ally cultivation (§10), relic reforging, 2 existing pills, and a new **Seal Exchange** that converts seals into realm keys, Tribulation marks, Forge levels (cost rises) and SR insight scrolls.
- **Imperial Edict Scrolls:** chance 10% + 1%/level, guaranteed on first band clears.
- **Cross-mode materials:**
  - Heavenly Peach (Ascension marks / physique XP).
  - Thunder Jade (Tribulation artifact awakening).
  - Star-Iron (Celestial Forge: +1 level per N, bypassing the stage gate once per M).
  - Court Jade (Dao Domain nodes −X% cost).
  - Realm Key Shards (5 = 1 SR key).
- **First clear of each level:** ×3 all of the above + Mandate. The first clear of each band adds 1 loadout or rule slot and an Edict Scroll.

### 8.3 Celestial Relics v2

- **3 slots:** Crown, Seal, Mirror. Old relics go into the first free slot.
- **Affix value** scales with **relic level = raid level it dropped at** (instead of DP), so harder raids give stronger relics without a cap.
- **Cross-mode affixes** (stronger than v1):
  - ATK & HP everywhere: +0.005·lvl log.
  - Qi / stones / essence / merit %.
  - SR spoils %.
  - Main-stage drop quality.
- **Raid-only affixes:**
  - +1 Battle Scroll rule.
  - Skill cooldowns −x%.
  - Stagger +x s.
  - The first interrupt of each phase costs 0.
  - +x HQ regen.
  - Reactions ×.
  - Allies +x% damage.
- **Reforge** (Court Seals) rerolls one affix. Salvage gives Seals + Merit. Pouch 24.

### 8.4 Weekly structure *(final: removed)*

- No featured boss, no weekly chest, no daily/weekly gating (decision 2). Every boss and level is open, and the reward for a clear is the same whenever you clear it.

### 8.5 Expected pacing (24993-type save)

- Today: all bosses at L4, about 1,000 Merit per win, 3/day (v2: unlimited).
- v2 start: L1 foe log 2.3 vs player about 2.05 (+skills ×3–6 effective).
- **Clear L6–10 per boss in week 1 → M ≈ 50:**
  - ATK & HP ×3.2 everywhere, qi ×2.5.
  - Merit per raid ≈ 400·1.3^8 ≈ 3,260 (×heat): 2–3× floors per minute.
- **Month 1, L20–30 → M ≈ 150:**
  - ATK & HP ×30, qi ×5.5.
  - Allies and skill levels carry further.
- These are targets for `tools/raid-sim.js` (see §12) to verify before tuning is locked.

---

## 9. Attempts and reset policy *(final)*

**No resets and no attempt limits** (decision 3). Every raid can be entered as often as you like; there are no petitions, no daily cap and no reset purchases. `RAID_RESET_POLICY`, `raidAttemptsLeft`, `resetRaidAttempts` and `NH_RAID_RESETS` are removed at R1. Rewards per clear already scale with level (Merit ×1.30/level vs foe ×1.26/level), so farming a low level is always worse than pushing, which keeps the pacing without a cap. No offline raids (decision 8).

---

## 10. The Jianghu (江湖) world tab — where allies are found

The idea: allies, manuals and many materials come from a living world instead of menus. It is a new top-level tab, **江湖 Jianghu** (the rivers and lakes).

### 10.1 Unlock and regions (scale with realm)

- **Unlock:** Core Formation (realm 3), one realm before the Secret Realms. The story beat: a wandering cultivator invites you down the mountain.
- **Everyday value:** the tab is useful long before raids (allies help in other modes), so allies exist before the raid screen needs them.

| Region (unlocks at) | Locations | Typical allies |
|---|---|---|
| Qingshi Village (Core Formation) | village square (quests, rescues), inn, small market | wandering swordsmen, village healers (Common) |
| Riverbend Market Town (Nascent Soul) | Grand Market, Bounty Board, Teahouse (rumours), Martial Hall | mercenaries, merchants' guards, rogue cultivators |
| Sect Mountains (Spirit Severing) | 4 sects: **Azure Sword Sect** (Metal), **Myriad Herb Valley** (Wood), **Burning Sun Palace** (Fire), **Frost Moon Pavilion** (Water); plus the demonic **Blood Lotus Cult** (Earth/blood, reputation trade-off) | disciples → elders → sect masters |
| Imperial Capital (Immortal Ascension) | Imperial Court, Grand Auction, Scholar Academy, Arena | generals, court sages, assassins |
| Isles of the Immortals (Dao Seeking) | floating isles, hermit caves, dragon palace | Legendary hermits, dragon kin |
| Heavenly Gate Outskirts (NH unlocked) | gatehouse of the Court | celestial deserters, Immortal-rarity allies |

**Scaling (J1):** each region has a fixed realm. Prices, contract levels, rewards and heroes' starting realms follow it (×1.4 taels per region realm), and the tael trickle follows *your* realm and stage frontier. Higher regions have better stock and rarer allies. Old regions stay useful through reputation ladders and board levels that rise with every hard contract done (uncapped).

### 10.2 Currencies and reputation

- **Silver Taels (銀):** earned from main stages (trickle ∝ stage), bounties and quests. Spent in markets, inns and ally gifts.
- **Reputation** per faction: Common Folk, Merchant Guild, each sect, Imperial Court, Heavenly Court.
  - Ranks: Stranger → Known → Friendly → Honoured → Revered → Exalted → then endless numbered ranks, with no cap.
  - Ranks unlock recruits, stock and sect techniques.
  - Joining one sect gives a membership bonus. The **Blood Lotus** reputation lowers the righteous sects' reputation (a choice, but respec-able).
- **Renown (名望):** global, the sum of all reputation ranks. It gates Legendary recruitment and adds a foundation part (+0.005 log ATK & HP per rank, everywhere; J1).

### 10.3 Locations and activities

- **Market:** rotating stock every 4 h with offline catch-up. Sells:
  - realm materials, pills, **skill manuals** (raid skills and ally techniques);
  - "rumour" tickets that reveal where a specific ally can be found;
  - for Merchant rep: SR key shards and Forge Star-Iron at rising prices.
- **Inn / Teahouse:** 1–3 **wandering heroes** at a time (rotate every 6 h). You can:
  - talk (bond +),
  - duel (a win raises respect: +recruit chance),
  - buy a round (Taels).
  - Rumours point to hidden quests.
- **Bounty Board:** timed contracts (J1: 15 min / 1 h / 4 h) done by *sending allies* (idle). Pays Taels, reputation, materials and sometimes an ally lead. Success chance comes from party power vs contract level; it is deterministic, and the result is shown up front.
- **Sects:** join or befriend. **Sect missions** (daily, send allies or do a short fight using the raid engine at low stakes) earn sect reputation. At ranks you recruit disciples → elders, and learn the sect's techniques (raid skills + an ally skill upgrade).
- **Villages and towns:** quests with small branching choices (help / ignore / demand payment → reputation shifts), **rescues** (a free Common/Rare ally), bandit camps (mini-fights).
- **Travel events:** moving between regions takes real minutes (idle) and rolls a seeded event: an ambush, a stranger in need, a ruined cave (manual or material), a meeting with a Legendary on their "path".
- **Arena (Capital):** an uncapped ally ladder (J1: foe power 5 + 0.4·rank vs your best three; a win pays 150·1.4^foe taels + Imperial reputation; the raid engine replaces the power check in R2). No weekly placement (decision 3).

### 10.4 Allies

**Roster (J1, built): 24 named allies**, each with a portrait (reused art) or an ink-seal glyph, a backstory, a trait, a signature skill and a **recruitment path** (affinity + a gift, a duel, a reputation rank, renown, bounties done, an arena rank, or a rescue quest).

| Rarity (step / m) | Count | Allies (where) | Starting realm |
|---|---|---|---|
| Common (0 / ×1) | 5 | Old Man Mo (rescue), Chen Dali, Ling Feng (duel), Granny Hu (Qingshi inn), Little Yu (Riverbend rescue) | 2–3 |
| Rare (0.3 / ×1.25) | 7 | Guo Tiezhu, Su Wan'er, Fang Hu (Riverbend), Lin Qingyi, Bai Zhi (sects), Captain Zhao (rescue), Scholar Wen (Capital inn) | 4–6 |
| Epic (0.6 / ×1.6) | 6 | Hua Yan, Yue Lingshuang (sect elders), Xue Wuya, Mei Ji (black market, demonic), Yan Shisan (arena rank 10), Lady Liu (Imperial Revered) | 7–8 |
| Legendary (1.0 / ×2.1) | 4 | Gu Hanshan (Blood Lotus Exalted, demonic), Ao Lie (rescue), Bai Suzhen, Iron-Crutch Li (Isles) | 8–9 |
| Immortal (1.5 / ×2.8) | 2 | The Jade Rabbit, Tianshu (Heavenly Gate) | 11 |

- **Roles:** Vanguard (draws 50% of boss hits, taunts adds), Blade (damage, marks), Healer (heals, cleanses), Sage (interrupts, breaks), Strategist (buffs, HQ for you).
- **Element:** one of the five; it matters for reactions.
- **Each ally has:**
  - a **signature skill** that combos with yours (they cast it on their own cycle or when your Battle Scroll calls "Ally: signature");
  - a **passive**;
  - a **Jianghu trait** (bounty bonuses, shop discounts, travel luck).
- **Examples:**
  - **Lin Qingyi** (Rare, Blade, Metal, Azure Sword disciple) — *Falling Leaf Sword*: applies 2 Sword Marks; passive: your Metal skills cost −5 HQ. Recruit at Azure Sword *Friendly* + her "lost sword" quest.
  - **Old Man Mo** (Common, Healer, Wood, village herbalist) — *Bitter Tea*: cleanses 3 curses, heals 10%; trait: herb bounties +50%.
  - **Hua Yan** (Epic, Sage, Fire, Burning Sun elder) — *Sunfire Seal*: interrupt + Flame Mark (with your Wood skills = Wildfire). Needs Burning Sun *Honoured* and a duel win.
  - **Captain Zhao of the Border Army** (Rare, Vanguard, Earth, Capital) — *Shield Wall*: absorbs the next Judgement for the party.
  - **Bai Suzhen, White Serpent** (Legendary, Strategist, Water) — *Tide of Leifeng*: +30 HQ to you, boss Mire 6 s; bond 10 teaches the **Undying Lotus** ultimate.
  - **Ao Lie, Third Prince of the Dragon Palace** (Legendary, Blade, Water) — found in the Isles; he reacts with Ao Guang's raid (a bonus line and ×1.25 damage there).
  - **The Jade Rabbit** (Immortal, Healer, Wood, Heavenly Gate) — a revive-once aura.
  - Plus Blood Lotus Cult allies (strong, but they cost righteous reputation).
- **Party use:**
  - Raids (R2+): 2 ally slots (+1 at the Imperial band). Each ally brings its raid profile `jhAllyCombat` (built in J1): ATK/HP logs from **its own realm** (1 + E·log10 3 each, so ×3 per realm), its realm-treasure worth and mechanics, role, element and signature skill.
  - Allies also go on bounties, sect missions and black-market jobs, fight in the Arena, and clear quests.
  - **Every other mode *(final, decisions 11–12)*:** 3 **Residence** slots give each resident's passive everywhere (numbers in §10.9), and one **Companion** gives one support action per fight in Tribulation, Nine Heavens (Ascent and raids) and Secret Realms. Stage fights (1–3 blows, replayed by the estimators) get residents only; a support action would be noise there.

### 10.5 How allies grow *(final, decision 13: the ally's own realm)*

- **Strength E** (in realm units) = ally realm + progress (0–1) + rarity step (Common 0, Rare 0.3, Epic 0.6, Legendary 1.0, Immortal 1.5) + 0.02·bond level + gear (tier/600 per realm treasure, 0.05·rarity for stage gear). **E never reads the player's power**: allies are not a % of you.
- **Recruits arrive at their region's realm:** Qingshi heroes at realms 2–3, Riverbend 3–5, Sect Mountains 5–8, Capital 6–8, Isles 9, Heavenly Gate 11.
- **Cultivation, uncapped:** allies train on their own, online and offline (within the offline cap). A full realm takes 1800·1.45^r s of training (realm 3: 1.5 h, realm 6: 4.6 h, realm 9: 14 h, realm 12: 43 h).
  - Speed ×(1 + 5%·bond) × 1.25 in a residence × (1 + sect/passive training bonuses) × ½ while on a task.
  - At progress 1 a **breakthrough rite** costs 200·1.6^r taels plus (2 + r) regional materials (each missing one costs +100·1.6^r taels instead). Progress banks up to 2, and the overflow carries into the new realm.
  - Pills: Marrow-Washing (2 h), Jade Essence (8 h), and from the black market the Blood Essence (12 h, 20% heart demon: −1 bond level) and the Soul-Devouring Pill (instant breakthrough, −1 bond level).
- **No cap:** realms go past the named list ("Dao Ancestor +n"). An ally can pass you; support scales ×1.25 per realm above you.
- **Bond (緣):** level = ⌊ln(1 + 0.4·bx/30) / ln 1.4⌋, with no cap. It is raised by the companion slot (+1 bx per minute), bounties (+dur/120), arena wins (+5), wine (+15) and tea (+50). Each level gives +5% training speed and +0.02 E.
- **Gear *(final, decision 15)*:** any item goes on an ally (weapon/armor/talisman). Realm treasures count their **full tier** (in E) and their **full realm effect** (their mechanics in the ally's support action and raid profile). This touches neither your stage-drop comparisons nor auto-sell, because the item leaves your bag.
- **Ally skill levels / manuals:** manuals are collected now (market, black market, quests) and kept in `jh.manuals` for the R-phase skill system.

### 10.6 Idle and automation

- Bounties, sect missions, travel and market restock all run offline with deterministic results.
- An auto-dispatch toggle (unlocked by achievement) re-sends allies to their best bounty.
- Inn heroes and rumours rotate on real time. A "Jianghu news" digest on return lists what happened.

### 10.7 Rewards to overall progression *(final, decision 11: the whole game)*

- **Residents** (§10.9): ATK/HP everywhere through the shared power profile (the foundation part `jianghu`, full strength in every mode like realm gear), or qi / spirit stones / essence / Merit / taels / training as multipliers.
- **Sect membership** (one at a time, ×(1 + 0.1·rank in that sect), uncapped):

| Sect | Passive everywhere |
|---|---|
| Azure Sword | +20% ATK |
| Myriad Herb Valley | +25% qi, allies train 25% faster |
| Burning Sun Palace | +25% Tribulation essence, +10% ATK |
| Frost Moon Pavilion | +20% HP, +15% spirit stones |
| Blood Lotus Cult (demonic) | +50% ATK, allies train 50% faster, the Heart-Burning Blood Art, the black market (§10.10) |

- **Renown** = the sum of positive faction ranks: +0.005 log10 ATK & HP per rank, everywhere (in the `jianghu` part).
- **Companion support** in Tribulation, Nine Heavens and Secret Realms (§10.9).
- **Goods:** regional alchemy materials, pills, Realm Keys (Merchant Honoured), Court Seals and Heart Demon Crystals (black market), manuals.
- **12 achievements + the endless "Ten Thousand Contracts"** card (+2% qi, +3% stones per rank). They pay the existing achievement rewards (qi, stones, essence, Merit, SR loot).

### 10.8 Jianghu UI (1920 px)

```
┌ 江湖 Jianghu ─────────────────────────────────────────────────────────────────────────────┐
│ Region tabs: [Qingshi Village] [Riverbend Market] [Sect Mountains] [Capital] [Isles] [Gate] │
│ Taels 12.4K · Renown 37 · Travel: → Sect Mountains 03:12                                   │
├──────────────── map / location cards (60%) ───────────────┬── right column (40%) ──────────┤
│  ink-wash region map, clickable location seals:           │ Location panel:                 │
│  [市 Market] [棧 Inn] [榜 Bounties] [門 Sects] [村 Quests] │  Inn: 2 wandering heroes        │
│  each seal shows a badge (new stock / heroes / done)       │  (portrait, rarity, role, elem, │
│                                                            │   Talk / Duel / Buy a round)    │
│  Reputation strip: Common ▮▮▮▯ · Merchant ▮▮▯ · Azure ▮▯  │ Bounty list with timers         │
├──────────────── Allies (bottom band) ──────────────────────┴────────────────────────────────┤
│ roster cards: portrait · name · rarity · role/element · bond ♥7 · power 62% · status        │
│ (Idle / On bounty 1:20 / Residence / Raid party)   [Gift] [Gear] [Cultivate] [Assign]       │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 10.9 Residences and the Companion — J1 numbers *(final, decision 12)*

**Residence passive** of one ally = base × rarity m × (1.5 if demonic) × 1.3^E.
- Bases: ATK 4%, HP 4%, qi 5%, stones 5%, essence 4%, Merit 4%, taels 10%, training 5%.
- ATK/HP residents enter the power profile as log10(1 + v) in the `jianghu` part. The other keys multiply `getQiMultiplier` / `getStoneMultiplier` / `getEssenceMultiplier` / `getMeritMult` / the tael rate.
- Each mode shows a "江 Jianghu allies" line (Martial Trials, Tribulation, Nine Heavens, Secret Realms) next to the realm-gear line, and the Path breakdown lists the part.

ATK/HP resident by ally strength E:

| Ally realm (E) | Common ×1 | Rare ×1.25 | Epic ×1.6 | Legendary ×2.1 | Immortal ×2.8 |
|---|---|---|---|---|---|
| 3 | +8.8% | +11.0% | +14.1% | +18.5% | +24.6% |
| 5 | +14.9% | +18.6% | +23.8% | +31.2% | +41.6% |
| 7 | +25.1% | +31.4% | +40.2% | +52.7% | +70.3% |
| 9 | +42.4% | +53.0% | +67.9% | +89.1% | +118.8% |
| 12 | +93.2% | +116.5% | +149.1% | +195.7% | +260.9% |
| 15 | +204.7% | +255.9% | +327.6% | +430.0% | +573.3% |
| 20 | +760% | +950% | +1216% | +1596% | +2129% |

On the real 10258 save (True Immortal, realm 8), Yan Shisan (Epic Blade, realm 8) as resident gives +61% ATK, Gu Hanshan (Legendary demonic, realm 8) +134% HP, and Mei Ji (Epic demonic) +88% qi. That is Δ0.21 / 0.37 log ATK / HP, identical in all four modes.

**Companion support action**: s = m × 1.25^(E − your realm) × the ally's own realm-treasure worth (10^(mech+Void) logs, ATK side for Blade/Strategist, HP side otherwise).

| E − your realm | Blade opener (Common / Legendary) | Healer heal once < 50% | Vanguard blows absorbed | Sage ward, first 12 s | Strategist damage |
|---|---|---|---|---|---|
| −3 | 3.1% / 6.5% | 12.8% / 26.9% | 1 / 2 | −15% / −32% | +13% / +27% |
| 0 | 6.0% / 12.6% | 25% / 53% | 2 / 4 | −30% / −63% | +25% / +53% |
| +3 | 11.7% / 24.6% | 49% / 100% | 3 / 7 | −59% / −85% | +49% / +103% |
| +6 | 22.9% / 48.1% | 95% / 100% | 6 / 12 | −85% | +95% / +200% |

Caps: opener 60%, heal 100%, 12 blows, ward 85%. The Strategist is uncapped. The support is an in-fight mechanic only and is never added as stats, so nothing is counted twice (a test pins that choosing a companion leaves the power profile unchanged). A companion away on a bounty gives no support.

### 10.10 The demonic path (Blood Lotus Cult) — J1 numbers *(final, decision 14)*

**Rewards:**
- Membership (from Known) gives +50% ATK everywhere and +50% ally training, ×(1 + 0.1·rank).
- The **Heart-Burning Blood Art** in every fight: pay 10% HP at the start for +(40% + 10%·rank) damage (an HP-for-power sacrifice).
- The **black market** (Blood Lotus Known+) sells Blood Essence / Soul-Devouring pills, Forbidden Manuals, Stolen Court Seals and Heart Demon Crystals at ×1.5 prices. Its jobs pay a random ×0.3/0.5/0.8/1/1.2/1.6/2.2/3 (mean ×1.33) on a base 6 realms high.
- Three demonic allies (Xue Wuya, Mei Ji, Gu Hanshan) have ×1.5 residence passives.
- Dark quest choices pay 2–3× the taels.

**Risks:**
- Every Blood Lotus gain costs each righteous faction (4 sects + Imperial Court) 50% of it and adds the same to **infamy**.
- Righteous allies whose bond is below your Blood Lotus rank **leave** when the rank rises to Friendly+ or when you join. Their gear stays with them, and they return after atonement.
- Righteous heroes and quest rescues **refuse** members and anyone at Friendly+.
- Travel: **righteous bounty hunters** ambush with chance min(60%, 20% + 5%·rank) at power region realm + 1 + 0.5·rank. A win pays +300·1.4^realm taels and +20 Blood Lotus; a loss costs 15% of your taels. In the test, 120 arrivals at rank 4 gave 47 ambushes (28 won).
- **Qi deviation / heart demons:** 8% per arrival and 5% per bounty for members, 10% per black-market job. The result is either −25% ATK & HP everywhere for 10 minutes or an ally losing 30% of a realm's progress.
- **Atonement** (at any time): 400·2^rank Merit once the Nine Heavens are open, otherwise 2000·1.4^realm·(1 + rank) taels. It clears Blood Lotus rep and membership and returns all infamy to the righteous factions.

### 10.11 J1 implementation notes (v9.3)

- **Code:** game.js "Jianghu 江湖 (v9.3, phase J1)" block (tables `JH_*`, all rules; UI-free). ui.js `renderJianghu` / `jhAllyHtml` (event delegation via `data-jh`). index.html `#view-jianghu`, `#jh-ally-modal`, stat-line hosts `main-jh` / `trib-jh` / `nh-jh` / `sr-jh`. style.css `.jh-*`.
- **Save (v9, defaults):** `jh { unlocked, unseen, seed, clock, taels, region, travel, visited[], rep{}, infamy, member, allies{id: {realm, prog, bx, gear{weapon,armor,talisman}, left}}, res[3], comp, aff{}, talk{}, duels{}, rumour{}, quests{}, boards{}, brank{}, bounties[], mkt{}, items{}, manuals{}, arena, devT, news[], stats{} }`. `loadJh` sanitizes every field (junk → finite defaults, unknown ids dropped). Older saves get a locked block that opens on the first check at Core Formation+.
- **Time:** `jhAdvance(state, dtEco, dtTime)` runs from `tick` and from `applyOffline`. The tael trickle, training and companion bond use the capped offline seconds. Bounty, travel, deviation and market timers use the full absence. Raids never run offline (decision 8).
- **Determinism:** seeded `jh.seed` rolls; market stock (4 h windows) and inn rotation (6 h) are hashed from `jh.clock`.
- **Fight hooks:** `jhsInit` at fight start (`startTribFight`, `nhMakeFight` (Ascent, raids, offline NH), `srStartFight`), `jhsOut` after the realm-gear `fxOut`, `jhsIn` before `fxIn`. A fight restored from a save re-creates the spec lazily, without the opener or HP cost.
- **Raid plug-in (R2):** `jhAllyCombat(state, id)` → { E, JP, atkLog, hpLog, fx, role, elem, sig, rar }. Signature skills are defined per ally (`sig.id/name/desc`). Bounty and Arena "party power" = log2 Σ 2^JP.
- **Tests:** the smoke block "Jianghu 江湖 (v9.3, J1)" (37 checks). `tools/jianghu-shots.js` writes screenshot-jianghu-main / -inn / -ally / -trib.png (Firefox 1920×1080, file://).

---

## 11. Raid screen layout (1920 px)

```
┌ 庭 Court Raids ───────────────────────────────────────────────────────────────────────────┐
│ Roster: [將 Erlang L12★] [母 Queen L9] [雷 Leigong L10] [紫 Ziwei L7] [哪 Nezha L4] [龍 Ao L5]│
│ All bosses & levels open · Edicts: Iron Court + Haste (optional heat) · Mandate M 14      │
├── Boss (38%) ─────────────────┬── Party & hotbar (34%) ────────┬── Battle Scroll (28%) ─────┤
│ portrait · phase pips 1–4      │ You: HP ▮▮▮▮▯  HQ ▮▮▮▯ 64      │ Preset: [Tide Controller ▾] │
│ HP bar (phase marks) + shield  │ shield · curses ☠3 · buffs     │ 1 Thunder Seal  if casting  │
│ POISE ▮▮▮▯  → STAGGER          │ Allies: Lin Qingyi ▮▮▮ (Blade)  │    nuke & ≤1.5s            │
│ CAST: 雷 Judgement ████▒ 1.8s │         Old Man Mo ▮▮▮ (Healer) │ 2 Court-Breaking if shield  │
│ adds: ● ● ○   aura: 水 Water   │ Marks on boss: 劍×3 雷×1        │ 3 Pure Heart if curses ≥4   │
│ Edicts: Iron Court · Haste     │ Hotbar: [1][2][3][4][5][6][U]   │ 4 Thousand Swords if marks≥3│
│ Timer 1:42 · enrage at 2:30    │ (cooldown sweeps, cost, key)    │ [+ rule] [Suggest] Auto ☑   │
├── Level: ◀ 12 ▶  heat +50%  Expected: Merit 29K · Seals 27 · Mandate +1 (first clear) ──────┤
│ [Enter the Court]  [Sim ▶ predict: win 131s]   Log (last 8 lines)                          │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Loadout** is a modal / side sheet: skill pool grid filtered by role/element, resonance counters, drag to slots.
- **Relics** move to a 3-slot strip in the NH header.
- Everything must fit at 1920 × 1080 without horizontal overflow (browser-check pins this), and collapse to 2 columns ≤ 1280 px.

---

## 12. Save, migration, tests and build order

**Save:** keep **v9**. New sub-blocks have defaults: `nh.raid2 { lv{}, best{}, edicts, loadout[], ult, scrolls[], presets[], skills{} }`, `jh { … }` (built in J1, see §10.11) and `nh.relics2` slots.

**Migration *(final, decision 9)*: reset raid data.**
- At R1, old raid fields (`raidLv`, `raidDay`, `raidAttempts`, `raidResets`, the live `raid`, `raidAuto`) are **cleared cleanly** on load; every boss starts at v2 L1 with no Mandate credit. No "Veteran" bonus.
- Old relics stay (they go into relic slot 1) — they are items, not raid progress.
- The save stays v9 and loadable; tests assert no NaN/Infinity after the reset on the 10258/4031/24993 saves.

**Tests:** smoke tests for timeline determinism, each counter (interrupt, break, stagger, cleanse, sweep), HQ economy, reactions table, resonance, Battle Scroll conditions, the offline sim equal to the live sim, Mandate reading into every mode, reward monotonicity (L+1 pays more per minute than L at the same win rate), the no-cap check, and the migration from the 10258/24993 saves. Plus browser-check / Firefox checks for both tabs at 1920 and 1024, and `tools/raid-sim.js` for pacing tables.

**Build phases** (each shippable, tests green, zip):
- **J1 — Jianghu core (BUILT, v9.3):** the full tab (6 regions, market, inns, bounty board, villages/quests/rescues, travel events, arena, 5 sects incl. the demonic Blood Lotus + black market), Silver Taels / uncapped reputation / Renown, 24 allies with realms, roles, elements, signature skills, backstories, recruitment paths, bond, cultivation and gear (incl. realm treasures), 3 Residence slots + 1 Companion support action in every blow-by-blow mode, offline bounties/training, 12 achievements + 1 endless, UI, save, tests. See §10.11.
- **R1 — Raid engine v2:**
  - timeline/telegraphs, cast bar, poise/stagger, adds, curses, soft enrage;
  - 6 bosses, bands, new level curve + migration;
  - HQ resource; 12 skills, 4 slots; hotbar UI.
- **R2 — Party:**
  - allies in raids (2 slots), ally AI, signature skills;
  - sect missions using the raid engine;
  - Jianghu regions 4–5, 14 more allies (Epic/Legendary).
- **R3 — Combos:** marks, element reactions, resonance, realm-gear and cultivation-path tie-ins, the remaining 12 skills + ultimates.
- **R4 — Battle Scroll** automation, presets, "Suggest" (no offline raids, no petitions — final).
- **R5 — Rewards:** Mandate foundation, relics v2 (3 slots, level-scaled, raid-only affixes, reforge), cross-mode materials + Seal Exchange.
- **R6 — Progression polish:** skill rarities/levels/riders/mastery, ally cultivation and gear gifting, Arena, Immortal allies, achievements (below), balance pass, README, screenshots.

**Achievements (new):**
- Court Tactician I–III (Battle Scroll rules 5/8/12 used → +rule slots).
- Perfect Interrupt (50 last-second interrupts).
- Breaker of Courts (Stagger 100 times).
- Five-Phase Adept (all 10 reactions).
- Bands: Audience / Tribunal / Imperial / Celestial / Primordial first clears (loadout slots, edict slots).
- Heaven's Mandate endless (M ranks).
- Sworn Brothers (bond 10 with 3 allies).
- Friend of the Jianghu (Exalted with any faction).
- Wanderer (visit all regions).
- Bounty Hunter endless.
- Edict Breaker (clear with 4 edicts).

---

## 13. Design questions (with recommended answers)

> **Answered.** The user's final decisions are in §0 and override the recommendations below where they differ (notably 2, 3, 8, 9, 12, 13, 14 and 15). The original recommendations are kept for the record.

1. **Should raid skills replace basic-strike damage, or add to it?**
   *Recommend:* skills deliver about 70% of damage at equal skill level, and basic strikes feed HQ. Otherwise the loadout doesn't matter.
2. **Boss choice vs daily rotation?**
   *Recommend:* all bosses selectable at any time. The daily featured boss pays ×2 and the weekly edict pair adds a chest. This gives variety without locking anyone out.
3. **Reset policy?**
   *Recommend:* Court Petitions (1 per 4 h, bank 12, overflow → Merit). Losses under 50% progress are free. Extra entries cost Tribulation Essence at a linear, uncapped price, which removes today's hard 3/day reset cap.
4. **How strong should the Heavenly Mandate be?**
   *Recommend:* +0.01·M log ATK & HP everywhere, plus qi/stones +3%·M, as in the §8.1 table. That is about ×3 in the first week and ×30 in the first month for a 24993-type save. It is linear and uncapped, and it becomes the main reason raids help overall progression.
5. **Difficulty curve per level?**
   *Recommend:* foe ×1.26 per level (0.10 log) vs Merit ×1.30, plus mechanic bands every 10–30 levels. Higher levels always pay more per minute, and nothing scales with the player.
6. **Deterministic or random mechanics?**
   *Recommend:* deterministic timelines per boss/phase/band, and seeded rolls only for loot. Automation and offline sims then match live play exactly.
7. **Battle Scroll limits?**
   *Recommend:* 3 rules at unlock, growing through achievements and band clears without a hard stop (the UI scrolls past 16), plus up to 3 presets and "Suggest". No per-rule cooldown tricks beyond the global cooldown.
8. **Offline raids?**
   *Recommend:* yes, for already-cleared levels only: 75% efficiency, consuming petitions, no first-clear bonuses offline. Frontier pushes stay active play or online auto.
9. **Save version?**
   *Recommend:* stay on v9 with defaulted sub-blocks and a loss-free migration (old raid levels → first-clear credits and Mandate). It has worked for every v9.x step, and the tests assert v9.
10. **Relic slots and scaling?**
    *Recommend:* 3 slots. Affixes scale with the raid level the relic dropped at (not DP), with raid-only affixes (rules, cooldown, stagger, HQ) and reforging with Seals.
11. **Where does the Jianghu unlock, and should it be built before raids?**
    *Recommend:* Core Formation (realm 3), built first (phase J1). Allies are then found naturally long before the raid screen uses them, and the tab helps early and mid game too.
12. **How much should allies help outside raids?**
    *Recommend:* a small amount: 3 Residence slots giving passives everywhere (about +3–10% each, rising with bond) and one support action per fight in SR/NH/Tribulation. Allies stay a raid/Jianghu system, not a new main multiplier.
13. **Ally power model?**
    *Recommend:* relative to the player (player NH log + log10(rarity base 0.35–0.85) + bond/realm/gear growth, uncapped). Commons never become useless, and raised allies can surpass you. Nothing scales to erase progress.
14. **The demonic faction (Blood Lotus) trade-off?**
    *Recommend:* keep it. Its reputation lowers the righteous sects' by 50% of gains, and a Merit-priced "atonement" respec exists. It is a real choice without permanent lock-out.
15. **Spare realm treasures as ally gear?**
    *Recommend:* yes. Allies take tier temper plus 50% of a treasure's realm effect, which gives surplus SR drops a use without touching the player's stage-drop comparisons or auto-sell logic. Auto-sell could offer "gift to ally" first.
16. **Art?**
    *Recommend:* reuse existing portraits and seal glyph fallbacks for launch (as raids do today), and add ally/boss art later. The ink-seal fallback already looks intentional.


---

## 13. R1–R6 implementation notes (v9.4) and deviations from the plan

**Built:** R1 engine (fixed scripts, pathways, telegraphs, poise/Stagger, adds, shields, enrage), R2 party (`jhAllyCombat`), R3 24 skills + 4 ultimates, HQ, marks, reactions, resonances, R4 the Battle Scroll (presets, Suggest, uncapped growth), R5 rewards (Mandate in every mode, relics ×3 slots, materials, first clear ×3, weekly chest, Treasury, Seal Exchange), R6 UI (parchment, 1920 px Firefox) + achievements + `tools/raid-sim.js`.

- **Code:** game.js "Court Raids v2" block (`RAID_*` tables, `raid2`, `startRaid`, `raidFightStep`, `simulateRaid`, `raidMaxLevel`, `raidSuggest`, `raidMandateFx`, rewards/relics); ui.js `buildRaids` / `renderRaids` (`r2*` helpers, build modal `#r2-build-modal`); index.html `#nh-pane-raids .r2`; style.css `.r2-*`.
- **Save (v9):** `nh.r2 { v:2, best{}, heat{}, bestT{}, sel, lv{}, edicts[], loadout[], ult, party[], presets[3], preset, auto, skills{id:{lv,rar,xp,m}}, jade, week, last, stats{} }`, `nh.relicSlots`. The old raid keys are dropped once; a live raid is never saved; junk `r2` is repaired.
- **Tests:** the smoke block "Court Raids v2 (v9.4) + ally cultivation realms"; 772 checks in all.

**Deviations (tuning knobs, flagged for review):**
1. Foe level curve: log L1 = −0.6 (plan 2.3), +0.10 per level, so the starter kit clears L1 at unlock (the real 10258 save wins 5 of 6 L1 bosses in 64–96 s; Nezha is lost at 73%).
2. Element resonance tiers at 2/3/4 skills (the plan's 3/5/7 cannot be reached with 24 skills and 8 slots).
3. The weekly chest is a non-gating bonus (`RAID_WEEKLY.on` toggle).
4. Ultimates cost 60 HQ (plan 100). Damaging skills splash 30% onto the first add. Boss nukes are scaled ×0.6.
5. Ally raid power: 0.08 log per E (a tuning knob). Relic "all" affixes use the grade multiplier.
6. The Heavenly Mandate is additive and linear (+3% qi/stones, +2% essence/Merit per M …): strong at high M. Worth a review.
7. Pathway spread: xiwangmu and ziwei ~20% (target ≤ 15%). A good build at parity clears in ~80–100 s (target ~120 s).
8. Star-Iron was renamed **Heaven-Forged Iron** (鍛) to avoid clashing with the existing ore.
9. Deferred: sect missions run through the raid engine; Ascension keystone riders.
10. **Ally realms (user feedback):** allies use the player's realm ladder (same names, including post-Dao-Origin realms) with four minor stages (Early/Middle/Late/Peak). The player has no minor stages in game, so the stages exist only for allies. Allies gather qi toward the next stage. The major breakthrough costs taels + materials and can fail from Immortal Ascension on: 60% + 5%/bond level + 20% per earlier failure; a failure refunds half the taels and leaves progress at 0.9. E = realm + progress, so all formulas are unchanged; old E values migrate to the nearest realm/stage.
