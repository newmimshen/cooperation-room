(() => {
  const ACTIVE_TIMEOUT_MS = 60_000;
  const PRESENCE_POLL_MS = 30_000;
  const root = document.getElementById('root');
  let lastInteraction = Date.now();
  let presenceRequestPending = false;
  let renderedPresenceKey = '';
  let enhanceQueued = false;

  const updateActivity = () => { lastInteraction = Date.now(); };
  for (const eventName of ['pointerdown', 'keydown', 'touchstart', 'mousemove']) {
    document.addEventListener(eventName, updateActivity, { passive: true });
  }

  function renderPresence(users) {
    const panel = document.querySelector('.room-activity');
    if (!panel) return;
    const list = Array.isArray(users) ? [...users] : [];
    list.sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
    const key = JSON.stringify(list.map(user => [user.id, user.username, !!user.active]));
    if (key === renderedPresenceKey) return;
    renderedPresenceKey = key;

    const fragment = document.createDocumentFragment();
    const heading = document.createElement('h3');
    heading.textContent = 'Active users in this room';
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

  async function pollPresence() {
    if (document.hidden || presenceRequestPending || !document.querySelector('.room-activity')) return;
    presenceRequestPending = true;
    try {
      await fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: Date.now() - lastInteraction < ACTIVE_TIMEOUT_MS })
      });
      const response = await fetch('/api/presence', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      renderPresence(data.users);
    } catch {
      // Presence is supplementary; network errors must not affect the room UI.
    } finally {
      presenceRequestPending = false;
    }
  }

  function addClearChatButton() {
    const title = document.querySelector('.panel.chat .panel-title');
    if (!title || title.querySelector('.clear-chat-button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-delete clear-chat-button';
    button.textContent = '🗑';
    button.title = 'Delete all chat messages';
    button.setAttribute('aria-label', 'Delete all chat messages');
    button.addEventListener('click', async () => {
      if (!window.confirm('Delete all chat messages? Subjects and bullets will not be deleted. This cannot be undone.')) return;
      button.disabled = true;
      try {
        const response = await fetch('/api/messages', { method: 'DELETE', credentials: 'same-origin' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Could not clear chat (${response.status}).`);
        window.location.reload();
      } catch (error) {
        button.disabled = false;
        window.alert(error.message || 'Could not clear chat.');
      }
    });
    title.append(button);
  }

  function styleBoardDeleteButtons() {
    document.querySelectorAll('.subject-head .danger-text, .point .danger-text').forEach(button => {
      if (!button.classList.contains('icon-delete')) button.classList.add('icon-delete');
      const label = button.closest('.subject-head') ? 'Delete subject' : 'Delete bullet';
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      if (button.title !== label) button.title = label;
      // Assigning textContent on every observer callback creates another DOM
      // mutation. Only change it once, or the observer can spin indefinitely.
      if (button.textContent !== '🗑') button.textContent = '🗑';
    });
  }

  function enhance() {
    enhanceQueued = false;
    addClearChatButton();
    styleBoardDeleteButtons();
  }
  function queueEnhance() {
    if (enhanceQueued) return;
    enhanceQueued = true;
    requestAnimationFrame(enhance);
  }

  // Observer is deliberately idempotent and only handles DOM decoration.
  // Network polling happens on the fixed timer below, never in this callback.
  if (root) {
    const observer = new MutationObserver(queueEnhance);
    observer.observe(root, { childList: true, subtree: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      updateActivity();
      pollPresence();
    }
  });
  setInterval(pollPresence, PRESENCE_POLL_MS);
  enhance();
  pollPresence();
})();
