import { blocks } from './format.js';

const $ = id => document.getElementById(id);
// Builds elements from data. Text is always set as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const [name, ...classes] = tag.split('.'), node = document.createElement(name);
  if (classes.length) node.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter(k => k != null && k !== false));
  return node;
}
const num = n => Number(n).toLocaleString('en-US');
const icon = (key, cls = '', title = '') => {
  const img = el('img', { src: `/icon/${key}`, alt: title, title: title || null, class: cls || null });
  img.addEventListener('error', () => img.classList.add('missing'), { once: true });
  return img;
};
const portrait = (h, cls = 'face') => icon(`hero/${h.classId}/${h.look}`, cls);
const TIER = { Main: 'main', Rotation: 'rota', Cut: 'cut' }, RANK = { CB: 4, DM: 3, AM: 2, ST: 1 };
const tier = t => el(`span.tier.${TIER[t] ?? 'none'}`, {}, t ?? 'Unset');
const stars = h => el('span.stars', { role: 'img', 'aria-label': `${h.stars} of 5 stars`, title: h.starsWhy }, '★'.repeat(h.stars), el('i', {}, '★'.repeat(5 - h.stars)));
const money = wallet => ['gold', 'bust', 'portrait', 'deed', 'crest'].filter(k => wallet[k] != null).map(k => el('li', { title: k }, icon(`money/${k}`, 'coin', k), num(wallet[k])));
const quirkClass = q => q.kind === 'positive' ? (q.rating === 'Key' ? 'core' : 'good') : q.kind === 'disease' || q.rating === 'Problem' ? 'bad' : 'mild';
const quirk = q => el(`span.quirk.${quirkClass(q)}`, { title: q.effects.join('\n') || 'No stat effect' }, q.name, q.locked && icon('ui/lock', 'lock', 'locked'));
const keyQuirks = h => h.quirks.filter(q => q.rating === 'Key' || q.rating === 'Problem' || q.kind === 'disease');
const heroButton = (h, cls, ...kids) => el(`button.${cls}`, { type: 'button', onclick: () => openHero(h) }, ...kids);
const trinketText = t => [t.name + (t.count > 1 ? ` ×${t.count}` : ''), t.classes.length ? `${t.classes.join('/')} only` : '', ...t.effects].filter(Boolean).join('\n');
const trinket = t => el('span.trinket', { title: trinketText(t) }, icon(`trinket/${t.id}`), el('span', {}, t.name));
const section = (id, title, side, ...kids) => el(`section.panel.${id}`, { 'aria-labelledby': `t-${id}` },
  el('div.head', {}, el('h2', { id: `t-${id}` }, title), side && el('span.side', {}, side)), ...kids);

let state, working = false;

const idealSkills = (classId, skills) => el('div.skills.ideal', { 'aria-label': 'Skills to equip' }, skills.map(k => el(!k.learned ? 'span.buy' : k.equipped ? 'span' : 'span.swap', {},
  icon(`skill/${classId}/${k.id}`, '', [k.name, !k.learned ? 'Buy at the Guild' : k.equipped ? 'Already equipped' : 'Learned: equip it', k.learned && k.rank > k.have && `Upgrade to level ${k.rank}`, k.swap && 'Changed for this mission'].filter(Boolean).join('\n')))));

function mission(m) {
  if (!m) return el('section.mission.empty', {}, el('h2', {}, 'No mission this week'), el('p', {}, 'No quest has a legal lineup.'));
  const q = m.quest, node = el('section.mission', { 'aria-labelledby': 't-mission' },
    el('div.brief', {},
      el('h2', { id: 't-mission' }, icon(`quest/${q.type}/${q.difficulty}`), `${q.region}: ${q.name}`),
      el('p.meta', {}, q.boss && el('b.boss', {}, 'Boss'), `${q.difficultyName}, ${q.length} · +${q.xp} XP`),
      el('p', {}, m.reason),
      el('ul.wallet', { 'aria-label': 'Rewards' }, money({ gold: q.gold, ...q.heirlooms }), q.trinkets.map(t => el('li', {}, trinket(t))))),
    el('ol.party', { 'aria-label': 'Lineup, back to front' }, m.party.map(p => el('li', {},
      el('span.rank', {}, `Rank ${p.rank}${p.rank === 4 ? ' · back' : p.rank === 1 ? ' · front' : ''}`),
      heroButton(p.hero, 'fighter', portrait(p.hero), el('strong', {}, p.hero.name), el('small', {}, p.hero.class)),
      p.skills ? idealSkills(p.hero.classId, p.skills) : el('div.skills', { 'aria-label': 'Skills equipped now' }, p.hero.skills.map(k => icon(`skill/${p.hero.classId}/${k.id}`, '', k.name))),
      p.swapped && el('small', {}, p.why),
      el('div.equip', {}, p.trinkets.length ? p.trinkets.map(trinket) : el('span.none', {}, 'No trinkets'))))));
  node.style.setProperty('--scene', `url("/icon/scene/${q.dungeon}")`);
  return node;
}

// Town work in the order to do it, one block per building.
const BUILDINGS = { roster: 'Dismiss', stage_coach: 'Stagecoach', guild: 'Guild', blacksmith: 'Blacksmith', sanitarium: 'Sanitarium', abbey: 'Abbey', tavern: 'Tavern', camping_trainer: 'Survivalist', nomad_wagon: 'Nomad Wagon', event: 'Town event' };
const TAVERN = ['bar', 'gambling', 'brothel'];
const PLACE = { Lock: 'sanitarium', 'Sanitarium (quirk)': 'sanitarium', 'Sanitarium (disease)': 'sanitarium', Sell: 'nomad_wagon', 'Positive quirk': 'event' };
const placeOf = t => t.group === 'Upgrades' ? t.icon.split('/')[1].split('.')[0] : t.group === 'Abbey/Tavern' ? (TAVERN.includes(t.icon.split('/')[1]) ? 'tavern' : 'abbey') : PLACE[t.group];
function title(t) {
  if (t.group === 'Upgrades') return `Upgrade ${t.what}`;
  if (t.group === 'Sell') return `Sell ${t.what}`;
  return `${t.who}: ${{ Lock: 'lock ', 'Positive quirk': 'gets the positive quirk' }[t.group] ?? ''}${t.what}`;
}
function town(plan) {
  const training = plan.training ?? [], places = new Map(Object.keys(BUILDINGS).map(b => [b, []]));
  const put = (b, item) => (places.get(b) ?? places.set(b, []).get(b)).push(item);
  for (const c of plan.cut) put('roster', { hero: c.hero, title: c.hero.name, reason: c.reason, danger: true });
  for (const t of [...plan.town].sort((x, y) => (y.group === 'Upgrades') - (x.group === 'Upgrades'))) put(placeOf(t), { ...t, title: title(t) });
  for (const r of plan.recruits) if (r.decision === 'Recruit') put('stage_coach', { hero: r.hero, title: `Recruit ${r.hero.name}`, note: r.hero.class, reason: r.reason });
  const deferred = [];
  for (const d of plan.untreated ?? []) {
    const item = { hero: d.hero, title: `${d.hero.name}: remove ${d.name}`, note: `${num(d.gold)} gold`,
      reason: [`${d.effects.join(', ')}.`, d.onMission && 'On this week’s mission, so do it once they are back.', d.reason].filter(Boolean).join(' ') };
    if (d.locked) deferred.push({ ...item, unlockWeek: d.unlockWeek }); else put('sanitarium', item);
  }
  for (const t of training) put('guild', { hero: t.hero, title: `${t.who}: ${t.what}`, note: t.gold > 0 && `${num(t.gold)} gold` });
  const used = [...places].filter(([, items]) => items.length), tooDear = training.reduce((n, t) => n + t.gold, 0) > state.wallet.gold;
  const deferredBlock = deferred.length ? el('div.place', {},
    el('h3', {}, icon('building/sanitarium'), `Sanitarium (opens week ${deferred[0].unlockWeek})`),
    el('ul.todo', {}, deferred.map(d => el('li', { class: 'already' },
      portrait(d.hero),
      el('div', {}, el('strong', {}, d.title), el('p', {}, `Waiting until the Sanitarium opens on week ${d.unlockWeek}. ${d.reason}`)))))) : null;
  return section('town', 'Do in town', null, used.length ? used.map(([b, items]) => el('div.place', {},
    el('h3', {}, b !== 'roster' && b !== 'event' && icon(`building/${b}`), BUILDINGS[b] ?? b),
    el('ul.todo', {}, items.map(t => el('li', { class: t.already && 'already' },
      t.hero ? portrait(t.hero) : icon(t.icon, 'face'),
      el('div', {}, el('strong', { class: t.danger && 'danger' }, t.title), t.note && el('span.note', {}, t.note), t.reason && el('p', {}, t.reason))))),
    b === 'guild' && tooDear && el('p.danger', {}, 'These skills cost more gold than you have. Learn new skills before upgrading.')))
    : el('p.quiet', {}, 'Nothing to do in town this week.'), deferredBlock);
}

const recruits = (s, plan) => section('coach', 'Stagecoach', `Roster ${s.roster.size}${s.roster.capacity ? ` of ${s.roster.capacity}` : ''}`,
  el('div.cards', {}, [...(plan?.recruits ?? s.recruits.map(hero => ({ hero })))].sort((a, b) => (b.decision === 'Recruit') - (a.decision === 'Recruit') || b.hero.stars - a.hero.stars).map(r => heroButton(r.hero, r.decision === 'Recruit' ? 'recruit.hire' : r.decision ? 'recruit.skip' : 'recruit',
    portrait(r.hero),
    el('span.who', {}, el('strong', {}, r.hero.name), el('small', {}, r.hero.class),
      el('span.verdict', {}, stars(r.hero), r.decision && el('b', {}, r.decision))),
    el('span.quirks', {}, r.hero.quirks.map(quirk)),
    r.reason && el('span.why', {}, r.reason)))));

function roster(s, plan) {
  const inParty = new Set(plan?.mission?.party.map(p => p.hero.id)), order = { Main: 0, Rotation: 1, Cut: 3 };
  const sorted = [...s.heroes].sort((a, b) => (order[a.tier] ?? 2) - (order[b.tier] ?? 2) || b.stars - a.stars || b.level - a.level);
  return section('roster', 'Roster', 'Click a hero for quirks, tier and notes', el('div.grid', {}, sorted.map(h => heroButton(h, 'hero',
    portrait(h),
    el('span.who', {}, el('strong', {}, h.name, el('span.lv', { title: 'Level' }, `Lv ${h.level}`)),
      el('small.under', {}, h.class, el('span', { class: h.stress >= 50 ? 'stress danger' : 'stress', title: `Stress ${h.stress}` }, icon('ui/stress', '', 'Stress'), h.stress)),
      stars(h)),
    el('span.quirks', {}, keyQuirks(h).map(quirk)),
    el('span.line', {}, tier(h.tier), inParty.has(h.id) ? el('span.go', {}, 'On the mission') : h.unavailable && el('span.dim', {}, h.unavailable.replace(/^in /, 'In ')))))));
}

function render() {
  const s = state, plan = s.planIsCurrent ? s.plan : null;
  $('week').textContent = `Week ${s.week ?? '?'}`;
  const saved = new Date(s.savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  $('where').textContent = [s.event, `saved ${saved}`].filter(Boolean).join(' · ');
  $('wallet').replaceChildren(...money(s.wallet));
  if (!working) {
    $('plan').textContent = 'Plan next expedition';
    $('plan').classList.toggle('primary', !plan);
    notice(s.warnings.join('\n'));
  }
  const empty = () => el('section.mission.empty', {}, el('h2', {}, `No plan for week ${s.week ?? '?'} yet`),
    el('p', {}, 'Press “Plan next expedition” before you spend anything in town. It uses a little of your API credit.'));
  $('main').replaceChildren(el('div.col', {}, plan ? mission(plan.mission) : empty(), recruits(s, plan), roster(s, plan)),
    ...(plan ? [el('div.col', {}, town(plan))] : []));
}

function notice(text, kind = '') { $('notice').textContent = text; $('notice').className = `notice ${kind}`; $('notice').hidden = !text; }

function openHero(h) {
  const onRoster = state.heroes.some(x => x.id === h.id), box = $('hero'), error = el('p.danger', { role: 'alert' });
  if (onRoster) h = state.heroes.find(x => x.id === h.id); // a saved plan may hold an older tier or note
  const close = () => el('button', { type: 'button', onclick: () => box.close() }, 'Close');
  const save = async e => {
    e.preventDefault();
    const f = new FormData(e.target), patch = { id: h.id };
    if (f.get('tier') && f.get('tier') !== h.tier) patch.tier = f.get('tier');
    if (f.get('notes').trim() !== h.notes) patch.notes = f.get('notes');
    if (Object.keys(patch).length === 1) return box.close();
    try { state = await api('/api/hero', patch); render(); box.close(); } catch (x) { error.textContent = x.message; }
  };
  const groups = [['Positive', 'positive'], ['Negative', 'negative'], ['Disease', 'disease'], ['Unknown', 'unknown']].map(([title, kind]) => [title, h.quirks.filter(q => q.kind === kind)]).filter(([, qs]) => qs.length);
  box.replaceChildren(
    el('div.sheet', {}, portrait(h), el('div', {}, el('h2', { id: 'hero-name' }, h.name),
      el('p', {}, stars(h), ` ${h.starsWhy}`),
      el('p.dim', {}, `${h.class}, level ${h.level} · stress ${h.stress}${h.unavailable ? ` · ${h.unavailable}` : ''}`),
      el('p.dim', {}, `Plays rank ${h.positions.map(p => RANK[p]).join(', ') || 'unknown'}`),
      el('div.skills', {}, h.skills.map(s => icon(`skill/${h.classId}/${s.id}`, '', s.name))))),
    ...(h.ideal ?? []).map(x => el('div.group', {}, el('h3', {}, `Ideal skills at rank ${x.rank}${x.gold ? ` · ${num(x.gold)} gold to complete` : ''}`), idealSkills(h.classId, x.skills))),
    ...groups.map(([title, qs]) => el('div.group', {}, el('h3', {}, title), el('ul', {}, qs.map(q => el('li', {}, quirk(q), el('span.dim', {}, q.effects.join(', ') || 'no stat effect')))))),
    onRoster ? el('form', { onsubmit: save },
      el('label', {}, 'Tier', el('select', { name: 'tier' }, !h.tier && el('option', { value: '' }, 'Unset'), state.tiers.map(t => el('option', { value: t, selected: t === h.tier }, t)))),
      el('label', {}, 'Notes', el('input', { name: 'notes', maxlength: 300, value: h.notes })), error,
      el('div.row', {}, close(), el('button.primary', {}, 'Save')))
      : el('div.row', {}, close()));
  box.showModal();
}

const OFFLINE = 'The helper is not running. Start it again, then reload this page.';
const send = (path, data, signal) => fetch(path, data && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal }).catch(e => { throw signal?.aborted ? e : Error(OFFLINE); });
async function api(path, data) {
  const r = await send(path, data), value = await r.json();
  if (!r.ok) throw Error(value.error);
  return value;
}
// Reads the one-object-per-line stream from a model run.
async function run(path, data, onStatus, signal, onMessage) {
  const r = await send(path, data, signal);
  if (!r.ok) throw Error((await r.json()).error);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '', result;
  for (;;) {
    const { done, value } = await reader.read().catch(e => { throw signal?.aborted ? e : Error(OFFLINE); });
    if (done) break;
    const lines = (text += value).split('\n');
    text = lines.pop();
    for (const m of lines.map(l => JSON.parse(l))) {
      onMessage?.(m);
      if (m.type === 'status') onStatus(m.text);
      if (m.type === 'tool') onStatus(`Looking up ${m.tool.replace(/^dd[_.]+/, '').replaceAll('_', ' ')}…`);
      if (m.type === 'approval') approval(m);
      if (m.type === 'error') throw Error(m.message);
      if (m.type === 'done') result = m;
    }
  }
  if (!result) throw Error('The connection stopped before the answer was finished. Try again.');
  return result;
}
function approval(m) {
  const changes = m.arguments?.heroes ?? m.arguments?.rows ?? [m.arguments ?? {}], box = $('approve');
  $('approve-what').replaceChildren(el('ul', {}, changes.map(c => el('li', {}, Object.entries(c).map(([k, v]) => `${k}: ${v}`).join(' · ')))));
  let answered = false;
  const answer = allow => {
    if (answered) return;
    answered = true; box.close();
    api('/api/approve', { id: m.id, allow }).catch(e => notice(e.message, 'error'));
  };
  $('allow').onclick = () => answer(true);
  $('deny').onclick = box.onclose = () => answer(false); // Escape counts as "don't allow"
  box.showModal();
  $('deny').focus();
}
function setWorking(on) {
  working = on;
  $('plan').disabled = $('ask-send').disabled = on;
  document.body.classList.toggle('working', on);
}

// Live progress while the advisor plans. The rest of the page is locked until it finishes.
const STEPS = ['Read your save', 'Advisor is planning', 'Check the rules'];
let progress = null;
function showProgress(on) {
  const box = $('progress');
  $('main').inert = on;
  box.hidden = !on;
  clearInterval(progress?.timer);
  if (!on) { progress = null; return; }
  progress = { start: Date.now(), step: 0, attempt: 1, of: 4, rules: '', log: [], abort: new AbortController() };
  progress.timer = setInterval(drawProgress, 1000);
  drawProgress();
  $('cancel').focus();
}
function onPlanMessage(m) {
  const p = progress;
  if (!p) return;
  p.step = Math.max(p.step, 1);
  if (m.type === 'status') {
    const a = /attempt (\d+) of (\d+)/i.exec(m.text);
    if (a) { p.attempt = +a[1]; p.of = +a[2]; if (p.attempt > 1) p.rules = 'retry'; }
    if (/^Rejected:/.test(m.text)) { p.step = 2; p.rules = 'fail'; p.log.push({ text: m.text.replace(/^Rejected:\s*/, 'Rules rejected the plan: '), warn: true }); }
  }
  if (m.type === 'tool') {
    if (p.step === 2) p.step = 1;
    const name = m.tool.replace(/^dd[_.]+/, '').replaceAll('_', ' ');
    const last = p.log.at(-1);
    if (last && last.tool === name) last.count++; else p.log.push({ tool: name, text: `Looked up ${name}`, count: 1 });
  }
  if (m.type === 'done') { p.step = 3; p.rules = 'pass'; }
  drawProgress();
}
function drawProgress() {
  const p = progress;
  if (!p) return;
  const sec = Math.floor((Date.now() - p.start) / 1000);
  $('elapsed').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  $('steps').replaceChildren(...STEPS.map((label, i) => {
    const state = i < p.step || (i === 2 && p.rules === 'pass') ? 'done' : i === p.step ? 'now' : 'todo';
    const extra = i === 1 && p.attempt > 1 ? ` (attempt ${p.attempt} of ${p.of})` : i === 2 && p.rules === 'fail' ? ' (sending fixes back)' : '';
    return el(`li.${state}`, {}, label + extra);
  }));
  $('log').replaceChildren(...p.log.slice(-8).map(l => el('li', { class: l.warn ? 'warn' : null }, l.text + (l.count > 1 ? ` ×${l.count}` : ''))));
}

$('plan').addEventListener('click', async () => {
  setWorking(true);
  $('ask-open').disabled = true;
  $('plan').textContent = 'Planning…';
  notice('');
  showProgress(true);
  const { signal } = progress.abort;
  let problem = '';
  try { state = (await run('/api/plan', {}, () => {}, signal, onPlanMessage)).state; }
  catch (e) { problem = signal.aborted ? 'Planning cancelled. Nothing was changed.' : e.message; }
  showProgress(false);
  setWorking(false);
  $('ask-open').disabled = false;
  if (state) render();
  if (problem) notice(problem, signal.aborted ? '' : 'error');
  else document.body.classList.add('fresh'), setTimeout(() => document.body.classList.remove('fresh'), 1200);
});
$('cancel').addEventListener('click', () => progress?.abort.abort());
// The Ask window is a running conversation; it lasts until the page is reloaded or New chat is pressed.
const spans = parts => parts.map(p => typeof p === 'string' ? p : el(p.tag, {}, p.text));
const formatted = text => blocks(text).map(b => {
  if (b.type === 'h') return el('h3', {}, spans(b.text));
  if (b.type === 'p') return el('p', {}, b.lines.flatMap((l, i) => [i > 0 && el('br'), ...spans(l)]));
  if (b.type === 'table') return el('div.table', {}, el('table', {}, el('thead', {}, el('tr', {}, b.head.map(c => el('th', {}, spans(c))))), el('tbody', {}, b.rows.map(r => el('tr', {}, r.map(c => el('td', {}, spans(c))))))));
  return el(b.type, { start: b.type === 'ol' && b.start !== 1 ? b.start : null }, b.items.map(i => el('li', { class: [i.deep && 'deep', i.bullet && 'bullet'].filter(Boolean).join(' ') || null }, spans(i.text))));
});
let chat = [], asking = null;
const EXAMPLES = ['Who should I invest in next?', 'Which trinkets are worth keeping?', 'What should I upgrade first?'];
function drawThread() {
  $('ask-clear').hidden = !chat.length || !!asking;
  $('ask-send').hidden = !!asking; $('ask-stop').hidden = !asking;
  $('thread').replaceChildren(...chat.length ? chat.flatMap(c => [el('p.me', {}, c.question),
    c.answer ? el('div.reply', {}, formatted(c.answer)) : el(c.error ? 'p.reply.danger' : 'p.reply.thinking', {}, c.error ?? c.status)])
    : [el('div.examples', {}, el('p.dim', {}, 'Answers use your current save. Each question uses a little API credit.'), EXAMPLES.map(q => el('button', { type: 'button', onclick: () => ask(q) }, q)))]);
  // Show the newest question at the top, so a long answer is read from its start.
  const last = $('thread').querySelectorAll('.me'); if (last.length) $('thread').scrollTop = last[last.length - 1].offsetTop - 8;
}
async function ask(question) {
  question = question.trim();
  if (!question || working) return;
  const history = chat.filter(c => c.answer).slice(-3).map(({ question, answer }) => ({ question, answer })), entry = { question, status: 'Thinking…' };
  chat.push(entry); asking = new AbortController();
  const { signal } = asking;
  setWorking(true); drawThread();
  try { entry.answer = (await run('/api/ask', { question, history }, t => { entry.status = t; drawThread(); }, signal)).answer || 'No answer came back. Try again.'; }
  catch (x) { entry.error = signal.aborted ? 'Stopped.' : x.message; }
  asking = null; setWorking(false); drawThread();
  if ($('ask').open) $('question').focus();
  refresh(); // an approved change may have altered tiers or notes
}
const fit = () => { const q = $('question'); q.style.height = 'auto'; q.style.height = `${Math.min(q.scrollHeight + 2, 140)}px`; };
$('ask-open').addEventListener('click', () => { $('ask').showModal(); drawThread(); fit(); $('question').focus(); });
$('ask-close').addEventListener('click', () => $('ask').close());
$('ask-stop').addEventListener('click', () => asking?.abort());
$('ask-clear').addEventListener('click', () => { chat = []; drawThread(); $('question').focus(); });
$('question').addEventListener('input', fit);
$('question').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask-form').requestSubmit(); } });
$('ask-form').addEventListener('submit', e => {
  e.preventDefault();
  if (working) return;
  const question = $('question').value;
  $('question').value = ''; fit(); ask(question);
});

// Coming back from the game picks up a new save by itself.
async function refresh() {
  if (working) return;
  try {
    const next = await api('/api/state');
    if (working || JSON.stringify(next) === JSON.stringify(state)) return;
    state = next; render();
  } catch (e) { notice(e.message, 'error'); if (!state) $('week').textContent = 'Not loaded'; }
}
addEventListener('focus', refresh);
refresh();
