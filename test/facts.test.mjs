import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assertWritable, GAME_DIR, SAVE_ROOT } from '../src/config.mjs';
import { ddHash, decode } from '../src/dson.mjs';
import { buildTracker, toCsv } from '../src/tracker.mjs';
import { quirkBlock } from '../src/render.mjs';
import { outgrowing, positiveQuirkCandidates } from '../src/rules.mjs';
import { rateHero, rateQuirk } from '../src/world.mjs';
import { factsMessage } from '../src/context.mjs';
import { context, FIXTURES } from './helpers.mjs';

const ctx = context(), { world, g } = ctx;
const hero = n => world.heroes.find(h => h.name === n);
const ids = h => h.quirks.map(q => q.id);

test('decoder sanity check from the spec', () => {
  assert.equal(hero('Dismas').classId, 'highwayman');
  assert.equal(hero('Dismas').xp, 10);
  assert.equal(hero('Dismas').level, 2);
  for (const q of ['quick_reflexes', 'hatred_of_unholy']) assert.ok(ids(hero('Dismas')).includes(q));
  assert.equal(hero('Carbonnel').classId, 'vestal');
  for (const q of ['quick_reflexes', 'stout', 'ennui']) assert.ok(ids(hero('Carbonnel')).includes(q));
  assert.equal(hero('Carbonnel').quirks.find(q => q.id === 'ennui').kind, 'disease');
  const { gold, crest, deed, bust, portrait } = world.wallet;
  assert.deepEqual({ gold, crest, deed, bust, portrait }, { gold: 32360, crest: 6, deed: 5, bust: 13, portrait: 12 });
  assert.equal(g.trinket('cursed_buckle').name, 'Stalwart Buckle');
  assert.deepEqual(g.trinket('cursed_buckle').classes, ['highwayman']);
});
test('decoder rejects files that are not saves', () => {
  assert.throws(() => decode(Buffer.alloc(80)), /magic/);
  const real = readFileSync(join(FIXTURES, 'profile_1', 'persist.estate.json'));
  assert.throws(() => decode(real.subarray(0, real.length - 200)), /Truncated/);
});
test('level thresholds come from game data', () => {
  assert.deepEqual([0, 1, 2, 7, 8, 13, 14, 24, 36, 48, 999].map(x => g.level(x)), [0, 0, 1, 1, 2, 2, 3, 4, 5, 6, 6]);
});
test('heroes in Sanitarium slots are unavailable even though building_name is empty', () => {
  assert.equal(hero('Carbonnel').unavailable, 'in Medical Ward');
  assert.equal(hero('Dupasquier').unavailable, 'in Treatment Ward');
  assert.equal(hero('Craon').unavailable, null);
});
test('purchased upgrades decode from hashed ids', () => {
  assert.equal(ddHash('stage_coach.rostersize'), 802358465);
  assert.deepEqual(world.bought['stage_coach.numrecruits'], ['a', 'b', 'c', 'd']);
  assert.deepEqual(world.roster, { size: 11, capacity: 14 }); // 12 from the Stagecoach, +1 each from Shieldbreaker and Runaway
  assert.deepEqual(world.warnings.filter(w => /upgrade/i.test(w)), []);
});
test('contradictory roster capacity is reported as unknown, not guessed', () => {
  const c = context(); c.save.raw.game.dlc = {}; c.g.data.rosterSize = [{ value: 9, tree: null, code: null }]; c.refresh();
  const w = c.world;
  assert.equal(w.roster.capacity, null);
  assert.ok(w.warnings.some(x => /capacity unknown/.test(x)));
});
test('dead heroes stay in the save but not on the roster', () => {
  const c = context('profile_0'), saved = Object.values(c.save.raw.roster.heroes).map(h => h.hero_file_data.raw_data.base_root.actor.name);
  assert.ok(saved.includes('Louet'));
  assert.ok(!c.world.heroes.some(h => h.name === 'Louet'));
  assert.deepEqual(c.world.roster, { size: 15, capacity: 15 });
});
test('town event makes activities free; costs otherwise follow upgrades and level', () => {
  assert.equal(world.event.name, 'Town Fair');
  assert.equal(world.activities.treatment.gold.removeNegative, 0);
  assert.equal(world.activities.treatment.slotsFree, 0);
  assert.equal(world.activities.disease_treatment.slotsFree, 1);
  assert.equal(context('profile_0').world.activities.treatment.gold.removeNegative, 1500);
  assert.deepEqual(g.data.activityCostByLevel, [1, 1, 1, 1.4, 1.4, 1.8, 1.8]);
});
test('quests include bosses but not the Darkest Dungeon, and stagecoach has four recruits', () => {
  const normal = world.quests.filter(q => !q.boss);
  assert.deepEqual(normal.map(q => q.id), ['q3', 'q4', 'q5', 'q6', 'q7']);
  assert.ok(world.quests.every(q => q.dungeon !== 'darkestdungeon'));
  assert.deepEqual(world.recruits.map(r => r.name), ['Louet', 'Gael', 'Percy', 'Boleyn']);
  assert.equal(normal[0].trinkets[0].effects[0], '+15% scouting chance');
});
test('quirk ratings: table, per-hero core, class relevance, defaults, overrides', () => {
  const rating = (h, q) => h.quirks.find(x => x.id === q).rating;
  assert.equal(rating(hero('Dismas'), 'quick_reflexes'), 'Key');
  assert.equal(rating(hero('Pointel'), 'slayer_of_man'), 'Key'); // "Slayer of Man" in state, "Man Slayer" in game
  const old = context('profile_0').world.heroes;
  assert.equal(rating(old.find(h => h.name === 'RUINS HUMAN'), 'necromania'), 'Problem'); // unlisted compulsion
  assert.equal(rateQuirk(g, 'torn_rotator_cuff', 'arbalest'), 'Harmless'); // melee penalty, ranged class
  const c = context();
  c.state.override('Dismas', { quirks: { known_cheat: 'Problem' }, tier: 'Rotation' }); c.refresh();
  const d = c.world.heroes.find(h => h.name === 'Dismas');
  assert.equal(rating(d, 'known_cheat'), 'Problem');
  assert.equal(d.tier, 'Rotation');
});
test('unknown ids are reported as unknown', () => {
  assert.equal(g.trinket('nope').unknown, true);
  assert.equal(g.quirk('nope').unknown, true);
});
test('quirk block layout', () => {
  assert.equal(quirkBlock(hero('Addinell')), '**Addinell** (Leper)\n- **Positive**\n  - Key: –\n  - Harmless: Warrens Scrounger, Weald Scrounger\n- **Negative**\n  - Problem: Automatonophobia 🔒\n  - Harmless: Diurnal');
});
test('tracker: order, columns, no stress or disease, dismissed heroes gone', () => {
  const rows = buildTracker(world, g);
  assert.equal(rows.length, world.heroes.length);
  assert.deepEqual([...new Set(rows.map(r => r.Tier))], ['Main', 'Rotation', 'Cut']);
  assert.doesNotMatch(JSON.stringify(rows), /Ennui/); // Carbonnel's disease
  assert.ok(!Object.keys(rows[0]).some(c => /stress|disease|status/i.test(c)));
  const csv = toCsv([{ ...rows[0], Name: '=1+1', Notes: 'a,"b"' }]);
  assert.match(csv, /'=1\+1/); assert.match(csv, /"a,""b"""/);
});
test('positive quirk candidates exclude heroes at the cap', () => {
  const w = structuredClone(world);
  w.heroes.find(h => h.name === 'Foliot').quirks = Array.from({ length: 5 }, () => ({ kind: 'positive' }));
  const list = positiveQuirkCandidates(w);
  assert.ok(!list.some(h => h.name === 'Foliot' || h.name === 'Dismas'));
  assert.deepEqual(list.map(h => h.positives), list.map(h => h.positives).toSorted((a, b) => a - b));
});
test('freshness warning after a finished week with an unchanged save', () => {
  const c = context();
  assert.ok(!c.world.warnings.some(w => /not changed/.test(w)));
  c.finishWeek({}, ''); c.refresh();
  assert.ok(c.world.warnings.some(w => /not changed/.test(w)));
  c.save.mtimes.roster++; c.refresh();
  assert.ok(c.world.warnings.some(w => /Same Stagecoach/.test(w)));
});
test('writes into game, save or unrelated folders are refused', () => {
  for (const p of [join(SAVE_ROOT, 'profile_1', 'x.json'), join(GAME_DIR, 'x'), join(FIXTURES, 'x'), join(ctx.state.dir, '..', 'x')])
    assert.throws(() => assertWritable(p, ctx.state.dir), /Refusing/);
});
test('reading a save leaves the source files untouched', () => {
  const dir = join(FIXTURES, 'profile_1'), snap = () => readdirSync(dir).map(f => [f, statSync(join(dir, f)).mtimeMs, statSync(join(dir, f)).size]);
  const before = snap(); context(); assert.deepEqual(snap(), before);
});
test('agent state edits cannot beat user overrides', () => {
  const c = context(); c.state.override('Craon', { tier: 'Main' });
  assert.throws(() => c.state.patchHeroes([{ name: 'Craon', tier: 'Cut' }], ['Craon']), /override/);
  assert.throws(() => c.state.patchHeroes([{ name: 'Nobody', tier: 'Cut' }], ['Craon']), /Unknown hero/);
  c.state.patchHeroes([{ name: 'Foliot', tier: 'Main' }], ['Foliot']);
  assert.equal(c.state.hero('Foliot').tier, 'Main');
  assert.ok(existsSync(join(c.state.dir, 'meta.json')));
});
test('stars: one scale for recruits and roster', () => {
  const q = (rating, locked = false) => ({ rating, locked }), stars = (...qs) => rateHero(qs).stars;
  assert.equal(stars(q('Key'), q('Harmless')), 5);
  assert.equal(stars(q('Key'), q('Problem')), 4);
  assert.equal(stars(q('Key'), q('Problem'), q('Problem')), 3);
  assert.equal(stars(q('Key'), q('Problem', true)), 2);
  assert.equal(stars(q('Harmless')), 3);
  assert.equal(stars(q('Problem')), 2);
  assert.equal(stars(q('Problem', true)), 1);
  const { world } = context();
  assert.deepEqual(world.recruits.map(h => [h.name, h.stars]), [['Louet', 2], ['Gael', 4], ['Percy', 3], ['Boleyn', 2]]);
});
test('week moves on after a mission even when no town event happens', () => {
  const c = context(); assert.equal(c.world.week, 7);
  c.save.raw.campaign_log = { total_weeks: 9 }; c.refresh();
  assert.equal(c.world.week, 8);
});
test('the message to the advisor always fits, even with a full roster and a long question', () => {
  const c = context();
  for (const n of [0, 20]) {
    for (let i = 0; i < n; i++) c.world.heroes.push({ ...c.world.heroes[i % 11], id: `h9${i}`, name: `Hero${i}` });
    const m = factsMessage(c, '\uac00'.repeat(2000)), f = JSON.parse(m.slice(m.indexOf('\n') + 1));
    assert.ok(Buffer.byteLength(m) <= 32000);
    assert.equal(f.heroes.length, 11 + n);
    assert.ok(f.heroes[0].positive.Key && f.quests.length); // the essentials stay
  }
});
test('a boss quest has its name, exact boss facts and an outgrowing warning', () => {
  const boss = world.quests.filter(q => q.boss);
  assert.ok(boss.length, 'the fixture save has a boss open');
  for (const q of boss) { assert.ok(q.boss[0].hp > 0 && q.boss[0].skills.length, q.name); assert.match(q.name, /^Kill/); }
  const necro = g.data.bosses.kill_necromancer_A[0];
  assert.equal(necro.hp, 105); assert.deepEqual(necro.types, ['unholy', 'eldritch']); assert.equal(necro.resist.stun, '75%');
  const w = structuredClone(world), h = w.heroes.find(x => x.level === 2); h.xp = g.data.levelXp[3] - 3; h.tier = 'Main';
  assert.ok(outgrowing(w, g, { maxLevel: 2 }).some(o => o.name === h.name && o.xpLeft === 3));
  h.level = 3; assert.ok(!outgrowing(w, g, { maxLevel: 2 }).some(o => o.name === h.name));
});
