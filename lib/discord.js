import { solveCaptcha } from './captcha.js';

const API = 'https://discord.com/api/v10';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class DiscordError extends Error {
  constructor(res) {
    const j = res.json || {};
    super(j.message || `HTTP ${res.status}`);
    this.status = res.status;
    this.code = j.code;
    this.captcha = !!j.captcha_key;
  }
}

async function raw(token, method, path, body, extra = {}) {
  const headers = {
    Authorization: token,
    'User-Agent': UA,
    Accept: '*/*',
    'X-Discord-Locale': 'en-US',
    'X-Discord-Timezone': 'America/New_York',
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me',
    ...extra
  };
  if (body) headers['Content-Type'] = 'application/json';

  const res = await fetch(API + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return { status: res.status, json, headers: res.headers };
}

async function call(token, method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await raw(token, method, path, body);

    if (r.status === 429) {
      const secs = r.json?.retry_after ?? Number(r.headers.get('retry-after') || 2);
      await sleep(Math.min(15000, Math.ceil(secs * 1000) + 300));
      continue;
    }

    if (r.status === 400 && r.json?.captcha_key) {
      const solved = await solveCaptcha(r.json);
      if (!solved) {
        const e = new DiscordError(r);
        e.message = 'captcha required (set TWOCAPTCHA_KEY to auto-solve)';
        throw e;
      }
      const retry = await raw(token, method, path, body, solved);
      if (retry.status === 429) {
        await sleep(5000);
        continue;
      }
      if (retry.status >= 400) throw new DiscordError(retry);
      return retry.json;
    }

    if (r.status >= 400) throw new DiscordError(r);
    return r.json;
  }
  throw new Error('rate limited — gave up after 4 attempts');
}

export function avatarUrl(profile) {
  if (!profile?.id || !profile?.avatar) {
    const idx = profile?.discriminator && profile.discriminator !== '0'
      ? Number(profile.discriminator) % 5
      : Number((BigInt(profile?.id || '0') >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  }
  const ext = profile.avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.${ext}?size=128`;
}

export const shape = u => ({
  id: u.id,
  username: u.username,
  global_name: u.global_name ?? null,
  avatar: u.avatar ?? null,
  avatarUrl: avatarUrl(u)
});

export const getMe = token => call(token, 'GET', '/users/@me');
export const patchMe = (token, body) => call(token, 'PATCH', '/users/@me', body);