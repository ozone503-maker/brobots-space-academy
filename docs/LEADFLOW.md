# BroBots Lead Flow (white-label)

Cold-email rotation plus a 30-day reel calendar, one database for many clients.
Code: `api/leadflow/*`. Tables: `leadflow/schema.sql` (all prefixed `lf_`, every row has a `client`).

## Setup
1. Make a Postgres database (Neon), run `leadflow/schema.sql` once.
2. Vercel env vars: `LEADFLOW_DATABASE_URL`, `LEADFLOW_KEY` (any long secret, sent as the `x-leadflow-key` header on every call), `RESEND_API_KEY`. Optional: `LEADFLOW_BASE_URL` (default https://brobots.space).
3. Each sending address must be verified in Resend.

## Per client
- `POST /api/leadflow/clients` `{slug, name, cities[], mailing_address, approvers[], banned_words[]}`. Cities limit who gets mailed (empty means everyone). Approvers are the names allowed to approve templates.
- `POST /api/leadflow/contacts` `{action:'add-contacts', client, contacts:[{email,name,business,city,source}]}`.
- `POST /api/leadflow/outreach` actions: `create-template`, `approve-template` (author must be an approver), `add-sender`, `set-sender`, `run`. A run sends from an approved template, spread across senders under each one's daily cap. Each contact is claimed before sending, so no double sends.
- `POST /api/leadflow/reels` actions: `add-reels`, `schedule` (rotates reels across N days, Central time), `mark`, `stats`, `promote`. `GET ?client=x&due=1` lists posts for the Buffer bot.
- Unsubscribe is a public link in every email and sets the contact to unsubscribed.

Tests: `npm test` (needs a real Postgres in `LEADFLOW_DATABASE_URL`, Resend is stubbed).
