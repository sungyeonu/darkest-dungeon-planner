// Maps short icon names to image files in the installed game. Read-only, and only files found by
// this scan can ever be served, so a request can never name a path.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dirs = p => existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [];
const files = p => existsSync(p) ? readdirSync(p) : [];

export function scanIcons(gameDir) {
  const icons = new Map(), add = (key, path) => { if (existsSync(path)) icons.set(key, path); };
  const dlc = dirs(join(gameDir, 'dlc')).map(d => join(gameDir, 'dlc', d));
  for (const root of [gameDir, ...dlc, ...dlc.flatMap(d => dirs(join(d, 'features')).map(f => join(d, 'features', f)))]) {
    for (const c of dirs(join(root, 'heroes'))) {
      const dir = join(root, 'heroes', c);
      'ABCD'.split('').forEach((v, i) => add(`hero/${c}/${i}`, join(dir, `${c}_${v}`, `${c}_portrait_roster.png`)));
      const art = join(dir, `${c}.art.darkest`);
      if (existsSync(art)) for (const [, id, icon] of readFileSync(art, 'utf8').matchAll(/^combat_skill:\s*\.id "(\w+)"\s*\.icon "(\w+)"/gm)) add(`skill/${c}/${id}`, join(dir, `${c}.ability.${icon}.png`));
    }
    const trinkets = join(root, 'panels', 'icons_equip', 'trinket');
    for (const f of files(trinkets)) { const id = /^inv_trinket\+(.+)\.png$/.exec(f)?.[1]; if (id) icons.set(`trinket/${id}`, join(trinkets, f)); }
    const buildings = join(root, 'campaign', 'town', 'buildings');
    for (const b of dirs(buildings)) for (const f of files(join(buildings, b))) {
      const part = new RegExp(`^${b}\\.(?:(\\w+)\\.)?icon\\.png$`).exec(f);
      if (!part) continue;
      icons.set(part[1] ? `upgrade/${b}.${part[1]}` : `building/${b}`, join(buildings, b, f));
      if (part[1] && ['abbey', 'tavern'].includes(b)) icons.set(`activity/${part[1]}`, join(buildings, b, f));
    }
  }
  const town = join(gameDir, 'campaign', 'town'), select = join(town, 'quest_select');
  add('activity/treatment', join(town, 'buildings', 'sanitarium', 'sanitarium.cost.icon.png'));
  add('activity/disease_treatment', join(town, 'buildings', 'sanitarium', 'sanitarium.disease_quirk_cost.icon.png'));
  for (const f of files(select)) { const m = /^quest_select_(\w+)_(\d)\.png$/.exec(f); if (m) icons.set(`quest/${m[1]}/${m[2]}`, join(select, f)); }
  for (const c of ['crest', 'deed', 'bust', 'portrait']) add(`money/${c}`, join(gameDir, 'panels', 'icons_equip', 'heirloom', `inv_heirloom+${c}.png`));
  add('money/gold', join(gameDir, 'panels', 'icons_equip', 'gold', 'inv_gold+_3.png'));
  add('ui/lock', join(gameDir, 'shared', 'character', 'lockquirk.png'));
  add('ui/stress', join(town, 'roster', 'roster_sort_stress.png'));
  add('ui/positive', join(gameDir, 'shared', 'character', 'singleton_quirk_positive.png'));
  add('scene/hamlet', join(select, 'quest_select.background.png'));
  for (const d of ['crypts', 'weald', 'warrens', 'cove', 'darkestdungeon']) add(`scene/${d}`, join(gameDir, 'loading_screen', `loading_screen.${d}_0.png`));
  return icons;
}
