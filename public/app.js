const root = document.getElementById('root');
const state = { user: null, subjects: [], messages: [], users: [], selected: new Set(), target: '', error: '', busy: false };
const h = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'className') node.className = value;
    else if (key === 'onClick') node.addEventListener('click', value);
    else if (key === 'onSubmit') node.addEventListener('submit', value);
    else if (key === 'onChange') node.addEventListener('change', value);
    else if (key === 'checked' || key === 'disabled' || key === 'required') node[key] = Boolean(value);
    else if (value !== undefined && value !== null) node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
};
async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `Request failed (${response.status})`);
  }
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  return type.includes('application/json') ? response.json() : response.text();
}
function showError(error) { state.error = error?.message || String(error); render(); }
async function run(action) {
  if (state.busy) return;
  state.busy = true; state.error = ''; render();
  try { await action(); } catch (error) { state.error = error.message || 'Something went wrong.'; }
  finally { state.busy = false; render(); }
}
async function refresh() {
  const data = await api('/api/room');
  state.subjects = data.subjects || [];
  state.messages = data.messages || [];
}
function input(attrs = {}) { return h('input', attrs); }
function button(label, fn, className = '') { return h('button', { type: 'button', className, disabled: state.busy, onClick: fn }, label); }
function renderLogin() {
  const username = input({ name: 'username', placeholder: 'Username', autocomplete: 'username', required: true });
  const password = input({ name: 'password', type: 'password', placeholder: 'Password', autocomplete: 'current-password', required: true });
  const form = h('form', { onSubmit: event => { event.preventDefault(); run(async () => { const result = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: username.value, password: password.value }) }); state.user = result.user; await refresh(); await loadAdminUsers(); render(); connectLive(); }); } },
    h('label', {}, 'Username', username), h('label', {}, 'Password', password), h('button', { disabled: state.busy }, 'Sign in'));
  root.replaceChildren(h('main', { className: 'login' }, h('h1', {}, 'Cooperation Room'), h('p', {}, 'Sign in to enter the room.'), state.error && h('p', { className: 'error' }, state.error), form,
    h('small', {}, 'First-time setup: set ADMIN_PASSWORD in Cloudflare, then initialize the admin once using the documented /api/bootstrap endpoint.')));
}
function render() {
  if (!root) return;
  if (!state.user) return renderLogin();
  const user = state.user;
  const boardCanCreate = user.is_admin || user.permissions?.board_create !== false;
  const boardCanDelete = user.is_admin || user.permissions?.board_delete !== false;
  const chatCanCreate = user.is_admin || user.permissions?.chat_create !== false;
  const board = h('section', { className: 'panel board' },
    h('div', { className: 'panel-title' }, h('h2', {}, 'Subjects & points'),
      h('div', { className: 'csv' },
        button(`Download CSV${state.selected.size ? ` (${state.selected.size})` : ' (all)'}`, () => { location.href = `/api/subjects.csv${state.selected.size ? `?ids=${[...state.selected].join(',')}` : ''}`; }),
        h('label', { className: 'button' }, 'Import CSV', input({ type: 'file', accept: '.csv,text/csv', onChange: event => { const file = event.target.files?.[0]; if (file) run(async () => { const csv = await file.text(); await api('/api/subjects/import', { method: 'POST', body: JSON.stringify({ csv }) }); await refresh(); }); event.target.value = ''; } })))),
    boardCanCreate && h('form', { className: 'inline', onSubmit: event => { event.preventDefault(); const title = event.currentTarget.elements.title.value; run(async () => { await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title }) }); await refresh(); }); } }, input({ name: 'title', placeholder: 'New subject', required: true }), h('button', { disabled: state.busy }, 'Add')),
    state.subjects.map(subject => h('article', { className: 'subject' },
      h('div', { className: 'subject-head' }, input({ type: 'checkbox', checked: state.selected.has(subject.id), title: 'Select for CSV export', onChange: event => { event.target.checked ? state.selected.add(subject.id) : state.selected.delete(subject.id); } }), h('h3', {}, subject.title), boardCanDelete && button('Delete', () => run(async () => { await api(`/api/subjects/${subject.id}`, { method: 'DELETE' }); state.selected.delete(subject.id); await refresh(); }), 'quiet danger-text')),
      (subject.points || []).map(point => h('div', { className: 'point' }, point.body, boardCanDelete && button('×', () => run(async () => { await api(`/api/points/${point.id}`, { method: 'DELETE' }); await refresh(); }), 'quiet danger-text'))),
      boardCanCreate && h('form', { className: 'inline point-form', onSubmit: event => { event.preventDefault(); const form = event.currentTarget; run(async () => { await api(`/api/subjects/${subject.id}/points`, { method: 'POST', body: JSON.stringify({ body: form.elements.point.value }) }); await refresh(); }); } }, input({ name: 'point', placeholder: 'Add a point…', required: true }), h('button', { disabled: state.busy }, '+')))));
  const chat = h('section', { className: 'panel chat' }, h('div', { className: 'panel-title' }, h('h2', {}, 'Room chat')),
    h('div', { className: 'messages' }, state.messages.map(message => h('article', { className: 'message' }, h('b', {}, message.username), h('p', {}, message.body), message.image_url && h('img', { src: message.image_url, alt: 'Chat upload' }),
      h('div', { className: 'message-actions' }, h('select', { value: state.target, onChange: event => { state.target = event.target.value; } }, h('option', { value: '' }, 'Choose subject…'), state.subjects.map(subject => h('option', { value: subject.id }, subject.title))),
        button('Add as point', () => run(async () => { if (!state.target) throw new Error('Choose a subject first.'); await api(`/api/messages/${message.id}/attach`, { method: 'POST', body: JSON.stringify({ subject_id: state.target }) }); await refresh(); })),
        button('New subject', () => run(async () => { const title = message.body.trim() || 'Image comment'; await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title }) }); await refresh(); }))))),
    chatCanCreate && h('form', { className: 'chat-form', onSubmit: event => { event.preventDefault(); const form = event.currentTarget; run(async () => { await api('/api/messages', { method: 'POST', body: JSON.stringify({ body: form.elements.body.value }) }); form.reset(); await refresh(); }); } }, h('textarea', { name: 'body', placeholder: 'Write a comment…', rows: 3, required: true }), h('button', { disabled: state.busy }, 'Send')),
    h('p', { className: 'muted' }, 'Image uploads are disabled until an R2 bucket is bound to this Worker.'));
  const parts = [h('header', {}, h('b', {}, 'Cooperation Room'), h('span', {}, `Signed in as ${user.username}${user.is_admin ? ' · Admin' : ''}`), button('Sign out', () => run(async () => { await api('/api/logout', { method: 'POST', body: '{}' }); state.user = null; state.subjects = []; state.messages = []; render(); }), 'quiet'))];
  if (state.error) parts.push(h('div', { className: 'notice' }, state.error));
  parts.push(h('main', { className: 'columns' }, board, chat));
  if (user.is_admin) parts.push(renderAdmin());
  root.replaceChildren(...parts);
}
function renderAdmin() {
  const username = input({ name: 'username', placeholder: 'New username', required: true });
  const password = input({ name: 'password', type: 'password', placeholder: 'Temporary password (12+ characters)', minlength: '12', required: true });
  return h('section', { className: 'panel admin' }, h('h2', {}, 'Account management'),
    h('form', { className: 'inline', onSubmit: event => { event.preventDefault(); run(async () => { await api('/api/users', { method: 'POST', body: JSON.stringify({ username: username.value, password: password.value }) }); event.currentTarget.reset(); state.users = await api('/api/users'); }); } }, username, password, h('button', { disabled: state.busy }, 'Create account')),
    state.users.map(account => h('div', { className: 'user-row' }, h('b', {}, account.username), h('label', {}, 'Board access ', input({ type: 'checkbox', checked: account.permissions?.board_create !== false, onChange: event => run(async () => { await api(`/api/users/${account.id}/permissions`, { method: 'PATCH', body: JSON.stringify({ board: event.target.checked }) }); state.users = await api('/api/users'); }) })), h('label', {}, 'Chat access ', input({ type: 'checkbox', checked: account.permissions?.chat_create !== false, onChange: event => run(async () => { await api(`/api/users/${account.id}/permissions`, { method: 'PATCH', body: JSON.stringify({ chat: event.target.checked }) }); state.users = await api('/api/users'); }) }))));
}
async function loadAdminUsers() { if (state.user?.is_admin) { try { state.users = await api('/api/users'); } catch { state.users = []; } } }
let socket;
function connectLive() {
  try {
    socket?.close();
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`);
    socket.onmessage = async () => { try { await refresh(); render(); } catch (error) { showError(error); } };
    socket.onclose = () => { if (state.user) setTimeout(connectLive, 4000); };
  } catch (error) { console.warn('Live updates could not connect:', error); }
}
async function start() {
  try { state.user = await api('/api/me'); await refresh(); await loadAdminUsers(); render(); connectLive(); }
  catch { state.user = null; state.error = ''; render(); }
}
if (root) start().catch(error => { state.error = error.message; render(); });
