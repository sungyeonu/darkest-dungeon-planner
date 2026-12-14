// Roster sheet: state/tracker.json and state/tracker.csv. Facts come from the save, never from the model.
import { POSITIONS, TIERS } from './state.mjs';

export const COLUMNS = ['Name', 'Class', ...POSITIONS, 'Tier', 'Stars', 'Level', 'Key positives', 'Harmless positives', 'Problem negatives', 'Harmless negatives', 'Trinkets', 'Notes'];
const rank = t => (t === 'Cut' ? 3 : t == null || t === 'Unset' ? 2 : TIERS.indexOf(t));

export function buildTracker(world, g) {
  const pick = (h, kind, rating) => h.quirks.filter(q => q.kind === kind && q.rating === rating).map(q => q.name + (q.locked ? ' 🔒' : '')).join(', ');
  return world.heroes.map(h => ({ Name: h.name, Class: h.class, ...Object.fromEntries(POSITIONS.map(p => [p, h.positions.includes(p) ? '●' : ''])),
    Tier: h.tier ?? 'Unset', Stars: h.stars, Level: h.level, 'Key positives': pick(h, 'positive', 'Key'), 'Harmless positives': pick(h, 'positive', 'Harmless'),
    'Problem negatives': pick(h, 'negative', 'Problem'), 'Harmless negatives': pick(h, 'negative', 'Harmless'), Trinkets: h.trinkets.map(t => g.trinket(t).name).join(', '), Notes: h.notes }))
    .sort((a, b) => rank(a.Tier) - rank(b.Tier) || b.Level - a.Level || a.Name.localeCompare(b.Name));
}
// Quote for CSV, and neutralise text a spreadsheet would run as a formula (hero names are free text).
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const toCsv = rows => '﻿' + [COLUMNS, ...rows.map(r => COLUMNS.map(c => r[c]))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

export function saveTracker(state, rows) {
  state.write('tracker.json', rows);
  state.writeText('tracker.csv', toCsv(rows));
  return rows;
}
