// READ-ONLY access to saves: files are copied to a temp folder and only the copies are decoded.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SAVE_ROOT } from './config.mjs';
import { decode } from './dson.mjs';

export const SAVE_FILES = ['roster', 'town', 'quest', 'estate', 'upgrades', 'town_event', 'game', 'campaign_log'];
const REQUIRED = ['roster', 'town', 'quest', 'estate'];

export function listProfiles(root = SAVE_ROOT) {
  if (!existsSync(root)) throw Error(`Save folder not found: ${root} (set DD_SAVE_ROOT)`);
  return readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && /^profile_\d+$/.test(e.name) && existsSync(join(root, e.name, 'persist.roster.json')))
    .map(e => {
      const dir = join(root, e.name);
      const modified = Math.max(...readdirSync(dir).filter(f => /^persist\..*\.json$/.test(f)).map(f => statSync(join(dir, f)).mtimeMs));
      return { name: e.name, modified };
    })
    .sort((a, b) => b.modified - a.modified);
}

export function readProfile({ root = SAVE_ROOT, profile } = {}) {
  const profiles = listProfiles(root);
  if (!profiles.length) throw Error(`No Darkest Dungeon saves in ${root} (set DD_SAVE_ROOT in .env)`);
  const name = profile ?? profiles[0]?.name;
  if (!profiles.some(p => p.name === name)) throw Error(`No such profile: ${name ?? '(none found)'}`);
  const tmp = mkdtempSync(join(tmpdir(), 'dd-helper-'));
  try {
    const raw = {}, mtimes = {};
    for (const f of SAVE_FILES) {
      const from = join(root, name, `persist.${f}.json`);
      if (!existsSync(from)) {
        if (REQUIRED.includes(f)) throw Error(`Missing save file persist.${f}.json in ${name}`);
        continue;
      }
      const copy = join(tmp, `persist.${f}.json`);
      mtimes[f] = Math.round(statSync(from).mtimeMs);
      copyFileSync(from, copy);
      raw[f] = decode(readFileSync(copy)).base_root;
    }
    return { profile: name, raw, mtimes };
  } finally {
    rmSync(tmp, { recursive: true, force: true }); // only the temp copy
  }
}
