// Tests that need neither the game nor anyone's saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePlan, providerFromEnv } from '../src/agent.mjs';
import { assertWritable, defaultGameDir, defaultSteamDir, findSaveRoot, GAME_DIR, resolveGameDir, ROOT, SAVE_ROOT, USERDATA } from '../src/config.mjs';
import { readProfile } from '../src/saves.mjs';
import { SKILL_SETS } from '../src/training.mjs';
import { blocks, inline } from '../web/format.js';

test('the save folder is the Steam account that played last', () => {
  const userdata = mkdtempSync(join(tmpdir(), 'dd-userdata-'));
  const account = (id, when) => {
    const dir = join(userdata, id, '262060', 'remote'); mkdirSync(join(dir, 'profile_0'), { recursive: true });
    const f = join(dir, 'profile_0', 'persist.roster.json'); writeFileSync(f, ''); utimesSync(f, when, when); return dir;
  };
  mkdirSync(join(userdata, '9')); // an account without the game
  account('1', 1000); const latest = account('2', 3000); account('3', 2000);
  assert.equal(findSaveRoot(userdata), latest);
  assert.equal(findSaveRoot(join(userdata, 'missing')), join(userdata, 'missing'));
});
test('default Steam and game paths follow the platform', () => {
  assert.equal(defaultSteamDir('win32', '/home/me'), 'C:\\Program Files (x86)\\Steam');
  assert.equal(defaultSteamDir('darwin', '/Users/me'), join('/Users/me', 'Library', 'Application Support', 'Steam'));
  assert.equal(defaultGameDir('/steam', 'win32'), join('/steam', 'steamapps', 'common', 'DarkestDungeon'));
  assert.equal(defaultGameDir('/steam', 'darwin'), join('/steam', 'steamapps', 'common', 'DarkestDungeon', '_osx', 'Darkest.app', 'Contents', 'Resources', 'data'));
});
test('DD_GAME_DIR accepts a Mac install root or its data folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'dd-game-')), data = join(root, '_osx', 'Darkest.app', 'Contents', 'Resources', 'data');
  mkdirSync(join(data, 'heroes'), { recursive: true });
  assert.equal(resolveGameDir(root, 'darwin'), data);
  assert.equal(resolveGameDir(data, 'darwin'), data);
  assert.equal(resolveGameDir('/tmp/elsewhere', 'win32'), '/tmp/elsewhere');
});
test('missing saves give a readable error', () => {
  assert.throws(() => readProfile({ root: mkdtempSync(join(tmpdir(), 'dd-empty-')) }), /No Darkest Dungeon saves.*DD_SAVE_ROOT/);
  assert.throws(() => readProfile({ root: join(tmpdir(), 'dd-not-there') }), /Save folder not found/);
});
test('game and save folders can never be written to', () => {
  for (const p of [join(SAVE_ROOT, 'x'), join(USERDATA, '1', 'x'), join(GAME_DIR, 'x'), join(ROOT, 'src', 'x')]) assert.throws(() => assertWritable(p), /Refusing/);
});
test('standard skill sets are complete and have no repeats', () => {
  for (const [c, sets] of Object.entries(SKILL_SETS)) for (const [rank, ids] of Object.entries(sets)) {
    assert.equal(ids.length, rank === 'all' ? 7 : 4, `${c} ${rank}`);
    assert.equal(new Set(ids).size, ids.length, `${c} ${rank}`);
  }
});
test('plans are read from plain or fenced JSON; providers need a key', () => {
  assert.deepEqual(parsePlan('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parsePlan('no'), /no JSON/);
  assert.throws(() => providerFromEnv({}), /No model configured/);
});
test('answers: bold, lists and tables are formatted; stray symbols stay text', () => {
  assert.deepEqual(inline('Use **Sturdy Greaves** on *Craon*'), ['Use ', { tag: 'strong', text: 'Sturdy Greaves' }, ' on ', { tag: 'em', text: 'Craon' }]);
  assert.deepEqual(inline('2 * 3 * 4 and <b>x</b>'), ['2 * 3 * 4 and <b>x</b>']);
  const b = blocks('## Keep\nFirst\nsecond\n\n- **A**: one\n  - deeper\n- B\n\n1. x\n2. y\n\n| H | I |\n|---|---|\n| 1 | **2** |\n\nEnd');
  assert.deepEqual(b.map(x => x.type), ['h', 'p', 'ul', 'ol', 'table', 'p']);
  assert.equal(b[1].lines.length, 2);
  assert.deepEqual(b[2].items.map(i => i.deep), [false, true, false]);
  assert.deepEqual(b[4].rows, [[['1'], [{ tag: 'strong', text: '2' }]]]);
});
