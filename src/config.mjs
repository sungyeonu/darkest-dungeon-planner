import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_DIR = process.env.DD_STATE_DIR ? resolve(process.env.DD_STATE_DIR) : join(ROOT, 'state');
const STEAM = process.env.DD_STEAM_DIR ?? 'C:\\Program Files (x86)\\Steam';
export const USERDATA = join(STEAM, 'userdata');

// Saves live under a per-account folder. With several Steam accounts, use the one that played last.
export function findSaveRoot(userdata = USERDATA) {
  if (!existsSync(userdata)) return userdata;
  const played = dir => Math.max(0, ...readdirSync(dir).filter(n => /^profile_\d+$/.test(n)).map(n => join(dir, n, 'persist.roster.json')).filter(existsSync).map(f => statSync(f).mtimeMs));
  return readdirSync(userdata).map(id => join(userdata, id, '262060', 'remote')).filter(existsSync)
    .map(dir => ({ dir, at: played(dir) })).sort((x, y) => y.at - x.at)[0]?.dir ?? userdata;
}
export const SAVE_ROOT = process.env.DD_SAVE_ROOT || findSaveRoot();
export const GAME_DIR = process.env.DD_GAME_DIR || join(STEAM, 'steamapps', 'common', 'DarkestDungeon');
export const SNAPSHOT_DIR = join(ROOT, 'data');

const inside = (parent, child) => {
  const r = relative(resolve(parent), resolve(child));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

// Every write in this project goes through here. Game and save folders are read-only.
export function assertWritable(path, stateDir = STATE_DIR) {
  if (inside(SAVE_ROOT, path) || inside(USERDATA, path) || inside(GAME_DIR, path)) throw Error(`Refusing to write into a game or save folder: ${path}`);
  if (!inside(stateDir, path) && !inside(join(ROOT, 'data'), path)) throw Error(`Refusing to write outside the state folder: ${path}`);
  return path;
}
