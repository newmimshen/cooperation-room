(() => {
  const ACTIVE_TIMEOUT_MS = 60_000;
  const HEARTBEAT_MS = 30_000;
  const root = document.getElementById('root');
  let lastInteraction = Date.now();
  let presenceRequestPending = false;
  let renderedPresenceKey = '';

  const updateActivity = () => { lastInteraction = Date.now(); };
  for (const eventName of ['pointerdown', 'keydown', 'touchstart', 'mousemove']) {
    document.addEventListener(eventName, updateActivity, { passive: true });
  }

  // Keep the Send button in sync with edits without forcing a full app render.
  document.addEventListener('input', event => {
    if (!(event.target instanceof HTMLTextAreaElement) || event.target.name !== 'body') return;
    const submit = event.target.form?.querySelector('button[type="submit"]');
    if (submit && !submit.disabled) submit.disabled = !event.target.value.trim();
    else if (submit && event.target.value.trim()) submit.disabled = false;
  });

  function renderPresence(users) {
    const panel = document.querySelector('.room-activity');
    if (!panel) return;
    const list = Array.isArray(users) ? [...users] : [];
    list.sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
    const key = JSON.stringify(list.map(user => [user.id, user.username, !!user.active]));
    if (key === renderedPresenceKey) return;
    renderedPresenceKey = key;

    const heading = document.createElement('h3');
    heading.textContent = 'Active users in this room';
    const fragment = document.createDocumentFragment();
    fragment.append(heading);
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No users found.';
      fragment.append(empty);
    } else {
      for (const user of list) {
        const row = document.createElement('div');
        row.className = 'presence-user';
        const name = document.createElement('span');
        name.textContent = user.username;
        const status = document.createElement('span');
        status.className = `presence-status ${user.active ? 'is-active' : 'is-inactive'}`;
        status.setAttribute('role', 'status');
        status.textContent = user.active ? 'Active' : 'Inactive';
        row.append(name, status);
        fragment.append(row);
      }
      const note = document.createElement('p');
      note.className = 'muted presence-note';
      note.textContent = 'Active while using this room; inactive after 1 minute without activity.';
      fragment.append(note);
    }
    panel.replaceChildren(fragment);
  }

  async function sendPresence() {
    if (document.hidden || !document.querySelector('.room-activity') || presenceRequestPending) return;
    presenceRequestPending = true;
    try {
      await fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: Date.now() - lastInteraction < ACTIVE_TIMEOUT_MS })
      });
    } catch {} finally {
      presenceRequestPending = false;
    }
  }

  async function loadPresence() {
    if (document.hidden || !document.querySelector('.room-activity') || presenceRequestPending) return;
    presenceRequestPending = true;
    try {
      const response = await fetch('/api/presence', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      renderPresence(data.users);
    } catch {} finally {
      presenceRequestPending = false;
    }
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
      if (!button.classList.contains('icon-delete')) button.classList.add('icon-delete');
      const label = button.closest('.subject-head') ? 'Delete subject' : 'Delete bullet';
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      if (button.title !== label) button.title = label;
      if (button.textContent !== '🗑') button.textContent = '🗑';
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

  // Observe app rerenders to attach the chat clear button, but never poll
  // presence from this callback. Presence rendering itself mutates this tree.
  if (root) {
    const observer = new MutationObserver(enhanceDeleteButtons);
    observer.observe(root, { childList: true, subtree: true });
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      updateActivity();
      sendPresence();
      loadPresence();
    }
  });
  setInterval(() => {
    sendPresence();
    loadPresence();
  }, HEARTBEAT_MS);
  enhanceDeleteButtons();
})();
