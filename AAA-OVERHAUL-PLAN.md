# AAA Quality Overhaul Plan — Idle Cultivation

Status: **approved 2026-12-13; Phases 1, 2, 4 and 5 shipped (see sections 5–9; Phase 3 art samples in review).** The audit below describes the build before Phase 1.
Baseline: commit `20996d2` (published to GitHub Pages), save `v9` (`SAVE_VERSION 9`).
Audit: headless Chromium at 1920×1080 over `file://`, using `test-fixtures/user-save-10258.txt`. For the raid and Jianghu shots, raids were unlocked (`nh.best` set to 60) and 7 allies were recruited, because the raw 10258 save hasn't unlocked raids and has no allies. Screenshots are in `/tmp/aaa-audit/` (outside the repo).

## 0. Summary

The game already has a strong, consistent identity: sumi-ink on parchment, one shared combat engine across every mode, and the InkFX layer (damage numbers, ink VFX, procedural skill icons, telegraphs). What still makes it feel like a polished indie prototype rather than AAA:

- Every fight is shown as a **static portrait card with HP bars**. Nothing moves except the FX overlays.
- Many screens are **walls of small text**: the Path of Cultivation power table, the Tribulation Paths of Growth and Arsenal, the raid Battle Scroll with its dropdown rows, and the Secret Realm cards.
- **Art is reused or missing.** All 6 Court Raid bosses use Tribulation art that has the Tribulation boss's name painted on it. 12 of the 24 Jianghu allies reuse enemy or boss art, and the other 12 show only a glyph. There are no backdrops, no player or companion figures, no favicon and no audio at all.
- There are **no transitions** between tabs or modals, and the header resource chips have low-contrast labels.

The plan has 5 phases. Each one ships to GitHub Pages on its own, is purely presentational or client-side, and leaves v9 saves byte-compatible.

---

## 1. Current state audit

### 1.1 Files and sizes

| File | Size | Lines | Notes |
|---|---|---|---|
| `index.html` | 53 KB | 713 | No `<link rel="icon">`, no manifest, no `theme-color`. 3 scripts: `game.js`, `fx.js`, `ui.js`. |
| `style.css` | 214 KB | 2,150 | About 40 CSS custom properties. Torn-edge masks are **inlined as base64 data URIs** (10 references), so `file://` works. 33 `@media` blocks, including 8 for `prefers-reduced-motion`. 41 `@keyframes`. Only 31 `transition` declarations, so most state changes are instant. |
| `game.js` | 690 KB | 9,098 | Engine, data and save migration. `SAVE_VERSION = 9`. Exposes the render-only VFX event queue (`vfxOn`/`vfxDrain`). |
| `ui.js` | 304 KB | 3,797 | All rendering, mostly by rebuilding `innerHTML` (103 uses). Game loop and autosave run on `setInterval`. |
| `fx.js` | 26 KB | 280 | `window.InkFX`: floating numbers, ink VFX, hit feedback, icons, telegraphs. No assets and no audio. |

### 1.2 Assets (`assets/`, 43 files, 4.8 MB)

| Class | Count | Size / format | Notes |
|---|---|---|---|
| Stage enemy portraits (`assets/enemies/`) | 17 | 800×450 JPG, ~116–140 KB | Sumi-ink style with a **baked-in name banner**. |
| Tribulation boss portraits (`assets/tribulation/`) | 8 | 800×450 JPG, ~128–144 KB | Beautiful, with baked-in name banners. **Reused** by Nine Heavens lords, Secret Realm foes and **all 6 Court Raid bosses**. |
| Secret Realm lord portraits (`assets/secret/`) | 5 | 800×450 JPG, ~104–108 KB | Dedicated, coloured, no banner. The best-looking set. |
| UI textures (`assets/ui/`) | 7 | WebP/PNG, 12–96 KB | brush, enso, paper-tile, parchment, ribbon, splatter, torn-mask. |
| Fonts (`assets/fonts/`) | 4 + licence | WOFF2, ~190 KB | Caveat Brush, Caveat, Crimson Text regular and bold. CJK glyphs fall back to system fonts (Noto Serif CJK / SimSun), so Chinese characters look different on Windows than on Linux. |
| Contact sheet (`assets/enemies-contact.jpg`) | 1 | — | Dev reference, not used by the game. |

**Court Raid bosses reuse Tribulation art, including its caption:**

| Raid boss | `art` index | Portrait shown | Caption baked into the art |
|---|---|---|---|
| Erlang Shen | 1 | myriad-sword-sovereign | "Myriad Sword Sovereign" |
| Queen Mother of the West | 2 | thornvine-ancestor | "Thornvine Ancestor" |
| Leigong, Duke of Thunder | 0 | nine-heavens-thunder-cloud | "Nine Heavens Thunder Cloud" |
| Ziwei, Purple Star Emperor | 7 | heavenly-dao-arbiter | "Heavenly Dao Arbiter" |
| Nezha, Lotus Prince | 4 | vermilion-flame-phoenix | "Vermilion Flame Phoenix" |
| Ao Guang, Dragon King | 3 | abyssal-flood-dragon | "Abyssal Flood Dragon" |

This is visible in `06-court-raids.png`: Erlang Shen's card shows the Myriad Sword Sovereign painting with its banner.

**Jianghu allies (24):** 12 reuse enemy or boss portraits, which carry the wrong baked-in names, and 12 have no art at all and show a glyph tile. Example: Yan Shisan's card shows the Myriad Sword Sovereign. The ally detail scroll (e.g. Bai Zhi) shows a large glyph square.

**Missing entirely:**
- custom Court Raid boss portraits;
- ally portraits;
- painted skill icons (the current icons are procedural glyph seals);
- a player cultivator avatar or silhouette, and companion figures;
- realm, region and zone backdrops;
- a favicon or site emblem;
- audio of any kind (no `AudioContext` anywhere in the code).

### 1.3 What already looks and feels strong

- **Art direction.** The parchment, torn edges, ribbon scroll titles, vermilion seal stamps and brush headings give a coherent, distinctive look that matches the painted portraits.
- **Unified combat.** Every mode uses the same Combat Book, Heavenly Qi and Battle Scroll, so presentation work can be built once and shared.
- **InkFX.** Damage numbers by type (crit 暴, heal, shield, dodge, element), merged numbers with ×N, ink-brush cast VFX per element, hit flash, light shake, visual hit-stop, ink dissolve on death, phase banners, telegraph ring and striped bar, cooldown sweeps, status icon rows, and an Effects setting (Full / Reduced / Off) plus a shake toggle stored in localStorage.
- **Icons.** 85 stable procedural icons (29 Book/raid skills including 4 ultimates, side-step, 24 ally signatures, 31 statuses).
- **Robustness.** Dropdown redraw fixes, offline progress, FX pausing when the tab is hidden, and identical combat results with FX on or off.
- **Performance.** No console errors in the audit. About 6,700 DOM nodes. Page load is under 1 s over `file://`.

### 1.4 What feels prototype or indie rather than AAA

**Visuals and UI**
- **Header chips:** the labels (Qi, Spirit Stones, Trib. Essence, Dao Power, Realm, Path) are tiny, pale and low-contrast on the torn chips (`00-header.png`).
- **Path of Cultivation** is a wide three-column text block. Its power breakdown is a spreadsheet-style log table (log10 values) that sits above every Cultivate and Secret Realms view.
- **Low information hierarchy:** most body text is the same size and colour, and muted helper text is everywhere. Hints and rules are written as full sentences inside panels.
- **Inconsistent components:** buttons come in several styles (outlined, brush-red, small +10/Max, dropdown-based). Cards, seals and chips vary between tabs.
- **Empty space:** the Equipment column on Cultivate is half empty below the Chronicle. Jianghu has large dark gaps between the location panel and the Allies panel. Alchemy has no imagery at all.
- **Transitions:** tabs, sub-tabs and modals switch instantly with no fade or slide. The ally scroll modal is attractive but appears abruptly.
- **Footer:** Save / Export / Import / Reset and the Effects controls sit on bare dark background and look like debug controls.

**Art assets**
- Reused raid and ally art with wrong captions (see 1.2).
- Every portrait is a 16:9 card with a frame. There is no sense of a place: no backdrop behind fights, no region imagery for Jianghu, no realm art for Secret Realms.
- There is no player character on screen anywhere. The player is only "You" plus an HP bar.

**Combat presentation and VFX**
- Fights are **static portrait cards**. FX play *on top of* the portrait, but the fighters never move, attack or react.
- Damage numbers float over the portrait, which already has a caption banner, so the art gets crowded.
- There are no projectiles, slash arcs that travel, ground telegraph zones, or hit reactions.
- Breakthroughs, boss kills, realm-ups and raid victories have no cinematic moment. They show a toast or log line.
- Ultimates stamp a seal, which is good, but there's no build-up or camera moment.

**Audio**
- Completely silent. There's no feedback for hits, crits, casts, loot, level-ups, breakthroughs or achievements.

**UX and onboarding**
- The Path of Cultivation panel and the Path chip do guide the player, but they read like a report.
- Combat Book: dense cards with small grey descriptions, and 150 buttons on screen.
- Raid Battle Scroll: rows of native `<select>` dropdowns ("Side-step when…", "always"), which look like a form rather than a game.
- Secret Realm cards carry long paragraphs of rules (Ceiling, Comfortable, Danger) on each card.
- Achievements is a very long list (the full-page shot is ~14.6 MB at 1920 px).

**Performance**
- Healthy overall. Risks for later phases: frequent `innerHTML` rebuilds, and a future canvas stage must pause when hidden and respect Reduced/Off.
- New art must be compressed (WebP) and lazy-loaded so GitHub Pages stays fast. The current art is about 4 MB of JPG.

---

## 2. Per-screen findings (Chromium 1920×1080, 10258 save)

| Screen | Screenshot | Observations |
|---|---|---|
| Cultivate / Martial Trials | `01-cultivate.png`, `01-cultivate-full.png` | The Path panel dominates the top third with text and a log-scale power table. The fight is a static enemy portrait ("Wild Wolf", with baked caption) over HP bars, with the skill bar below. The equipment list is readable but plain, and the column is half empty. Techniques and Body & Sword Arts are long lists of rows with +1/+10/Max buttons. About 2,550 words and 82 buttons on the page, 2,633 px tall. |
| Combat Book | `02-combat-book.png` | A good modal layout with procedural icons, filters and the loadout/Battle Scroll column. Card descriptions are small and grey, and long text is hard to scan. The modal appears with no transition. 150 buttons. |
| Tribulation | `03-tribulation.png`, `03-tribulation-full.png` | The boss portrait is striking. The left arena stacks portrait, shields, stats, "You", the Combat Book bar, the red Challenge button and the Trial Log. Paths of Growth is a long list of similar rows with +10/Max. The Arsenal still lists technique cards marked "in the Combat Book · Insight", which is redundant text. |
| Nine Heavens | `04-nine-heavens.png`, `04-nine-heavens-full.png` | Clean stat strip and floor ladder. The fight is again a static portrait (reused Ghost General art). The "Your Dao" side panel is a paragraph of explanation. Large empty areas at the bottom of the side columns. |
| Secret Realms | `05-secret-realms.png`, `05-secret-realms-full.png` | The Path panel repeats above it. The lord portraits are the best art in the game. Each realm card is text-heavy (description, tier chips, Ceiling/Comfortable paragraphs, Danger). Scroll Pavilion and Realm Sets are plain lists. About 2,450 words. |
| Court Raids | `06-court-raids.png`, `06-court-raids-full.png` | **Erlang Shen shows the Myriad Sword Sovereign painting with its banner.** Boss HP and phase bars are brush strokes, which is stylish but hard to read precisely. The Battle Scroll is a form of dropdowns. Celestial Rules and Imperial Edicts are checkbox lists. The lower half is mostly text. About 4,870 words. |
| Jianghu | `07-jianghu.png`, `07-jianghu-full.png`, `07b-jianghu-ally-full.png` | Regions are plain rectangular buttons, not a map. Locations are sparse text rows with a Fight button. Ally cards mix reused captioned art and glyph tiles. The ally detail scroll is a nice frame, but the portrait is a glyph square. Big empty gaps. |
| Header / 1280 px | `00-header.png`, `11-cultivate-1280.png` | Chip labels are low contrast. At 1280 the layout holds, but text density is unchanged. |

Other screens captured for reference: `08-alchemy*.png`, `09-ascension*.png`, `10-achievements*.png`. Alchemy has no art at all.

---

## 3. Phased AAA roadmap

Rules for every phase:
- **Presentation only.** No balance changes, no caps, no scaling. Progression philosophy is untouched.
- **Saves stay v9.** No save fields are added unless strictly needed. Visual and audio preferences go in localStorage next to `idleCultivation.fx.v1`.
- **Works over `file://` and GitHub Pages.** Relative paths only. Small textures may be inlined, and no `fetch()` of local files.
- **Each phase is verified** with `smoke-test.js`, the browser checks in Chrome/Chromium (Helium) and Firefox, 1920×1080 screenshots, and a before/after comparison of the 10258 save.
- **Each phase is pushed to GitHub Pages separately**, so it can be reviewed and rolled back on its own.

### Phase 1 — UI Architecture, Layout and Visual Elevation
- **Design system:** a single token set for colour (parchment, ink, lacquer black, antique gold trim, vermilion, jade), spacing, radii, and type scale. Shared components for buttons (primary brush, secondary, small stepper), cards, chips, tabs, toggles, tooltips and modals.
- **Art direction:** "elevated dark lacquer and sumi parchment". Keep the parchment panels, and add lacquer-black frames with thin gold trim, gold-leaf accents on headers and a richer header band. The dark background becomes a subtle ink-wash vignette.
- **Header:** readable resource chips with larger labels, tabular numerals and small icons per resource. Sticky, compact on scroll.
- **1920 px dashboard hierarchy:**
  - Path of Cultivation collapses to a one-line goal strip with a progress ring, and the power breakdown moves behind a "Details" drawer with plain multipliers instead of log10 columns by default.
  - Combat becomes the visual focus of Cultivate.
- **Declutter text-heavy panels:** long rules move into tooltips or "ⓘ" expanders (Secret Realm Ceiling/Comfortable text, Nine Heavens "Your Dao", Arsenal "in the Combat Book" notes, raid rules).
- **Typography:** load a bundled CJK serif subset for glyphs so 仙/武/劫 render the same everywhere. Crisper hierarchy for headings, labels and numbers.
- **Motion:** 150–250 ms fades and slides for tab and sub-tab switches, modal scale-in, button hover and press states, and number tick-ups. All respect Reduced/Off and `prefers-reduced-motion`.
- **Tooltips and modals:** unified styled tooltips (replacing native `title` where it matters), consistent modal frames, and Esc/backdrop close.
- **Raid Battle Scroll:** restyle the dropdown rows as scroll "rules" with pill selectors. Behaviour stays the same, and the open-dropdown redraw guard is kept.
- **Footer:** a styled settings bar (Effects, shake, later audio).
- **Favicon:** an interim SVG/PNG seal favicon (仙) until the custom emblem arrives in Phase 3.
- **Done when:** every screen uses the shared components, no panel regresses functionally, and all tests pass.

### Phase 2 — Animated Combat Stage and Upgraded VFX
- **Combat theater:** one shared layered stage component (HTML5 Canvas for particles and projectiles plus DOM layers for portraits, bars and numbers), used by stages, Tribulation, Nine Heavens, Secret Realms and Raids.
- **Actors:**
  - a player cultivator figure (ink-silhouette or painted cut-out with idle, attack, cast, hit and guard poses);
  - a companion figure when one is set;
  - the enemy or boss as a cut-out or framed sprite with idle bob, hit recoil and attack lunge;
  - raid party allies as small figures.
- **Backdrops:** per-mode and per-region ink-wash backdrops with parallax layers, plus ink-wash atmosphere (drifting mist, falling leaves, embers, rain, snow) keyed to element or region.
- **Actions:** slash arcs that travel, elemental projectiles, impact splashes, guard and parry flashes, and companion signature casts.
- **Telegraphs:** ground zones and targeted markers for boss techniques, synced with the existing wind-up ring and bar.
- **Cinematics:** short (1.5–3 s, skippable) moments for breakthroughs, realm-ups, boss kills, tribulation survival and raid victories, built from ink strokes, seals and banners.
- **Readability:** damage numbers move to dedicated lanes above the actors instead of over the caption art.
- **Safety:** driven only by the existing render-only VFX event queue and state diffs. It never touches the engine clock, pauses when hidden, does no work on Reduced/Off beyond a static stage, and falls back to today's portrait cards if Canvas isn't available.
- **Done when:** combat results are identical with the stage on or off (seeded comparison), frame time stays smooth on a typical laptop, and the FX settings still control everything.

### Phase 3 — Bespoke Painted Art Pass
Custom art can be generated with GenerateImage in the same sumi-ink style as the existing portraits, then curated, cropped and compressed to WebP.

| Asset | Count | Spec / notes |
|---|---|---|
| Court Raid boss portraits | **6** | Erlang Shen, Queen Mother of the West, Leigong, Ziwei, Nezha, Ao Guang. 16:9, **no baked-in caption** (names are drawn by the UI), matching the Secret Realm lord style. |
| Painted skill and ultimate icons | **29** | The 24 regular Book/raid skills, Five-Element Cycle and 4 ultimates. Square, painted centre dropped into the existing procedural ink frame, readable at 30 px. Optional later: 24 ally signature icons and 31 status icons (85 total). |
| Jianghu ally portraits | **24** | One bust portrait per ally, or a cheaper set of tiered faction portraits (10 factions) as a fallback. Square crop for cards, larger for the detail scroll. |
| Player cultivator figure | **1–3** | Base figure plus optional realm-tier variants (mortal, immortal, celestial). Cut-out with transparency for the Phase 2 stage. |
| Companion figure set | **1** shared, or per-ally | Can reuse the ally portraits as bust frames if full figures are too costly. |
| Realm / region backdrops | **~20** | 6 Jianghu regions, 5 Secret Realms, 9 Nine Heavens (can share 3–4 variants), plus stages, Tribulation and the Court. Wide 1920×640 or 16:9, muted so UI stays readable. |
| Mode banners / key art | **~6** | Optional header art per main tab. |
| Favicon and emblem | **1 set** | Custom seal emblem: 16/32/48 px favicon, 180 px apple-touch icon, optional 512 px icon. |
| **Core total** | **≈ 87–90 images** | Before optional icon extras. Target under ~8 MB added, WebP, lazy-loaded per tab. |

Priority order: raid bosses (fixes wrong captions), then ally portraits, then backdrops, then skill icons, then the emblem.

### Phase 4 — Wuxia Soundscape and Tactile Game Feel
- **Zero-dependency Web Audio engine** (`audio.js`): a small synthesizer for whooshes, sword clashes, elemental textures and UI clicks, plus a curated set of short SFX (generated or CC0, embedded or loaded relatively).
- **SFX list:** sword strikes and slashes, the five elemental casts, crits, guards, parries and dodges, interrupts, boss telegraph warning, boss phase change, enemy dissolve, loot and reward chimes, level-up, breakthrough thunder and gong, realm-up, raid victory and defeat, achievement unlock, tab and button clicks.
- **Music:** optional, toggleable pentatonic ambient soundtrack (guzheng/dizi-like synthesized plucks and pads), with variations per mode.
- **Controls:** master, SFX and music sliders plus mute, in the footer settings. Stored in localStorage. Starts only after the first user gesture (browser autoplay rules). Silent when the tab is hidden.
- **Hookup:** driven by the same InkFX/VFX events, so it stays presentation-only.

### Phase 5 — UX Polish, Telemetry and Endgame Shine
- **Interactive maps:** a painted Jianghu region map with location pins, and a Secret Realms map or scroll with realm nodes, replacing plain button rows.
- **Progression guidance:** a clearer "next goal" tracker with progress bars and one-click jumps, building on the Path chip.
- **DPS and build breakdown:** a post-fight summary (damage by skill, companion and allies, crit share, time) and a build comparison in the Combat Book.
- **Achievement toast banners:** richer unlock banners with seal stamp and sound, and an achievements view grouped with progress rings.
- **Optional Rebirth hook:** if Rebirth (Return to Origin, `REBIRTH-PLAN.md`, save v10) is approved, give it the same visual treatment: Origin tab, canvas tree, rebirth cinematic. This is the only item that would change the save version, and only if Rebirth itself is built.

---

## 4. Design questions

1. **Scope: visuals and audio only, or include Rebirth?**
   **Recommendation:** visuals, presentation and audio only for Phases 1–5, keeping saves at v9. Keep Rebirth as a separate project afterwards, and style it with the new design system when it's built.

2. **Art style direction: elevated dark lacquer and sumi parchment, or pure light parchment?**
   **Recommendation:** elevated dark lacquer and sumi parchment. Keep the parchment panels, and add lacquer-black frames, antique gold trim and a richer dark ink background. It reads as more premium while keeping the current identity.

3. **Painted AI art pass: yes or no, and in what order?**
   **Recommendation:** yes. Order: 6 Court Raid bosses first (they currently show the wrong names), then 24 ally portraits, then ~20 backdrops, then 29 painted skill icons, then the favicon/emblem. Review a style sample of 2–3 images before generating the full set.

4. **Animated Canvas combat stage with player, companion and enemy figures?**
   **Recommendation:** yes, as Phase 2, with the current portrait-card view kept as the fallback and for Reduced/Off.

5. **Web Audio SFX plus optional ambient music?**
   **Recommendation:** yes. SFX on by default at moderate volume, music off by default with its own toggle, and master/SFX/music sliders.

6. **Save safety and rollout cadence?**
   **Recommendation:** keep `SAVE_VERSION 9` and store all new preferences in localStorage. Push one phase at a time to GitHub Pages after the test suite and screenshot checks pass, and keep `file://` working. Before each push, export a save as a backup.

7. **Combat readability vs spectacle: how strong should cinematics be?**
   **Recommendation:** short and skippable (under 3 s), shown once per breakthrough or boss kill, and disabled on Reduced/Off. Farming stays fast and uncluttered.

8. **Typography for Chinese glyphs: bundle a CJK font?**
   **Recommendation:** yes, bundle a small subsetted CJK serif (glyphs actually used) so seals and icons look identical on Windows/Helium and everywhere else. Adds roughly 100–300 KB.


---

## 5. Decisions (final)

The user approved every recommendation ("Go for it", 2026-12-13). These are final, and each can be revisited cheaply.

1. **Scope:** visuals, UX, art and audio only for Phases 1–5. Saves stay v9. Rebirth is a separate project afterwards, styled with this design system.
2. **Art direction:** elevated dark lacquer (#15110e / #1e1814) + antique gold trim (#c8a253 / #e2c275) framing the parchment panels.
3. **Painted art pass:** yes. Order: 6 Court Raid bosses, 24 ally portraits, ~20 backdrops, 29 skill icons, emblem. 2–3 style samples are reviewed before the full batch.
4. **Animated combat stage:** yes, in Phase 2. The portrait cards stay as the fallback and for Reduced/Off effects.
5. **Audio:** yes. SFX on at moderate volume, ambient music off by default, master/SFX/music sliders.
6. **Rollout and saves:** `SAVE_VERSION 9`; display and audio settings live in localStorage; `file://` keeps working; each phase is pushed to GitHub Pages once tests and screenshots pass.
7. **Cinematics:** under 3 s, skippable, once per milestone, off on Reduced/Off.
8. **CJK font:** yes, bundle a subset of only the glyphs the game uses.

## 6. Phase 1 — shipped (v9.6)

- **Design system** (`style.css`, appended block "AAA Phase 1"): lacquer/gold tokens; a lacquer tray with a double gold rim around every view; a lacquer navigation bar with a gold active underline; a styled footer settings bar; crisper panel depth; one button family (`.btn-ghost` / `.bulk-btn`: parchment at rest, lacquer + gold on hover, gold focus ring).
- **Header:** larger, darker resource labels (0.8rem, #43311f), bigger values, extra top padding so the torn edge no longer clips labels, and a drop shadow on each chip.
- **Goal Strip:** the Path of Cultivation is now a single row: realm → next realm, progress bar with met/total, the main blocker with its jump button, the best move, and total power. **Power Details ▾** expands the full goal / best moves / power table. It is collapsed by default and the choice is stored per browser (`idleCultivation.pathDetails`). The table is always rendered, so tests and screen readers still find it.
- **Rules ▾ drawers:** long help text is collapsed into drawers: breakthrough rules, Scroll Pavilion, furnace rules, Tribulation essence intro, meridian and decree rules, Nine Heavens pressure/climbing, raid edict rules, raid downtime note, and on each Secret Realm card the hazard/signature and the ceiling/suppression readout. Drawers inside re-rendered HTML keep their open state across redraws.
- **Arsenal:** the stale "techniques now live in the Combat Book…" paragraph became one slim line with an "Open the Book ›" button (full text in its tooltip). The slot counter reads "N equipped · 悟 X".
- **Controls:** every `<select>`, number/text input and textarea is parchment with a gold caret and a gold focus ring (lacquer in the footer). Battle Scroll rules are lacquer-edged parchment slips: gold edge, jade when fired, grey when off. The open-dropdown redraw guard is untouched.
- **Motion:** 160–210 ms opacity fades on views and sub-panes, a backdrop fade plus a 10 px rise on modal open, and a fade on drawer open. All of it only on Full effects; none on Reduced/Off or under `prefers-reduced-motion`. Opacity-only for views, so layout measurements are unchanged. Modal close is still instant.
- **Favicon:** `assets/ui/favicon.svg` (vermilion seal, 仙 outlined as a path, so it needs no font) and `favicon.ico` (16–64 px) in the root.
- **CJK font:** "Idle CJK" = Noto Serif CJK TC subset to the 270 CJK characters used in the game (Regular 66 KB + Bold 68 KB, WOFF2, `unicode-range` limited to CJK). Used by every glyph, seal and procedural skill icon. Licence: OFL 1.1 (`assets/fonts/NotoSerifCJK-NOTICE.txt`). If new characters are added later, run `python3 tools/cjk-subset.py`.


## 7. Phase 2 — shipped (v9.7): the animated ink combat stage

- **stage.js** (window.InkStage, about 40 KB): one shared high-DPI canvas inside each combat portrait — Martial Trials, Tribulation, Nine Heavens Ascent, Secret Realms and Court Raids. It is **render-only**: it reads the same surfaces and engine events InkFX already gets (a one-line read-only InkFX.tap hook in fx.js) and never touches combat math, RNG, the 108-fight raid snapshot, stage step speed or save v9.
- **Actors:** a sumi-ink cultivator on the left (robe, topknot and hair ribbon, sash, sword, realm-tinted aura) with idle breathing, lunge plus slash, cast, guard dome, hit recoil and an ultimate rise with a rotating 天地玄黃 sigil. The Jianghu companion stands behind you in Tribulation, Nine Heavens and Secret Realms, and the full raid party in Court Raids. Each ally carries its seal glyph and steps forward to cast on ally events (healers bloom a lotus, guards raise a dome, others throw qi). The foe is its own painted portrait inside an ornate lacquer and gold medallion, with idle float, hit flash, stagger shake, a crimson flame aura on bosses, a halo in the Heavens and the Court, an HP ring, a shield ring and an ink-scatter dissolve. A slain boss gets a 斬 seal.
- **Backdrops** are drawn procedurally and cached per mode, tier and size: ink hills and mist with a seasonal tint by stage tier (Martial Trials), a storm with live lightning (Tribulation), celestial pillars over a cloud sea (Nine Heavens), ruins and a crooked tree in fog (Secret Realms), and a golden palace hall with lanterns (Court Raids). All of them have drifting motes or embers, a moving mist band, paper grain and a vignette.
- **VFX** follow the element palette: Metal gold-steel, Fire vermilion-amber, Water indigo-jade, Wood emerald, Earth ochre. They cover crescent slash arcs, qi projectiles with trails, impact rings with sparks, guard domes, heal lotus rings, buff chevrons, and ground **telegraph danger zones** (危) that fill and pulse faster in the last 0.6 s before a killing technique or raid nuke or cleave lands, then a shockwave. The DOM damage numbers and 暴 crit stamps stay crisp above the canvas and land on the medallion. Farming (fast non-boss kills) is throttled so it stays light.
- **Cinematics:** a Realm Breakthrough seal (破境 plus an ink shockwave, 2.4 s) and a Victory seal (勝 in crimson and gold, 1.9 s) on Tribulation, Heaven Lord, Realm Lord and Court Raid clears. A click or Esc skips them, and they never block input. Each plays once per breakthrough or clear (per boss key per session), only on Full effects, and never on Reduced/Off.
- **Fallback:** the footer has a new **Stage: Animated / Classic** toggle (localStorage idleCultivation.stage.v1). Classic, Effects Reduced/Off, no canvas, or no live fight all show the classic portrait cards with zero canvas work. requestAnimationFrame runs only while a stage is on screen and the tab is visible. It stops on hidden tabs, non-combat tabs and Classic.
- **Phase 1 polish:** the collapsed Goal Strip has more top and bottom padding (18/17 px) so REALM / NEEDS / POWER clear the torn edge.
- **Tests:** smoke 821/0. New checks confirm that stage.js loads without a DOM, hooks InkFX.tap, is a safe no-op in Node and requires cleanly, and that the stage, trib, nh, raid and sim results and the 108-fight raid snapshot are identical with it loaded. browser-check passes with 0 console errors.

## 8. Phase 4 — shipped (v9.8): Wuxia soundscape and tactile feel

- **audio.js** (window.InkAudio) is a Web Audio engine with no dependencies. Every sound is synthesised at play time, so there are no audio files and it works the same on GitHub Pages and file://. It loads in Node with no DOM or AudioContext. The AudioContext is only created on the first click or key press, so there are no autoplay warnings or console errors. The engine is **render-only**: it hears the same read-only event stream as InkFX and InkStage (a one-line InkFX.audioTap hook), only for the fight on screen. It never reacts to offline catch-up, simulators or a stalled frame (gaps over 1.5 s are ignored), and it never touches state, RNG or save v9.
- **Settings** are stored per browser in localStorage under idleCultivation.audio.v1. SFX are on at 55%, music is off (35% when switched on), and master is at 80%. The lacquer-and-gold footer gains a Sound on/off mute button, a Master slider, SFX and Music toggles, and their own sliders with gold tracks. The audio context suspends while the tab is hidden and resumes when you come back.
- **SFX:**
  - Slashes: a soft metallic air swish. Each sound has its own cooldown, at least 220 ms (250 ms while fast-farming, where element layers are also thinned), and a voice budget allows at most 7 sounds per 0.5 s, so rapid stage clears never turn into noise.
  - Elements: Metal is an inharmonic blade chime, Fire a warm whoosh with crackles, Water a pentatonic ripple, Wood a bamboo rustle with a woodblock, and Earth a deep stone thud.
  - Crit (暴): a sub thump plus a sword ring.
  - Guard: a jade or bronze bell.
  - Heal and buff: rising guzheng plucks.
  - Telegraph (危): a double war-drum hit plus a warning chime.
  - Ultimate: a celestial gong with a qi swell.
  - Loot and rare drops: jade chimes.
  - Realm Breakthrough: a bronze temple gong, a thunder roll and a rising pentatonic chord.
  - Boss/raid clear and achievements: a ceremonial chime cadence.
  - Stagger, interrupt and ally cues, a soft hit-taken thud, and a woodblock tap on tabs and buttons.
  - Everything runs through a compressor plus a small generated hall reverb.
- **Music** (off by default) is generative D-E-G-A-B pentatonic: guzheng phrases on a stepwise walk with slow breathing rests, an occasional bamboo-flute line with vibrato, and a soft D/A drone that breathes through a slowly moving filter.
- **Phase 2 caveat fixed:** on the animated stage the raid warning bar moves to the top-left of the portrait, so the 危 ground zone stays clear.
- **Tests:** smoke 844/0, with 23 new audio checks covering loading without a DOM, defaults, mute, SFX off, master 0, clamping and persistence, settings kept out of the save, fast-farm throttling, the voice budget, and identical stage, trib, nh, raid and sim results plus the 108-fight raid snapshot. browser-check passes with 0 console errors. Chrome at 1920 and 1280 had 0 console errors, 0 failed requests and no audio warnings.

## 9. Phase 5 — shipped (v9.9): endgame and UX shine

Visuals and UX only. The save stays v9, nothing new is saved, and it still works over `file://`.

- **Jianghu ink-wash map.** The six-button region row is now an interactive sumi-ink and antique-gold SVG map at the top of the left column, which also fills the gap beside the side panel. It has mountains, a river, the sea and isles, the capital walls and cloud borders. Each region pin is a crest seal with its faction badge, and the existing roads show as dashed ink. While you travel, a gold route animates (on Full effects only). Hovering or focusing a pin shows a tooltip with tier, name, faction and status. The pins are still `.jh-region` buttons with `data-jh="travel"`, so clicking one travels exactly as the old buttons did.
- **Secret Realms scroll.** The map is now a parchment scroll with wooden rollers. The route you have taken is a vermilion brush stroke over gold, and the next steps are animated gold dashes. Each node type has its own ring (elite, shrine, chest, Lord), the current node glows, and a node key sits under the scroll.
- **Combat Breakdown ▾.** A collapsible card appears under the log in Tribulation, Nine Heavens, Secret Realms and Court Raids. It is live during a fight, then keeps showing the fight that just ended. It shows damage, duration, DPS, crits, top skills by damage share and casts, companion and ally contribution, healed, blocked, taken, and element chips. The data comes from `telemetry.js` (pure functions) and a render-only `G.telOn` side channel in the engine. Telemetry lives in memory only and never enters the save. Raids are exact per source (HP landed). The other modes have an exact total from HP diffs, with skill shares split by strike weight.
- **Achievement toasts.** Toasts are now lacquer-and-gold banners at the top right. They slide in on Full effects, fade on Reduced, and don't animate on Off. Each dismisses on click or after about 4.2 s, with a gold timer bar that pauses on hover. When more than 4 arrive at once, the extras queue instead of being dropped. Each has a red seal and a reward line.
- **Next-goal guidance.** Empty states now give one line and a jump button: no companion (Inn or roster), empty roster (Visit the Inn), empty raid party (Loadout & build), raids locked (Nine Heavens), and an empty breakdown.
- **Tests.** `node smoke-test.js` passes 866, fails 0. It adds telemetry and breakdown maths checks, and confirms combat results are identical with telemetry on, the 108-fight raid snapshot is identical, sims never report, and nothing enters the save. `browser-check.js` passes with 0 failures. Screenshots are in `/tmp/aaa-phase5/`.
