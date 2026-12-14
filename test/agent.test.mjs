// Runs the real OpenWorker runtime against a scripted local model server: proves transport, tools,
// approvals and the fix-and-retry loop. It says nothing about the quality of a real model's advice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openAdvisor, parsePlan, planWeek, providerFromEnv, turn } from '../src/agent.mjs';
import { context, goodPlan, model } from './helpers.mjs';

async function run(script, fn) {
  const m = await model(script), ctx = context();
  let advisor;
  try { advisor = await openAdvisor(ctx, providerFromEnv({ MODEL_BASE_URL: m.url, MODEL_ID: 'fake' })); await fn({ ctx, m, session: advisor.session }); }
  finally { await advisor?.harness.shutdown(); await m.close(); }
}
const plan = edit => { const p = goodPlan(); edit?.(p); return { text: '```json\n' + JSON.stringify(p) + '\n```' }; };

test('tool call, rejected plan, corrected plan, saved week', { timeout: 60000 }, () => run(
  [{ tool: 'dd__game_trinket', args: { id: 'worrystone' } }, plan(p => { p.lineup.CB = 'h30'; }), plan()], async ({ ctx, m, session }) => {
    const r = await planWeek(ctx, session);
    assert.equal(r.attempts, 2);
    assert.match(r.text, /## 4\. Mission \+ lineup/);
    const sent = JSON.stringify(m.requests.at(-1).messages);
    assert.match(sent, /Carbonnel is not available/);
    assert.match(sent, /resolve check percent/); // tool result reached the model
    assert.equal(ctx.state.decisions().length, 1);
    for (const f of ['tracker.csv', 'tracker.json', 'last_run.json', 'last_plan.md']) assert.ok(existsSync(join(ctx.state.dir, f)), f);
  }));
test('a plan that stays illegal is never shown or saved', { timeout: 60000 }, () => run([plan(p => { p.lineup.CB = 'h30'; })], async ({ ctx, m, session }) => {
  await assert.rejects(planWeek(ctx, session), /No valid plan after 4/);
  assert.equal(m.requests.length, 4);
  assert.equal(ctx.state.decisions().length, 0);
  assert.ok(!existsSync(join(ctx.state.dir, 'last_run.json')));
}));
for (const allow of [false, true]) test(`state write ${allow ? 'approved' : 'denied'} by the user`, { timeout: 60000 }, () => run(
  [{ tool: 'dd__write_state', args: { heroes: [{ name: 'Foliot', tier: 'Main' }] } }, { text: 'done' }], async ({ ctx, session }) => {
    const asked = [];
    assert.equal(await turn(session, 'promote Foliot', { approve: async i => { asked.push(i.arguments); return allow; } }), 'done');
    assert.deepEqual(asked, [{ heroes: [{ name: 'Foliot', tier: 'Main' }] }]);
    assert.equal(JSON.parse(readFileSync(join(ctx.state.dir, 'meta.json'), 'utf8')).Foliot.tier, allow ? 'Main' : 'Rotation');
  }));
test('provider failure surfaces as an error', { timeout: 60000 }, () => run([{ status: 401 }], async ({ ctx, session }) => {
  await assert.rejects(planWeek(ctx, session), /Model run failed/);
}));
test('configuration and parsing errors are clear', () => {
  assert.throws(() => providerFromEnv({}), /No model configured/);
  assert.throws(() => providerFromEnv({ OPENAI_API_KEY: 'x' }), /MODEL_ID/);
  assert.throws(() => parsePlan('no plan'), /no JSON/);
});
