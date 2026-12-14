# Darkest Dungeon 1 — Weekly Helper (OpenWorker Harness SDK)

## Goal
After each in-game week (user is back in town), read the DD1 save + game data and
produce a short weekly plan, and keep a roster tracker up to date.

## Core principle
CODE produces facts and enforces rules. The MODEL only makes judgment calls.
Anything not found in game data is reported as "unknown" — never guessed.
Background strategy knowledge lives in `dd_tips.md`; read it, but the hard rules below win.

## Files in this folder
- `SPEC.md` — this file
- `dd_tips.md` — general strategy tips (background knowledge)
- `reference/dson.py` — working Python decoder for DD1 binary save files (port or call it)
- `reference/gamedata.py` — loads exact quirk/trinket effects + English names from game data
  (paths inside point to a staging folder; change `G` to the game install path)
- `reference/quirks.py` — starting quirk value table (id → name, kind, default rating),
  class → playable positions, trinket display names, level thresholds
- `state/meta.json` — current per-hero tier, notes and extra Key quirks

## Inputs (READ-ONLY)
Never write to any game or save folder. Copy files to a temp folder, then read the copies.

Save folder:
  C:\Program Files (x86)\Steam\userdata\<steam account>\262060\remote\profile_<n>\
  - Auto-pick the most recently modified profile_<n> (currently profile_1).
  - persist.roster.json  heroes
  - persist.town.json    stagecoach recruits (buildings.stage_coach)
  - persist.quest.json   available quests, bosses included (skip only dungeon "darkestdungeon")
  - persist.estate.json  wallet (gold, bust, portrait, deed, crest) + unequipped trinkets
  - Freshness: the save updates only on return to town; the stagecoach refreshes only
    after a mission. Compare file mtimes to the last run and warn if nothing changed.

Game data (C:\Program Files (x86)\Steam\steamapps\common\DarkestDungeon\), including all dlc/ subfolders:
  - **/*.entries.trinkets.json   trinkets: buffs, hero_class_requirements, rarity
  - **/*.buffs.json              buff stats (stat_type, stat_sub_type, amount, rule_type)
  - shared/quirk/quirk_library.json (+ dlc quirk libraries)  is_positive, is_disease,
                                   buffs, curio_tag (compulsions), incompatible_quirks
  - localization/*.string_table.xml + dlc string tables  English display names
      trinket: str_inventory_title_trinket<id>   quirk: str_quirk_name_<id>,
      str_quirk_description_<id>   (optionally Korean names from koreana.loc2)
  - upgrades/                    exact building upgrade costs (for wallet math)
  - heroes/<class>/<class>.info.darkest  skills + preferred positions

## Save file format (binary "DSON", not plain JSON)
Header (little-endian u32 unless noted): magic 0x0000B101, version, headerLength, 0,
meta1Size, meta1Count, meta1Offset, 0 (u64), 0 (u64), meta2Count, meta2Offset, 0,
dataLength, dataOffset.
meta1 (16 bytes): parentIdx, meta2Idx, directChildren, allChildren.
meta2 (12 bytes): nameHash, dataOffset, fieldInfo
  (bit0 = isObject, bits 2–10 = name length incl. null, bits 11+ = meta1 index).
Value follows the null-terminated name, 4-byte aligned if 4+ bytes:
  1 byte = bool/char; 4 bytes = int or float; length-prefixed = string, int array,
  or an embedded DSON file (check magic) — hero_file_data.raw_data is embedded.
Hero fields: actor.name, heroClass, resolveXp, m_Stress, affliction_type_id,
  roster.status (3 = dead, still listed but takes no roster slot),
  roster.building_name (non-empty = in a town building), quirks{id:{is_locked}},
  trinkets.items[].id.
Level from resolveXp: 0,2,8,20,40,70,110 → level 0–6.
Quest difficulty 1/3/5 = Apprentice/Veteran/Champion.
Purchased hamlet upgrades are stored as hashed ids in persist.upgrades.json — not yet
decoded; until then, ask the user once and record what is bought in state.

## Decoder sanity check (profile_1, save of 2026-12-06)
- Dismas: heroClass "highwayman", resolveXp 10 (level 2), quirks include quick_reflexes, hatred_of_unholy
- Carbonnel: heroClass "vestal", quirks include quick_reflexes, stout, ennui (ennui is a disease)
- Wallet: gold 32360, crest 6, deed 5, bust 13, portrait 12
- Trinket "cursed_buckle" displays as "Stalwart Buckle" (Highwayman only)

## Agent tools
- list_profiles(), read_save(name)       decoded, read-only
- game_quirk(id), game_trinket(id)        exact effects from game data
- read_state() / write_state()            tiers, notes, per-hero core quirks, decision log
- read_tracker() / write_tracker(rows)    local CSV/JSON tracker
No tool may modify, move or delete game or save files.

## Saved state (persists between weeks)
- Per hero: tier (Main/Rotation/Cut), notes, extra Key quirks for that hero's role, user overrides.
- Quirk value table: quirk id → default rating (positive: Key/Harmless; negative: Problem/Harmless).
- Purchased upgrades (until decoded). Weekly decision log.
User overrides always win.

## Terminology
- Tiers: Main = has Key quirks worth investing in; Rotation = usable rotation; Cut = cut.
- Positions: CB = rank 4 (back), DM = rank 3, AM = rank 2, ST = rank 1 (front).
  Take each class's positions from game data (preferred positions).
- Regions = leagues (Ruins, Weald, Warrens, Cove, Darkest Dungeon).
- Language: English everywhere (tiers, verdicts, labels, names and reasons).
  Use "Positive" / "Negative" in English.

## Quirk display (always this layout, rated for that hero's role)
**<Name>** (<Class>)
- **Positive**
  - Key: quirks that make the hero worth having
  - Harmless: positives that don't matter for this hero
- **Negative**
  - Problem: hurts — fix it, or it's a reason to skip/cut
  - Harmless: harmless (once locked, it fills a slot and blocks worse quirks)
Show "–" for empty. Mark locked quirks with 🔒. Diseases are listed separately.
Curio compulsions (forced-interaction quirks) and speed/accuracy penalties are Problem by default.

## Weekly output (no "roster changes" section)
1. Stagecoach. For each recruit, show two separate ratings:
   - Rating ★1–5 = quality on its own (quirks + class), independent of roster
       ★★★★★ Key quirks, no Problem · ★★★★ good, one fixable Problem · ★★★ usable
       ★★ weak or a hard Problem · ★ bad
   - Decision Recruit/Skip = fit for this roster now (space, missing classes, duplicates)
   - one-line reason + the quirk block.
2. Cut: who to cut, and why. Only when space is needed or the hero isn't worth the cost.
3. Town actions:
   - Sanitarium (quirk) and (disease): who + what. Prefer cheap level-0 fixes and Main.
   - Abbey/Tavern: high-stress heroes. Respect quirks (e.g. Unquiet Mind = can't Meditate,
     Gambler = only gambles, God Fearing).
   - Lock: Key quirks on Main when affordable.
   - Upgrades: by building name, computed from wallet vs exact costs. After the Stagecoach,
     prioritize Guild and Blacksmith (plus their cost reductions). Flag the bottleneck
     heirloom (crests are needed by every building).
   - Sell: trinkets restricted to classes you don't have.
4. Mission + lineup:
   - Pick one quest and say why (league fit, length/XP, reward). Show the reward
     trinket's real effect.
   - Bosses: prefer one when four suitable heroes are free. If one is open but not picked, say what
     is missing. Warn when heroes will soon be too high a level for it.
   - Skills: the standard set for the class and rank (data/skill-sets.json), even if not learned
     yet (gold is normally not an issue); swap at most 2, for a region, boss or party reason. Code works out what to learn, upgrade and equip, and the cost.
   - Lineup block, two trinket rows (heroes have 2 slots):
       CB          DM          AM          ST
       <hero>      <hero>      <hero>      <hero>
       <trinket1>  <trinket1>  <trinket1>  <trinket1>
       <trinket2>  <trinket2>  <trinket2>  <trinket2>

## Hard rules (validated in code before showing the user; fix and retry if violated)
- A hero is in town OR on the mission, never both. Skip heroes in a building.
- Each hero's slot must be one of their class's playable positions.
- Trinket: owned, assigned once, allowed for that class.
- At least one healer. No Abomination with Vestal/Crusader/Leper/Flagellant.
- League clashes: Weald Phobe ↔ Weald, Fear of Beasts ↔ beasts, Automatonophobia or
  Fear of Man ↔ humans, Fear of Eldritch ↔ eldritch (see region traits in dd_tips.md).
  A boss's own enemy types count too.
- Quest difficulty must not exceed the party's levels.
- Cost rule: don't spend more than ~2,000 gold treating a Rotation hero at level 0–1;
  recommend Cut instead.
- Every available hero's disease is treated, or listed with the reason it can wait.
- Never recommend a positive-quirk event for a hero already at 5 positives.

## Output pipeline
The model returns JSON (recruits, cut, town_actions, mission, lineup, skills, trinkets) →
code validates the hard rules → code renders the text above.

## Tracker (roster sheet, local CSV/JSON)
Columns: Name | Class | CB | DM | AM | ST (● where playable) | Tier | Level |
Positive quirks (Key/Harmless) | Negative quirks (Problem/Harmless) | Trinkets | Notes
Sort Main → Rotation → Cut. Remove dismissed heroes. Don't track stress, diseases or status.

## On request
- Who gets a random positive quirk: fewest positives + most long-term value; never a hero
  at 5 positives.
- Guild skills per class: 4 to equip + upgrade order.
- Explain any recommendation using game data.

## Still to add
- Community quirk tier list (user's Google Sheet, tiers are cell colors — download as .xlsx).

## Tests
Keep a few copies of real saves as fixtures, on your own computer only (git-ignored). Test decoding, level math, availability,
trinket class limits and every hard rule. Re-run when prompts or code change.
Pin the SDK version and a snapshot of the game data.
