import { loadGameData } from './gamedata.mjs';
import { readProfile } from './saves.mjs';
import { State } from './state.mjs';
import { buildWorld, clashesWith } from './world.mjs';
import { outgrowing, legalLineups } from './rules.mjs';
import { planView } from './view.mjs';
import { SKILL_SETS } from './training.mjs';

// One run's view of the game: a save copied once, plus state that tools may change.
export class Context {
  constructor({ profile, saveRoot, gameDir, stateDir } = {}) {
    this.state = new State(stateDir);
    this.saveRoot = saveRoot;
    this.save = readProfile({ root: saveRoot, profile });
    this.g = loadGameData({ gameDir, mode: this.save.raw.game?.game_mode || 'base' });
    this.refresh();
  }
  refresh() { return this.world = buildWorld({ save: this.save, g: this.g, state: this.state }); }
  finishWeek(plan, text) {
    this.state.logDecision({ at: new Date().toISOString(), profile: this.save.profile, week: this.world.week, plan });
    this.state.write('last_run.json', { at: new Date().toISOString(), profile: this.save.profile, week: this.world.week, mtimes: this.save.mtimes, recruits: this.world.recruits.map(r => r.id) });
    this.state.writeText('last_plan.md', text);
  }
  saveView(plan) { this.state.write('last_view.json', planView(plan, this.world, this.g)); } // what the web page shows
}

export function heroFacts(h, world, g) {
  const group = (kind, rating) => h.quirks.filter(q => q.kind === kind && (!rating || q.rating === rating)).map(q => ({ id: q.id, name: q.name, ...(q.locked ? { locked: true } : {}), effects: q.effects }));
  return { id: h.id, name: h.name, class: h.class, level: h.level, stars: h.stars, stress: h.stress, ...(h.affliction ? { affliction: h.affliction } : {}),
    ...(h.recruit ? {} : { tier: h.tier ?? 'Unset', notes: h.notes, user_set: h.userSet, available: !h.unavailable, ...(h.unavailable ? { why_unavailable: h.unavailable } : {}) }),
    positions: h.positions, healer: h.healer, skills: h.skills, trinkets: h.trinkets,
    positive: { Key: group('positive', 'Key'), Harmless: group('positive', 'Harmless') }, negative: { Problem: group('negative', 'Problem'), Harmless: group('negative', 'Harmless') }, diseases: group('disease'),
    unknown_quirks: h.quirks.filter(q => q.unknown).map(q => q.id),
    cannot_enter: Object.keys({ crypts: 1, weald: 1, warrens: 1, cove: 1 }).map(d => [g.str(`dungeon_name_${d}`, d), clashesWith(g, h, d)]).filter(([, c]) => c.length).map(([r, c]) => `${r} (${c.join(', ')})`),
    blocked_stress_activities: Object.values(world.activities).filter(a => a.blockedByQuirks.some(b => h.quirks.some(q => q.id === b))).map(a => a.id),
    activity_cost_multiplier: h.costMultiplier };
}

export function weeklyFacts({ world, g, state }) {
  return { week: world.week, warnings: world.warnings, town_event: world.event, wallet: world.wallet, roster: world.roster,
    buildings_locked: world.buildingsLocked,
    heroes: world.heroes.map(h => heroFacts(h, world, g)), recruits: world.recruits.map(h => heroFacts(h, world, g)),
    standard_skills: Object.fromEntries([...new Set([...world.heroes, ...world.recruits].map(h => h.classId))].map(c => [c, SKILL_SETS[c] ?? null])),
    quests: world.quests.map(q => ({ ...q, legal_lineups: legalLineups(world, g, q).count, ...(q.boss ? { outgrowing: outgrowing(world, g, q) } : {}) })),
    owned_trinkets: world.trinkets.map(({ id, name, classes, effects, count, usable, heldBy }) => ({ id, name, classes, effects, count, usable, heldBy })), sellable: world.sellable,
    town_activities: Object.values(world.activities).map(({ blockedByQuirks, ...a }) => a), next_upgrades: world.nextUpgrades, free_building_upgrades: world.freeBuilding, bottleneck_heirloom: world.bottleneck,
    recent_decisions: recentDecisions(state.decisions(8), world) };
}

// Past plans in short: the latest one per week, names instead of ids.
function recentDecisions(list, world) {
  const name = id => [...world.heroes, ...world.recruits].find(h => h.id === id)?.name ?? id;
  const byWeek = new Map(list.filter(d => !d.profile || d.profile === world.profile).map(d => [d.week, d]));
  return [...byWeek.values()].slice(-3).map(({ week, plan }) => ({ week, mission: plan.mission?.reason?.slice(0, 160) ?? null, lineup: Object.values(plan.lineup ?? {}).map(name),
    recruited: (plan.recruits ?? []).filter(r => r.decision === 'Recruit').map(r => name(r.id)), cut: (plan.cut ?? []).map(c => name(c.id)) }));
}

// The harness refuses messages over 32,000 bytes, and a full roster can pass that. Leave out the least
// useful parts first; the advisor can still look each of them up with a tool.
export const MESSAGE_LIMIT = 32000;
export function factsMessage(ctx, intro) {
  const f = weeklyFacts(ctx), people = () => [...f.heroes, ...f.recruits], omitted = [];
  const text = () => `${intro}\n${JSON.stringify(omitted.length ? { ...f, omitted } : f)}`;
  const steps = [
    ['effects of Harmless quirks (dd.game_quirk)', () => { for (const h of people()) for (const g of [h.positive, h.negative]) for (const q of g.Harmless) delete q.effects; }],
    ['upgrades that cannot be bought yet (dd.read_save upgrades)', () => { f.next_upgrades = f.next_upgrades.filter(u => u.affordable || u.priority < 3); }],
    ['recent decisions (dd.read_state)', () => { f.recent_decisions = []; }],
    ['effects of all quirks (dd.game_quirk)', () => { for (const h of people()) for (const g of [h.positive, h.negative]) for (const q of Object.values(g).flat()) delete q.effects; }],
    ['skills and notes of heroes who cannot go on a mission (dd.read_save roster)', () => { for (const h of f.heroes) if (!h.available) { delete h.skills; delete h.notes; } }],
    ['empty fields', () => { for (const h of people()) for (const [k, v] of Object.entries(h)) if (v === '' || v === null || (Array.isArray(v) && !v.length)) delete h[k]; }],
    ['Harmless quirks (dd.read_save roster)', () => { for (const h of people()) { delete h.positive.Harmless; delete h.negative.Harmless; } }],
    ['skills equipped now, which never affect the ideal set (dd.read_save roster)', () => { for (const h of people()) { delete h.skills; delete h.activity_cost_multiplier; } }],
    ['effects of owned trinkets (dd.game_trinket)', () => { for (const t of f.owned_trinkets) delete t.effects; }],
  ];
  while (Buffer.byteLength(text()) > MESSAGE_LIMIT - 200 && steps.length) { const [what, drop] = steps.shift(); drop(); omitted.push(what); }
  if (Buffer.byteLength(text()) > MESSAGE_LIMIT) throw Error('The roster is too large to send to the advisor in one message.');
  return text();
}
