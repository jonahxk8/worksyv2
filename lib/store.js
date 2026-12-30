import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DATA_DIR, 'accounts.json');
const state = { accounts: [], logs: [], rules: [] };

export function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state.accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    state.logs = Array.isArray(parsed.logs) ? parsed.logs : [];
    state.rules = Array.isArray(parsed.rules) ? parsed.rules : [];
  } catch { /* fresh install */ }
  if (!state.accounts.length) loadSeed();
}

function loadSeed() {
  try {
    const seedPath = path.join(process.cwd(), 'seed', 'accounts.json');
    const rows = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    if (!Array.isArray(rows) || !rows.length) return;
    state.accounts = rows.map(r => ({
      profile: null, status: 'new', error: null, addedAt: Date.now(),
      online: false, voice: null,
      ...r,
      token: r.token || (r.tokenParts || []).join('.')
    }));
    save();
  } catch { /* no seed */ }
}

let timer = null;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(state, null, 2));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) {
      console.error('save failed:', e.message);
    }
  }, 150);
}

export const db = state;
export function getAccount(id) { return state.accounts.find(a => a.id === id); }

export function addAccounts(rows) {
  const seen = new Set(state.accounts.map(a => a.token));
  let added = 0;
  for (const r of rows) {
    if (!r.token || seen.has(r.token)) continue;
    seen.add(r.token);
    state.accounts.push({
      id: crypto.randomUUID(),
      email: r.email || '',
      password: r.password || '',
      token: r.token,
      profile: null,
      status: 'new',
      error: null,
      addedAt: Date.now(),
      online: false,
      voice: null
    });
    added++;
  }
  save();
  return added;
}

export function addRule(rule) {
  const r = {
    id: crypto.randomUUID(),
    channelId: rule.channelId,
    emoji: rule.emoji,
    targetUserIds: rule.targetUserIds || [],
    accountIds: rule.accountIds || [],
    delayMs: Number(rule.delayMs || 0),
    enabled: rule.enabled !== false,
    createdAt: Date.now()
  };
  state.rules.push(r);
  save();
  return r;
}

export function getRule(id) { return state.rules.find(r => r.id === id); }

export function log(level, msg, accountId = null) {
  state.logs.unshift({ t: Date.now(), level, msg, accountId });
  if (state.logs.length > 400) state.logs.length = 400;
  save();
}