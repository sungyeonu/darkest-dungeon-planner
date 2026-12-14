// Exact facts from the game's own files. Port of reference/gamedata.py, extended with DLC
// quirks, hero skills, upgrade costs, building costs and town events.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { GAME_DIR, SNAPSHOT_DIR, assertWritable } from './config.mjs';
import { ddHash } from './dson.mjs';

const SCAN = ['trinkets', 'shared', 'localization', 'upgrades', 'heroes', 'campaign', 'effects', 'monsters', 'dlc', 'modes'];
const text = p => readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const json = p => JSON.parse(text(p));

function walk(dir, out = [], prefix = '') {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) walk(join(dir, e.name), out, rel);
    else if (/\.(json|xml|darkest)$/.test(e.name)) out.push(rel);
  }
  return out;
}

const STRINGS = /^(str_inventory_title_(trinket|heirloom)|str_quirk_(name|description)_|hero_class_name_|combat_skill_name_|upgrade_tree_name_|town_(quest_(name|length|difficulty)_|activity_name_|event_title_)|dungeon_name_)/;

export function loadFromGame(gameDir = GAME_DIR, mode = 'base') {
  const all = SCAN.flatMap(d => existsSync(join(gameDir, d)) ? walk(join(gameDir, d), [], d) : []).sort();
  const modeOf = f => /(?:^|\/)modes\/([^/]+)\//.exec(f)?.[1];
  // Base files first, then the active game mode's overrides. Other modes never apply.
  const files = [...all.filter(f => !modeOf(f)), ...(mode === 'base' ? [] : all.filter(f => modeOf(f) === mode))];
  const pick = re => files.filter(f => re.test(f));
  const last = re => { const f = pick(re).at(-1); return f ? json(join(gameDir, f)) : undefined; };
  const merge = (re, key) => Object.fromEntries(pick(re).flatMap(f => (json(join(gameDir, f))[key] ?? []).map(x => [x.id, x])));

  const strings = {};
  for (const f of pick(/\.string_table\.xml$/)) {
    const block = /<language id="english">([\s\S]*?)<\/language>/.exec(text(join(gameDir, f)))?.[1];
    for (const [, k, v] of (block ?? '').matchAll(/<entry id="([^"]+)"><!\[CDATA\[([\s\S]*?)\]\]>/g))
      if (STRINGS.test(k)) strings[k] ??= v.replace(/\{[^}]*\}/g, '');
  }
  const buffs = merge(/\.buffs\.json$/, 'buffs');
  const trinkets = merge(/\.entries\.trinkets\.json$/, 'entries');
  const quirks = merge(/quirk_library\.json$/, 'quirks');
  const usedBuffs = new Set([...Object.values(trinkets), ...Object.values(quirks)].flatMap(x => x.buffs ?? []));

  // Skill effects (stun, mark, bleed, stress heal...) as short text; engine bookkeeping fields are dropped.
  const NOISE = /^(name|curio_result_type|on_hit|on_miss|queue|apply_once|apply_with_result|can_apply_on_death|skill_instant|has_description|combat_stat_buff|damage_high_multiply|source_heal_type|buff_source_type|buff_duration_type|crit_doesnt_apply_to_roll|refreshes_skill_uses)$/;
  const effects = {};
  for (const f of pick(/\.effects\.darkest$/)) for (const line of text(join(gameDir, f)).split(/\r?\n/)) {
    const name = /^effect:\s*\.name "([^"]+)"/.exec(line)?.[1];
    if (name) effects[name] = [...line.matchAll(/\.(\w+)\s+((?:"[^"]*"|[^\s."][^\s]*|-?\.\d+)(?:\s+(?!\.[a-z])(?:"[^"]*"|\S+))*)/g)].filter(([, k]) => !NOISE.test(k)).map(([, k, v]) => `${k} ${v.replaceAll('"', '').trim()}`).join(', ');
  }

  // Boss facts, by quest goal: what must be killed and what it does.
  const monster = id => {
    const f = pick(new RegExp(`/${id}\\.info\\.darkest$`)).at(-1);
    if (!f) return null;
    const body = text(join(gameDir, f)), stats = /^stats:.*$/m.exec(body)?.[0] ?? '', stat = k => new RegExp(`\\.${k} (\\S+)`).exec(stats)?.[1] ?? null;
    return { id, types: [...body.matchAll(/^enemy_type: \.id "([^"]+)"/gm)].map(m => m[1]), hp: Number(stat('hp')), prot: stat('prot'), speed: Number(stat('spd')), size: Number(/^display: \.size (\d)/m.exec(body)?.[1] ?? 1),
      turnsPerRound: Number(/number_of_turns_per_round (\d)/.exec(body)?.[1] ?? 1),
      resist: { stun: stat('stun_resist'), blight: stat('poison_resist'), bleed: stat('bleed_resist'), debuff: stat('debuff_resist'), move: stat('move_resist') },
      skills: [...body.matchAll(/^skill: .*$/gm)].map(([l]) => ({ id: /\.id "([^"]+)"/.exec(l)?.[1], damage: /\.dmg (\S+ \S+)/.exec(l)?.[1], hitsRanks: /\.target (\S+)/.exec(l)?.[1],
        effects: [...(/\.effect ((?:"[^"]+"\s*)+)/.exec(l)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map(([, n]) => `${n}${effects[n] ? ` (${effects[n]})` : ''}`) })) };
  };
  const bosses = {};
  for (const f of pick(/quest\.types\.json$/)) for (const t of json(join(gameDir, f)).goals ?? []) if (t.type === 'kill_monster' && /^kill_/.test(t.id)) {
    const found = (t.data?.monster_class_ids ?? []).map(monster).filter(Boolean);
    if (found.length) bosses[t.id] = found;
  }

  const heroes = {};
  for (const f of pick(/heroes\/[^/]+\/[^/]+\.info\.darkest$/)) {
    const body = text(join(gameDir, f)), id = f.split('/').at(-1).split('.')[0];
    const skills = [];
    for (const line of body.split(/\r?\n/)) {
      if (!/^combat_skill:/.test(line) || !/\.level 0\b/.test(line)) continue;
      const get = re => re.exec(line)?.[1];
      const heal = /\.heal (\d+) (\d+)/.exec(line);
      skills.push({ id: get(/\.id "([^"]+)"/), type: get(/\.type "([^"]+)"/) ?? null, launch: get(/\.launch (\d+)/) ?? '',
        target: get(/\.target ([~?@\d]+)/) ?? '', damage: get(/\.dmg (-?[\d.]+)%/) == null ? null : Number(get(/\.dmg (-?[\d.]+)%/)),
        heal: heal ? [Number(heal[1]), Number(heal[2])] : null,
        effects: [...(/\.effect ((?:"[^"]+"\s*)+)/.exec(line)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map(([, n]) => `${n}${effects[n] ? ` (${effects[n]})` : ''}`) });
    }
    heroes[id] = { tags: [...body.matchAll(/^tag: \.id "([^"]+)"/gm)].map(m => m[1]),
      exclusiveTags: [...body.matchAll(/^incompatible_party_member:.*?\.hero_tag (\S+)/gm)].map(m => m[1]), skills,
      skillSlots: Number(/number_of_selected_combat_skills_max (\d+)/.exec(body)?.[1] ?? 4) };
  }

  const trees = {};
  for (const f of pick(/\.upgrades\.json$/)) for (const t of json(join(gameDir, f)).trees ?? []) {
    trees[t.id] = { instanced: t.is_instanced, tags: t.tags, levels: t.requirements.map(r => ({ code: r.code,
      cost: Object.fromEntries(r.currency_cost.map(c => [c.type, c.amount])),
      needs: (r.prerequisite_requirements ?? []).map(p => [p.tree_id, p.requirement_code]),
      heroLevel: r.prerequisite_resolve_level ?? 0 })) };
  }
  const events = {};
  for (const f of pick(/\.events\.json$/)) for (const e of json(join(gameDir, f)).events ?? [])
    events[e.id] = (e.data ?? []).map(d => ({ type: d.type, target: d.string_data, amount: d.number_data }));

  const building = id => last(new RegExp(`buildings/${id}/${id}\\.building\\.json$`))?.data;
  const cost = list => (list ?? []).map(u => ({ gold: u.cost_currency.amount, tree: u.upgrade_tree_id ?? null, code: u.upgrade_requirement_code ?? null }));
  const amounts = (list, key) => (list ?? []).map(u => ({ value: u[key], tree: u.upgrade_tree_id ?? null, code: u.upgrade_requirement_code ?? null }));
  const activities = {};
  for (const b of ['sanitarium', 'abbey', 'tavern']) for (const a of building(b)?.activities ?? []) {
    const d = a.data;
    activities[a.id] = { building: b,
      costs: { default: cost(d.cost_upgrades), lockPositive: cost(d.positive_quirk_cost_upgrades), removeNegative: cost(d.negative_quirk_cost_upgrades),
        removeLockedNegative: cost(d.permanent_negative_quirk_cost_upgrades), disease: cost(d.disease_quirk_cost_upgrades) },
      slots: amounts(d.slot_upgrades, 'number_of_slots'), stressHeal: amounts(d.stress_upgrades, 'heal_low'),
      blockedByQuirks: (d.requirements ?? []).filter(r => r.type === 'not_have_quirks').flatMap(r => r.data.quirk_library_names) };
  }
  const coach = building('stage_coach').stores[0].data;
  const rules = text(join(gameDir, 'shared/rules.json'));
  const limit = key => Number(new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(rules)?.[1]);
  const data = {
    mode, strings,
    quirks: Object.fromEntries(Object.values(quirks).map(q => [q.id, { positive: q.is_positive, disease: q.is_disease, buffs: q.buffs,
      curio: q.curio_tag || null, curioChance: q.curio_tag_chance, incompatible: q.incompatible_quirks, treatable: q.can_modify_in_activity !== false }])),
    trinkets: Object.fromEntries(Object.values(trinkets).map(t => [t.id, { buffs: t.buffs, classes: t.hero_class_requirements ?? [], rarity: t.rarity, price: t.price, set: t.set_id || null }])),
    buffs: Object.fromEntries([...usedBuffs].filter(b => buffs[b]).map(b => { const { stat_type, stat_sub_type, amount, rule_type, rule_data, is_false_rule } = buffs[b];
      return [b, { stat_type, stat_sub_type, amount, rule_type, rule_data, is_false_rule }]; })),
    heroes, trees, events, activities, bosses,
    skillDiscounts: amounts(building('guild')?.combat_skill_cost_discount_upgrades, 'discount_percent'),
    rosterSize: amounts(coach.roster_size_upgrades, 'amount'),
    // Some DLCs add roster slots on top of the Stagecoach upgrades, e.g. runaway: 1.
    rosterBonus: Object.fromEntries(pick(/\.roster\.additional_variables\.json$/).map(f => [f.split('/').at(-1).split('.')[0], json(join(gameDir, f)).additional?.roster_size ?? 0])),
    levelXp: last(/campaign\/roster\/roster\.variables\.json$/).resolve_level_thresholds,
    activityCostByLevel: last(/campaign\/estate\/estate\.json$/).hero_activity_cost_multiplier_table,
    maxLevelByDifficulty: last(/quest\.restriction\.json$/).restriction.difficulty.resolve_level_threshold_table,
    sellFraction: 1 - (building('nomad_wagon')?.stores?.[0]?.data?.trinket_sell_value_discount_upgrades?.[0]?.discount_percent ?? NaN),
    limits: { positive: limit('quirks_max_positive'), negative: limit('quirks_max_negative'), lockedPositive: limit('quirks_max_locked_positive') },
  };
  data.fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
  return data;
}

const PCT = new Set(['combat_stat_multiply', 'resistance', 'stress_dmg_received_percent', 'hp_heal_percent', 'hp_heal_received_percent',
  'stress_heal_received_percent', 'stress_heal_percent', 'damage_low_multiply', 'damage_high_multiply', 'damage_received_percent',
  'food_consumption_percent', 'scouting_chance', 'party_surprise_chance', 'monsters_surprise_chance', 'resolve_check_percent',
  'resolve_xp_bonus_percent', 'stun_chance', 'bleed_chance', 'poison_chance', 'debuff_chance', 'move_chance', 'starving_damage_percent',
  'upgrade_discount', 'crit_received_chance', 'remove_negative_quirk_chance', 'stress_dmg_percent']);
const round = n => Math.round(n * 1000) / 1000;
const signed = n => (n >= 0 ? '+' : '') + round(n);

// Query helpers over the plain data, identical for live data and the pinned snapshot.
export class GameData {
  constructor(data) {
    this.data = data;
    this.treeByHash = new Map(Object.keys(data.trees).map(id => [ddHash(id), id]));
    this.eventByHash = new Map(Object.keys(data.events).map(id => [ddHash(id), id]));
  }
  str(key, fallback) { return this.data.strings[key] ?? fallback; }
  className(id) { return this.str(`hero_class_name_${id}`, id); }
  treeName(id) { return this.str(`upgrade_tree_name_${id}`, id); }
  level(xp) { return this.data.levelXp.reduce((lv, need, i) => (xp >= need ? i : lv), 0); }

  buffText(id) {
    const b = this.data.buffs[id];
    if (!b) return `unknown effect (${id})`;
    const { stat_type: st, stat_sub_type: sub, amount: n } = b;
    let name = (sub || st).replaceAll('_', ' '), val;
    const add = { attack_rating: 'ACC', defense_rating: 'DODGE', speed_rating: 'SPD' };
    if (st === 'combat_stat_add' && add[sub]) { name = add[sub]; val = signed(Math.abs(n) < 1 && sub !== 'speed_rating' ? n * 100 : n); }
    else if (st === 'combat_stat_add' && (sub === 'crit_chance' || sub === 'protection_rating')) { name = sub === 'crit_chance' ? 'CRIT' : 'PROT'; val = `${signed(n * 100)}%`; }
    else if (st === 'combat_stat_multiply' && sub === 'max_hp') { name = 'Max HP'; val = `${signed(n * 100)}%`; }
    else if (st === 'combat_stat_multiply' && /^damage_/.test(sub)) { name = 'DMG'; val = `${signed(n * 100)}%`; }
    else if (PCT.has(st) || (Math.abs(n) < 1 && n !== 0)) { val = `${signed(n * 100)}%`; if (st === 'resistance') name += ' resist'; }
    else val = signed(n);
    let when = '';
    if (b.rule_type && b.rule_type !== 'always') {
      const arg = b.rule_data?.string || b.rule_data?.float || '';
      const place = b.rule_type === 'in_dungeon' ? this.str(`dungeon_name_${arg}`, arg) : arg;
      when = ` [${b.is_false_rule ? 'NOT ' : ''}${b.rule_type.replaceAll('_', ' ')}${place !== '' ? ` ${place}` : ''}]`;
    }
    return `${val} ${name}${when}`;
  }
  // damage_low and damage_high come as a pair with the same text; show it once.
  effects(ids) { return [...new Set(ids.map(b => this.buffText(b)))]; }

  quirk(id) {
    const q = this.data.quirks[id];
    if (!q) return { id, name: id, unknown: true };
    const effects = this.effects(q.buffs);
    if (q.curio) effects.push(`compulsion: ${q.curio} curios ${round(q.curioChance * 100)}%`);
    return { id, name: this.str(`str_quirk_name_${id}`, id), kind: q.disease ? 'disease' : q.positive ? 'positive' : 'negative', effects };
  }
  trinket(id) {
    const t = this.data.trinkets[id];
    if (!t) return { id, name: id, unknown: true };
    return { id, name: this.str(`str_inventory_title_trinket${id}`, id), rarity: t.rarity, classes: t.classes, effects: this.effects(t.buffs), set: t.set };
  }
  skills(classId) {
    const h = this.data.heroes[classId];
    if (!h) return { id: classId, unknown: true };
    return { class: this.className(classId), skills: h.skills.map(s => ({ ...s, name: this.str(`combat_skill_name_${classId}_${s.id}`, s.id),
      upgradeGold: (this.data.trees[`${classId}.${s.id}`]?.levels ?? []).map(l => l.cost.gold ?? 0) })) };
  }
}

export function loadGameData({ gameDir = GAME_DIR, mode = 'base', snapshotDir = SNAPSHOT_DIR } = {}) {
  const pinnedPath = snapshotPath(mode, snapshotDir);
  const pinned = existsSync(pinnedPath) ? JSON.parse(readFileSync(pinnedPath, 'utf8')) : null;
  if (gameDir && existsSync(join(gameDir, 'shared', 'quirk', 'quirk_library.json'))) {
    const live = new GameData(loadFromGame(gameDir, mode));
    live.warnings = pinned && pinned.fingerprint !== live.data.fingerprint
      ? ['Game data differs from the pinned snapshot (game update?). Run `npm run snapshot`, then `npm test`.'] : [];
    return live;
  }
  if (!pinned) throw Error(`Game data not found: ${gameDir} (set DD_GAME_DIR)`);
  const g = new GameData(pinned);
  g.warnings = [`Game folder not found; using the pinned ${mode} snapshot (${pinned.fingerprint}).`];
  return g;
}

export const snapshotPath = (mode, dir = SNAPSHOT_DIR) => join(dir, `gamedata.${mode.replace(/[^a-z_]/g, '')}.json`);
export function writeSnapshot(gameDir = GAME_DIR, modes = ['base', 'radiant']) {
  return modes.map(mode => {
    const data = loadFromGame(gameDir, mode);
    writeFileSync(assertWritable(snapshotPath(mode)), JSON.stringify(data));
    return `${mode}: ${data.fingerprint}`;
  });
}
