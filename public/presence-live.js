(() => {
  const STATUS_POLL_MS = 5_000;
  const HEARTBEAT_MS = 20_000;
  const ACTIVE_WINDOW_MS = 75_000;
  let pending = false;
  let lastHeartbeat = 0;
  let lastRendered = '';

  function draw(users) {
    const panel = document.querySelector('.room-activity');
    if (!panel) return;

    const sorted = Array.isArray(users) ? [...users] : [];
    sorted.sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
    const key = JSON.stringify(sorted.map(user => [user.id, user.username, Boolean(user.active)]));
    if (key === lastRendered) return;
    lastRendered = key;

    const fragment = document.createDocumentFragment();
    const heading = document.createElement('h3');
    heading.textContent = 'Active users in this room';
    fragment.append(heading);

    if (!sorted.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No users found.';
      fragment.append(empty);
    } else {
      for (const user of sorted) {
        const row = document.createElement('div');
        row.className = 'presence-user';
        const name = document.createElement('span');
        name.textContent = user.username;
        const badge = document.createElement('span');
        badge.className = `presence-status ${user.active ? 'is-active' : 'is-inactive'}`;
        badge.setAttribute('role', 'status');
        badge.textContent = user.active ? 'Active' : 'Inactive';
        row.append(name, badge);
        fragment.append(row);
      }
      const note = document.createElement('p');
      note.className = 'muted presence-note';
      note.textContent = 'Updates automatically; inactive after about 1 minute away.';
      fragment.append(note);
    }
    panel.replaceChildren(fragment);
  }

  async function update() {
    if (pending || document.hidden || !document.querySelector('.room-activity')) return;
    pending = true;
    try {
      if (Date.now() - lastHeartbeat >= HEARTBEAT_MS) {
        const heartbeat = await fetch('/api/presence', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: true })
        });
        if (heartbeat.ok) lastHeartbeat = Date.now();
        else if (heartbeat.status === 401) return;
      }

      const response = await fetch('/api/presence', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (response.ok) {
        const data = await response.json();
        draw(data.users);
      }
    } catch {
      // Presence is auxiliary; transient network errors should not disrupt chat.
    } finally {
      pending = false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) update();
  });
  setInterval(update, STATUS_POLL_MS);
  update();
})();
