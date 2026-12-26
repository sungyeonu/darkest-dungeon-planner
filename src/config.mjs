import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_DIR = process.env.DD_STATE_DIR ? resolve(process.env.DD_STATE_DIR) : join(ROOT, 'state');

export function defaultSteamDir(platform = process.platform, home = homedir()) {
  if (platform === 'win32') return 'C:\\Program Files (x86)\\Steam';
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Steam');
  return join(home, '.local', 'share', 'Steam');
}

// On Mac the game files sit inside the app bundle, not at the install root.
export function defaultGameInstall(steam = defaultSteamDir()) {
  return join(steam, 'steamapps', 'common', 'DarkestDungeon');
}

export function defaultGameDir(steam = defaultSteamDir(), platform = process.platform) {
  const base = defaultGameInstall(steam);
  return platform === 'darwin' ? join(base, '_osx', 'Darkest.app', 'Contents', 'Resources', 'data') : base;
}

// Accept either the install folder or the Mac data folder as DD_GAME_DIR.
export function resolveGameDir(dir, platform = process.platform) {
  if (platform === 'darwin' && !existsSync(join(dir, 'heroes'))) {
    const inner = join(dir, '_osx', 'Darkest.app', 'Contents', 'Resources', 'data');
    if (existsSync(join(inner, 'heroes'))) return inner;
  }
  return dir;
}

const STEAM = process.env.DD_STEAM_DIR ?? defaultSteamDir();
export const USERDATA = join(STEAM, 'userdata');
const GAME_INSTALL = defaultGameInstall(STEAM);

// Saves live under a per-account folder. With several Steam accounts, use the one that played last.
export function findSaveRoot(userdata = USERDATA) {
  if (!existsSync(userdata)) return userdata;
  const played = dir => Math.max(0, ...readdirSync(dir).filter(n => /^profile_\d+$/.test(n)).map(n => join(dir, n, 'persist.roster.json')).filter(existsSync).map(f => statSync(f).mtimeMs));
  return readdirSync(userdata).map(id => join(userdata, id, '262060', 'remote')).filter(existsSync)
    .map(dir => ({ dir, at: played(dir) })).sort((x, y) => y.at - x.at)[0]?.dir ?? userdata;
}
export const SAVE_ROOT = process.env.DD_SAVE_ROOT || findSaveRoot();
export const GAME_DIR = resolveGameDir(process.env.DD_GAME_DIR || defaultGameDir(STEAM));
export const SNAPSHOT_DIR = join(ROOT, 'data');

const inside = (parent, child) => {
  const r = relative(resolve(parent), resolve(child));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

// Every write in this project goes through here. Game and save folders are read-only.
export function assertWritable(path, stateDir = STATE_DIR) {
  if ([SAVE_ROOT, USERDATA, GAME_DIR, GAME_INSTALL].some(dir => inside(dir, path))) throw Error(`Refusing to write into a game or save folder: ${path}`);
  if (!inside(stateDir, path) && !inside(join(ROOT, 'data'), path)) throw Error(`Refusing to write outside the state folder: ${path}`);
  return path;
}
