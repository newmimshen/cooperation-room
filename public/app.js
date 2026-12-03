const root = document.getElementById('root');
const state = { user: null, subjects: [], messages: [], users: [], selected: new Set(), target: '', error: '', busy: false };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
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
  if (!response.ok) throw new Error(await response.text() || `Request failed (${response.status})`);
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
  const form = el('form', { className: 'login-form' });
  form.append(el('label', {}, 'Username', username), el('label', {}, 'Password', password), el('button', { disabled: state.busy }, 'Sign in'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const result = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: username.value, password: password.value }) });
      state.user = result.user;
      await refresh();
      await loadAdminUsers();
      render();
      connectLive();
    });
  });
  root.replaceChildren(el('main', { className: 'login' }, el('h1', {}, 'Cooperation Room'), el('p', {}, 'Sign in to enter the room.'), state.error && el('p', { className: 'error' }, state.error), form, el('small', {}, 'First-time setup: set ADMIN_PASSWORD in Cloudflare, then initialize the admin once using the documented /api/bootstrap endpoint.')));
}
function renderBoard() {
  const section = el('section', { className: 'panel board' });
  const heading = el('div', { className: 'panel-title' }, el('h2', {}, 'Subjects & points'));
  const csv = el('div', { className: 'csv' });
  csv.append(makeButton(`Download CSV${state.selected.size ? ` (${state.selected.size})` : ' (all)'}`, () => {
    location.href = `/api/subjects.csv${state.selected.size ? `?ids=${[...state.selected].join(',')}` : ''}`;
  }));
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
    const form = el('form', { className: 'inline' }, title, el('button', { disabled: state.busy }, 'Add'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(async () => { await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title: title.value }) }); await refresh(); });
    });
    section.append(form);
  }

  for (const subject of state.subjects) {
    const article = el('article', { className: 'subject' });
    const checkbox = makeInput({ type: 'checkbox', title: 'Select for CSV export' });
    checkbox.checked = state.selected.has(subject.id);
    checkbox.addEventListener('change', () => checkbox.checked ? state.selected.add(subject.id) : state.selected.delete(subject.id));
    const subjectHead = el('div', { className: 'subject-head' }, checkbox, el('h3', {}, subject.title));
    if (canDelete) subjectHead.append(makeButton('Delete', () => run(async () => { await api(`/api/subjects/${subject.id}`, { method: 'DELETE' }); state.selected.delete(subject.id); await refresh(); }), 'quiet danger-text'));
    article.append(subjectHead);
    for (const point of subject.points || []) {
      const pointRow = el('div', { className: 'point' }, el('span', {}, point.body));
      if (canDelete) pointRow.append(makeButton('×', () => run(async () => { await api(`/api/points/${point.id}`, { method: 'DELETE' }); await refresh(); }), 'quiet danger-text'));
      article.append(pointRow);
    }
    if (canCreate) {
      const pointInput = makeInput({ name: 'point', placeholder: 'Add a point…', required: true });
      const pointForm = el('form', { className: 'inline point-form' }, pointInput, el('button', { disabled: state.busy }, '+'));
      pointForm.addEventListener('submit', event => {
        event.preventDefault();
        run(async () => { await api(`/api/subjects/${subject.id}/points`, { method: 'POST', body: JSON.stringify({ body: pointInput.value }) }); await refresh(); });
      });
      article.append(pointForm);
    }
    section.append(article);
  }
  return section;
}
function renderChat() {
  const section = el('section', { className: 'panel chat' }, el('div', { className: 'panel-title' }, el('h2', {}, 'Room chat')));
  const messages = el('div', { className: 'messages' });
  for (const message of state.messages) {
    const article = el('article', { className: 'message' }, el('b', {}, message.username), el('p', {}, message.body));
    if (message.image_url) article.append(el('img', { src: message.image_url, alt: 'Chat upload' }));
    const actions = el('div', { className: 'message-actions' });
    const select = el('select', {});
    select.append(el('option', { value: '' }, 'Choose subject…'));
    for (const subject of state.subjects) {
      const option = el('option', { value: subject.id }, subject.title);
      option.selected = state.target === subject.id;
      select.append(option);
    }
    select.addEventListener('change', () => { state.target = select.value; });
    actions.append(select);
    actions.append(makeButton('Add as point', () => run(async () => {
      if (!state.target) throw new Error('Choose a subject first.');
      await api(`/api/messages/${message.id}/attach`, { method: 'POST', body: JSON.stringify({ subject_id: state.target }) });
      await refresh();
    })));
    actions.append(makeButton('New subject', () => run(async () => {
      const title = message.body.trim() || 'Image comment';
      await api('/api/subjects', { method: 'POST', body: JSON.stringify({ title }) });
      await refresh();
    })));
    article.append(actions);
    messages.append(article);
  }
  section.append(messages);
  if (state.user.is_admin || state.user.permissions?.chat_create !== false) {
    const comment = el('textarea', { name: 'body', placeholder: 'Write a comment…', rows: '3', required: true });
    const form = el('form', { className: 'chat-form' }, comment, el('button', { disabled: state.busy }, 'Send'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(async () => { await api('/api/messages', { method: 'POST', body: JSON.stringify({ body: comment.value }) }); await refresh(); });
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
  header.append(makeButton('Sign out', () => run(async () => { await api('/api/logout', { method: 'POST', body: '{}' }); state.user = null; state.subjects = []; state.messages = []; render(); }), 'quiet'));
  const content = [header];
  if (state.error) content.push(el('div', { className: 'notice' }, state.error));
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
  } catch {
    state.user = null;
    state.error = '';
    render();
  }
}
if (root) start().catch(error => { state.error = error.message; render(); });
