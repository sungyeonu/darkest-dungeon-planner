// The only place user-facing weekly text is produced. Works from a validated plan.
import { POSITIONS } from './state.mjs';
import { planTraining, trainingText } from './training.mjs';

const BUILDING = { stage_coach: 'Stagecoach', guild: 'Guild', blacksmith: 'Blacksmith', sanitarium: 'Sanitarium', abbey: 'Abbey', tavern: 'Tavern', camping_trainer: 'Survivalist', nomad_wagon: 'Nomad Wagon' };
const num = n => Number(n).toLocaleString('en-US');
const cost = c => Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${num(n)} ${k}`).join(', ') || 'free';
const clean = s => String(s).replace(/\s+/g, ' ').trim();
const list = qs => qs.map(q => `${q.name}${q.locked ? ' 🔒' : ''}`).join(', ') || '–';

export const starText = n => '★'.repeat(n) + '☆'.repeat(5 - n);
export function quirkBlock(h) {
  const pick = (kind, rating) => h.quirks.filter(q => q.kind === kind && q.rating === rating);
  const unknown = h.quirks.filter(q => q.unknown), disease = h.quirks.filter(q => q.kind === 'disease');
  return [`**${h.name}** (${h.class})`, '- **Positive**', `  - Key: ${list(pick('positive', 'Key'))}`, `  - Harmless: ${list(pick('positive', 'Harmless'))}`,
    '- **Negative**', `  - Problem: ${list(pick('negative', 'Problem'))}`, `  - Harmless: ${list(pick('negative', 'Harmless'))}`,
    ...(disease.length ? [`- **Disease**: ${list(disease)}`] : []), ...(unknown.length ? [`- unknown: ${list(unknown)}`] : [])].join('\n');
}

export function lineupBlock(party, trinkets) {
  const rows = [POSITIONS, party.map(h => h.name), ...[0, 1].map(i => POSITIONS.map(p => trinkets[p]?.[i] ?? '–'))];
  const width = Math.max(...rows.flat().map(s => s.length)) + 2;
  return '```\n' + rows.map(r => r.map(c => c.padEnd(width)).join('').trimEnd()).join('\n') + '\n```';
}

// Every town action as display-ready parts. The text plan and the web page both use this.
export function townItems(plan, world, g) {
  const all = new Map([...world.heroes, ...world.recruits].map(h => [h.id, h])), items = [];
  const price = (gold, h) => { const n = Math.round(gold * h.costMultiplier); return n ? `${num(n)} gold` : 'free'; };
  const groupOf = id => id === 'treatment' ? 'Sanitarium (quirk)' : id === 'disease_treatment' ? 'Sanitarium (disease)' : 'Abbey/Tavern';
  for (const [id, a] of Object.entries(world.activities)) for (const h of world.heroes.filter(x => x.unavailable === `in ${a.name}`))
    items.push({ group: groupOf(id), already: true, icon: `activity/${id}`, hero: h.id, who: h.name, what: `already in ${a.name}` });
  const bought = Object.fromEntries(Object.entries(world.bought).map(([k, v]) => [k, v.length]));
  let free = world.freeBuilding;
  for (const a of plan.town_actions) {
    const h = all.get(a.hero), q = h?.quirks.find(x => x.id === a.quirk), T = world.activities.treatment.gold;
    const add = (group, icon, what, note, who = h?.name) => items.push({ group, icon, hero: h?.id ?? null, who, what, note, reason: clean(a.reason) });
    if (a.type === 'treat_quirk') add('Sanitarium (quirk)', 'activity/treatment', `remove ${q.name}${q.locked ? ' 🔒' : ''}`, price(T[q.locked ? 'removeLockedNegative' : 'removeNegative'], h));
    if (a.type === 'treat_disease') add('Sanitarium (disease)', 'activity/disease_treatment', `remove ${q.name}`, price(world.activities.disease_treatment.gold.disease, h));
    if (a.type === 'stress') { const x = world.activities[a.activity]; add('Abbey/Tavern', `activity/${a.activity}`, x.name, `${price(x.gold.default, h)}, −${x.stressHeal} stress`, `${h.name} (stress ${h.stress})`); }
    if (a.type === 'lock') add('Lock', 'ui/lock', q.name, price(T.lockPositive, h));
    if (a.type === 'upgrade') { const n = bought[a.tree] = (bought[a.tree] ?? 0) + 1, building = a.tree.split('.')[0];
      add('Upgrades', `upgrade/${a.tree}`, `${g.treeName(a.tree)} ${n}`, free > 0 ? (free--, 'free: town event') : cost(g.data.trees[a.tree].levels[n - 1].cost), BUILDING[building] ?? building); }
    if (a.type === 'sell') { const t = world.sellable.find(x => x.id === a.trinket); add('Sell', `trinket/${t.id}`, t.name, `${t.classes.join('/')} only, ~${num(t.gold)} gold`); }
    if (a.type === 'positive_quirk') add('Positive quirk', 'ui/positive', '', null);
  }
  for (const [slot, t] of Object.entries(planTraining(plan, world, g))) {
    const h = all.get(plan.lineup[slot]), what = trainingText(t);
    if (what) items.push({ group: 'Guild skills', icon: 'building/guild', hero: h.id, who: h.name, what, note: t.gold ? `${num(t.gold)} gold` : 'free', reason: clean(t.why) });
  }
  return items;
}

export function renderPlan(plan, world, g) {
  const all = new Map([...world.heroes, ...world.recruits].map(h => [h.id, h])), out = [];
  const saved = new Date(world.savedAt).toLocaleString('sv-SE').slice(0, 16);
  out.push(`# Week ${world.week ?? '?'} — ${world.profile} (save ${saved})`);
  for (const w of world.warnings) out.push(`> ⚠ ${w}`);
  if (world.event) out.push(`Town event: ${world.event.name}`);

  out.push('## 1. Stagecoach');
  if (!plan.recruits.length) out.push('–');
  for (const r of plan.recruits) out.push(`Rating ${starText(all.get(r.id).stars)} · Decision **${r.decision}** — ${clean(r.reason)}\n\n${quirkBlock(all.get(r.id))}`);
  out.push('## 2. Cut');
  out.push(plan.cut.map(c => `- **${all.get(c.id).name}** (${all.get(c.id).class}) — ${clean(c.reason)}`).join('\n') || '–');

  out.push('## 3. Town actions');
  const rows = { 'Sanitarium (quirk)': [], 'Sanitarium (disease)': [], 'Abbey/Tavern': [], Lock: [], Upgrades: [], 'Guild skills': [], Sell: [], 'Positive quirk': [] };
  for (const i of townItems(plan, world, g)) rows[i.group].push([i.who && i.what ? `${i.who}: ${i.what}` : i.who || i.what, i.note && ` (${i.note})`, i.reason && ` — ${i.reason}`].filter(Boolean).join(''));
  out.push(Object.entries(rows).filter(([k, v]) => v.length || k !== 'Positive quirk').map(([k, v]) => v.length ? `- **${k}**\n${v.map(x => `  - ${x}`).join('\n')}` : `- **${k}**: –`).join('\n'));
  for (const x of plan.disease_wait ?? []) if (all.get(x.hero)) out.push(`Disease left for now: **${all.get(x.hero).name}**, ${g.quirk(x.quirk).name} — ${clean(x.reason)}`);
  if (world.bottleneck) out.push(`Bottleneck heirloom: **${world.bottleneck}**`);
  const skills = planTraining(plan, world, g);

  out.push('## 4. Mission + lineup');
  if (!plan.mission) { out.push('No quest has a legal lineup this week.'); return out.join('\n\n') + '\n'; }
  const quest = world.quests.find(q => q.id === plan.mission.quest_id);
  const reward = [`${num(quest.gold)} gold`, ...Object.entries(quest.heirlooms).map(([k, n]) => `${n} ${k}`)].join(', ');
  out.push(`**${quest.name}** — ${quest.region}, ${quest.difficultyName}, ${quest.length} (+${quest.xp} XP, ${reward})\n${clean(plan.mission.reason)}`);
  for (const t of quest.trinkets) out.push(`Reward trinket: **${t.name}** — ${t.unknown ? 'unknown' : t.effects.join(', ')}${t.classes?.length ? ` (${t.classes.map(c => g.className(c)).join('/')} only)` : ''}`);
  const names = Object.fromEntries(POSITIONS.map(p => [p, (plan.trinkets?.[p] ?? []).map(t => g.trinket(t).name)]));
  out.push(lineupBlock(POSITIONS.map(p => all.get(plan.lineup[p])), names));
  out.push(`Skills to equip\n${POSITIONS.filter(p => skills[p]).map(p => `- **${all.get(plan.lineup[p]).name}**: ${skills[p].skills.map(s => s.name + (s.learned ? '' : ' (buy)')).join(', ')}`).join('\n')}`);
  return out.join('\n\n') + '\n';
}
