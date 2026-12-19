# D2 Smart Random Loadouts: notes for Claude

Read this first in any new session on this repo. It records how the site works, the decisions already made, and how the owner likes to work. The data files themselves are documented in `data/README.md`.

## Project

A Destiny 2 loadout randomizer served by GitHub Pages straight from this repo (no build step).

- `index.html`: pure random loadout. Every eligible name is equally likely. Each button rolls only its own section.
- `build.html`: "Smart Build". Weighted by synergy tags and the owner's synergy rules, with balancing so subclasses, exotic weapons and abilities come out even over many rolls.
- `core.js`: everything both pages share (Bungie API, sign-in, caches, inventory, subclass sockets, weapon rolling, equipping, rendering). Each page defines `PAGE` before loading it.
- `data/*.csv`: all tags, tiers and synergy rules, read by `build.html` on every load. See `data/README.md`.
- `tools/`: the roll simulation and the page tests (below). Not used by the site.

Everything runs in the visitor's browser: HTML is layout, CSS is styling, all logic is JavaScript.

## How the owner works

- Discuss before starting anything that takes more than a few minutes. Don't start long work on your own initiative.
- "Can you X?" is a question. Answer it; don't do X.
- Claude may commit and push to this GitHub repo, but only after asking the owner in chat and getting a yes for that push. A yes covers only the push it was given for. Never change anything on GitHub (pushes, branches, pull requests, issues, releases, settings) without one. Commit messages are one line, as the owner writes them. When not pushing, deliver changed files as a zip that keeps the repo's folder layout, plus that one-line message; the owner also commits by hand (GitHub web upload or vscode.dev).
- Before saying something is or isn't committed, check `origin` (`git fetch`), don't assume.
- After any change that affects randomness (rolling, balancing, synergy rules, tags, tiers, weights, data CSVs): run the simulation at 300,000 presses, run `tools/sim/parity.py` on its output, report the results inline, and update the roll-rate dashboard with the new CSVs (including `parity.csv`). Parity means: exotic armor even within each class, subclasses even within each class, exotic weapons in a reasonable range around even. If the change isn't modeled by the simulation, say so instead of implying it was tested.
- Otherwise, don't rebuild the roll-rate dashboard unless asked.
- Serious mode: no filler, no offers, no soft closings.

## core.js

- `PAGE` hooks: `rulesKey`, `defaultRules`, `forcedRules`, `extraState`, `busyIds`, `returnTo`, `renderExtra`, `equipExtra`, `updateButtons`, `pickWeapon`, `weaponSearchOrder`.
- Pages load `core.js?v=10`. Bump the number on both pages whenever `core.js` changes, or browsers may pair a new page with an old cached `core.js` for up to 10 minutes. `version.test.js` enforces it: it fails if the pages disagree, or if `core.js` changed without a bump; then update `tools/tests/fixtures/core_version.json` (version and hash) as its message says.
- Weapon rolling (`rollWeapons`, `rerollWeaponSlot`) is shared. `build.html` plugs in weighted picks (`PAGE.pickWeapon(cands, need)`) and optional weapon needs (`{ test(item), label, prefer(item) }`, or a list of them, each met by some weapon; one weapon can meet several; `prefer` multiplies weights for the weapon picked to meet the need); `index.html` uses the defaults.
- Sign-in: done as DIM does (checked in DIM's `src/app/bungie-api/oauth.ts`, `authenticated-fetch.ts`, `config/webpack.ts`). With `CONFIG.clientSecret` set, the app is a confidential client: the page calls Bungie's token endpoint directly with the secret (public by necessity, like DIM's and like the API key, which is Origin-restricted in the Bungie portal), the access token lasts about an hour and the refresh token 90 days, and Bungie sends a new refresh token with each refresh. `d2r_token` holds `{ access, expires, refresh, refreshExpires }`. `bungie()` renews an expired access token first (`refreshToken`, one shared refresh at a time) and, on a 401 or a bad-token error code (`BAD_TOKEN_CODES`), renews and retries once. A refused or expired refresh token shows the sign-in button; a refresh that fails from no connection, maintenance (SystemDisabled) or a server error keeps the token. With `clientSecret` empty there's no refresh token and sign-in lasts about an hour. Unverified: whether Bungie restarts the 90 days on each refresh (worst case: sign in again 90 days after the first sign-in).
- Definition lookups Bungie refuses are remembered for the page load (`failedLookups` in `core.js`, never saved), so each is asked once per visit, not on every roll.
- Caches: IndexedDB database `d2srl`, store `kv`: item definitions (`defs_<SLIM_VERSION>_<manifest>`), per-item lookups (`ent_…`), Collections sources (`src_…`), exotic weapon balance factors (`wbal<BALANCE_VERSION>_<class>_…`). localStorage: `d2r_token`, `d2r_rules` (index), `d2b_rules` (build), `d2r_off_w` / `d2r_off_a` (exotic lists).
- Equipping verifies from each action's response (equipStatus 1 = success), not from a profile read, because Bungie's profile lags behind changes.

## build.html

- Tag weight = tier weight × (1 + points, capped at 6); ×3 for plugs the exotic armor mentions; capped at 10. Tiers: S 2.0, A 1.6, B 1.3, C 1.0, D 0.8, E 0.65, F 0.5, PvP 0.3 (`data/tiers.csv`).
- Synergy rules come only from `data/exotic_synergy.csv`. DIM's exotic-synergy data was removed: an exotic without a row has no subclass or weapon restriction.
- Only "Roll build" works until a full build exists for the selected character; the other roll buttons and per-weapon rerolls are disabled until then.
- Three kinds of balancing:
  - **Subclasses**: `balanceSubclassWeights`, calculated exactly on every roll from the owned exotic armor and the synergy rows. No simulation, nothing saved.
  - **Exotic weapons**: `ensureWeaponBalance` simulates `BALANCE_BUILDS_PER_ARMOR` (20) builds per exotic armor piece, fits one factor per exotic weapon so every exotic is equally likely within a class (counting every exotic in the game as owned), and saves the factors in IndexedDB until the data files, rules, exotic armor list or inventory change. 20 builds per piece leaves some noise (per-class range about 0.55–0.9% against 0.7% even), and the same skew repeats for that browser until the factors are recalculated.
  - A balancing run that fails (exotic weapons or abilities) leaves that roll unbalanced and is retried on the next rolls, at most `BALANCE_TRIES` (3) times per balance key.
  - **Abilities** (super, grenade, melee, class ability, jump): `ensureAbilityBalance`, worked out directly per subclass socket; only a synergy row's forced picks are sampled (`ABILITY_RULE_SAMPLES`, 40). Kept in memory. Balanced within each subclass, so a subclass with one super (Strand Hunter: Silkstrike) shows that super whenever the subclass rolls.
- Picks a synergy row requires (Golden Gun for Celestial Nighthawk, Still Hunt, Thorn/Osteo Striga) happen before weighting, so they can sit above an even share.
- **Artifact** (rule "Roll and apply the artifact", on by default): rolled last on every roll (Roll build, partial rolls, weapon slot rerolls, "Reroll artifact") and never changes the rest of the build. `loadArtifacts` reads the character's artifacts (bucket 1506418338) and their sockets from Bungie (a full profile read, so rolls use `artifactsFor`, which keeps each character's list until `state.items` is replaced by Refresh or the check at the end of Equip; `applyArtifact` always reads fresh and stores that result); a slot's perks are its plug set filtered to plug category 3878350949 (DIM's ArtifactPerks), so the 2 / 3 / 2 tier layout isn't hard-coded. Perks: weighted one at a time, tier weight ^ `ARTIFACT_TIER_POWER` (3) × (1 + shared tag points, capped at 6), each pick's tags join the build tags for the next, every set kept placeable (`matchPerks`). Weapon types / Weapon element (an element, or Super / Grenade / Melee for the rolled ability's element) / Weapon perks (a plugged perk or frame by name, read from the weapon's sockets; Energy Acceleration: Micro-Missile Frame) / Weapon champion (Barrier / Overload / Unstoppable, as `champsOf` reads it) / Subclass / Abilities in `artifact_perks.csv` are hard requirements; the weapon columns must all be met by one weapon. Boost multiplies a perk's weight once it's allowed. Artifact: weight = (average weight of its best perks × (1 + `ARTIFACT_FOCUS_BONUS` 0.25 per matching focus element or weapon type in `artifacts.csv`)) ^ `ARTIFACT_FIT_POWER` (3). Equip: perks already in place stay; a wanted perk in another slot is emptied out first (as DIM does). Perks not in the CSV count as tier C with no tags. Conductive Cosmic Crystal and Conductive Cosmic Needle need an Arc or Void grenade, melee or super. Elemental Supercharger needs an Overload weapon of the super's element. Particle Reconstruction, Argent Ordnance and Argent Quiver have Boost 10 (the owner: extremely strong when their weapon is there).
- `orWeaponReady` remembers its answer per rule until the inventory, exotic weapon list or the unowned-exotics / guaranteed-double-special settings change.

## Decisions already made

- Kinetic slot never rolls Arc, Solar or Void weapons.
- Celestial Nighthawk: Or weapon share 20%, Weapon chance 25% (Still Hunt). The owner is fine with Hunter getting Still Hunt somewhat more than even.
- Necrotic Grip: Weapon chance 50% for Thorn and Osteo Striga. The old 4× soft boost doesn't apply to rows with a Weapon chance.
- Oathkeeper excludes crossbows (Opaque Hourglass, A Good Shout, Submersion, Heirloom), which the game types as Combat Bow.
- Wolfsbane counts as a sword for Stronghold.
- Foetracer: one weapon must match the element of the rolled grenade, melee or super (synergy sheet column Weapon element = "Grenade, Melee, Super"), and heavy weapons are 4× as likely for that pick (Preferred ammo = Heavy, `PREFERRED_AMMO_BOOST`). Verity's Brow (Grenade) and Mantle of Battle Harmony (Super) use the same column; they used to be hard-coded. Sanguine Alchemy: Weapon element = Super, Preferred ammo = Heavy (its ×4 super-matching Weapon Surge in a Rift or Well, per the Compendium's Exotic Armors tab).
- Trace rifles (both pages, shared in `core.js`: `isSpecialTrace`, `specialAmmoOK`, `ammoFits`): a Special-ammo trace rifle (weapon type Trace Rifle, legendary or exotic) always rolls with another Special weapon, overriding No double special for that pair; every other weapon rule still applies. Primary and Heavy trace rifles (Lodestar, Microcosm) aren't paired. Rerolling the trace rifle's partner slot keeps a Special there. Sturm's partner pick respects it. Exotic weapon balancing ignores the pairing.
- Sturm (build.html only): always rolls with a weapon whose plugged perks include Together Forever (Drang, Unfall), or any owned weapon named Drang, overriding No double primary; other weapon rules still apply to the partner. Together Forever is matched by plug name or by perk hash (plug names can be missing from the lite definitions). Only a player who owns no Drang or Together Forever weapon gets a Drang placeholder to pull; if they own one and the rules rule it out, that roll goes without Sturm. Rerolling Sturm's slot rerolls the partner's slot too. index.html doesn't pair. Exotic weapon balancing ignores the pairing.
- Exotic weapon balancing: equal within each class, all exotics counted as owned, forced picks balanced too, factors stratified by exotic armor piece.
- Subclass plug tags (`data/subclass_plugs.csv`), cleaned up in commit ea58140:
  - Jumps have no tags.
  - Supers carry no "super", "resist" or "airborne" tag; no grenade, melee or class ability carries its own slot's tag. "super", "grenade", "melee" and "class" stay on aspects, fragments and exotic armor, where they mean something.
  - Rejected: volatile/freeze/shatter/tangle on Feed the Void; crystal/shatter on Consecration; invis on Weavewalk.
- Spark of Beacons: rolls only with an Arc special or heavy weapon (`subclass_plugs.csv` column Weapon need = "Arc Special, Arc Heavy"). Any aspect or fragment can use the column. A plug with a Weapon need is left out of the subclass roll unless an eligible weapon meets it (Monochromatic: that subclass's element). Its need sits alongside the exotic's need; if both can't be met together, the plug's need is dropped with a log note. Exotic weapon balancing ignores plug weapon needs.
- Declined: a slot-and-ammo correction in weapon balancing; an exotic-share column to make Triton Vice pick exotic glaives less often; visitor counts (the owner doesn't want them; don't raise again).
- Random class (both pages, rule `randomClass`, off by default; `pickRandomClass` in `core.js`): Roll all / Roll build first picks a class evenly among the account's classes (1 in 3 with all three), then that class's most recently played character, and switches the Character dropdown to it. Partial rolls and rerolls never switch. Not modeled by the simulation (it already splits presses evenly by class).
- Start from what's equipped (both pages, `fillFromEquipped` in `core.js`): a section with nothing rolled for the selected character shows that character's equipped weapons, armor and subclass (super, abilities, aspects and fragments as plugged), and on build.html the equipped artifact and its perks; the heading shows "(equipped)". A section counts as equipped while `state.roll` still holds the object in `state.fromEquipped` (any roll assigns a new one). On build.html a full equipped loadout counts as a full build, so partial rolls work from it; the equipped subclass gets the tags `rollSubclass` would give it (`PAGE.equippedSubclass`). Equip leaves those sections alone and is disabled while nothing is rolled. Load, Refresh and a character switch fill them again; rolled sections are never replaced. Weapons and armor fill only when every slot has an item. Not modeled by the simulation (it rolls full builds only).
- `index.html`: the "Randomize subclass in Roll all" setting was removed; Roll all always rolls the subclass. Rolling the subclass no longer rerolls weapons that clash with Monochromatic.

## Open items

- **90-day sign-in** (live since commit 8a9ff5e; the Bungie app was converted to Confidential, as the owner chose: about 4 users, brief downtime was fine): not yet confirmed against the real Bungie. Still to check: a first real sign-in works, and rolling still works after the first hour without signing in again (the refresh). If sign-in fails, the log shows "Token exchange failed: …".
- Saved exotic weapon factors don't recalculate when the player unlocks a new aspect or fragment; ability factors recalculate on any weapon inventory change (cheap).
- **Exotic class item perks** (very far back burner; don't raise unprompted): today Relativism / Stoicism / Solipsism roll as plain exotic armor (Prismatic only) and keep whatever perks the picked copy has. Weighting by their Spirit perks would mean a tag set and synergy row per perk (each copies another exotic, including the other classes'), pairs of rows that must be met together, per-copy socket reads, and a new parity model (owned perk pairs vary per player). That roughly doubles the synergy work for about 2% of a class's rolls. Revisit only if exotic armor in general moves to rolled perks.

## tools/

### Roll simulation

```
python3 tools/sim/simulate.py [presses] [output folder]
```

Use `python` instead of `python3` on Windows. Defaults: 60,000 presses (split evenly across classes) and `tools/sim/out/` (ignored by git, see `.gitignore`). Takes about 20 s per 50,000 presses. It reads `data/*.csv` and writes `subclasses.csv`, `exotic_armor.csv`, `exotic_weapons.csv`, `aspects.csv`, `fragments.csv` and `abilities.csv` (percent of that class's or class-and-subclass's rolls), plus `artifacts.csv` (by class and subclass), `artifacts_all.csv` (by class), `artifact_perks.csv` (share of an artifact's rolls that include each perk; 7 per roll, so an artifact's perks add up to 700%) and `artifact_perk_fit.csv` (for each perk with a requirement: share of rolls whose build meets it, and of those the share that pick its artifact, take the perk on that artifact, and take it at all). Stand-in weapons have no perks or frames, and the simulation has no champion data, so Weapon perks and Weapon champion needs (Energy Acceleration, Elemental Supercharger) are never met in the simulation.

It mirrors build.html's "Roll build" with every exotic and subclass item owned: which subclasses an exotic fits (`strict_fits` matches `strictSubclassFits`, including each requirement group being available on the subclass), subclass balancing, synergy rules (incl. Or weapon share and Weapon chance), ability balancing, aspect/fragment tag weighting and stratified exotic weapon balancing. Legendary weapons are stand-ins (5 per weapon type) with no element, so Weapon element needs (Foetracer, Verity's Brow, Mantle of Battle Harmony), aspect/fragment Weapon needs (Spark of Beacons) and Preferred ammo aren't modeled; nor is the Sturm pairing. The trace rifle pairing is modeled where the simulation picks ammo: the exotic beside a rule-picked legendary (Cenotaph Mask's trace rifle) and the artifact's stand-in loadout (`ammo_fits`). The artifact is modeled for pick rates only, from its own random stream (`AR`) so the other outputs don't change: all 7 artifacts owned, slots 2 / 3 / 2 by tier, the build's other two weapons are stand-in legendaries with a random element from their slot (No double primary / special), and legendary weapon weighting isn't modeled. Artifact rates aren't parity-checked: fit-weighting is the point. If you change the rolling or balancing code in `build.html`, change the simulation to match.

### Parity check

```
python3 tools/sim/parity.py [simulation output folder]
```

Reads the simulation's output and, per class, checks every rate against an even share: exotic armor within ±15%, subclasses within ±10%, exotic weapons within ±35%. Writes `parity.csv` next to the inputs and exits 1 if any group fails. Bands assume 300,000 presses; at the 60,000 default, sampling noise alone can push exotic armor past ±15%. Last run (Sanguine Alchemy rule; rates unchanged from commit d000561 + exotic weapon name fix, since the simulation doesn't model Weapon element): all 9 checks pass; armor 2.01–2.25% (even 2.13%), subclasses 16.46–16.84%, exotic weapons 0.63–0.86% (even 0.71%).

`tools/sim/inputs/` holds game data the CSVs don't: aspects per subclass and abilities per subclass slot (Destiny Data Compendium; jumps and Prismatic supers from the owner), ability elements, fragment slots per aspect (Destiny 2: Endgame Analysis), exotic weapon type/ammo/slot, and exotic weapon tier letters. Update these when the game adds abilities, aspects or exotic weapons.

### Page tests

```
cd tools/tests && npm install && npm test
```

jsdom loads the real pages with a mocked Bungie API and fake IndexedDB. The suites cover booting and definition caching, weapon rules and the complete weapon search, Postmaster pulls, equip verification and refused equips, sign-in expiry and refresh-token renewal (`signin.test.js`), rule storage, section-only rolls on index.html, partial-roll gating, weapon type matching, tag/CSV loading (`tag-data.test.js` also compares with the original baked-in data at commit ae8056e), Or weapon share, Weapon chance, Foetracer's weapon element and heavy preference, aspect/fragment weapon needs (Spark of Beacons), artifact rolling and equipping, Sturm pairing, trace rifle pairing, Random class, starting from the equipped loadout (`equipped-start.test.js`), weapon and ability balancing, partial-roll gating, the caches, and the core.js version number (`version.test.js`). `npm test` runs `run-all.js`, which works on Windows too and stops at the first failing file. The weapon-balance and ability-balance suites check rates, so they're statistical; rerun once before treating a single failure as real. Run them after any change to the pages or `core.js`.

## Artifacts outside the repo

- Roll-rate dashboard ("Smart Build roll rates"): https://claude.ai/artifact/1NuW7kXsBh6xxamSYuEmYm (artifact slug 030ef984-b5b4-4fab-99e2-8d1bc8dce84a). Its datasets are the simulation's six output CSVs plus `parity.csv`, uploaded as assets; a Parity checks section shows `parity.csv`. Last updated with the Sanguine Alchemy rule (same rates as commit d000561 plus the exotic weapon name fix), 300,000 presses; has Artifacts, Artifacts by subclass, Artifact perks and Perks when the build can use them sections (datasets `artifacts_all`, `artifacts`, `artifact_perks`, `artifact_perk_fit`).
- "Ability pick rates: data sources" sheet: https://claude.ai/artifact/X7RwPpnv9YkY8aMtBQXGwR. Its Class abilities row ("partly inferred") is out of date; class abilities now come from the Compendium.

## Reference spreadsheets

Always check these two sheets for game data (perks, abilities, aspects, fragments, exotics, artifact perks, tiers, mechanics) before relying on memory or other sources. Cite the sheet and tab used.

- **Destiny 2: Endgame Analysis**: https://docs.google.com/spreadsheets/d/1JM-0SlxVDAi-C6rGVlLxa-J1WGewEeL8Qvq4htWZHhY/edit. Source of most tags and tiers. Current tabs include per-weapon-type sheets (Autos, Bows, HCs, … Rockets, Swords), Archetypes, Exotic Weapons, Perks, Origin Traits, Set Bonuses, Artifact Mods, Fragments, Aspects, Subclasses, Encounters, Changelog. Ignore tabs marked "(old)", "(outdated)" or "(ignore)". Readable through the Google Drive connector.
- **Destiny Data Compendium**: https://docs.google.com/spreadsheets/d/1WaxvbLx7UoSZaBqdFr1u32F2uWVLo-CJunJB4nlGUE4/edit?gid=1038486120#gid=1038486120. Source of aspects per subclass and abilities per slot (incl. class abilities). Tabs: Weapon Perks, Armor Perks, Artifact Perks, Armor Mods, Arc, Solar, Void, Stasis, Strand, Prismatic, Exotic Class, Class Abilities, Exotic Weapons, Exotic Armors, Game Mechanics. Ignore tabs starting with "OLD". Not reachable through the Drive connector (not in the owner's Drive); if WebFetch can't read it, ask the owner to upload an export.
