import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { init, db, save, log, getAccount, addAccounts, addRule, getRule } from './lib/store.js';
import { getMe, patchMe, shape } from './lib/discord.js';
import * as live from './lib/live.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
init();

const app = express();
app.use(express.json({ limit: '12mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const KEY = process.env.DASHBOARD_PASSWORD || '';
const MAX_ONLINE = Number(process.env.MAX_ONLINE || 25);

app.get('/api/health', (_req, res) => res.json({ ok: true, uptime: process.uptime() }));

app.post('/api/auth', (req, res) => {
  if (!KEY) return res.json({ ok: true, open: true });
  res.json({ ok: req.body?.key === KEY, open: false });
});

app.use('/api', (req, res, next) => {
  if (!KEY) return next();
  if (req.get('x-dash-key') === KEY) return next();
  res.status(401).json({ error: 'unauthorized' });
});

let nextSlot = 0;
const MIN_GAP = Number(process.env.MIN_GAP_MS || 1200);
async function spaced(fn) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP;
  if (at > now) await new Promise(r => setTimeout(r, at - now));
  return fn();
}

const pub = a => ({
  id: a.id,
  email: a.email,
  tokenMask: a.token.slice(0, 10) + '…' + a.token.slice(-6),
  hasPassword: !!a.password,
  profile: a.profile,
  status: a.status,
  error: a.error,
  stale: !!a.stale,
  online: !!a.online,
  voice: a.voice || null,
  liveTag: a.liveTag || null,
  updatedAt: a.updatedAt || null
});

function parseBlock(text) {
  const rows = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(':').map(p => p.trim()).filter(Boolean);
    if (!parts.length) continue;
    if (parts.length === 1) rows.push({ token: parts[0] });
    else if (parts.length === 2) rows.push({ email: parts[0], token: parts[1] });
    else rows.push({ email: parts[0], password: parts[1], token: parts.slice(2).join(':') });
  }
  return rows.filter(r => r.token && r.token.length > 20);
}

async function refreshOne(a) {
  a.status = 'working';
  save();
  try {
    const me = await spaced(() => getMe(a.token));
    a.profile = shape(me);
    a.status = 'ok';
    a.error = null;
    a.updatedAt = Date.now();
  } catch (e) {
    a.status = e.status === 401 ? 'dead' : 'error';
    a.error = e.message;
    log('err', `${a.email || a.id}: ${e.message}`, a.id);
  }
  save();
  return a;
}

/* ---------- accounts ---------- */
app.get('/api/accounts', (_req, res) => {
  res.json({
    accounts: db.accounts.map(pub),
    logs: db.logs.slice(0, 100),
    online: live.onlineIds().length,
    maxOnline: MAX_ONLINE
  });
});

app.post('/api/accounts/import', (req, res) => {
  const rows = parseBlock(req.body?.text || '');
  if (!rows.length) return res.status(400).json({ error: 'no parsable lines' });
  const added = addAccounts(rows);
  log('info', `imported ${added} account(s)`);
  res.json({ ok: true, added, skipped: rows.length - added });
});

app.post('/api/accounts/:id/refresh', async (req, res) => {
  const a = getAccount(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  await refreshOne(a);
  res.json({ ok: a.status === 'ok', account: pub(a), error: a.error });
});

app.post('/api/accounts/refresh-all', async (req, res) => {
  const targets = (req.body?.ids?.length ? db.accounts.filter(a => req.body.ids.includes(a.id)) : db.accounts);
  for (const a of targets) await refreshOne(a);
  res.json({ ok: true, accounts: db.accounts.map(pub) });
});

app.post('/api/accounts/:id/apply', async (req, res) => {
  const a = getAccount(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });

  const { username, global_name, avatar, newPassword } = req.body || {};
  const body = {};
  const changed = [];

  if (username !== undefined && String(username).trim() !== '') {
    const u = String(username).trim().toLowerCase();
    if (!/^[a-z0-9._]{2,32}$/.test(u)) return res.status(400).json({ error: 'username must be 2–32 chars, a-z 0-9 . _' });
    if (u !== a.profile?.username) { body.username = u; changed.push('username'); }
  }

  if (global_name !== undefined && String(global_name ?? '') !== (a.profile?.global_name ?? '')) {
    const g = String(global_name).slice(0, 32).trim();
    body.global_name = g || null;
    changed.push('display name');
  }

  if (avatar) {
    if (!/^data:image\/(png|jpe?g|gif|webp);base64,/.test(avatar)) {
      return res.status(400).json({ error: 'avatar must be a base64 image data URI' });
    }
    body.avatar = avatar;
    changed.push('avatar');
  }

  if (newPassword) {
    if (!a.password) return res.status(400).json({ error: 'no stored password for this account' });
    if (String(newPassword).length < 8) return res.status(400).json({ error: 'new password too short' });
    body.password = a.password;
    body.new_password = String(newPassword);
    changed.push('password');
  }

  if (!changed.length) return res.json({ ok: true, account: pub(a), changed, note: 'nothing changed' });

  try {
    await spaced(() => patchMe(a.token, body));
    if (newPassword) { a.password = String(newPassword); a.stale = true; }
    a.updatedAt = Date.now();

    let me = null;
    try { me = await spaced(() => getMe(a.token)); } catch { /* token may be dead after pw change */ }

    if (me) {
      a.profile = shape(me);
      a.status = 'ok';
      a.error = null;
    } else if (newPassword) {
      a.status = 're-login';
      a.error = 'password changed — token invalidated, paste a fresh token';
      if (a.online) await live.disconnect(a.id);
    }

    save();
    log('ok', `${a.email || a.id}: updated ${changed.join(', ')}`, a.id);
    res.json({ ok: true, account: pub(a), changed });
  } catch (e) {
    a.status = 'error';
    a.error = e.message;
    save();
    log('err', `${a.email || a.id}: ${e.message}`, a.id);
    res.status(400).json({ error: e.message, account: pub(a) });
  }
});

app.post('/api/accounts/:id/token', (req, res) => {
  const a = getAccount(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  const t = String(req.body?.token || '').trim();
  if (t.length < 20) return res.status(400).json({ error: 'token too short' });
  a.token = t;
  a.stale = false;
  a.status = 'new';
  a.error = null;
  save();
  res.json({ ok: true, account: pub(a) });
});

app.delete('/api/accounts/:id', async (req, res) => {
  const i = db.accounts.findIndex(a => a.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  if (live.isOnline(req.params.id)) await live.disconnect(req.params.id);
  db.accounts.splice(i, 1);
  save();
  res.json({ ok: true });
});

/* ---------- live gateway ---------- */
app.post('/api/live/bulk', async (req, res) => {
  const ids = req.body?.ids?.length ? req.body.ids : db.accounts.map(a => a.id);
  const action = req.body?.action === 'disconnect' ? 'disconnect' : 'connect';
  const results = [];
  for (const id of ids) {
    try {
      if (action === 'connect') await live.connect(id);
      else await live.disconnect(id);
      results.push({ id, ok: true });
    } catch (e) {
      results.push({ id, ok: false, error: e.message });
      log('err', `live ${action} ${getAccount(id)?.email || id}: ${e.message}`, id);
    }
    if (action === 'connect') await new Promise(r => setTimeout(r, 2500));
  }
  res.json({ ok: true, results, accounts: db.accounts.map(pub), online: live.onlineIds().length });
});

app.post('/api/live/:id/connect', async (req, res) => {
  try {
    await live.connect(req.params.id);
    res.json({ ok: true, account: pub(getAccount(req.params.id)), online: live.onlineIds().length });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/live/:id/disconnect', async (req, res) => {
  await live.disconnect(req.params.id);
  res.json({ ok: true, account: pub(getAccount(req.params.id)), online: live.onlineIds().length });
});

app.post('/api/live/:id/join', async (req, res) => {
  try {
    const out = await live.joinInvite(req.params.id, req.body?.invite);
    res.json({ ok: true, ...out });
  } catch (e) {
    log('err', `join ${getAccount(req.params.id)?.email || req.params.id}: ${e.message}`, req.params.id);
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/live/:id/voice', async (req, res) => {
  try {
    const out = await live.joinVoice(req.params.id, String(req.body?.guildId || ''), String(req.body?.channelId || ''));
    res.json({ ok: true, ...out, account: pub(getAccount(req.params.id)) });
  } catch (e) {
    log('err', `voice ${getAccount(req.params.id)?.email || req.params.id}: ${e.message}`, req.params.id);
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/live/:id/voice/leave', async (req, res) => {
  try {
    await live.leaveVoice(req.params.id);
    res.json({ ok: true, account: pub(getAccount(req.params.id)) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/live/:id/react', async (req, res) => {
  try {
    await live.reactTo(req.params.id, req.body?.url, req.body?.emoji || '👍');
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* ---------- reaction rules ---------- */
app.get('/api/rules', (_req, res) => res.json({ rules: db.rules }));

app.post('/api/rules', (req, res) => {
  const { channelId, emoji } = req.body || {};
  if (!channelId || !emoji) return res.status(400).json({ error: 'channelId and emoji required' });
  const r = addRule(req.body);
  log('info', `rule added on ${channelId}`);
  res.json({ ok: true, rule: r });
});

app.patch('/api/rules/:id', (req, res) => {
  const r = getRule(req.params.id);
  if (!r) return res.status(404).json({ error: 'not found' });
  for (const k of ['channelId', 'emoji', 'enabled', 'delayMs']) {
    if (req.body[k] !== undefined) r[k] = k === 'delayMs' ? Number(req.body[k]) : req.body[k];
  }
  if (req.body.targetUserIds) r.targetUserIds = req.body.targetUserIds;
  if (req.body.accountIds) r.accountIds = req.body.accountIds;
  save();
  res.json({ ok: true, rule: r });
});

app.delete('/api/rules/:id', (req, res) => {
  const i = db.rules.findIndex(r => r.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  db.rules.splice(i, 1);
  save();
  res.json({ ok: true });
});

app.get('/api/logs', (_req, res) => res.json({ logs: db.logs.slice(0, 200) }));

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`listening on ${PORT}`));

/* ---------- resume previously online accounts ---------- */
const RESUME = process.env.RESUME_ON_BOOT !== 'false';
(async () => {
  if (!RESUME) {
    for (const a of db.accounts) a.online = false;
    save();
    return;
  }
  for (const a of db.accounts.filter(x => x.online)) {
    try { await live.connect(a.id); } catch (e) { log('err', `resume ${a.email}: ${e.message}`, a.id); }
    await new Promise(r => setTimeout(r, 2500));
  }
})();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await live.shutdownAll();
    server.close(() => process.exit(0));
  });
}