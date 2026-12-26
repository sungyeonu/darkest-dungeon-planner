// Local web page for the helper. Listens on this computer only; the API key never leaves this process.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GAME_DIR, ROOT } from './config.mjs';
import { Context, factsMessage } from './context.mjs';
import { scanIcons } from './icons.mjs';
import { TIERS } from './state.mjs';
import { buildTracker, saveTracker } from './tracker.mjs';
import { worldView } from './view.mjs';

const PAGES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/format.js': ['format.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
class Bad extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

export function createApp({ makeContext = () => new Context(), env = process.env, gameDir = GAME_DIR } = {}) {
  const icons = scanIcons(gameDir), approvals = new Map();
  let busy = false;
  const json = (res, status, value) => { res.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };
  async function body(req) {
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 20000) throw new Bad('Request too large', 413); }
    try { const v = JSON.parse(text || '{}'); if (v && typeof v === 'object') return v; } catch { /* falls through */ }
    throw new Bad('Expected JSON');
  }

  // One model run at a time, streamed to the page as one JSON object per line.
  async function runModel(res, work) {
    if (busy) throw new Bad('Already working on something. Wait for it to finish.', 409);
    busy = true;
    let advisor, closed = false;
    const mine = new Set(), send = o => { if (!closed) res.write(JSON.stringify(o) + '\n'); };
    const onClose = () => { closed = true; for (const id of mine) approvals.get(id)?.(false); void advisor?.session.cancel().catch(() => {}); };
    try {
      const ctx = makeContext(), { openAdvisor, providerFromEnv, ...agent } = await import('./agent.mjs');
      const provider = providerFromEnv(env);
      res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
      res.on('close', onClose);
      advisor = await openAdvisor(ctx, provider);
      if (closed) return;
      const ui = { status: text => send({ type: 'status', text }),
        event: i => { if (i.summary?.type === 'tool_started') send({ type: 'tool', tool: String(i.summary.tool) }); },
        approve: i => new Promise(resolve => {
          if (closed) return resolve(false);
          const id = randomUUID();
          mine.add(id); approvals.set(id, allow => { approvals.delete(id); mine.delete(id); resolve(allow); });
          send({ type: 'approval', id, tool: String(i.tool), arguments: i.arguments });
        }) };
      send({ type: 'done', ...await work(ctx, advisor.session, ui, agent) });
    } catch (e) {
      if (!res.headersSent) throw new Bad(e.message, 500);
      send({ type: 'error', message: friendly(e) });
    } finally {
      res.off('close', onClose);
      try { await advisor?.harness.shutdown(); } finally { busy = false; if (res.headersSent) res.end(); }
    }
  }

  async function route(req, res) {
    // Refuse other websites: wrong Host (DNS rebinding) or a cross-site request.
    const host = req.headers.host ?? '', origin = req.headers.origin;
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (origin && origin !== `http://${host}`)) throw new Bad('Forbidden', 403);
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET') {
      if (PAGES[path]) { res.writeHead(200, { ...HEADERS, 'content-type': `${PAGES[path][1]}; charset=utf-8`, 'cache-control': 'no-cache' }); return res.end(readFileSync(join(ROOT, 'web', PAGES[path][0]))); }
      if (path.startsWith('/icon/')) {
        const file = icons.get(decodeURIComponent(path.slice(6)));
        if (!file) throw new Bad('No such icon', 404);
        res.writeHead(200, { ...HEADERS, 'content-type': 'image/png', 'cache-control': 'max-age=86400' }); return res.end(readFileSync(file));
      }
      if (path === '/api/ping') return json(res, 200, { app: 'dd-helper' });
      if (path === '/api/state') return json(res, 200, { ...worldView(makeContext()), tiers: TIERS, busy });
      throw new Bad('Not found', 404);
    }
    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Bad('Expected JSON', 415);
    const input = await body(req);
    if (path === '/api/plan') return runModel(res, async (ctx, session, ui, { planWeek }) => { await planWeek(ctx, session, ui); return { state: { ...worldView(makeContext()), tiers: TIERS } }; });
    if (path === '/api/ask') {
      const question = String(input.question ?? '').trim();
      if (!question || question.length > 2000) throw new Bad('Type a question of up to 2,000 characters');
      // Every question is a fresh run, so the last few exchanges go along to make follow-ups work.
      const earlier = (Array.isArray(input.history) ? input.history : []).slice(-3).map(h => `User: ${String(h?.question ?? '').slice(0, 300)}\nYou: ${String(h?.answer ?? '').slice(0, 1000)}`).join('\n');
      const intro = past => `${past ? `Earlier in this conversation:\n${past}\n\n` : ''}Question: ${question}\n\nCurrent facts (JSON):`;
      return runModel(res, async (ctx, session, ui, { turn }) => {
        let message;
        try { message = factsMessage(ctx, intro(earlier)); } catch { message = factsMessage(ctx, intro('')); } // no room: drop the history
        return { answer: await turn(session, message, ui) };
      });
    }
    if (path === '/api/approve') {
      const settle = approvals.get(input.id);
      if (!settle) throw new Bad('That request is no longer waiting', 404);
      settle(input.allow === true); return json(res, 200, { ok: true });
    }
    if (path === '/api/hero') {
      const ctx = makeContext(), hero = ctx.world.heroes.find(h => h.id === input.id), patch = {};
      if (!hero) throw new Bad('That hero is no longer on the roster', 404);
      if (input.tier != null) { if (!TIERS.includes(input.tier)) throw new Bad('Unknown tier'); patch.tier = input.tier; }
      if (input.notes != null) patch.notes = String(input.notes).trim().slice(0, 300);
      if (!Object.keys(patch).length) throw new Bad('Nothing to save');
      ctx.state.override(hero.name, patch); ctx.refresh(); saveTracker(ctx.state, buildTracker(ctx.world, ctx.g));
      return json(res, 200, { ...worldView(ctx), tiers: TIERS });
    }
    throw new Bad('Not found', 404);
  }
  return createServer((req, res) => route(req, res).catch(e => {
    if (res.headersSent) return res.end();
    json(res, e.status ?? 500, { error: e.message });
  }));
}

const friendly = e => /\((configuration|authentication|quota|billing|rate)/i.test(e.message) ? `${e.message}. This is usually the API account: check that it has credit and that the key and model in .env are right.` : e.message;

async function main() {
  const port = Number(process.env.DD_PORT ?? 4747), url = `http://localhost:${port}`;
  const open = () => {
    if (!process.argv.includes('--open')) return;
    const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  };
  const server = createApp();
  server.on('error', async e => {
    const ours = e.code === 'EADDRINUSE' && await fetch(`${url}/api/ping`).then(r => r.json()).then(r => r.app === 'dd-helper', () => false);
    if (ours) { console.log(`Already running at ${url}`); return open(); }
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is used by another program. Set DD_PORT in .env to another number.` : e.message); process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => { console.log(`Darkest Dungeon helper: ${url}\nKeep this window open while you use the page. Close it to stop.`); open(); });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
