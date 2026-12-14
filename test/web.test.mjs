// The local page's server, with fixture saves and a scripted model. No live model, no live save.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '../src/context.mjs';
import { scanIcons } from '../src/icons.mjs';
import { createApp } from '../src/web.mjs';
import { context, FIXTURES, goodPlan, model } from './helpers.mjs';

async function serve(script, fn) {
  const m = script && await model(script), first = context(), stateDir = first.state.dir;
  const gameDir = mkdtempSync(join(tmpdir(), 'dd-helper-game-')), trinkets = join(gameDir, 'panels', 'icons_equip', 'trinket');
  mkdirSync(trinkets, { recursive: true }); writeFileSync(join(trinkets, 'inv_trinket+worrystone.png'), 'png');
  const app = createApp({ gameDir, env: m ? { MODEL_BASE_URL: m.url, MODEL_ID: 'fake' } : {}, makeContext: () => new Context({ profile: 'profile_1', saveRoot: FIXTURES, gameDir: null, stateDir }) });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.address().port}`;
  const post = (path, data, headers = {}) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
  try { await fn({ url, post, port: app.address().port, stateDir }); }
  finally { app.closeAllConnections(); await new Promise(r => app.close(r)); await m?.close(); }
}
const lines = async r => (await r.text()).trim().split('\n').map(l => JSON.parse(l));
const plan = { text: JSON.stringify(goodPlan()) };

test('page, state and icons are served; paths cannot be', () => serve(null, async ({ url }) => {
  assert.match(await (await fetch(url)).text(), /Darkest Dungeon helper/);
  const s = await (await fetch(`${url}/api/state`)).json();
  assert.equal(s.week, 7); assert.equal(s.heroes.length, 11); assert.equal(s.recruits.length, 4); assert.equal(s.plan, null);
  assert.equal((await fetch(`${url}/icon/trinket/worrystone`)).status, 200);
  for (const bad of ['/icon/..%2f..%2f.env', '/.env', '/src/web.mjs', '/icon/nope']) assert.equal((await fetch(url + bad)).status, 404, bad);
}));
test('other websites are refused', () => serve(null, async ({ post, port }) => {
  assert.equal((await post('/api/plan', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/plan', {}, { 'content-type': 'text/plain' })).status, 415);
  const status = await new Promise(r => request({ port, host: '127.0.0.1', path: '/api/state', headers: { host: 'evil.example' } }, x => { x.resume(); r(x.statusCode); }).end());
  assert.equal(status, 403);
}));
test('tier and notes are saved as the user\'s own decision', () => serve(null, async ({ url, post, stateDir }) => {
  const { heroes } = await (await fetch(`${url}/api/state`)).json(), foliot = heroes.find(h => h.name === 'Foliot');
  const s = await (await post('/api/hero', { id: foliot.id, tier: 'Main', notes: ' Keep ' })).json();
  assert.equal(s.heroes.find(h => h.name === 'Foliot').tier, 'Main');
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'overrides.json'), 'utf8')).Foliot, { tier: 'Main', notes: 'Keep' });
  assert.equal((await post('/api/hero', { id: foliot.id, tier: 'best' })).status, 400);
  assert.equal((await post('/api/hero', { id: 'h9999', tier: 'Main' })).status, 404);
}));
test('a plan streams progress, is saved and is shown again after a reload', { timeout: 60000 }, () => serve([plan], async ({ url, post }) => {
  const out = await lines(await post('/api/plan', {}));
  assert.equal(out[0].type, 'status'); assert.equal(out.at(-1).type, 'done');
  const s = await (await fetch(`${url}/api/state`)).json();
  assert.equal(s.planIsCurrent, true); assert.ok(!s.warnings.some(w => /has not changed/.test(w)));
  assert.deepEqual(s.plan.mission.party.map(p => [p.rank, p.hero.name]), [[4, 'Foliot'], [3, 'Beringar'], [2, 'Dismas'], [1, 'Neville']]);
  assert.equal(s.plan.cut[0].hero.name, 'Addinell');
  assert.ok(s.plan.town.some(t => t.group === 'Upgrades' && t.icon === 'upgrade/guild.cost'));
}));
test('a missing key and a failing provider give readable errors, then the page works again', { timeout: 60000 }, async () => {
  await serve(null, async ({ post }) => { const r = await post('/api/plan', {}); assert.equal(r.status, 500); assert.match((await r.json()).error, /No model configured/); });
  await serve([{ status: 401 }, plan], async ({ post }) => {
    assert.equal((await lines(await post('/api/plan', {}))).at(-1).type, 'error');
    assert.equal((await lines(await post('/api/plan', {}))).at(-1).type, 'done');
  });
});
for (const allow of [true, false]) test(`a change the advisor wants is ${allow ? 'made' : 'not made'} when the user says ${allow ? 'yes' : 'no'}`, { timeout: 60000 }, () => serve(
  [{ tool: 'dd__write_state', args: { heroes: [{ name: 'Foliot', tier: 'Main' }] } }, { text: 'done' }], async ({ post, stateDir }) => {
    const r = await post('/api/ask', { question: 'Promote Foliot' }), reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '', asked;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += value;
      const wait = text.split('\n').slice(0, -1).map(l => JSON.parse(l)).find(m => m.type === 'approval');
      if (wait && !asked) { asked = wait; assert.equal((await post('/api/ask', { question: 'x' })).status, 409); await post('/api/approve', { id: wait.id, allow }); }
    }
    assert.ok(asked); assert.match(text, /"answer":"done"/);
    assert.equal(JSON.parse(readFileSync(join(stateDir, 'meta.json'), 'utf8')).Foliot.tier, allow ? 'Main' : 'Rotation');
  }));
test('the icon scan of a folder without the game is empty, not an error', () => assert.equal(scanIcons(join(tmpdir(), 'no-such-game')).size, 0));
test('a follow-up question carries the earlier exchange', { timeout: 60000 }, () => serve([{ text: 'Keep **it**.' }], async ({ post, url }) => {
  assert.equal((await fetch(url + '/format.js')).status, 200);
  const out = await lines(await post('/api/ask', { question: 'Why?', history: [{ question: 'Keep Sturdy Greaves?', answer: 'Yes, for Craon.' }] }));
  assert.equal(out.at(-1).answer, 'Keep **it**.');
}));
