import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './config.mjs';

// The same four skills per class and rank every week; data/skill-sets.json is meant to be edited.
export const SKILL_SETS = JSON.parse(readFileSync(join(ROOT, 'data', 'skill-sets.json'), 'utf8')).sets;
export function standardSet(classId, rank) {
  const sets = SKILL_SETS[classId];
  if (!sets) return null;
  const nearest = Object.keys(sets).sort((a, b) => Math.abs(a - rank) - Math.abs(b - rank))[0];
  return sets.all ?? sets[rank] ?? sets[nearest];
}
export const MAX_SWAPS = 2;

// What a hero must buy at the Guild for a recommended set of skills. Costs and limits come from game data.
export const skillSlots = (g, classId) => g.data.heroes[classId]?.skillSlots ?? 4;
export const reaches = (skill, rank) => skill.launch.includes(String(rank));
export const isRealHeal = s => !!s.heal && s.target.includes('@') && s.heal[1] >= 4;

export function training(h, ids, world, g) {
  const owned = t => world.bought[t] ?? [];
  const discount = (g.data.skillDiscounts ?? []).filter(d => owned(d.tree).includes(d.code)).reduce((n, d) => n + d.value, 0);
  const names = new Map((g.skills(h.classId).skills ?? []).map(s => [s.id, s.name]));
  const skills = ids.map(id => {
    const equipped = h.skills.includes(id), codes = h.upgrades[`${h.classId}.${id}`] ?? [];
    const have = Math.max(codes.length, equipped ? 1 : 0); // recruits arrive knowing the skills they have equipped
    let rank = have, gold = 0, learnGold = 0;
    for (const l of (g.data.trees[`${h.classId}.${id}`]?.levels ?? []).slice(have)) {
      if (l.heroLevel > h.level || l.needs.some(([t, c]) => t.startsWith('guild.') && !owned(t).includes(c))) break;
      if (rank === 0) learnGold += Math.round((l.cost.gold ?? 0) * (1 - discount));
      rank++; gold += Math.round((l.cost.gold ?? 0) * (1 - discount));
    }
    return { id, name: names.get(id) ?? id, equipped, learned: have > 0, have, rank, gold, learnGold };
  });
  return { skills, gold: skills.reduce((n, s) => n + s.gold, 0), learnGold: skills.reduce((n, s) => n + s.learnGold, 0) };
}
export const planTraining = (plan, world, g) => {
  const all = new Map([...world.heroes, ...world.recruits].map(h => [h.id, h]));
  return Object.fromEntries(Object.entries(plan.skills ?? {}).map(([slot, s]) => [slot, { why: s.why, ...training(all.get(plan.lineup[slot]), s.equip, world, g) }]));
};
export function trainingText({ skills }) {
  const part = (verb, list) => list.length ? `${verb} ${list.join(', ')}` : '';
  return [part('learn', skills.filter(s => !s.learned).map(s => s.name + (s.rank > 1 ? ` (to level ${s.rank})` : ''))), part('upgrade', skills.filter(s => s.learned && s.rank > s.have).map(s => `${s.name} to level ${s.rank}`)),
    part('equip', skills.filter(s => !s.equipped).map(s => s.name))].filter(Boolean).join('; ');
}
