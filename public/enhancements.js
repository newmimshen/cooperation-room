(() => {
  const PRESENCE_POLL_MS = 30_000;
  const root = document.getElementById('root');
  let presencePending = false;
  let observedActivityPanel = null;

  // Keep the Send button enabled as soon as the draft has non-whitespace text.
  // The main app keeps its draft in memory but does not rerender on each keystroke.
  document.addEventListener('input', event => {
    const field = event.target;
    if (!(field instanceof HTMLTextAreaElement) || field.name !== 'body') return;
    const button = field.form?.querySelector('button[type="submit"]');
    if (button) button.disabled = !field.value.trim();
  });

  function renderPresence(users) {
    const panel = document.querySelector('.room-activity');
    if (!panel) return;
    const sorted = Array.isArray(users) ? [...users] : [];
    sorted.sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
    const fragment = document.createDocumentFragment();
    const heading = document.createElement('h3');
    heading.textContent = 'Active users in this room';
    fragment.append(heading);
    if (sorted.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No users found.';
      fragment.append(empty);
    } else {
      for (const user of sorted) {
        const row = document.createElement('div');
        row.className = 'presence-user';
        const username = document.createElement('span');
        username.textContent = user.username;
        const status = document.createElement('span');
        status.className = `presence-status ${user.active ? 'is-active' : 'is-inactive'}`;
        status.setAttribute('role', 'status');
        status.textContent = user.active ? 'Active' : 'Inactive';
        row.append(username, status);
        fragment.append(row);
      }
      const note = document.createElement('p');
      note.className = 'muted presence-note';
      note.textContent = 'Active while this room is open; inactive when away.';
      fragment.append(note);
    }
    panel.replaceChildren(fragment);
  }

  async function pollPresence() {
    if (document.hidden || presencePending || !document.querySelector('.room-activity')) return;
    presencePending = true;
    try {
      // An open, visible room tab is considered active. The server expires the
      // status after 75 seconds, so hidden tabs naturally become inactive.
      await fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: true })
      });
      const response = await fetch('/api/presence', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (response.ok) renderPresence((await response.json()).users);
    } catch {
      // Presence is supplementary and must never block room interactions.
    } finally {
      presencePending = false;
    }
  }

  function ensureClearChatButton() {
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
        const response = await fetch('/api/messages', {
          method: 'DELETE',
          credentials: 'same-origin'
        });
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

  function checkRenderedControls() {
    ensureClearChatButton();
    const panel = document.querySelector('.room-activity');
    if (panel && panel !== observedActivityPanel) {
      observedActivityPanel = panel;
      pollPresence();
    }
  }

  // Observe only app rerenders to attach the chat button and initialize presence.
  // Presence DOM updates do not trigger another request for the same panel.
  if (root) {
    const observer = new MutationObserver(checkRenderedControls);
    observer.observe(root, { childList: true, subtree: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollPresence();
  });
  setInterval(pollPresence, PRESENCE_POLL_MS);
  checkRenderedControls();
})();
