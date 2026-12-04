const root = document.getElementById('root');
const state = { user: null, subjects: [], messages: [], users: [], selected: new Set(), error: '', busy: false, chatDraft: '' };
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'className') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['checked', 'disabled', 'required'].includes(key)) node[key] = Boolean(value);
    else if (value !== undefined && value !== null) node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
function makeInput(attrs = {}) { return el('input', attrs); }
function makeButton(label, action, className = '') {
  const button = el('button', { type: 'button', className, disabled: state.busy }, label);
  button.addEventListener('click', action);
  return button;
}
async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
  if (!response.ok) {
    const message = await response.text();
    let detail = message;
    try { detail = JSON.parse(message).error || message; } catch {}
    throw new Error(detail || `Request failed (${response.status})`);
  }
  if (response.status === 204) return null;
  return (response.headers.get('content-type') || '').includes('application/json') ? response.json() : response.text();
}
async function refresh() {
  const data = await api('/api/room');
  state.subjects = data.subjects || [];
  state.messages = data.messages || [];
}
async function run(action) {
  if (state.busy) return;
  state.busy = true;
  state.error = '';
  render();
  try { await action(); }
  catch (error) { state.error = error.message || 'Something went wrong.'; }
  finally { state.busy = false; render(); }
}
function renderLogin() {
  const username = makeInput({ name: 'username', placeholder: 'Username', autocomplete: 'username', required: true });
  const password = makeInput({ name: 'password', type: 'password', placeholder: 'Password', autocomplete: 'current-password', required: true });
  const form = el('form', { className: 'login-form' }, el('label', {}, 'Username', username), el('label', {}, 'Password', password), el('button', { disabled: state.busy }, 'Sign in'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const result = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: username.value, password: password.value }) });
      state.user = result.user;
      state.chatDraft = '';
      await refresh();
      await loadAdminUsers();
      render();
      connectLive();
    });
  });
  root.replaceChildren(el('main', { className: 'login' }, el('h1', {}, 'Cooperation Room'), el('p', {}, 'Sign in to enter the room.'), state.error && el('p', { className: 'error', role: 'alert' }, state.error), form, el('small', {}, 'First-time setup: set ADMIN_PASSWORD in Cloudflare, then initialize the admin once using the documented /api/bootstrap endpoint.')));
}
async function downloadCsv() {
  const ids = [...state.selected];
  const url = `/api/subjects.csv${ids.length ? `?ids=${encodeURIComponent(ids.join(','))}` : ''}`;
  const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/csv' } });
  if (!response.ok) {
    const message = await response.text();
    let detail = message;
    try { detail = JSON.parse(message).error || message; } catch {}
    throw new Error(detail || `CSV export failed (${response.status})`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = el('a', { href: objectUrl, download: 'cooperation-room.csv' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
function renderRoomActivity() {
  const panel = el('section', { className: 'room-activity', 'aria-label': 'Room user activity' }, el('h3', {}, 'Room activity'));
  const recentByUser = new Map();
  for (const message of state.messages) {
    const username = String(message.username || '').trim();
    const time = Date.parse(message.created_at || '');
    if (!username || !Number.isFinite(time)) continue;
    const previous = recentByUser.get(username);
    if (!previous || time > previous.time) recentByUser.set(username, { time });
  }
  if (!recentByUser.size) {
    panel.append(el('p', { className: 'muted' }, 'No chat activity yet.'));
    return panel;
  }
  const users = [...recentByUser.entries()].sort((a, b) => b[1].time - a[1].time || a[0].localeCompare(b[0]));
  for (const [username, activity] of users) {
    const active = Date.now() - activity.time <= ACTIVE_WINDOW_MS;
    const status = el('span', { className: `presence-status ${active ? 'is-active' : 'is-inactive'}`, role: 'status' }, active ? 'Active' : 'Inactive');
    panel.append(el('div', { className: 'presence-user' }, el('span', {}, username), status));
  }
  panel.append(el('p', { className: 'muted presence-note' }, 'Status is based on each person’s most recent chat message (active within 5 minutes).'));
  return panel;
}
function renderBoard() {
  const section = el('section', { className: 'panel board' });
  const heading = el('div', { className: 'panel-title' }, el('h2', {}, 'Subjects & bullets'));
  const csv = el('div', { className: 'csv' });
  csv.append(makeButton(`Download CSV${state.selected.size ? ` (${state.selected.size})` : ' (all)'}`, () => run(downloadCsv)));
  const file = makeInput({ type: 'file', accept: '.csv,text/csv' });
  file.hidden = true;
  file.addEventListener('change', () => {
    const selectedFile = file.files && file.files[0];
    if (selectedFile) run(async () => { await api('/api/subjects/import', { method: 'POST', body: JSON.stringify({ csv: await selectedFile.text() }) }); await refresh(); });
    file.value = '';
  });
  csv.append(el('label', { className: 'button' }, 'Import CSV', file));
  heading.append(csv);
  section.append(heading);

  const canCreate = state.user.is_admin || state.user.permissions?.board_create !== false;
  const canDelete = state.user.is_admin || state.user.permissions?.board_delete !== false;
  if (canCreate) {
    const title = makeInput({ name: 'title', placeholder: 'New subject', required: true });
    const form = el('form', { className: 'inline' }, title, el('button', { disabled: state.busy }, 'Add subject'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const subjectTitle = title.value.trim();
      if (!subjectTitle) return;
      run(async () => { await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title: subjectTitle }) }); await refresh(); });
    });
    section.append(form);
  }

  for (const subject of state.subjects) {
    const article = el('article', { className: 'subject' });
    const checkbox = makeInput({ type: 'checkbox', title: 'Select for CSV export', 'aria-label': `Select ${subject.title} for CSV export` });
    checkbox.checked = state.selected.has(subject.id);
    checkbox.addEventListener('change', () => checkbox.checked ? state.selected.add(subject.id) : state.selected.delete(subject.id));
    const subjectHead = el('div', { className: 'subject-head' }, checkbox, el('h3', {}, subject.title));
    if (canDelete) subjectHead.append(makeButton('Delete', () => run(async () => { await api(`/api/subjects/${subject.id}`, { method: 'DELETE' }); state.selected.delete(subject.id); await refresh(); }), 'quiet danger-text'));
    article.append(subjectHead);
    for (const bullet of subject.points || []) {
      const bulletRow = el('div', { className: 'point' }, el('span', {}, bullet.body));
      if (canDelete) bulletRow.append(makeButton('×', () => run(async () => { await api(`/api/points/${bullet.id}`, { method: 'DELETE' }); await refresh(); }), 'quiet danger-text'));
      article.append(bulletRow);
    }
    if (canCreate) {
      const bulletInput = makeInput({ name: 'bullet', placeholder: 'Add a bullet…', required: true });
      const bulletForm = el('form', { className: 'inline point-form' }, bulletInput, el('button', { disabled: state.busy }, 'Add bullet'));
      bulletForm.addEventListener('submit', event => {
        event.preventDefault();
        const body = bulletInput.value.trim();
        if (!body) return;
        run(async () => { await api(`/api/subjects/${subject.id}/points`, { method: 'POST', body: JSON.stringify({ body }) }); await refresh(); });
      });
      article.append(bulletForm);
    }
    section.append(article);
  }
  section.append(renderRoomActivity());
  return section;
}
function openMessageMenu(message, x, y) {
  document.querySelector('.message-menu-backdrop')?.remove();
  const backdrop = el('div', { className: 'message-menu-backdrop', role: 'presentation' });
  const menu = el('section', { className: 'message-menu', role: 'dialog', 'aria-label': 'Use chat message' });
  const close = () => backdrop.remove();
  const title = message.body.trim().slice(0, 72) || 'Image comment';
  menu.append(el('h3', {}, 'Use this chat message'));
  const createSubject = makeButton('Create a subject from this chat', () => {
    close();
    run(async () => { await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title }) }); await refresh(); });
  });
  menu.append(createSubject);
  const subjectSelect = el('select', { 'aria-label': 'Subject to add this chat to' });
  subjectSelect.append(el('option', { value: '' }, 'Choose a subject…'));
  for (const subject of state.subjects) subjectSelect.append(el('option', { value: subject.id }, subject.title));
  const addBullet = makeButton('Add chat as a bullet', () => {
    if (!subjectSelect.value) {
      subjectSelect.focus();
      subjectSelect.classList.add('invalid');
      return;
    }
    const subjectId = subjectSelect.value;
    close();
    run(async () => { await api(`/api/messages/${message.id}/attach`, { method: 'POST', body: JSON.stringify({ subject_id: subjectId }) }); await refresh(); });
  });
  menu.append(subjectSelect, addBullet, makeButton('Cancel', close, 'quiet'));
  backdrop.append(menu);
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  document.addEventListener('keydown', function onEscape(event) {
    if (event.key === 'Escape') { close(); document.removeEventListener('keydown', onEscape); }
  }, { once: true });
  root.append(backdrop);
  const left = Math.max(12, Math.min(x, innerWidth - 340));
  const top = Math.max(12, Math.min(y, innerHeight - 300));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  subjectSelect.focus();
}
function renderChat() {
  const section = el('section', { className: 'panel chat' }, el('div', { className: 'panel-title' }, el('h2', {}, 'Room chat')));
  const messages = el('div', { className: 'messages' });
  for (const message of state.messages) {
    const content = el('div', { className: 'message-content' }, el('b', {}, message.username), el('p', {}, message.body));
    if (message.image_url) content.append(el('img', { src: message.image_url, alt: 'Chat upload' }));
    const article = el('article', { className: 'message', tabindex: '0' }, content);
    const open = event => openMessageMenu(message, event.clientX || Math.round(innerWidth / 2), event.clientY || Math.round(innerHeight / 2));
    article.addEventListener('contextmenu', event => { event.preventDefault(); open(event); });
    article.addEventListener('keydown', event => { if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); open(event); } });
    article.append(makeButton('Actions', event => open(event), 'message-actions-trigger'));
    messages.append(article);
  }
  section.append(messages);
  if (state.user.is_admin || state.user.permissions?.chat_create !== false) {
    const comment = el('textarea', { name: 'body', placeholder: 'Write a comment…', rows: '3', required: true, 'aria-label': 'Write a chat comment' });
    comment.value = state.chatDraft;
    comment.addEventListener('input', () => { state.chatDraft = comment.value; });
    const send = el('button', { type: 'submit', disabled: state.busy || !state.chatDraft.trim() }, state.busy ? 'Sending…' : 'Send');
    const form = el('form', { className: 'chat-form' }, comment, send);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const body = comment.value.trim();
      if (!body || state.busy) return;
      run(async () => {
        await api('/api/messages', { method: 'POST', body: JSON.stringify({ body }) });
        state.chatDraft = '';
        await refresh();
      });
    });
    section.append(form, el('p', { className: 'muted' }, 'Image uploads are disabled until an R2 bucket is bound to this Worker.'));
  }
  return section;
}
function renderAdmin() {
  const panel = el('section', { className: 'panel admin' }, el('h2', {}, 'Account management'));
  const username = makeInput({ name: 'username', placeholder: 'New username', required: true });
  const password = makeInput({ name: 'password', type: 'password', placeholder: 'Temporary password (12+ characters)', minlength: '12', required: true });
  const form = el('form', { className: 'inline' }, username, password, el('button', { disabled: state.busy }, 'Create account'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => { await api('/api/users', { method: 'POST', body: JSON.stringify({ username: username.value, password: password.value }) }); form.reset(); state.users = await api('/api/users'); });
  });
  panel.append(form);
  for (const account of state.users) {
    const row = el('div', { className: 'user-row' }, el('b', {}, account.username));
    const board = makeInput({ type: 'checkbox' });
    board.checked = account.permissions?.board_create !== false;
    board.addEventListener('change', () => run(async () => { await api(`/api/users/${account.id}/permissions`, { method: 'PATCH', body: JSON.stringify({ board: board.checked }) }); state.users = await api('/api/users'); }));
    const chat = makeInput({ type: 'checkbox' });
    chat.checked = account.permissions?.chat_create !== false;
    chat.addEventListener('change', () => run(async () => { await api(`/api/users/${account.id}/permissions`, { method: 'PATCH', body: JSON.stringify({ chat: chat.checked }) }); state.users = await api('/api/users'); }));
    row.append(el('label', {}, 'Board access ', board), el('label', {}, 'Chat access ', chat));
    panel.append(row);
  }
  return panel;
}
async function loadAdminUsers() {
  if (state.user?.is_admin) {
    try { state.users = await api('/api/users'); }
    catch { state.users = []; }
  }
}
function render() {
  if (!root) return;
  if (!state.user) return renderLogin();
  const header = el('header', {}, el('b', {}, 'Cooperation Room'), el('span', {}, `Signed in as ${state.user.username}${state.user.is_admin ? ' · Admin' : ''}`));
  header.append(makeButton('Sign out', () => run(async () => {
    await api('/api/logout', { method: 'POST', body: '{}' });
    if (socket) socket.close();
    state.user = null;
    state.subjects = [];
    state.messages = [];
    state.chatDraft = '';
    render();
  }), 'quiet'));
  const content = [header];
  if (state.error) content.push(el('div', { className: 'notice', role: 'alert' }, state.error));
  content.push(el('main', { className: 'columns' }, renderBoard(), renderChat()));
  if (state.user.is_admin) content.push(renderAdmin());
  root.replaceChildren(...content);
}
let socket;
function connectLive() {
  try {
    if (socket) socket.close();
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`);
    socket.onmessage = async () => { try { await refresh(); render(); } catch (error) { state.error = error.message; render(); } };
    socket.onclose = () => { if (state.user) setTimeout(connectLive, 4000); };
  } catch (error) { console.warn('Live updates could not connect:', error); }
}
async function start() {
  try {
    state.user = await api('/api/me');
    await refresh();
    await loadAdminUsers();
    render();
    connectLive();
  } catch (error) {
    state.user = null;
    state.error = error?.message && !/sign in required/i.test(error.message) ? `Unable to load the room: ${error.message}` : '';
    render();
  }
}
if (root) {
  root.replaceChildren(el('main', { className: 'login loading' }, el('h1', {}, 'Cooperation Room'), el('p', {}, 'Loading your room…')));
  start().catch(error => { state.user = null; state.error = `Unable to load the room: ${error.message || 'Please try again.'}`; render(); });
}
