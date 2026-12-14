import { copyFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../src/config.mjs';
import { Context } from '../src/context.mjs';

export const FIXTURES = join(ROOT, 'test', 'fixtures');
// Fixture saves + pinned game data + throwaway state, so tests never depend on the live game.
export function context(profile = 'profile_1') {
  const stateDir = mkdtempSync(join(tmpdir(), 'dd-helper-test-'));
  copyFileSync(join(FIXTURES, 'meta.json'), join(stateDir, 'meta.json'));
  return new Context({ profile, saveRoot: FIXTURES, gameDir: null, stateDir });
}
// A legal plan for the 2026-12-06 save. Tests break one thing at a time.
export const goodPlan = () => ({
  recruits: [
    { id: 'r65', decision: 'Skip', reason: 'Kleptomaniac and no core quirk' },
    { id: 'r66', decision: 'Recruit', reason: 'Unholy Hater for Ruins' },
    { id: 'r68', decision: 'Skip', reason: 'Two Vestals already' },
    { id: 'r69', decision: 'Skip', reason: 'Duplicate class' }],
  cut: [{ id: 'h33', reason: 'Locked Automatonophobia' }],
  town_actions: [
    { type: 'stress', hero: 'h58', activity: 'meditation', reason: 'Free this week' },
    { type: 'upgrade', tree: 'guild.cost', reason: 'Cheaper skills' },
    { type: 'sell', trinket: 'poisoned_herb', reason: 'No Plague Doctor' }],
  mission: { quest_id: 'q3', reason: 'Medium Ruins suits Unholy Hater' },
  lineup: { CB: 'h50', DM: 'h56', AM: 'h2', ST: 'h49' },
  skills: {
    CB: { equip: ['divine_grace', 'gods_comfort', 'dazzling_light', 'judgement'], why: 'Both heals and a stun' },
    DM: { equip: ['hounds_rush', 'hounds_harry', 'howl', 'guard_dog'], why: 'Stress heal and bleed' },
    AM: { equip: ['pistol_shot', 'duelist_advance', 'opened_vein', 'wicked_slice'], why: 'Reach every rank' },
    ST: { equip: ['wicked_hack', 'iron_swan', 'if_it_bleeds', 'barbaric_yawp'], why: 'Hit the back from the front' } },
  trinkets: { CB: ['chirurgeons_charm'], DM: ['worrystone'], AM: ['cursed_buckle', 'drifters_buckle'], ST: ['book_of_relaxation'] },
});

// A local stand-in for a model provider that plays back a script.
export async function model(script) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    requests.push(JSON.parse(body));
    const step = script[Math.min(requests.length, script.length) - 1];
    if (step.status) { res.writeHead(step.status, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"no"}}'); }
    const delta = step.tool ? { role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.args ?? {}) } }] } : { role: 'assistant', content: step.text };
    const chunk = (d, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(chunk(delta) + chunk({}, step.tool ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { requests, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); } };
}
