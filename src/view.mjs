// Plain data for the web page. Facts and validated plans only; nothing is decided here.
import { POSITIONS } from './state.mjs';
import { curable, validatePlan } from './rules.mjs';
import { townItems } from './render.mjs';
import { standardSet, training, trainingText } from './training.mjs';

const RANK = { CB: 4, DM: 3, AM: 2, ST: 1 };

const trinketView = (g, id) => { const t = g.trinket(id); return { id, name: t.name, effects: t.unknown ? ['unknown'] : t.effects, classes: (t.classes ?? []).map(c => g.className(c)) }; };

export function heroView(h, g) {
  const names = new Map((g.skills(h.classId).skills ?? []).map(s => [s.id, s.name]));
  return { id: h.id, name: h.name, class: h.class, classId: h.classId, look: h.look, level: h.level, stars: h.stars, starsWhy: h.starsWhy, stress: h.stress, affliction: h.affliction, tier: h.tier, notes: h.notes,
    positions: h.positions, unavailable: h.unavailable, skills: h.skills.map(id => ({ id, name: names.get(id) ?? id })), trinkets: h.trinkets.map(t => trinketView(g, t)),
    quirks: h.quirks.map(q => ({ id: q.id, name: q.name, kind: q.kind ?? 'unknown', rating: q.rating, locked: q.locked, effects: q.effects ?? ['unknown'] })) };
}
export function questView(q, g) {
  return { id: q.id, name: q.name, boss: !!q.boss, type: q.type, dungeon: q.dungeon, region: q.region, difficulty: q.difficulty, difficultyName: q.difficultyName, length: q.length, xp: q.xp, gold: q.gold,
    heirlooms: q.heirlooms, trinkets: q.trinkets.map(t => trinketView(g, t.id)) };
}

// Self-contained, so the page can still show the plan after the town changes.
export function planView(plan, world, g) {
  const { errors } = validatePlan(plan, world, g);
  if (errors.length) throw Error('Only a valid plan can be shown');
  const all = new Map([...world.heroes, ...world.recruits].map(h => [h.id, h])), hero = id => heroView(all.get(id), g);
  const quest = plan.mission && world.quests.find(q => q.id === plan.mission.quest_id);
  return { profile: world.profile, week: world.week, at: new Date().toISOString(),
    recruits: plan.recruits.map(r => ({ hero: hero(r.id), decision: r.decision, reason: r.reason })),
    cut: plan.cut.map(c => ({ hero: hero(c.id), reason: c.reason })),
    town: townItems(plan, world, g).filter(i => i.group !== 'Guild skills').map(i => ({ ...i, hero: i.hero && hero(i.hero) })),
    diseaseWait: plan.disease_wait ?? [],
    mission: quest ? { quest: questView(quest, g), reason: plan.mission.reason,
      party: POSITIONS.map((slot, i) => ({ slot, rank: 4 - i, hero: hero(plan.lineup[slot]), equip: plan.skills[slot].equip, why: plan.skills[slot].why, trinkets: (plan.trinkets?.[slot] ?? []).map(t => trinketView(g, t)) })) } : null };
}

// Diseases the plan leaves alone. Read from the live save, so one caught after planning shows up too.
function untreated(plan, world, g) {
  const gone = new Set(plan.cut.map(c => c.hero.id)), party = new Set(plan.mission?.party.map(p => p.hero.id));
  return world.heroes.filter(h => !gone.has(h.id)).flatMap(h => curable(g, h)
    .filter(q => !plan.town.some(t => t.group === 'Sanitarium (disease)' && t.hero?.id === h.id && t.what === `remove ${q.name}`))
    .map(q => ({ hero: heroView(h, g), name: q.name, effects: q.effects ?? ['unknown'], gold: Math.round(world.activities.disease_treatment.gold.disease * h.costMultiplier), onMission: party.has(h.id),
      locked: !!world.activities.disease_treatment?.buildingLocked, unlockWeek: world.activities.disease_treatment?.unlockWeek ?? null,
      reason: plan.diseaseWait?.find(x => x.hero === h.id && x.quirk === q.id)?.reason ?? null })));
}

// Read from the live save each time, so a skill stops being "to buy" as soon as it is bought.
function withSkills(plan, world, g) {
  if (!plan?.mission) return plan;
  const live = new Map([...world.heroes, ...world.recruits].map(h => [h.guid, h])), todo = [];
  const party = plan.mission.party.map(p => {
    const h = live.get(Number(p.hero.id.slice(1))), standard = standardSet(p.hero.classId, p.rank), ids = p.equip ?? standard;
    if (!h || !ids) return p;
    const t = training(h, ids, world, g), what = trainingText(t), swapped = !!standard && ids.some(id => !standard.includes(id));
    if (what) todo.push({ hero: heroView(h, g), who: h.name, what, gold: t.gold });
    return { ...p, skills: t.skills.map(s => ({ ...s, swap: !!standard && !standard.includes(s.id) })), swapped };
  });
  return { ...plan, mission: { ...plan.mission, party }, training: todo };
}

export function worldView(ctx) {
  const { world, g, state } = ctx;
  let plan = state.read('last_view.json', null);
  if (!plan) { // a plan made before the web page existed
    const last = state.decisions(1)[0];
    if (last?.profile === world.profile && last.week === world.week) try { plan = { ...planView(last.plan, world, g), at: last.at }; } catch { /* the town has changed since */ }
  }
  if (plan?.profile !== world.profile) plan = null;
  const current = !!plan && plan.week === world.week;
  return { profile: world.profile, week: world.week, savedAt: world.savedAt, event: world.event?.name ?? null, wallet: world.wallet, bottleneck: world.bottleneck, roster: world.roster,
    // "Nothing changed since the last run" is expected while this week's plan is on screen.
    warnings: world.warnings.filter(w => !current || !/^(The save has not changed|Same Stagecoach)/.test(w)),
    heroes: world.heroes.map(h => ({ ...heroView(h, g), ideal: h.positions.map(p => ({ rank: RANK[p], set: standardSet(h.classId, RANK[p]) })).filter(x => x.set).map(x => ({ rank: x.rank, ...training(h, x.set, world, g) })) })), recruits: world.recruits.map(h => heroView(h, g)),
    plan: current ? { ...withSkills(plan, world, g), untreated: untreated(plan, world, g) } : plan, planIsCurrent: current };
}
