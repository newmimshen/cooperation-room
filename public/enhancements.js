(() => {
  const ACTIVE_TIMEOUT_MS = 60_000;
  const HEARTBEAT_MS = 20_000;
  let lastInteraction = Date.now();
  let busy = false;

  const updateActivity = () => { lastInteraction = Date.now(); };
  for (const eventName of ['pointerdown', 'keydown', 'touchstart', 'mousemove']) {
    document.addEventListener(eventName, updateActivity, { passive: true });
  }

  // The app renders a disabled submit button when the draft is empty. Keep the
  // native button state in sync as the user types, without rebuilding the form.
  document.addEventListener('input', event => {
    if (!(event.target instanceof HTMLTextAreaElement) || event.target.name !== 'body') return;
    const submit = event.target.form?.querySelector('button[type="submit"]');
    if (submit && !busy) submit.disabled = !event.target.value.trim();
  });

  document.addEventListener('submit', event => {
    if (!(event.target instanceof HTMLFormElement) || !event.target.matches('.chat-form')) return;
    busy = true;
    const submit = event.target.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    // run() recreates the form after success or failure; reset on the next tick
    // so the delegated input handler can continue managing the new button.
    setTimeout(() => { busy = false; }, 0);
  }, true);

  function renderPresence(users) {
    const panel = document.querySelector('.room-activity');
    if (!panel) return;
    panel.replaceChildren();
    panel.append(document.createElement('h3'));
    panel.querySelector('h3').textContent = 'Active users in this room';
    if (!Array.isArray(users) || users.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No users found.';
      panel.append(empty);
      return;
    }
    users.sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
    for (const user of users) {
      const row = document.createElement('div');
      row.className = 'presence-user';
      const name = document.createElement('span');
      name.textContent = user.username;
      const status = document.createElement('span');
      status.className = `presence-status ${user.active ? 'is-active' : 'is-inactive'}`;
      status.setAttribute('role', 'status');
      status.textContent = user.active ? 'Active' : 'Inactive';
      row.append(name, status);
      panel.append(row);
    }
    const note = document.createElement('p');
    note.className = 'muted presence-note';
    note.textContent = 'Active while using this room; inactive after 1 minute without activity.';
    panel.append(note);
  }

  async function sendPresence() {
    const active = !document.hidden && Date.now() - lastInteraction < ACTIVE_TIMEOUT_MS;
    try {
      await fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active })
      });
    } catch {}
  }

  async function loadPresence() {
    try {
      const response = await fetch('/api/presence', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      renderPresence(data.users);
    } catch {}
  }

  function iconButton(label, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `icon-delete ${className}`;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = '🗑';
    return button;
  }

  function enhanceDeleteButtons() {
    document.querySelectorAll('.subject-head .danger-text, .point .danger-text').forEach(button => {
      button.classList.add('icon-delete');
      button.setAttribute('aria-label', button.closest('.subject-head') ? 'Delete subject' : 'Delete bullet');
      button.title = button.getAttribute('aria-label');
      button.textContent = '🗑';
    });

    const title = document.querySelector('.panel.chat .panel-title');
    if (!title || title.querySelector('.clear-chat-button')) return;
    const clear = iconButton('Delete all chat messages', 'clear-chat-button');
    clear.addEventListener('click', async () => {
      if (!window.confirm('Delete all chat messages? Subjects and bullets will not be deleted. This cannot be undone.')) return;
      clear.disabled = true;
      try {
        const response = await fetch('/api/messages', { method: 'DELETE', credentials: 'same-origin' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Could not clear chat (${response.status}).`);
        window.location.reload();
      } catch (error) {
        clear.disabled = false;
        window.alert(error.message || 'Could not clear chat.');
      }
    });
    title.append(clear);
  }

  const observer = new MutationObserver(() => {
    enhanceDeleteButtons();
    if (document.querySelector('.room-activity')) loadPresence();
  });
  observer.observe(document.getElementById('root') || document.body, { childList: true, subtree: true });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) updateActivity(); });
  setInterval(() => { sendPresence(); loadPresence(); }, HEARTBEAT_MS);
  sendPresence();
  loadPresence();
  enhanceDeleteButtons();
})();
