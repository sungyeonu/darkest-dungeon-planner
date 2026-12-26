import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { Context, factsMessage, weeklyFacts } from './context.mjs';
import { writeSnapshot } from './gamedata.mjs';
import { listProfiles } from './saves.mjs';
import { RATINGS, TIERS } from './state.mjs';
import { quirkIdByName } from './world.mjs';
import { positiveQuirkCandidates, validatePlan } from './rules.mjs';
import { quirkBlock, renderPlan, starText } from './render.mjs';
import { buildTracker, COLUMNS, saveTracker } from './tracker.mjs';

const HELP = `Darkest Dungeon weekly helper

  week                 plan this week (needs a model, see .env.example)
  ask "<question>"     ask about the roster, skills, quirks or a recommendation
  facts [--json]       show the decoded facts, no model needed
  tracker              refresh state/tracker.csv and tracker.json
  positive             who should get a random positive quirk
  set <hero> key=value ...   save your own decision; it always wins
       tier=Main|Rotation|Cut   notes="..."   core="Quick Reflexes"   "quirk:Known Cheat=Problem"
  check <plan.json>    validate and show a plan file
  profiles             list save profiles
  snapshot             pin the current game data for tests

  --profile profile_1  use a specific profile (default: most recent)`;
// Names and model text come from outside; drop terminal control codes before printing.
const safe = s => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
const print = s => console.log(safe(s));

function printFacts({ world, g }) {
  print(`${world.profile}, week ${world.week ?? 'unknown'}, saved ${new Date(world.savedAt).toLocaleString('sv-SE')}`);
  for (const w of world.warnings) print(`⚠ ${w}`);
  if (world.event) print(`Town event: ${world.event.name}`);
  print(`Wallet: ${Object.entries(world.wallet).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  print(`Roster: ${world.roster.size}/${world.roster.capacity ?? 'unknown'}   Bottleneck: ${world.bottleneck ?? 'none'}`);
  const locked = Object.entries(world.buildingsLocked ?? {});
  if (locked.length) print(`Locked buildings: ${locked.map(([b, w]) => `${b} (week ${w})`).join(', ')}`);
  const f = weeklyFacts({ world, g, state: { decisions: () => [] } });
  print('\nQuests');
  for (const q of f.quests) print(`  ${q.boss ? 'BOSS ' : ''}${q.name}, ${q.region}, ${q.difficultyName}, ${q.length}: ${q.legal_lineups} legal lineups; ${q.trinkets.map(t => `${t.name} (${t.unknown ? 'unknown' : t.effects.join(', ')})`).join(', ')}`);
  print('\nAffordable upgrades');
  for (const u of world.nextUpgrades.filter(x => x.affordable)) print(`  ${u.name} ${u.level}: ${Object.entries(u.cost).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  print('\nRecruits\n');
  for (const h of world.recruits) print(`${quirkBlock(h)}\n- ${starText(h.stars)} (${h.starsWhy})\n`);
  print('Heroes\n');
  for (const h of world.heroes) print(`${quirkBlock(h)}\n- ${starText(h.stars)} (${h.starsWhy})\n- ${h.tier ?? 'Unset'}, level ${h.level}, stress ${h.stress}${h.unavailable ? `, ${h.unavailable}` : ''}\n`);
}

async function withAdvisor(ctx, run) {
  const { openAdvisor, providerFromEnv } = await import('./agent.mjs');
  const { harness, session } = await openAdvisor(ctx, providerFromEnv());
  const cancel = () => { void session.cancel().catch(() => {}); };
  process.once('SIGINT', cancel);
  const ui = {
    status: s => console.error(safe(s)),
    event: i => { if (i.summary?.type === 'tool_started') console.error(`  · ${safe(i.summary.tool)}`); },
    approve: async i => {
      if (!process.stdin.isTTY) { console.error(`Denied ${safe(i.tool)}: no terminal to ask in`); return false; }
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try { return /^y(es)?$/i.test((await rl.question(`The agent wants to run ${safe(i.tool)}:\n${safe(JSON.stringify(i.arguments, null, 1))}\nAllow once? [y/N] `)).trim()); }
      finally { rl.close(); }
    },
  };
  try { return await run(session, ui); }
  finally { process.off('SIGINT', cancel); await harness.shutdown(); }
}

function setHero(ctx, name, pairs) {
  const hero = ctx.world.heroes.find(h => h.name.toLowerCase() === String(name).toLowerCase());
  if (!hero) throw Error(`No hero named ${name}. Heroes: ${ctx.world.heroes.map(h => h.name).join(', ')}`);
  if (!pairs.length) throw Error('Nothing to set. Example: set Dismas tier=Main');
  const patch = {}, quirk = n => quirkIdByName(ctx.g, n) ?? (() => { throw Error(`Unknown quirk: ${n}`); })();
  for (const p of pairs) {
    const at = p.lastIndexOf('='), key = p.slice(0, at), value = p.slice(at + 1);
    if (key === 'tier') { if (!TIERS.includes(value)) throw Error(`tier must be ${TIERS.join(', ')}`); patch.tier = value; }
    else if (p.startsWith('notes=')) patch.notes = p.slice(6);
    else if (key === 'core') (patch.core ??= []).push(ctx.g.quirk(quirk(value)).name);
    else if (key.startsWith('quirk:')) { if (!RATINGS.includes(value)) throw Error(`Quirk rating must be ${RATINGS.join(', ')}`); (patch.quirks ??= {})[quirk(key.slice(6))] = value; }
    else throw Error(`Cannot set "${p}"`);
  }
  ctx.state.override(hero.name, patch);
  ctx.refresh();
  saveTracker(ctx.state, buildTracker(ctx.world, ctx.g));
  print(`Saved for ${hero.name}: ${JSON.stringify(patch)}`);
}

async function main() {
  const { values, positionals: [cmd, ...rest] } = parseArgs({ allowPositionals: true, options: { profile: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  if (!cmd || values.help) return print(HELP);
  if (cmd === 'profiles') { for (const p of listProfiles()) print(`${p.name}  ${new Date(p.modified).toLocaleString('sv-SE')}`); return; }
  if (cmd === 'snapshot') return print(writeSnapshot().join('\n'));
  if (!['week', 'ask', 'facts', 'tracker', 'positive', 'set', 'check'].includes(cmd)) throw Error(`Unknown command "${cmd}"\n\n${HELP}`);
  const ctx = new Context({ profile: values.profile });
  if (cmd === 'facts') return values.json ? console.log(JSON.stringify(weeklyFacts(ctx), null, 1)) : printFacts(ctx);
  if (cmd === 'tracker') { const rows = saveTracker(ctx.state, buildTracker(ctx.world, ctx.g)); for (const r of rows) print(COLUMNS.map(c => r[c]).join(' | ')); return; }
  if (cmd === 'positive') { for (const h of positiveQuirkCandidates(ctx.world)) print(`${h.name} (${h.class}, ${h.tier ?? 'Unset'}): ${h.positives} Positive`); return; }
  if (cmd === 'set') return setHero(ctx, rest[0], rest.slice(1));
  if (cmd === 'check') {
    const plan = JSON.parse(readFileSync(rest[0], 'utf8')), { errors } = validatePlan(plan, ctx.world, ctx.g);
    if (errors.length) { for (const e of errors) print(`✗ [${e.rule}] ${e.message}`); process.exitCode = 1; return; }
    return print(renderPlan(plan, ctx.world, ctx.g));
  }
  const { planWeek, turn } = await import('./agent.mjs');
  if (cmd === 'week') return withAdvisor(ctx, async (s, ui) => print((await planWeek(ctx, s, ui)).text));
  if (!rest.length) throw Error('Ask what? Example: ask "Which four skills for Dismas?"');
  return withAdvisor(ctx, async (s, ui) => print(await turn(s, factsMessage(ctx, `Question: ${rest.join(' ')}\n\nCurrent facts (JSON):`), ui)));
}
main().catch(e => { console.error(safe(e.message)); process.exitCode = 1; });
