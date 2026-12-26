// Hard rules. The model proposes; this file decides whether the plan may be shown.
import { BUILDING_UNLOCK_WEEK, clashesWith, DIFFICULTY } from './world.mjs';
import { POSITIONS } from './state.mjs';
import { isRealHeal, MAX_SWAPS, reaches, skillSlots, standardSet, training } from './training.mjs';

const STRESS_ACTIVITIES = ['meditation', 'prayer', 'flagellation', 'bar', 'gambling', 'brothel'];
export const ACTIONS = ['treat_quirk', 'treat_disease', 'stress', 'lock', 'upgrade', 'sell', 'positive_quirk'];
const RELIGIOUS = ['vestal', 'crusader', 'leper', 'flagellant'];

// Problems with putting this hero in this slot on this quest, independent of the other three.
export function slotProblems(g, hero, slot, quest) {
  const out = [];
  if (hero.unavailable) out.push(`${hero.name} is not available: ${hero.unavailable}`);
  if (!hero.positions.includes(slot)) out.push(`${hero.name} (${hero.class}) cannot play ${slot}; playable: ${hero.positions.join(', ')}`);
  if (hero.level < quest.minLevel) out.push(`${hero.name} is level ${hero.level}, too low for a ${quest.difficultyName} quest (needs ${quest.minLevel})`);
  if (hero.level > quest.maxLevel) out.push(`${hero.name} is level ${hero.level}; the game refuses heroes above level ${quest.maxLevel} on ${quest.difficultyName}`);
  const clash = clashesWith(g, hero, quest.dungeon, quest.enemies); // a boss can be a type its region lacks
  if (clash.length) out.push(`${hero.name} clashes with ${quest.boss ? `${quest.region} or its boss` : quest.region}: ${clash.join(', ')}`);
  return out;
}
export function partyProblems(party) {
  const out = [], ids = party.map(h => h.id);
  if (new Set(ids).size !== ids.length) out.push('The same hero is in the lineup twice');
  if (!party.some(h => h.healer)) out.push('The lineup has no healer');
  if (party.some(h => h.classId === 'abomination')) {
    const bad = party.filter(h => RELIGIOUS.includes(h.classId));
    if (bad.length) out.push(`Abomination cannot party with ${bad.map(h => h.class).join(', ')}`);
  }
  for (const h of party) for (const tag of h.exclusiveTags) if (party.some(o => o !== h && o.tags.includes(tag))) { out.push(`Only one ${h.class} per party`); return out; }
  return out;
}

// Counts legal lineups per quest, so the model (and the user) know when a quest is impossible.
// Heroes still allowed on this quest who will be too high a level for it within about two missions.
export const outgrowing = (world, g, q, within = 6) => world.heroes.filter(h => h.level === q.maxLevel && h.tier !== 'Cut' && g.data.levelXp[h.level + 1] - h.xp <= within)
  .map(h => ({ name: h.name, xpLeft: g.data.levelXp[h.level + 1] - h.xp })).sort((a, b) => a.xpLeft - b.xpLeft);

export function legalLineups(world, g, quest, pool = world.heroes) {
  const guildLocked = world.buildingsLocked?.guild != null;
  const healsFrom = (h, slot) => {
    const rank = 4 - POSITIONS.indexOf(slot), known = g.data.heroes[h.classId]?.skills ?? [], have = h.skills ?? [];
    return known.some(s => have.includes(s.id) && reaches(s, rank) && isRealHeal(s));
  };
  const fits = POSITIONS.map(slot => pool.filter(h => !slotProblems(g, h, slot, quest).length));
  let count = 0, example = null;
  for (const a of fits[0]) for (const b of fits[1]) for (const c of fits[2]) for (const d of fits[3]) {
    const party = [a, b, c, d];
    if (partyProblems(party).length) continue;
    if (guildLocked && !party.some((h, i) => healsFrom(h, POSITIONS[i]))) continue;
    count++; example ??= party.map(h => h.id);
  }
  return { count, example };
}

// Diseases a hero could have cured in town right now.
export const curable = (g, h) => h.unavailable ? [] : h.quirks.filter(q => q.kind === 'disease' && g.data.quirks[q.id]?.treatable);

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
export function validatePlan(plan, world, g) {
  const errors = [], err = (rule, message) => errors.push({ rule, message });
  const spent = { gold: 0 };
  if (!isObj(plan)) return { errors: [{ rule: 'format', message: 'The plan must be one JSON object' }], spent };
  for (const key of ['recruits', 'cut', 'town_actions']) if (!Array.isArray(plan[key]) || !plan[key].every(isObj)) err('format', `"${key}" must be an array of objects`);
  for (const key of ['mission', 'lineup', 'skills', 'trinkets']) if (!(key in plan) || (plan[key] !== null && !isObj(plan[key]))) err('format', `"${key}" must be an object (or null when no quest is possible)`);
  if (errors.length) return { errors, spent };
  const everyone = new Map([...world.heroes, ...world.recruits].map(h => [h.id, h]));
  const reason = (where, o) => { if (typeof o.reason !== 'string' || !o.reason.trim()) err('format', `${where} needs a "reason"`); };

  // 1. Stagecoach
  const seen = new Set();
  for (const r of plan.recruits) {
    const h = world.recruits.find(x => x.id === r.id);
    if (!h) { err('recruit', `Unknown recruit id ${r.id}`); continue; }
    if (seen.has(r.id)) err('recruit', `${h.name} is listed twice`);
    seen.add(r.id); reason(`Recruit ${h.name}`, r);
    if (!['Recruit', 'Skip'].includes(r.decision)) err('recruit', `${h.name}: decision must be Recruit or Skip`);
  }
  for (const h of world.recruits) if (!seen.has(h.id)) err('recruit', `Recruit ${h.name} (${h.id}) is missing`);
  const hired = new Set(plan.recruits.filter(r => r.decision === 'Recruit').map(r => r.id));

  // 2. Cuts
  const cut = new Set();
  for (const c of plan.cut) {
    const h = world.heroes.find(x => x.id === c.id);
    if (!h) { err('cut', `Unknown hero id ${c.id} in cut`); continue; }
    cut.add(h.id); reason(`Cut ${h.name}`, c);
    if (h.unavailable) err('cut', `${h.name} cannot be dismissed now: ${h.unavailable}`);
    if (h.tier === 'Main') err('cut', `${h.name} has tier Main; a saved tier cannot be contradicted (change the tier first)`);
  }
  const after = world.roster.size - cut.size + hired.size;
  if (hired.size && world.roster.capacity != null && after > world.roster.capacity) err('space', `Roster would be ${after}/${world.roster.capacity}: cut more or skip recruits`);

  // 3. Town actions
  const placed = new Map(), slots = {}, treatment = {}, soldIds = new Set(), levels = Object.fromEntries(Object.entries(world.bought).map(([k, v]) => [k, [...v]]));
  let freeUpgrades = world.freeBuilding;
  const place = (h, activity) => {
    const a = world.activities[activity], other = placed.get(h.id);
    if (other && other !== activity) return err('town', `${h.name} cannot be in two town activities`);
    if (other) return; // same Treatment Ward visit can both lock and remove
    placed.set(h.id, activity);
    if (a.buildingLocked) err('town', `${a.name} is unavailable: ${a.building} unlocks on week ${a.unlockWeek ?? BUILDING_UNLOCK_WEEK[a.building]}`);
    else if (a.locked) err('town', `${a.name} is closed this week`);
    else if ((slots[activity] = (slots[activity] ?? 0) + 1) > a.slotsFree) err('town', `${a.name} has only ${a.slotsFree} free slot(s)`);
  };
  const pay = (gold, h) => { const n = Math.round(gold * h.costMultiplier); spent.gold += n; return n; };
  for (const a of plan.town_actions) {
    if (!ACTIONS.includes(a.type)) { err('format', `Unknown town action type "${a.type}"`); continue; }
    reason(`Town action ${a.type}`, a);
    if (a.type === 'upgrade') {
      if (typeof a.tree !== 'string') { err('format', 'Upgrade "tree" must be a string'); continue; }
      const tree = g.data.trees[a.tree], next = tree?.levels.find(l => !(levels[a.tree] ?? []).includes(l.code));
      if (!tree || tree.instanced) { err('upgrade', `Unknown building upgrade "${a.tree}"`); continue; }
      if (!next) { err('upgrade', `${g.treeName(a.tree)} is already maxed`); continue; }
      const building = a.tree.split('.')[0], unlockWeek = world.buildingsLocked?.[building];
      if (unlockWeek != null) { err('upgrade', `${g.treeName(a.tree)} cannot be upgraded yet: ${building} unlocks on week ${unlockWeek}`); continue; }
      if (next.needs.some(([t, c]) => !(levels[t] ?? []).includes(c))) err('upgrade', `${g.treeName(a.tree)} is missing a prerequisite`);
      (levels[a.tree] ??= []).push(next.code);
      if (freeUpgrades > 0) freeUpgrades--; else for (const [c, n] of Object.entries(next.cost)) spent[c] = (spent[c] ?? 0) + n;
      continue;
    }
    if (a.type === 'sell') {
      const t = world.sellable.find(x => x.id === a.trinket);
      if (!t) err('sell', `${g.trinket(a.trinket).name}: only sell owned trinkets restricted to classes you don't have`);
      else if (world.recruits.some(r => hired.has(r.id) && g.data.trinkets[t.id].classes.includes(r.classId))) err('sell', `${t.name} fits a recruit you are hiring`);
      soldIds.add(a.trinket);
      continue;
    }
    const h = everyone.get(a.hero);
    if (!h) { err('town', `Unknown hero id ${a.hero}`); continue; }
    if (h.recruit && !hired.has(h.id)) err('town', `${h.name} is not being hired`);
    if (cut.has(h.id)) err('town', `${h.name} is being cut; don't spend on them`);
    if (a.type === 'positive_quirk') {
      if (h.quirks.filter(q => q.kind === 'positive').length >= g.data.limits.positive) err('positive_quirk', `${h.name} already has ${g.data.limits.positive} positive quirks`);
      continue;
    }
    if (h.unavailable) { err('town', `${h.name} is already ${h.unavailable}`); continue; }
    if (a.type === 'stress') {
      const act = world.activities[a.activity];
      if (!act || !STRESS_ACTIVITIES.includes(a.activity)) { err('town', `Unknown stress activity "${a.activity}"`); continue; }
      const block = h.quirks.filter(q => act.blockedByQuirks.includes(q.id));
      if (block.length) err('town', `${h.name} cannot use ${act.name}: ${block.map(q => q.name).join(', ')}`);
      place(h, a.activity); pay(act.gold.default ?? 0, h);
      continue;
    }
    const q = h.quirks.find(x => x.id === a.quirk);
    if (!q) { err('town', `${h.name} has no quirk "${a.quirk}"`); continue; }
    if (!g.data.quirks[q.id]?.treatable) err('town', `${q.name} cannot be treated`);
    if (a.type === 'treat_disease') {
      if (q.kind !== 'disease') err('town', `${q.name} is not a disease`);
      place(h, 'disease_treatment');
      treatment[h.id] = (treatment[h.id] ?? 0) + pay(world.activities.disease_treatment.gold.disease, h);
    } else if (a.type === 'treat_quirk') {
      if (q.kind !== 'negative') err('town', `${q.name} is not a negative quirk`);
      place(h, 'treatment');
      treatment[h.id] = (treatment[h.id] ?? 0) + pay(world.activities.treatment.gold[q.locked ? 'removeLockedNegative' : 'removeNegative'], h);
    } else {
      if (q.kind !== 'positive' || q.locked) err('lock', `${q.name} on ${h.name} is not an unlocked positive quirk`);
      else if (q.rating !== 'Key' || h.tier !== 'Main') err('lock', `Only lock Key quirks on Main heroes (${h.name}: ${q.name} is ${q.rating}, tier ${h.tier ?? 'Unset'})`);
      if (h.quirks.filter(x => x.kind === 'positive' && x.locked).length >= g.data.limits.lockedPositive) err('lock', `${h.name} already has the maximum of locked positives`);
      place(h, 'treatment'); pay(world.activities.treatment.gold.lockPositive, h);
    }
  }
  // A disease may wait, but never silently.
  const wait = plan.disease_wait ?? [], cured = new Set(plan.town_actions.filter(a => a.type === 'treat_disease').map(a => `${a.hero} ${a.quirk}`));
  if (!Array.isArray(wait) || !wait.every(isObj)) err('format', '"disease_wait" must be an array of objects');
  else {
    for (const x of wait) reason(`disease_wait ${x.hero}`, x);
    for (const h of world.heroes) if (!cut.has(h.id)) for (const q of curable(g, h)) if (!cured.has(`${h.id} ${q.id}`) && !wait.some(x => x.hero === h.id && x.quirk === q.id))
      err('disease', `${h.name} (${h.id}) has ${q.name} (${q.id}): add treat_disease, or a disease_wait entry that says why it can wait`);
  }
  for (const [id, gold] of Object.entries(treatment)) { const h = everyone.get(id);
    if (h.tier !== 'Main' && h.level <= 1 && gold > 2000) err('cost', `${h.name} (${h.tier ?? 'Unset'}, level ${h.level}): ${gold} gold of treatment is over the ~2000 limit; cut the hero instead`); }
  for (const [c, n] of Object.entries(spent)) if (n > (world.wallet[c] ?? 0)) err('wallet', `Plan spends ${n} ${c} but the wallet has ${world.wallet[c] ?? 0}`);

  // 4. Mission, lineup, trinkets
  const pool = [...world.heroes.filter(h => !cut.has(h.id) && !placed.has(h.id)), ...world.recruits.filter(r => hired.has(r.id))];
  if (plan.mission === null) {
    if (plan.lineup !== null) err('lineup', 'No mission, so "lineup" must be null');
    const open = world.quests.filter(q => legalLineups(world, g, q, pool).count);
    if (open.length) err('mission', `A legal lineup exists for ${open.map(q => `${q.name} in ${q.region} (${q.id})`).join(', ')}; pick one`);
    return { errors, spent };
  }
  const quest = world.quests.find(q => q.id === plan.mission.quest_id);
  if (!quest) err('mission', `Unknown quest id ${plan.mission.quest_id}`);
  reason('Mission', plan.mission);
  const party = [];
  for (const slot of POSITIONS) {
    const h = everyone.get(plan.lineup?.[slot]);
    if (!h) { err('lineup', `Slot ${slot} needs a valid hero id (got ${plan.lineup?.[slot]})`); continue; }
    party.push(h);
    if (h.recruit && !hired.has(h.id)) err('lineup', `${h.name} is a recruit you are skipping`);
    if (cut.has(h.id)) err('lineup', `${h.name} is being cut`);
    if (placed.has(h.id)) err('lineup', `${h.name} is in town (${world.activities[placed.get(h.id)].name}) and cannot go on the mission`);
    if (quest) for (const m of slotProblems(g, h, slot, quest)) err('lineup', m);
  }
  if (party.length === 4) for (const m of partyProblems(party)) err('lineup', m);

  // When the Guild is open, ideal skills, learned or not. Before that, only skills the hero already has.
  // Only the cost to learn a missing skill is required; rank upgrades are optional and never block a plan.
  const guildLocked = world.buildingsLocked?.guild != null, guildOpens = world.buildingsLocked?.guild ?? BUILDING_UNLOCK_WEEK.guild;
  const projected = { ...world, bought: levels };
  let heals = false, learnGold = 0;
  POSITIONS.forEach((slot, i) => {
    const h = everyone.get(plan.lineup?.[slot]), rank = 4 - i, pick = plan.skills?.[slot]?.equip;
    if (!h) return;
    const known = g.data.heroes[h.classId]?.skills ?? [], n = skillSlots(g, h.classId);
    if (!Array.isArray(pick) || pick.length !== n || new Set(pick).size !== n) return err('skills', `skills.${slot}.equip must list ${n} different skill ids for ${h.name}`);
    if (typeof plan.skills[slot].why !== 'string' || !plan.skills[slot].why.trim()) err('format', `skills.${slot} needs a "why"`);
    const bad = pick.filter(id => !known.some(s => s.id === id));
    if (bad.length) return err('skills', `${h.name} (${h.class}) has no skill ${bad.join(', ')}; choose from ${known.map(s => s.id).join(', ')}`);
    if (guildLocked) {
      const have = h.skills ?? [];
      if (have.length !== pick.length || have.some(id => !pick.includes(id)))
        return err('skills', `${h.name}: the Guild unlocks on week ${guildOpens}; equip only the skills the hero has now (${have.join(', ')})`);
    } else {
      const standard = standardSet(h.classId, rank), swaps = standard ? pick.filter(id => !standard.includes(id)) : [];
      if (swaps.length > MAX_SWAPS) err('skills', `${h.name} changes ${swaps.length} skills; start from the standard set (${standard.join(', ')}) and swap at most ${MAX_SWAPS}`);
    }
    const usable = known.filter(s => pick.includes(s.id) && reaches(s, rank));
    if (!guildLocked && n === 4 && usable.length < 3) err('skills', `${h.name} can use only ${usable.length} of those skills from rank ${rank}; at least 3 must work there (${known.filter(s => reaches(s, rank)).map(s => s.id).join(', ')})`);
    if (usable.some(isRealHeal)) heals = true;
    learnGold += training(h, pick, projected, g).learnGold;
  });
  if (party.length === 4 && !heals && !errors.some(e => e.rule === 'skills')) err('skills', 'Nobody in the lineup has a healing skill equipped that works from their rank');
  const goldLeft = world.wallet.gold ?? 0;
  if (learnGold && spent.gold <= goldLeft && spent.gold + learnGold > goldLeft)
    err('wallet', `Plan spends ${spent.gold + learnGold} gold (${spent.gold} town + ${learnGold} skills) but the wallet has ${goldLeft}`);

  const used = {};
  for (const [slot, list] of Object.entries(plan.trinkets ?? {})) {
    if (!POSITIONS.includes(slot) || !Array.isArray(list)) { err('trinket', `trinkets.${slot} must be a list under CB, DM, AM or ST`); continue; }
    const h = everyone.get(plan.lineup?.[slot]);
    if (list.length > 2) err('trinket', `${slot} has ${list.length} trinkets; heroes have 2 slots`);
    if (new Set(list).size !== list.length) err('trinket', `${slot} lists the same trinket twice`);
    for (const id of list) {
      const t = world.trinkets.find(x => x.id === id);
      if (!t) { err('trinket', `Trinket "${id}" is not owned`); continue; }
      if (t.unknown) err('trinket', `Trinket "${id}" is unknown to the game data`);
      if (soldIds.has(id) && t.count <= 1) err('trinket', `${t.name} is being sold`);
      if ((used[id] = (used[id] ?? 0) + 1) > t.usable) err('trinket', `${t.name} is assigned ${used[id]} times but only ${t.usable} can be equipped now`);
      if (h && t.classes?.length && !t.classes.includes(h.classId)) err('trinket', `${t.name} is ${t.classes.map(c => g.className(c)).join('/')} only, not ${h.class}`);
    }
  }
  return { errors, spent };
}

// "Who gets a random positive quirk": never at the cap, fewest positives first, then long-term value.
export function positiveQuirkCandidates(world) {
  const tier = { Main: 0, Rotation: 1 };
  return world.heroes.filter(h => h.tier !== 'Cut')
    .map(h => ({ id: h.id, name: h.name, class: h.class, tier: h.tier, level: h.level, positives: h.quirks.filter(q => q.kind === 'positive').length }))
    .filter(h => h.positives < world.limits.positive)
    .sort((a, b) => a.positives - b.positives || (tier[a.tier] ?? 2) - (tier[b.tier] ?? 2) || b.level - a.level);
}
export { DIFFICULTY };
