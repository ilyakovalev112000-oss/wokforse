# WORKFORCE 3.0

Corporate portal built with Node.js, Express and SQLite.

## Run locally
- Node.js 20+
- `npm install`
- `SESSION_SECRET='use-a-long-random-secret' npm start`
- Open http://localhost:3000

## Railway deployment
- Build: `npm install`
- Start: `npm start`
- Set `SESSION_SECRET` to a long random secret.
- Set `DB_PATH=/data/workforce.sqlite`.
- Attach a persistent volume mounted at `/data` before using this for real company data.
- Set `NODE_ENV=production`.

The first registered user is a regular employee. Promote an administrator manually in SQLite:
`UPDATE users SET role='admin' WHERE email='your-admin-email';`

## Included
Registration and login, employee directory, announcements, requests, shared messages and admin controls.

## Before production use
Configure persistent storage and backups, create an administrator securely, enable HTTPS, and review privacy/access requirements. Documents currently has a placeholder interface; file upload/storage is not implemented.
