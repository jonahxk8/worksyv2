const $ = s => document.querySelector(s);
let KEY = sessionStorage.getItem('dashKey') || '';
let accounts = [];
let rules = [];
let editing = null;
let queue = [];
let picked = new Set();
let avatarData = null;

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-dash-key': KEY, ...(opts.headers || {}) }
  });
  if (res.status === 401) {
    const k = prompt('Dashboard password:');
    if (k === null) throw new Error('locked');
    KEY = k;
    sessionStorage.setItem('dashKey', KEY);
    return api(path, opts);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || res.statusText);
  return j;
}

const initials = s => (s || '?').slice(0, 2).toUpperCase();

function rowHTML(a) {
  const p = a.profile || {};
  const av = p.avatarUrl
    ? `<img class="av" src="${p.avatarUrl}" alt="">`
    : `<div class="av" style="display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;background:linear-gradient(135deg,#4d6bfe,#a855f7)">${initials(p.username || a.email)}</div>`;
  return `<tr data-id="${a.id}">
    <td class="cb"><input type="checkbox" class="pick" ${picked.has(a.id) ? 'checked' : ''}></td>
    <td class="cb">${av}</td>
    <td class="cb"><button class="livedot ${a.online ? 'on' : ''}" data-act="live" title="${a.online ? 'online' : 'offline'}"></button></td>
    <td>${p.username || '<span class="mono">—</span>'}</td>
    <td class="mono">${p.global_name || '—'}</td>
    <td class="mono">${a.email || '—'}</td>
    <td><span class="pill ${a.status}" title="${(a.error || '').replace(/"/g, '&quot;')}">${a.status}</span>${a.voice ? ' <span class="pill">vc</span>' : ''}</td>
    <td>
      <button class="btn tiny" data-act="edit">Edit</button>
      <button class="btn tiny ghost" data-act="refresh">↻</button>
      <button class="btn tiny ghost" data-act="del">✕</button>
    </td>
  </tr>`;
}

function render() {
  $('#rows').innerHTML = accounts.map(rowHTML).join('');
  $('#empty').classList.toggle('hidden', accounts.length > 0);
  const online = accounts.filter(a => a.online).length;
  $('#counter').textContent = accounts.length
    ? `${accounts.length} accounts · ${picked.size} selected · ${online} online`
    : '—';
  $('#liveStat').textContent = `${online} online`;
  $('#dot').classList.toggle('live', online > 0);
  if (editing) $('#togOnline').textContent = editing.online ? 'Go offline' : 'Go online';
}

async function load() {
  const j = await api('/accounts');
  accounts = j.accounts;
  render();
  renderLogs(j.logs);
  $('#liveStat').textContent = `${accounts.filter(a => a.online).length} online · cap ${j.maxOnline}`;
}

function renderLogs(logs) {
  $('#logs').innerHTML = (logs || [])
    .map(l => `<div class="${l.level}">${new Date(l.t).toLocaleTimeString()} ${l.msg}</div>`)
    .join('');
}

const patchRow = (acct) => {
  const i = accounts.findIndex(a => a.id === acct.id);
  if (i > -1) accounts[i] = acct;
  render();
};

/* ---------- import ---------- */
$('#importBtn').onclick = () => $('#importPanel').classList.remove('hidden');
$('#importClose').onclick = () => $('#importPanel').classList.add('hidden');
$('#importGo').onclick = async () => {
  try {
    const j = await api('/accounts/import', { method: 'POST', body: JSON.stringify({ text: $('#importText').value }) });
    $('#importMsg').textContent = `added ${j.added}, skipped ${j.skipped}`;
    $('#importText').value = '';
    await load();
  } catch (e) { $('#importMsg').textContent = e.message; }
};

/* ---------- rules ---------- */
$('#rulesBtn').onclick = async () => {
  $('#rulesPanel').classList.toggle('hidden');
  const j = await api('/rules');
  rules = j.rules;
  renderRules();
};

function renderRules() {
  $('#ruleList').innerHTML = rules.length
    ? rules.map(r => `<div class="rule" data-id="${r.id}">
        <span class="mono">${r.channelId}</span>
        <span>${r.emoji}</span>
        <span class="mono">${(r.targetUserIds || []).join(', ') || 'anyone'}</span>
        <span class="mono">${r.delayMs}ms</span>
        <button class="btn tiny ghost" data-ract="toggle">${r.enabled ? 'on' : 'off'}</button>
        <button class="btn tiny ghost" data-ract="del">✕</button>
      </div>`).join('')
    : '<p class="hint">No rules yet.</p>';
}

$('#ruleList').onclick = async ev => {
  const row = ev.target.closest('.rule');
  if (!row) return;
  const act = ev.target.dataset.ract;
  if (act === 'del') await api('/rules/' + row.dataset.id, { method: 'DELETE' });
  if (act === 'toggle') {
    const r = rules.find(x => x.id === row.dataset.id);
    await api('/rules/' + row.dataset.id, { method: 'PATCH', body: JSON.stringify({ enabled: !r.enabled }) });
  }
  rules = (await api('/rules')).rules;
  renderRules();
};

$('#rAdd').onclick = async () => {
  try {
    await api('/rules', {
      method: 'POST',
      body: JSON.stringify({
        channelId: $('#rChannel').value.trim(),
        targetUserIds: $('#rTargets').value.split(',').map(s => s.trim()).filter(Boolean),
        emoji: $('#rEmoji').value.trim() || '👍',
        delayMs: Number($('#rDelay').value || 0)
      })
    });
    $('#rChannel').value = $('#rTargets').value = $('#rEmoji').value = $('#rDelay').value = '';
    rules = (await api('/rules')).rules;
    renderRules();
  } catch (e) { alert(e.message); }
};

/* ---------- live bulk ---------- */
$('#goOnline').onclick = () => bulk('connect');
$('#goOffline').onclick = () => bulk('disconnect');

async function bulk(action) {
  const ids = picked.size ? [...picked] : accounts.map(a => a.id);
  if (!ids.length) return;
  $('#liveStat').textContent = `${action === 'connect' ? 'bringing' : 'sending'} ${ids.length} ${action === 'connect' ? 'online' : 'offline'}…`;
  const j = await api('/live/bulk', { method: 'POST', body: JSON.stringify({ ids, action }) });
  accounts = j.accounts;
  render();
  renderLogs((await api('/logs')).logs);
  const fails = j.results.filter(r => !r.ok).length;
  if (fails) $('#liveStat').textContent = `${fails} failed — see log`;
}

/* ---------- table actions ---------- */
$('#rows').onclick = async ev => {
  const tr = ev.target.closest('tr');
  if (!tr) return;
  const id = tr.dataset.id;
  if (ev.target.classList.contains('pick')) {
    ev.target.checked ? picked.add(id) : picked.delete(id);
    render();
    return;
  }
  const act = ev.target.dataset.act;
  if (act === 'edit') return openEditor(id);
  if (act === 'del') {
    if (!confirm('Remove this account from the dashboard?')) return;
    await api('/accounts/' + id, { method: 'DELETE' });
    picked.delete(id);
    return load();
  }
  if (act === 'refresh') {
    const j = await api('/accounts/' + id + '/refresh', { method: 'POST' });
    return patchRow(j.account);
  }
  if (act === 'live') {
    const acc = accounts.find(a => a.id === id);
    try {
      const j = acc.online
        ? await api('/live/' + id + '/disconnect', { method: 'POST' })
        : await api('/live/' + id + '/connect', { method: 'POST' });
      patchRow(j.account);
      $('#liveStat').textContent = `${j.online} online`;
    } catch (e) { alert(e.message); }
  }
};

$('#checkAll').onchange = e => {
  picked = e.target.checked ? new Set(accounts.map(a => a.id)) : new Set();
  render();
};

$('#refreshAll').onclick = async () => {
  const ids = picked.size ? [...picked] : null;
  const j = await api('/accounts/refresh-all', { method: 'POST', body: JSON.stringify({ ids }) });
  accounts = j.accounts;
  render();
  renderLogs((await api('/logs')).logs);
};

/* ---------- editor ---------- */
function openEditor(id) {
  editing = accounts.find(a => a.id === id);
  if (!editing) return;
  avatarData = null;
  $('#editor').classList.remove('hidden');
  $('#avatarImg').src = editing.profile?.avatarUrl || '';
  $('#fUsername').value = editing.profile?.username || '';
  $('#fDisplay').value = editing.profile?.global_name || '';
  $('#fPassword').value = '';
  $('#fToken').value = '';
  $('#liveMsg').textContent = editing.online ? (editing.voice ? 'in VC: ' + editing.voice.name : 'online') : '';
  $('#editMsg').textContent = editing.error ? '⚠ ' + editing.error : '';
  $('#pwHint').textContent = editing.hasPassword ? 'changes log the token out' : 'no stored password';
  render();
}

function closeEditor() {
  editing = null;
  avatarData = null;
  $('#editor').classList.add('hidden');
}

$('#closeEditor').onclick = closeEditor;
$('#avatarReset').onclick = () => { avatarData = null; $('#avatarImg').src = editing?.profile?.avatarUrl || ''; };

$('#avatarFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  avatarData = file.type === 'image/gif' && file.size < 900000
    ? await toDataURL(file)
    : await squareResize(file, 256);
  $('#avatarImg').src = avatarData;
  e.target.value = '';
};

const toDataURL = f => new Promise(r => {
  const fr = new FileReader();
  fr.onload = () => r(fr.result);
  fr.readAsDataURL(f);
});

const squareResize = (file, size) => new Promise(resolve => {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const side = Math.min(img.width, img.height);
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
    resolve(c.toDataURL('image/png'));
  };
  img.src = URL.createObjectURL(file);
});

/* ---------- live per-account ---------- */
$('#togOnline').onclick = async () => {
  if (!editing) return;
  try {
    const j = editing.online
      ? await api('/live/' + editing.id + '/disconnect', { method: 'POST' })
      : await api('/live/' + editing.id + '/connect', { method: 'POST' });
    patchRow(j.account);
    editing = accounts.find(a => a.id === editing.id);
    $('#liveMsg').textContent = editing.online ? 'online' : 'offline';
  } catch (e) { $('#liveMsg').textContent = e.message; }
};

$('#joinInvite').onclick = async () => {
  if (!editing) return;
  $('#liveMsg').textContent = 'joining…';
  try {
    const j = await api('/live/' + editing.id + '/join', { method: 'POST', body: JSON.stringify({ invite: $('#fInvite').value }) });
    $('#liveMsg').textContent = `joined ${j.name} (${j.guildId})`;
    $('#fGuild').value = j.guildId;
  } catch (e) { $('#liveMsg').textContent = e.message; }
};

$('#joinVoice').onclick = async () => {
  if (!editing) return;
  $('#liveMsg').textContent = 'connecting to VC…';
  try {
    const j = await api('/live/' + editing.id + '/voice', {
      method: 'POST',
      body: JSON.stringify({ guildId: $('#fGuild').value.trim(), channelId: $('#fChannel').value.trim() })
    });
    patchRow(j.account);
    editing = accounts.find(a => a.id === editing.id);
    $('#liveMsg').textContent = 'in VC: ' + j.channel;
  } catch (e) { $('#liveMsg').textContent = e.message; }
};

$('#leaveVoice').onclick = async () => {
  if (!editing) return;
  try {
    const j = await api('/live/' + editing.id + '/voice/leave', { method: 'POST' });
    patchRow(j.account);
    editing = accounts.find(a => a.id === editing.id);
    $('#liveMsg').textContent = 'left VC';
  } catch (e) { $('#liveMsg').textContent = e.message; }
};

$('#reactMsg').onclick = async () => {
  if (!editing) return;
  try {
    await api('/live/' + editing.id + '/react', {
      method: 'POST',
      body: JSON.stringify({ url: $('#fLink').value.trim(), emoji: $('#fEmoji').value.trim() || '👍' })
    });
    $('#liveMsg').textContent = 'reacted';
  } catch (e) { $('#liveMsg').textContent = e.message; }
};

$('#saveToken').onclick = async () => {
  if (!editing) return;
  try {
    const j = await api('/accounts/' + editing.id + '/token', { method: 'POST', body: JSON.stringify({ token: $('#fToken').value }) });
    patchRow(j.account);
    editing = j.account;
    $('#fToken').value = '';
    $('#editMsg').textContent = 'token saved — hit ↻ to verify';
  } catch (e) { $('#editMsg').textContent = e.message; }
};

async function apply() {
  if (!editing) return false;
  const body = { username: $('#fUsername').value, global_name: $('#fDisplay').value };
  if (avatarData) body.avatar = avatarData;
  if ($('#fPassword').value) body.newPassword = $('#fPassword').value;

  $('#editMsg').textContent = 'working…';
  try {
    const j = await api('/accounts/' + editing.id + '/apply', { method: 'POST', body: JSON.stringify(body) });
    patchRow(j.account);
    editing = accounts.find(a => a.id === editing.id);
    avatarData = null;
    $('#fPassword').value = '';
    $('#editMsg').textContent = j.changed?.length ? '✓ ' + j.changed.join(', ') : 'nothing changed';
    return true;
  } catch (e) {
    $('#editMsg').textContent = '✗ ' + e.message;
    return false;
  }
}

$('#applyOnly').onclick = apply;
$('#applyNext').onclick = async () => { await apply(); next(); };
$('#skip').onclick = next;

function next() {
  if (!queue.length) return closeEditor();
  const id = queue.shift();
  $('#counter').textContent = `queue ${queue.length} left`;
  openEditor(id);
}

$('#queueBtn').onclick = () => {
  const ids = picked.size ? [...picked] : accounts.map(a => a.id);
  if (!ids.length) return alert('No accounts selected.');
  queue = ids.slice(1);
  openEditor(ids[0]);
};

load().catch(e => { if (e.message !== 'locked') console.error(e); });