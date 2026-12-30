import { Client } from 'discord.js-selfbot-v13';
import { db, save, log, getAccount } from './store.js';

const clients = new Map();
const MAX = Number(process.env.MAX_ONLINE || 25);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const onlineIds = () => [...clients.keys()];
export const isOnline = id => clients.has(id);

export function codeFromInvite(input) {
  const m = String(input).trim().match(/(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)?([a-zA-Z0-9-]{2,32})/);
  return m ? m[1] : null;
}

export function linkFromMessage(url) {
  const m = String(url).match(/channels\/(\d+)\/(\d+)\/(\d+)/);
  return m ? { guildId: m[1], channelId: m[2], messageId: m[3] } : null;
}

async function onMessage(accountId, m) {
  if (!m.guildId) return;
  const me = clients.get(accountId)?.user?.id;
  for (const r of db.rules) {
    if (!r.enabled || r.channelId !== m.channelId) continue;
    if (r.accountIds?.length && !r.accountIds.includes(accountId)) continue;
    const targets = (r.targetUserIds || []).map(s => s.trim()).filter(Boolean);
    if (targets.length && !targets.includes(m.author.id)) continue;
    if (targets.length === 0 && me && m.author.id === me) continue;
    const delay = (r.delayMs || 0) + Math.floor(Math.random() * 1500);
    setTimeout(async () => {
      try {
        await m.react(r.emoji);
        log('ok', `reacted ${r.emoji} to ${m.author.username}`, accountId);
      } catch (e) {
        log('err', `react failed: ${e.message}`, accountId);
      }
    }, delay);
  }
}

export async function connect(id) {
  if (clients.has(id)) return { already: true };
  if (clients.size >= MAX) throw new Error(`online limit reached (${MAX}) — raise MAX_ONLINE or disconnect some`);
  const a = getAccount(id);
  if (!a) throw new Error('account not found');

  const c = new Client({ checkUpdate: false, readyStatus: false, patchVoice: true });
  c.on('messageCreate', m => onMessage(id, m).catch(() => {}));
  c.on('error', e => log('err', `${a.email || id} gateway: ${e.message}`, id));

  clients.set(id, c);
  try {
    await c.login(a.token);
  } catch (e) {
    clients.delete(id);
    throw new Error(`login failed: ${e.message}`);
  }
  a.online = true;
  a.liveTag = c.user?.tag || null;
  a.status = 'ok';
  save();
  log('ok', `${a.email || id} came online`, id);
  return { ok: true };
}

export async function disconnect(id) {
  const a = getAccount(id);
  if (a) { a.online = false; a.voice = null; save(); }
  const c = clients.get(id);
  if (!c) return { ok: true };
  try { c.voice?.leaveChannel?.(); } catch { /* not in voice */ }
  try { await c.destroy(); } catch { /* already gone */ }
  clients.delete(id);
  log('info', `${a?.email || id} went offline`, id);
  return { ok: true };
}

export async function joinInvite(id, invite) {
  const c = clients.get(id);
  if (!c) throw new Error('account is not online');
  const code = codeFromInvite(invite);
  if (!code) throw new Error('could not read that invite');
  const guild = await c.acceptInvite(code, { bypassOnboarding: true, bypassVerify: true });
  log('ok', `${getAccount(id)?.email || id} joined ${guild.name}`, id);
  return { guildId: guild.id, name: guild.name };
}

export async function joinVoice(id, guildId, channelId) {
  const c = clients.get(id);
  if (!c) throw new Error('account is not online');
  const guild = c.guilds.cache.get(guildId) || await c.guilds.fetch(guildId).catch(() => null);
  if (!guild) throw new Error('account is not in that guild');
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) throw new Error('voice channel not found');
  await c.voice.joinChannel(channel, { selfMute: true, selfDeaf: false, timeout: 30000 });
  const a = getAccount(id);
  if (a) { a.voice = { guildId, channelId, name: channel.name }; save(); }
  log('ok', `${a?.email || id} joined VC ${channel.name}`, id);
  return { ok: true, channel: channel.name };
}

export async function leaveVoice(id) {
  const c = clients.get(id);
  if (!c) throw new Error('account is not online');
  c.voice.leaveChannel();
  const a = getAccount(id);
  if (a) { a.voice = null; save(); }
  return { ok: true };
}

export async function reactTo(id, url, emoji) {
  const c = clients.get(id);
  if (!c) throw new Error('account is not online');
  const link = linkFromMessage(url);
  if (!link) throw new Error('paste a full message link');
  const ch = await c.channels.fetch(link.channelId).catch(() => null);
  if (!ch) throw new Error('channel not readable by that account');
  const msg = await ch.messages.fetch(link.messageId).catch(() => null);
  if (!msg) throw new Error('message not found');
  await msg.react(emoji);
  return { ok: true };
}

export async function shutdownAll() {
  for (const id of [...clients.keys()]) await disconnect(id);
}