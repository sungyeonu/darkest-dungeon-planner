// Application tools for the agent. None can touch the game or save folders:
// reads come from the in-memory copy and the two writers go through State (state/ only).
import { listProfiles } from './saves.mjs';
import { heroFacts } from './context.mjs';
import { buildTracker, saveTracker } from './tracker.mjs';
import { positiveQuirkCandidates } from './rules.mjs';
import { TIERS } from './state.mjs';

const str = { type: 'string' };
const obj = (properties = {}, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
export const WRITERS = ['dd.write_state', 'dd.write_tracker'];

export function ddTools(ctx) {
  const tool = (description, inputSchema, run) => ({ description, inputSchema, version: '1', execute: async (args, c) => { c?.signal?.throwIfAborted(); return JSON.parse(JSON.stringify(await run(args) ?? null)); } });
  const names = () => ctx.world.heroes.map(h => h.name);
  const refreshTracker = () => { ctx.refresh(); return saveTracker(ctx.state, buildTracker(ctx.world, ctx.g)); };
  const save = {
    roster: () => ctx.world.heroes.map(h => heroFacts(h, ctx.world, ctx.g)),
    town: () => ({ recruits: ctx.world.recruits.map(h => heroFacts(h, ctx.world, ctx.g)), activities: ctx.world.activities, event: ctx.world.event }),
    quest: () => ctx.world.quests,
    estate: () => ({ wallet: ctx.world.wallet, trinkets: ctx.world.trinkets }),
    upgrades: () => ({ purchased: ctx.world.bought, next: ctx.world.nextUpgrades }),
  };
  return { namespace: 'dd', tools: {
    list_profiles: tool('List save profiles, most recently played first.', obj(), () => ({ using: ctx.save.profile, profiles: listProfiles(ctx.saveRoot).map(p => ({ name: p.name, modified: new Date(p.modified).toISOString() })) })),
    read_save: tool('Read one decoded, read-only part of the current save.', obj({ name: { type: 'string', enum: Object.keys(save) } }), ({ name }) => { if (!Object.hasOwn(save, name)) throw Error('Unknown save part'); return save[name](); }),
    game_quirk: tool('Exact quirk effects from game data, by quirk id.', obj({ id: str }), ({ id }) => ctx.g.quirk(String(id))),
    game_trinket: tool('Exact trinket effects and class limits from game data, by trinket id.', obj({ id: str }), ({ id }) => ctx.g.trinket(String(id))),
    game_skills: tool('Combat skills of one or more classes: effects, usable ranks (launch, 4=back 1=front), targets, level-0 numbers and Guild upgrade gold per level. Class ids look like plague_doctor.', obj({ class_ids: { type: 'array', items: str } }), ({ class_ids }) => Object.fromEntries(class_ids.slice(0, 6).map(c => [c, ctx.g.skills(String(c))]))),
    positive_quirk_candidates: tool('Heroes ranked for a random positive quirk: below the cap, fewest positives first.', obj(), () => positiveQuirkCandidates(ctx.world)),
    read_state: tool('Saved tiers, notes, extra core quirks, user overrides and recent decisions.', obj(), () => ({ heroes: ctx.state.meta, user_overrides: ctx.state.overrides, decisions: ctx.state.decisions() })),
    write_state: tool('Save tier, notes or extra core quirks for roster heroes. Asks the user first. User overrides cannot be changed.',
      obj({ heroes: { type: 'array', items: obj({ name: str, tier: { type: 'string', enum: TIERS }, notes: str, core: { type: 'array', items: str } }, ['name']) } }),
      ({ heroes }) => { ctx.state.patchHeroes(heroes, names()); refreshTracker(); return { saved: heroes.map(h => h.name) }; }),
    read_tracker: tool('The roster tracker rows.', obj(), () => buildTracker(ctx.world, ctx.g)),
    write_tracker: tool('Update Tier or Notes in the roster tracker. All other columns come from the save. Asks the user first.',
      obj({ rows: { type: 'array', items: obj({ Name: str, Tier: { type: 'string', enum: TIERS }, Notes: str }, ['Name']) } }),
      ({ rows }) => { ctx.state.patchHeroes(rows.map(r => ({ name: r.Name, tier: r.Tier, notes: r.Notes })), names()); return refreshTracker(); }),
  } };
}
