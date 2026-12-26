import test from 'node:test';
import assert from 'node:assert/strict';
import { legalLineups, partyProblems, slotProblems, validatePlan } from '../src/rules.mjs';
import { renderPlan } from '../src/render.mjs';
import { isRealHeal, planTraining, reaches, SKILL_SETS, skillSlots } from '../src/training.mjs';
import { buildWorld, clashesWith } from '../src/world.mjs';
import { context, goodPlan } from './helpers.mjs';

const { world, g } = context();
const check = (edit, w = world) => { const p = goodPlan(); edit(p); return validatePlan(p, w, g).errors.map(e => `${e.rule}: ${e.message}`); };
const rejects = (edit, re, w) => { const e = check(edit, w); assert.ok(e.some(x => re.test(x)), `expected ${re}, got:\n${e.join('\n') || '(no errors)'}`); };
const change = fn => { const w = structuredClone(world); fn(w); return w; };
const named = (w, n) => w.heroes.find(h => h.name === n);

test('the baseline plan is legal and renders', () => {
  const plan = goodPlan(), { errors, spent } = validatePlan(plan, world, g);
  assert.deepEqual(errors, []);
  assert.deepEqual(spent, { gold: 0, portrait: 2, crest: 6 });
  const text = renderPlan(plan, world, g);
  for (const s of ['## 1. Stagecoach', 'Rating ★★★★☆ · Decision **Recruit**', '## 2. Cut', 'Training Regimen 1', '**Cleanse** — Ruins', "Reward trinket: **Crier's Bell** — +15% scouting chance"]) assert.ok(text.includes(s), s);
  assert.match(text, /CB +DM +AM +ST\nFoliot +Beringar +Dismas +Neville\nChirurgeons Charm +Worrystone +Stalwart Buckle +Book of Relaxation\n– +– +Drifter's Buckle +–/);
});
test('town and mission are exclusive', () => {
  rejects(p => { p.lineup.ST = 'h58'; }, /Craon is in town/);
  rejects(p => { p.lineup.CB = 'h30'; }, /Carbonnel is not available: in Medical Ward/);
  rejects(p => { p.lineup.ST = 'h33'; }, /Addinell is being cut/);
  rejects(p => { p.lineup.ST = 'r66'; p.recruits[1].decision = 'Skip'; }, /recruit you are skipping/);
});
test('a disease is treated or explained, never skipped silently', () => {
  const sick = change(w => { const c = named(w, 'Carbonnel'); c.unavailable = null; });
  rejects(() => {}, /Carbonnel \(h30\) has .*ennui.*disease_wait/, sick);
  rejects(p => { p.disease_wait = [{ hero: 'h30', quirk: 'ennui' }]; }, /needs a "reason"/, sick);
  assert.deepEqual(check(p => { p.disease_wait = [{ hero: 'h30', quirk: 'ennui', reason: 'No free slot' }]; }, sick), []);
  assert.deepEqual(check(p => p.town_actions.push({ type: 'treat_disease', hero: 'h30', quirk: 'ennui', reason: 'Cure' }), sick), []);
});
test('positions', () => rejects(p => { p.lineup.CB = 'h2'; p.lineup.AM = 'h50'; }, /Foliot \(Vestal\) cannot play AM/));
test('duplicate hero and missing slot', () => {
  rejects(p => { p.lineup.DM = 'h2'; }, /same hero/);
  rejects(p => { delete p.lineup.DM; }, /Slot DM needs/);
});
test('trinkets: owned, once, class, two slots, not sold, not on a hero in town', () => {
  rejects(p => { p.trinkets.CB = ['ancestors_map']; }, /not owned/);
  rejects(p => { p.trinkets.CB = ['worrystone']; }, /assigned 2 times/);
  rejects(p => { p.trinkets.AM = []; p.trinkets.ST = ['cursed_buckle']; }, /Highwayman only, not Hellion/);
  rejects(p => { p.trinkets.ST = ['blood_charm', 'disease_charm', 'bloodthirst_ring']; }, /2 slots/);
  rejects(p => { p.town_actions.push({ type: 'sell', trinket: 'worrystone', reason: 'x' }); }, /only sell/);
  rejects(() => {}, /only 0 can be equipped/, change(w => { w.trinkets.find(t => t.id === 'worrystone').usable = 0; }));
});
test('healer required', () => rejects(p => { p.lineup.CB = 'h56'; p.lineup.DM = 'h31'; p.trinkets.CB = []; }, /no healer/));
test('Abomination never parties with religious classes; one Flagellant', () => {
  const h = (classId, tags = [], exclusiveTags = []) => ({ id: classId + Math.random(), classId, class: classId, healer: true, tags, exclusiveTags });
  for (const c of ['vestal', 'crusader', 'leper', 'flagellant']) {
    assert.ok(partyProblems([h('abomination'), h(c)]).some(m => /Abomination/.test(m)), c);
    assert.ok(g.data.heroes[c].tags.includes('religious'), c); // the rule agrees with game data
  }
  assert.deepEqual(partyProblems([h('abomination'), h('occultist')]), []);
  assert.ok(partyProblems([h('flagellant', ['flagellant'], ['flagellant']), h('flagellant', ['flagellant'], ['flagellant'])]).length);
});
test('league clashes', () => {
  const at = (q, d) => clashesWith(g, { quirks: [{ id: q, name: q }] }, d).length > 0;
  for (const [q, yes, no] of [['weald_phobe', ['weald'], ['crypts', 'cove']], ['fear_of_beast', ['warrens'], ['cove', 'crypts']], ['automatonophobia', ['crypts', 'weald', 'warrens'], ['cove']],
    ['fear_of_man', ['crypts', 'weald', 'warrens'], ['cove']], ['fear_of_eldritch', ['cove', 'weald'], ['crypts', 'warrens']], ['quick_reflexes', [], ['crypts', 'cove']]]) {
    for (const d of yes) assert.ok(at(q, d), `${q} should clash with ${d}`);
    for (const d of no) assert.ok(!at(q, d), `${q} should not clash with ${d}`);
  }
  rejects(p => { p.mission.quest_id = 'q4'; }, /Neville clashes with Weald: Fear of Eldritch/);
});
test('quest difficulty against levels, both directions', () => {
  rejects(p => { p.mission.quest_id = 'q6'; }, /too low for a Veteran/);
  const q = world.quests.find(q => q.id === 'q3'), h = named(world, 'Foliot');
  assert.deepEqual(slotProblems(g, h, 'CB', q), []);
  assert.match(slotProblems(g, { ...h, level: 3 }, 'CB', q)[0], /refuses heroes above level 2/);
});
test('cost rule, wallet and prices', () => {
  const paid = change(w => { w.activities.treatment.gold = { lockPositive: 6750, removeNegative: 1350, removeLockedNegative: 4500 }; w.activities.treatment.slotsFree = 1; });
  const treat = { type: 'treat_quirk', hero: 'h31', quirk: 'shocker', reason: 'x' };
  assert.deepEqual(check(p => p.town_actions.push(treat), paid), []);
  rejects(p => p.town_actions.push(treat, { ...treat, quirk: 'guilty_conscience' }), /2700 gold of treatment is over/, paid);
  rejects(p => { p.town_actions.push({ ...treat, hero: 'h58', quirk: 'fear_of_man' }); p.town_actions.shift(); }, /wallet has 1000/, change(w => { w.activities.treatment.gold = { removeNegative: 1350 }; w.activities.treatment.slotsFree = 1; w.wallet.gold = 1000; }));
  rejects(p => p.town_actions.push({ type: 'upgrade', tree: 'blacksmith.cost', reason: 'x' }), /spends 10 crest but the wallet has 6/);
  rejects(p => p.town_actions.push({ type: 'upgrade', tree: 'vestal.weapon', reason: 'x' }), /Unknown building upgrade/);
});
test('town slots, quirk-blocked activities and one activity per hero', () => {
  rejects(p => p.town_actions.push({ type: 'treat_quirk', hero: 'h60', quirk: 'ablutomania', reason: 'x' }), /Treatment Ward has only 0/);
  rejects(p => { p.town_actions[0] = { type: 'stress', hero: 'h31', activity: 'meditation', reason: 'x' }; }, /Pointel cannot use Cloister: Flagellant/);
  rejects(p => p.town_actions.push({ type: 'stress', hero: 'h58', activity: 'prayer', reason: 'x' }), /two town activities/);
  rejects(p => p.town_actions.push({ type: 'treat_disease', hero: 'h30', quirk: 'ennui', reason: 'x' }), /already in Medical Ward/);
});
test('a hero with Unquiet Mind cannot meditate; a Gambler only gambles', () => {
  const blocked = (q, a) => g.data.activities[a].blockedByQuirks.includes(q);
  assert.ok(blocked('unquiet_mind', 'meditation'));
  for (const a of ['meditation', 'prayer', 'flagellation', 'bar', 'brothel']) assert.ok(blocked('gambler', a), a);
  assert.ok(!blocked('gambler', 'gambling'));
});
test('locks: only Key on Main', () => {
  const w = change(x => { x.activities.treatment.slotsFree = 1; });
  rejects(p => p.town_actions.push({ type: 'lock', hero: 'h60', quirk: 'early_riser', reason: 'x' }), /Only lock/, w);
  rejects(p => { p.town_actions[0] = { type: 'lock', hero: 'h58', quirk: 'hatred_of_eldritch', reason: 'x' }; }, /Only lock/, w);
  assert.deepEqual(check(p => { p.town_actions[0] = { type: 'lock', hero: 'h58', quirk: 'steady', reason: 'x' }; }, w), []);
});
test('positive-quirk event never goes to a hero at five positives', () => {
  rejects(p => p.town_actions.push({ type: 'positive_quirk', hero: 'h2', reason: 'x' }), /already has 5 positive/);
  assert.deepEqual(check(p => p.town_actions.push({ type: 'positive_quirk', hero: 'h60', reason: 'x' })), []);
});
test('recruits: complete, rated consistently, and the roster must fit', () => {
  rejects(p => p.recruits.pop(), /Boleyn .* is missing/);
  rejects(p => { p.recruits[0].decision = 'maybe'; }, /Recruit or Skip/);
  rejects(p => { p.cut = []; p.recruits[2].decision = 'Recruit'; }, /13\/12/, change(w => { w.roster.capacity = 12; }));
});
test('saved tier wins: Main is never cut', () => rejects(p => p.cut.push({ id: 'h56', reason: 'x' }), /Main/));
test('malformed plans are reported, not thrown', () => {
  for (const bad of [null, [], 'x', {}, { ...goodPlan(), recruits: [null] }, { ...goodPlan(), lineup: 'x' }, { ...goodPlan(), trinkets: { CB: 'x' } }, { ...goodPlan(), town_actions: [{ type: 'x' }, { type: 'sell' }, { type: 'treat_quirk' }, { type: 'upgrade', tree: ['guild.cost'], reason: 'x' }] }])
    assert.ok(validatePlan(bad, world, g).errors.length);
});
test('mission may be null only when nothing is legal', () => {
  const none = p => { p.mission = p.lineup = p.trinkets = null; };
  rejects(none, /A legal lineup exists/);
  assert.deepEqual(check(none, change(w => { w.quests = w.quests.filter(q => q.id === 'q6'); })), []);
  assert.equal(legalLineups(world, g, world.quests.find(q => q.id === 'q6')).count, 0);
});
test('skills: ideal ones are fine unlearned, impossible ones are not', () => {
  rejects(p => { p.skills = null; }, /skills.CB.equip must list 4/);
  rejects(p => { p.skills.CB.equip[3] = 'smite'; }, /Foliot \(Vestal\) has no skill smite/);
  rejects(p => { p.skills.CB.equip[3] = 'divine_grace'; }, /4 different/);
  rejects(p => { p.skills.CB.equip = ['mace_bash', 'gods_hand', 'gods_illumination', 'divine_grace']; }, /only 1 of those skills from rank 4/);
  rejects(p => { p.skills.CB.equip = ['judgement', 'dazzling_light', 'gods_comfort', 'mace_bash']; }, /healing skill/);
  const poor = change(w => { w.wallet.gold = 0; });
  rejects(() => {}, /wallet has 0/, poor); // skill purchases count against the wallet
});
test('buildings locked by week cannot be used, and skills wait for the Guild', () => {
  const ctx = context(), save = structuredClone(ctx.save);
  save.raw.campaign_log = { ...(save.raw.campaign_log ?? {}), total_weeks: 2 };
  const early = buildWorld({ save, g: ctx.g, state: ctx.state });
  assert.equal(early.week, 1);
  rejects(() => {}, /guild unlocks on week 3/, early);
  rejects(() => {}, /Cloister is unavailable: abbey unlocks on week 2/, early);
  rejects(() => {}, /the Guild unlocks on week 3; equip only the skills the hero has now/, early);
});
test('skills: what to buy comes from the save, the hero level and the Guild', () => {
  const t = planTraining(goodPlan(), world, g), by = slot => Object.fromEntries(t[slot].skills.map(s => [s.id, s]));
  assert.equal(by('ST').iron_swan.learned, false);
  assert.ok(by('ST').iron_swan.gold >= 1000);
  assert.equal(by('ST').wicked_hack.learned, true);
  assert.equal(by('AM').wicked_slice.learned, true); assert.equal(by('AM').wicked_slice.equipped, false);
  const cheap = structuredClone(world); cheap.bought['guild.cost'] = ['a', 'b'];
  assert.equal(planTraining(goodPlan(), cheap, g).ST.gold, Math.round(t.ST.gold * 0.8));
  assert.match(renderPlan(goodPlan(), world, g), /Neville\*\*: Wicked Hack, Iron Swan \(buy\)/);
});
test('skills: the standard sets are real, usable and cover every class', () => {
  for (const [c, { skills }] of Object.entries(g.data.heroes)) {
    const sets = SKILL_SETS[c]; assert.ok(sets, c);
    for (const [rank, ids] of Object.entries(sets)) {
      assert.equal(new Set(ids).size, skillSlots(g, c), `${c} ${rank}`);
      for (const id of ids) assert.ok(skills.some(s => s.id === id), `${c} ${id}`);
      if (rank !== 'all') assert.ok(skills.filter(s => ids.includes(s.id) && reaches(s, rank)).length >= 3, `${c} ${rank}`);
    }
  }
  assert.ok(g.data.heroes.vestal.skills.some(s => SKILL_SETS.vestal[4].includes(s.id) && isRealHeal(s)));
});
test('skills: at most two swaps from the standard set', () => rejects(p => { p.skills.AM.equip = ['pistol_shot', 'grape_shot_blast', 'take_aim', 'point_blank_shot']; }, /changes 3 skills/));
test('a fear of the boss itself counts, even when the region has no such enemies', () => {
  const necro = { region: 'Ruins', dungeon: 'crypts', difficultyName: 'Apprentice', difficulty: 1, minLevel: 0, maxLevel: 2, boss: [{}], enemies: ['unholy', 'man', 'eldritch'] };
  const h = { ...named(world, 'Neville'), unavailable: null };
  assert.match(slotProblems(g, h, 'ST', necro).join(), /Neville clashes with Ruins or its boss: Fear of Eldritch/);
  assert.deepEqual(slotProblems(g, h, 'ST', { ...necro, boss: null, enemies: ['unholy', 'man'] }), []);
});
