// Turns decoded saves + game data + saved state into plain facts. No judgment calls here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './config.mjs';
import { asFloat, asInt } from './dson.mjs';
import { POSITIONS } from './state.mjs';

const TABLES = JSON.parse(readFileSync(join(ROOT, 'data', 'user-tables.json'), 'utf8'));
export const DIFFICULTY = { 1: 'Apprentice', 3: 'Veteran', 5: 'Champion', 6: 'Darkest' };
export const HEIRLOOMS = ['crest', 'deed', 'bust', 'portrait'];
// Enemy types per region, from "Region enemy traits" in dd_tips.md.
export const REGION_ENEMIES = { crypts: ['unholy', 'man'], weald: ['eldritch', 'man'], warrens: ['beast', 'man'], cove: ['eldritch'] };
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

export function quirkIdByName(g, name) {
  const key = norm(name);
  for (const id of Object.keys(g.data.quirks)) if (norm(id) === key || norm(g.quirk(id).name) === key) return id;
  // Names used in the user's own table ("Slayer of Man") differ from the current game text ("Man Slayer").
  return Object.keys(TABLES.quirks).find(id => g.data.quirks[id] && norm(TABLES.quirks[id].name) === key) ?? null;
}

export function classPositions(g, classId) {
  const listed = TABLES.classes[classId]?.positions;
  if (listed) return listed;
  // Classes missing from the table (Fire's Edge DLC): ranks where at most one skill is unusable versus the best rank.
  const skills = g.data.heroes[classId]?.skills;
  if (!skills) return [];
  const usable = [4, 3, 2, 1].map(r => skills.filter(s => s.launch.includes(String(r))).length);
  return POSITIONS.filter((_, i) => usable[i] >= Math.max(...usable) - 1);
}
export const isHealer = (g, classId) =>
  (g.data.heroes[classId]?.skills ?? []).some(s => s.heal && s.target.includes('@') && s.heal[1] >= 4) || classId === 'vestal';

// A melee-only or ranged-only quirk does nothing for a class with (almost) no damaging skills of that type.
function appliesToClass(g, quirkId, classId) {
  const rules = (g.data.quirks[quirkId]?.buffs ?? []).map(b => g.data.buffs[b]?.rule_type);
  for (const [rule, type] of [['meleeonly', 'melee'], ['rangedonly', 'ranged']]) {
    if (rules.length && rules.every(r => r === rule))
      return (g.data.heroes[classId]?.skills ?? []).filter(s => s.type === type && s.damage != null && s.damage > -60 && /\d/.test(s.target) && !s.target.includes('@')).length > 1;
  }
  return true;
}

export function rateQuirk(g, id, classId, hero = { core: [], quirks: {} }) {
  const q = g.data.quirks[id];
  if (hero.quirks[id]) return hero.quirks[id];
  if (!q) return 'unknown';
  if (q.disease) return 'disease';
  if (q.positive && hero.core.some(n => quirkIdByName(g, n) === id)) return 'Key';
  if (!appliesToClass(g, id, classId)) return 'Harmless';
  const listed = TABLES.quirks[id]?.rating;
  if (q.positive) return listed === 'OP' ? 'Key' : 'Harmless';
  if (listed) return listed === 'Remove' ? 'Problem' : 'Harmless';
  // Spec default for unlisted negatives: compulsions and speed/accuracy penalties are Problem.
  const slows = q.buffs.some(b => { const x = g.data.buffs[b]; return x && x.amount < 0 && ['speed_rating', 'attack_rating'].includes(x.stat_sub_type); });
  return q.curio || slows ? 'Problem' : 'Harmless';
}

// 1-5 stars for the hero alone (SPEC "Weekly output"), from quirk ratings. Same scale for recruits and roster.
export function rateHero(quirks) {
  const key = quirks.filter(q => q.rating === 'Key').length, bad = quirks.filter(q => q.rating === 'Problem'), locked = bad.filter(q => q.locked).length;
  const stars = locked ? (key ? 2 : 1) : key ? [5, 4, 3][bad.length] ?? 2 : [3, 2][bad.length] ?? 1;
  const count = (n, one) => `${n || 'no'} ${one}${n === 1 ? '' : 's'}`;
  return { stars, starsWhy: `${count(key, 'key quirk')}, ${count(bad.length, 'problem')}${locked ? ` (${locked} locked in)` : ''}` };
}

// Regions/enemy types a negative quirk punishes, read from its buff conditions.
export function quirkClashes(g, id) {
  const q = g.data.quirks[id], out = { regions: [], enemies: [] };
  if (!q || q.positive || q.disease) return out;
  for (const b of q.buffs.map(x => g.data.buffs[x]).filter(Boolean)) {
    if (b.rule_type === 'in_dungeon') out.regions.push(b.rule_data.string);
    if (['monster_type_count_min', 'monsterType', 'attacking_monster_type'].includes(b.rule_type)) out.enemies.push(b.rule_data.string);
  }
  return { regions: [...new Set(out.regions)], enemies: [...new Set(out.enemies)] };
}
export function clashesWith(g, hero, dungeon, enemies = REGION_ENEMIES[dungeon] ?? []) {
  return hero.quirks.filter(q => { const c = quirkClashes(g, q.id);
    return c.regions.includes(dungeon) || c.enemies.some(e => enemies.includes(e)); }).map(q => q.name);
}

const values = o => Object.values(o ?? {});

// Buildings open as the campaign advances; the game keeps this schedule out of its data files.
export const BUILDING_UNLOCK_WEEK = { stage_coach: 1, abbey: 2, tavern: 2, blacksmith: 3, guild: 3, sanitarium: 4, nomad_wagon: 4, camping_trainer: 4 };
export const buildingUnlocked = (building, week) => week == null || week >= (BUILDING_UNLOCK_WEEK[building] ?? 1);

export function buildWorld({ save, g, state, now = Date.now() }) {
  const { roster, town, quest, estate, upgrades, town_event: ev, game } = save.raw;
  const warnings = [...(g.warnings ?? [])];
  const unknown = new Set();
  // The log counts every week. The event file only remembers the last week that had an event, one lower in the same week,
  // so it is not reliable enough to gate buildings: only the campaign log may.
  const total = asInt(save.raw.campaign_log?.total_weeks), week = total > 0 ? total - 1 : ev ? asInt(ev.last_town_event_week) : null;
  const unlocked = building => buildingUnlocked(building, total > 0 ? total - 1 : null);

  // Purchased buildings: upgrade tree ids are stored as string hashes.
  const bought = {}, heroUpgrades = {};
  for (const p of values(upgrades?.purchases)) {
    if (!asInt(p.is_purchased)) continue;
    const tree = g.treeByHash.get(asInt(p.tree_id)), owner = asInt(p.instance_number), code = String.fromCharCode(asInt(p.requirement_code));
    if (!tree) { if (owner === 0) warnings.push(`Unknown purchased upgrade id ${asInt(p.tree_id)}`); continue; } // camping skills carry an owner
    if (owner === 0) (bought[tree] ??= []).push(code); else ((heroUpgrades[owner] ??= {})[tree] ??= []).push(code);
  }
  if (!upgrades) warnings.push('persist.upgrades.json is missing: building levels unknown, base costs assumed.');
  const has = (tree, code) => !code || (bought[tree] ?? []).includes(code);
  const best = (list, defTree) => (list ?? []).filter(x => has(x.tree ?? defTree, x.code)).at(-1);

  const eventId = ev ? g.eventByHash.get(asInt(ev.current_result_event_id)) ?? null : null;
  const effects = g.data.events[eventId] ?? [];
  if (ev && asInt(ev.current_result_event_id) && !eventId) warnings.push('Current town event is unknown to the game data.');

  const busy = new Map(), activities = {};
  for (const [id, a] of Object.entries(g.data.activities)) {
    const tree = `${a.building}.${id}`, total = best(a.slots, tree)?.value ?? 1;
    const slots = Object.entries(town.buildings[a.building]?.activities?.[id] ?? {}).filter(([k]) => /^\d+$/.test(k)).map(([, v]) => v);
    let used = 0;
    slots.forEach((s, i) => {
      if (asInt(s.hero)) { busy.set(asInt(s.hero), id); used++; }
      else if (i < total && asInt(s.resident_occupied) !== -1) used++; // the Caretaker took it
    });
    const locked = effects.some(e => e.type === 'activity_lock' && e.target === id);
    const buildingLocked = !unlocked(a.building);
    const free = effects.some(e => e.type === 'free_activity' && e.target === id);
    const change = effects.filter(e => e.type === 'activity_cost_change' && e.target === id).reduce((n, e) => n + e.amount, 0);
    const price = list => { const c = best(list, tree); return c ? (free ? 0 : Math.round(c.gold * (1 + change))) : null; };
    activities[id] = { id, name: g.str(`town_activity_name_${id}`, id), building: a.building, buildingLocked, unlockWeek: BUILDING_UNLOCK_WEEK[a.building] ?? 1, slotsFree: locked || buildingLocked ? 0 : Math.max(0, total - used), slots: total, locked, free,
      gold: Object.fromEntries(Object.entries(a.costs).map(([k, v]) => [k, price(v)]).filter(([, v]) => v != null)),
      stressHeal: best(a.stressHeal, tree)?.value ?? null, blockedByQuirks: a.blockedByQuirks };
  }

  const makeHero = (id, h, recruit) => {
    const name = h.actor.name, classId = h.heroClass, saved = recruit ? { tier: null, notes: '', core: [], quirks: {}, positions: null } : state.hero(name);
    const level = g.level(asInt(h.resolveXp));
    const quirks = Object.entries(h.quirks ?? {}).map(([q, v]) => {
      const info = g.quirk(q);
      if (info.unknown) unknown.add(`quirk ${q}`);
      return { ...info, locked: !!asInt(v.is_locked), rating: rateQuirk(g, q, classId, saved), clash: quirkClashes(g, q) };
    });
    const guid = Number(id), status = asInt(h['roster.status'] ?? 0), place = h['roster.building_name'] || busy.get(guid) || null;
    let unavailable = null;
    if (!recruit) {
      if (place) unavailable = `in ${activities[place]?.name ?? place}`;
      else if (asInt(h['roster.missing_duration']) > 0) unavailable = 'missing';
      else if (status > 1) unavailable = status === 2 ? 'in a town building' : `unavailable (status ${status})`;
    }
    return { id: `${recruit ? 'r' : 'h'}${id}`, guid, name, look: asInt(h.actor.colour_variation) ?? 0, classId, class: g.className(classId), level, xp: asInt(h.resolveXp), stress: Math.round(asFloat(h.m_Stress) ?? 0),
      affliction: h.affliction_type_id || null, unavailable, recruit, tier: saved.tier, notes: saved.notes, userSet: saved.userSet ?? [],
      positions: saved.positions ?? classPositions(g, classId), healer: isHealer(g, classId), tags: g.data.heroes[classId]?.tags ?? [], exclusiveTags: g.data.heroes[classId]?.exclusiveTags ?? [],
      quirks, ...rateHero(quirks), trinkets: values(h.trinkets?.items).map(t => t.id), skills: Object.keys(h.skills?.selected_combat_skills ?? {}), upgrades: heroUpgrades[guid] ?? {},
      costMultiplier: g.data.activityCostByLevel[level] ?? 1 };
  };
  // The save keeps dead heroes on the roster with status 3. They take no slot and cannot do anything.
  const alive = ([, h]) => asInt(h.hero_file_data.raw_data.base_root['roster.status'] ?? 0) !== 3;
  const heroes = Object.entries(roster.heroes).filter(alive).map(([id, h]) => makeHero(id, h.hero_file_data.raw_data.base_root, false));
  const recruits = Object.entries(town.buildings.stage_coach?.store?.hero_recruit?.generated ?? {}).map(([id, h]) => makeHero(id, h, true));
  const names = heroes.map(h => h.name);
  for (const n of new Set(names.filter((n, i) => names.indexOf(n) !== i))) warnings.push(`Two heroes are named ${n}; saved tier and notes apply to both.`);

  const wallet = Object.fromEntries(values(estate.wallet).map(w => [w.type, asInt(w.amount)]));
  const trinkets = {};
  const own = (id, count, holder) => { const t = trinkets[id] ??= { ...g.trinket(id), count: 0, usable: 0, heldBy: [] };
    if (t.unknown) unknown.add(`trinket ${id}`);
    t.count += count; if (!holder?.unavailable) t.usable += count; if (holder) t.heldBy.push(holder.name); };
  for (const t of values(estate.trinkets?.items)) own(t.id, asInt(t.amount) || 1);
  for (const h of heroes) for (const id of h.trinkets) own(id, 1, h);

  const quests = Object.entries(quest.quests).filter(([, q]) => q.dungeon !== 'darkestdungeon').map(([id, q]) => {
    // Bosses are "plot quests" too. Only the final Darkest Dungeon is left out.
    const items = values(q.completion_reward?.items_definition?.items), difficulty = asInt(q.difficulty), length = asInt(q.length);
    const goalText = Buffer.from(typeof q.goal_ids === 'string' && /^[0-9a-f]+$/.test(q.goal_ids) ? q.goal_ids : '', 'hex').toString('latin1');
    const goal = /[a-z][a-z0-9_]{3,}[A-Za-z0-9_]*/.exec(goalText.slice(8))?.[0] ?? '';
    const boss = asInt(q.is_plot_quest) && q.type === 'kill_boss' ? g.data.bosses?.[goal] ?? [] : null;
    const freeLevel = effects.some(e => e.type === 'remove_quest_hero_level_restriction');
    return { id: `q${id}`, name: g.str(`town_quest_name_${q.id}`, g.str(`town_quest_name_${q.type}+${length}+${q.dungeon}+${goal}`, q.type)), boss, type: q.type, dungeon: q.dungeon, region: g.str(`dungeon_name_${q.dungeon}`, q.dungeon),
      difficulty, difficultyName: DIFFICULTY[difficulty] ?? 'unknown', length: g.str(`town_quest_length_${length}`, String(length)),
      // Apprentice is open to level 0; Veteran and Champion need heroes of that level.
      minLevel: difficulty <= 1 ? 0 : difficulty, maxLevel: freeLevel ? 99 : g.data.maxLevelByDifficulty[difficulty] ?? 99,
      xp: asInt(q.completion_reward?.resolve_xp) ?? null, gold: items.filter(i => i.type === 'gold').reduce((n, i) => n + asInt(i.amount), 0),
      heirlooms: Object.fromEntries(items.filter(i => i.type === 'heirloom').map(i => [i.id, asInt(i.amount)])), trinkets: items.filter(i => i.type === 'trinket').map(i => g.trinket(i.id)),
      enemies: [...new Set([...(REGION_ENEMIES[q.dungeon] ?? []), ...(boss ?? []).flatMap(b => b.types)])] };
  });

  let freeBuilding = effects.filter(e => e.type === 'upgrade_tag_free' && e.target === 'building').reduce((n, e) => n + e.amount, 0);
  const PRIORITY = { stage_coach: 1, guild: 2, blacksmith: 2 };
  const nextUpgrades = Object.entries(g.data.trees).filter(([, t]) => !t.instanced && t.tags?.includes('building')).flatMap(([tree, t]) => {
    const next = t.levels.find(l => !has(tree, l.code));
    if (!next) return [];
    const building = tree.split('.')[0];
    const missing = Object.fromEntries(Object.entries(next.cost).map(([c, n]) => [c, n - (wallet[c] ?? 0)]).filter(([, n]) => n > 0));
    const locked = [...(unlocked(building) ? [] : [`unlocks on week ${BUILDING_UNLOCK_WEEK[building] ?? 1}`]), ...next.needs.filter(([a, c]) => !has(a, c)).map(([a]) => g.treeName(a))];
    return [{ tree, building, name: g.treeName(tree), level: t.levels.indexOf(next) + 1, of: t.levels.length, code: next.code,
      cost: Object.fromEntries(Object.entries(next.cost).filter(([, n]) => n > 0)), missing, locked, affordable: !locked.length && !Object.keys(missing).length, priority: PRIORITY[building] ?? 3 }];
  }).sort((a, b) => a.priority - b.priority);
  // Bottleneck = heirloom most often missing across the next upgrades, by total shortfall.
  const shortfall = {};
  for (const u of nextUpgrades) for (const [c, n] of Object.entries(u.missing)) if (HEIRLOOMS.includes(c)) shortfall[c] = (shortfall[c] ?? 0) + n;
  const bottleneck = Object.entries(shortfall).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const last = state.read('last_run.json', null);
  if (last?.profile === save.profile && Object.entries(save.mtimes).every(([f, t]) => f === 'game' || last.mtimes?.[f] === t))
    warnings.push('The save has not changed since the last run. Return to town (and let the game save) before planning a new week.');
  else if (last?.profile === save.profile && recruits.length && JSON.stringify(last.recruits) === JSON.stringify(recruits.map(r => r.id)))
    warnings.push('Same Stagecoach recruits as last run: it refreshes only after a mission.');
  if (asInt(game?.inraid)) warnings.push('The save is in the middle of a mission, so town facts may be stale.');
  if (unknown.size) warnings.push(`Not found in game data, treated as unknown: ${[...unknown].join(', ')}`);

  const dlcSlots = values(game?.dlc).reduce((n, d) => n + (g.data.rosterBonus?.[d.name] ?? 0), 0);
  const coachSlots = upgrades ? best(g.data.rosterSize)?.value ?? null : null;
  let capacity = coachSlots == null ? null : coachSlots + dlcSlots;
  if (capacity != null && heroes.length > capacity) {
    warnings.push(`Roster capacity unknown: ${heroes.length} heroes, but purchased upgrades only explain ${capacity}. Check space in the game.`);
    capacity = null;
  }
  const classes = new Set(heroes.map(h => h.classId));
  return { profile: save.profile, savedAt: Math.max(...Object.values(save.mtimes)), generatedAt: now, mtimes: save.mtimes, week,
    buildingsLocked: Object.fromEntries(Object.entries(BUILDING_UNLOCK_WEEK).filter(([b]) => !unlocked(b))),
    warnings, event: eventId ? { id: eventId, name: g.str(`town_event_title_${eventId}`, eventId), effects } : null,
    heroes, recruits, quests, wallet, trinkets: Object.values(trinkets), activities, bought, nextUpgrades, bottleneck, freeBuilding, roster: { size: heroes.length, capacity },
    sellable: Object.values(trinkets).filter(t => t.classes?.length && !t.classes.some(c => classes.has(c)))
      .map(t => ({ id: t.id, name: t.name, classes: t.classes.map(c => g.className(c)), gold: Math.round((g.data.trinkets[t.id].price ?? 0) * g.data.sellFraction) })),
    limits: g.data.limits };
}
