# Cooperation Room

A Cloudflare-hosted collaboration room for organizing discussion into subjects and points while chatting together in real time.

## Product requirements

### Main workspace

- The main panel is split into two side-by-side areas.
- The **left panel** is a subject-and-points board. Members with permission can create, view, edit, and delete subjects and their points online.
- The **right panel** is a chat. Members can send comments and upload images.
- A member can turn a chat comment into a new subject, or attach it as a point/comment to a subject that already exists. The member chooses which action to take.
- Changes to the board and chat should appear live for other room members without requiring a page refresh.

### Accounts, administration, and permissions

- Visitors must sign in with credentials before entering a room.
- An administrator signs in with an administrator password and manages accounts from a separate admin panel.
- The administrator can create accounts with a username and password, and can manage their permissions.
- Permissions control who can create, read, update, and delete content in the subject-and-points panel and chat panel. The UI should only offer actions the signed-in user is allowed to perform, and the server must enforce permissions as well.

### CSV

- The left panel provides CSV import and download.
- Users with the relevant permission can export all subjects or select specific subjects to export.
- Users with the relevant permission can import subjects and points from a CSV file.
- Imports should validate the file and report errors before saving; CSV values must be safely escaped on export.

### Data and deployment

- The application has a persistent database; room content, users, permissions, and chat messages must not depend on in-memory or local-disk storage.
- The application should be deployable on Cloudflare's Workers free offering, subject to the current plan limits and required Cloudflare bindings.
- The implementation should use a browser JavaScript framework for the interactive, live workspace.

## Cloudflare implementation direction

Use a Cloudflare Worker for the web application and API, a Durable Object per room for WebSocket connections and ordered live collaboration, D1 for persistent relational records, and R2 for uploaded chat images. Serve the browser application as static Worker assets. Store password hashes rather than plaintext passwords, protect state-changing requests, and check permissions on every server-side operation. Configure resource bindings and migration files with Wrangler; do not rely on a local filesystem or a traditional Node.js server.

Before deploying, create the Cloudflare D1 database and R2 bucket, apply the D1 migrations, configure the Worker bindings and any secrets, and deploy with Wrangler. Verify current Cloudflare free-plan quotas for Workers, Durable Objects, D1, and R2 for the expected usage; quotas and feature availability can change.

## Planned experience

1. Sign in with an account created by the administrator.
2. Join the collaboration room and work in the subject board and chat side by side.
3. Create subjects and points, or promote a chat comment into a subject or attach it to an existing one.
4. Collaborate live, upload chat images, and import/export all or selected subjects as CSV when permitted.
5. Administrators manage accounts and per-panel CRUD permissions in a dedicated admin area.
