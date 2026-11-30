// GET / POST /api/leadflow/clients. Header x-leadflow-key required.
// POST { slug, name, cities?, mailing_address?, approvers?, banned_words? } creates or updates a client.
import { query, readBody, authorized } from "./_lib.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!authorized(req)) return res.status(401).json({ error: "Missing or wrong x-leadflow-key." });
  try {
    if (req.method === "GET") {
      const r = await query("SELECT * FROM lf_clients ORDER BY slug");
      return res.status(200).json({ clients: r.rows });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST." });
    const b = readBody(req);
    const slug = String(b.slug || "").trim().toLowerCase();
    const name = String(b.name || "").trim();
    if (!/^[a-z0-9-]{2,40}$/.test(slug) || !name) {
      return res.status(400).json({ error: "A slug (a-z, 0-9, dashes) and a name are required." });
    }
    const arr = (v, d) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : d);
    const r = await query(
      "INSERT INTO lf_clients (slug, name, cities, mailing_address, approvers, banned_words) VALUES ($1,$2,$3,$4,$5,$6) " +
        "ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name, cities=EXCLUDED.cities, mailing_address=EXCLUDED.mailing_address, approvers=EXCLUDED.approvers, banned_words=EXCLUDED.banned_words RETURNING *",
      [slug, name, arr(b.cities, []), String(b.mailing_address || "").trim() || null, arr(b.approvers, ["Jessie"]), arr(b.banned_words, [])]
    );
    return res.status(201).json({ client: r.rows[0] });
  } catch (err) {
    console.error("leadflow clients failed", err.message);
    return res.status(500).json({ error: "Clients action failed." });
  }
}
