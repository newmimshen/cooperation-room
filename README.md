# Cooperation Room

A Cloudflare-hosted collaboration room for organizing discussion into subjects and points while chatting together in real time.

![Cooperation Room demo](assets/demo.png)


## Product requirements

- A two-panel workspace: a live subject-and-points board on the left and chat with image uploads on the right.
- Turn chat comments into new subjects or attach them to an existing subject.
- Credential-protected access; administrators create accounts and manage permissions in a separate management area.
- CRUD permissions for board and chat content, enforced by the server.
- CSV import and download for all subjects or selected subjects.
- Persistent database-backed users, permissions, subjects, points, and chat; uploaded images use object storage.
- Deploy on Cloudflare Workers, with a browser JavaScript framework for the interactive UI.

## Deploy on Cloudflare

This starter uses Cloudflare Workers for the API/static app, D1 for relational data, a Durable Object for room WebSocket broadcasts, and R2 for chat images. It does not require an Express/Node server.

1. Install Node.js 20+ and run `npm install`.
2. Create the D1 database: `npx wrangler d1 create cooperation-room`. Put the returned database ID in `wrangler.toml` in place of `REPLACE_WITH_D1_DATABASE_ID`.
3. Create the R2 bucket: `npx wrangler r2 bucket create cooperation-room-images`.
4. Apply the schema locally with `npm run db:local`; for the Cloudflare database run `npm run db:remote`.
5. Set the first administrator password as a Worker secret: `npx wrangler secret put ADMIN_PASSWORD` (use a unique password with at least 12 characters).
6. Run `npm run dev`, then initialize the admin once by POSTing `{}` to `/api/bootstrap` from the local origin. The bootstrap endpoint accepts the configured `ADMIN_PASSWORD` and only works before any user exists. The initial username is `admin`.
7. Deploy with `npm run deploy`. Sign in as `admin` using the configured password and create user accounts from the admin panel.

Check current Cloudflare plan limits and resource availability for your account before production use. Configure the D1 ID, create the R2 bucket, apply migrations, and set secrets before deploy.

## Current starter capabilities and limitations

- Passwords are stored as PBKDF2 hashes; sessions use random, server-stored tokens in HttpOnly secure cookies.
- Users can create subjects and points, send chat comments, promote comments to new subjects or existing subject points, upload images, and export/import CSV.
- Changes are broadcast over a room Durable Object WebSocket. The browser UI uses React modules served from esm.sh; internet access to that CDN is needed unless React is bundled locally.
- Admins can add users and set broad board/chat access. This is an MVP, not yet a full per-action permission editor. Subject and point edit operations and chat editing/deletion are not implemented yet; delete operations are available for the board.
- CSV uses `subject,point` columns. Import creates missing subjects and appends points to matching subject names; export supports all or selected subjects.
- The first admin bootstrap call must be sent from the same origin (the UI can be used after initialization). Do not expose the bootstrap password in client code or logs.
- Review and test with your own Cloudflare account before sharing: configure R2/D1 IDs, exercise account creation, and validate your room's retention and plan quota needs.
