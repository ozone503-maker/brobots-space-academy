// /api/leadflow/contacts
//   GET  ?client=x            counts (key required)
//   POST add-contacts         { client, contacts:[{email,name,business,city,source}] } (key required)
//   GET  ?action=unsubscribe&client=x&email=y   PUBLIC one-click unsubscribe, returns a plain page
import { query, readBody, authorized, getClient, EMAIL_RE } from "./_lib.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET" && req.query && req.query.action === "unsubscribe") {
      const email = String(req.query.email || "").trim().toLowerCase();
      const client = String(req.query.client || "");
      if (client && EMAIL_RE.test(email)) {
        await query(
          "UPDATE lf_contacts SET unsubscribed = TRUE, unsubscribed_at = now() WHERE client = $1 AND email = $2",
          [client, email]
        );
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send("<p style=\"font:16px sans-serif;padding:2em\">You are unsubscribed. You will not get more email from us.</p>");
    }
    if (!authorized(req)) return res.status(401).json({ error: "Missing or wrong x-leadflow-key." });

    if (req.method === "GET") {
      const slug = String((req.query && req.query.client) || "");
      const r = await query(
        "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT unsubscribed)::int AS mailable FROM lf_contacts WHERE client = $1",
        [slug]
      );
      return res.status(200).json(r.rows[0]);
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST." });

    const b = readBody(req);
    if (b.action !== "add-contacts") return res.status(400).json({ error: "Action must be 'add-contacts'." });
    const client = await getClient(b.client);
    if (!client) return res.status(404).json({ error: "Unknown client." });
    const rows = Array.isArray(b.contacts) ? b.contacts.slice(0, 500) : [];
    let added = 0, duplicate = 0;
    const skipped = [];
    for (const [i, c] of rows.entries()) {
      const email = String((c && c.email) || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email)) { skipped.push({ row: i + 1, reason: "not a valid email" }); continue; }
      const r = await query(
        "INSERT INTO lf_contacts (client, email, name, business, city, source) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (client, email) DO NOTHING RETURNING id",
        [client.slug, email, String(c.name || "").trim() || null, String(c.business || "").trim() || null,
         String(c.city || "").trim() || null, String(c.source || "manual").trim().slice(0, 80)]
      );
      if (r.rows.length) added += 1; else duplicate += 1;
    }
    return res.status(201).json({ added, duplicate, skipped });
  } catch (err) {
    console.error("leadflow contacts failed", err.message);
    return res.status(500).json({ error: "Contacts action failed." });
  }
}
