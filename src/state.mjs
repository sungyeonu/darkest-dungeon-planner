// Saved state between weeks. Layout under state/:
//   meta.json       tier / notes / extra core quirks per hero (the original file; agent-writable with approval)
//   overrides.json  user decisions, same shape plus { quirks: {id: rating}, positions: [] }. Always wins.
//   last_run.json   save file times and stagecoach recruits seen last time (freshness)
//   decisions.jsonl one accepted weekly plan per line
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_DIR, assertWritable } from './config.mjs';

export const TIERS = ['Main', 'Rotation', 'Cut'];
export const RATINGS = ['Key', 'Problem', 'Harmless'];
export const POSITIONS = ['CB', 'DM', 'AM', 'ST'];

export class State {
  constructor(dir = STATE_DIR) { this.dir = dir; mkdirSync(assertWritable(dir, dir), { recursive: true }); }
  path(name) { return assertWritable(join(this.dir, name), this.dir); }
  read(name, fallback) {
    const p = join(this.dir, name);
    if (!existsSync(p)) return fallback;
    try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); }
    catch (e) { throw Error(`state/${name} is not valid JSON; fix or remove it (${e.message})`); }
  }
  write(name, value) { this.writeText(name, JSON.stringify(value, null, 1) + '\n'); }
  writeText(name, text) {
    const p = this.path(name), tmp = `${p}.tmp`;
    writeFileSync(assertWritable(tmp, this.dir), text);
    renameSync(tmp, p); // never leaves a half-written file
  }
  get meta() { return this.read('meta.json', {}); }
  get overrides() { return this.read('overrides.json', {}); }
  hero(name) {
    const m = this.meta[name] ?? {}, o = this.overrides[name] ?? {};
    return { tier: o.tier ?? m.tier ?? null, notes: o.notes ?? m.notes ?? '', core: [...new Set([...(m.core ?? []), ...(o.core ?? [])])],
      quirks: o.quirks ?? {}, positions: o.positions ?? null, userSet: Object.keys(o) };
  }
  decisions(limit = 4) {
    const p = join(this.dir, 'decisions.jsonl');
    return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-limit).map(l => JSON.parse(l)) : [];
  }
  logDecision(entry) { appendFileSync(this.path('decisions.jsonl'), JSON.stringify(entry) + '\n'); }

  // Agent edits go to meta.json. Anything the user has overridden is refused, not merged.
  patchHeroes(updates, knownNames) {
    const meta = this.meta, overrides = this.overrides;
    for (const u of updates) {
      if (!knownNames.includes(u.name)) throw Error(`Unknown hero: ${u.name}`);
      if (u.tier != null && !TIERS.includes(u.tier)) throw Error(`Tier must be one of ${TIERS.join('/')}`);
      for (const key of ['tier', 'notes']) if (u[key] != null && overrides[u.name]?.[key] != null && overrides[u.name][key] !== u[key])
        throw Error(`${u.name}.${key} is a user override (${overrides[u.name][key]}) and cannot be changed`);
    }
    for (const u of updates) {
      const h = meta[u.name] ??= {};
      if (u.tier != null) h.tier = u.tier;
      if (u.notes != null) h.notes = String(u.notes).slice(0, 300);
      if (u.core?.length) h.core = [...new Set([...(h.core ?? []), ...u.core.map(String)])];
    }
    this.write('meta.json', meta);
  }
  override(name, patch) {
    const all = this.overrides, h = all[name] ??= {};
    for (const [k, v] of Object.entries(patch)) h[k] = k === 'quirks' ? { ...h.quirks, ...v } : k === 'core' ? [...new Set([...(h.core ?? []), ...v])] : v;
    this.write('overrides.json', all);
  }
}
