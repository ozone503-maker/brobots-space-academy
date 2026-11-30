// /api/leadflow/outreach  (header x-leadflow-key required)
//   GET  ?client=x                       templates, senders, capacity today
//   POST create-template                 draft only, nothing can send from it
//   POST approve-template                only a name in the client's `approvers` list
//   POST retire-template | add-sender | set-sender
//   POST run { client, template_id, limit }   sends from an APPROVED template across the sender rotation
// A contact is CLAIMED (pending row) before its email goes out, so two overlapping runs can never double-send.
import { query, readBody, authorized, getClient, EMAIL_RE } from "./_lib.js";

const MAX_PER_RUN = 200;

// Pure: hand out n slots round-robin across senders that still have capacity.
export function planRotation(senders, n) {
  const pool = senders.map((s) => ({ ...s })).filter((s) => s.remaining > 0);
  const slots = [];
  let i = 0;
  while (slots.length < n && pool.some((s) => s.remaining > 0)) {
    const s = pool[i % pool.length];
    if (s.remaining > 0) { slots.push(s); s.remaining -= 1; }
    i += 1;
  }
  return slots;
}

async function senderLoad(client) {
  const r = await query(
    "SELECT s.id, s.from_name, s.from_email, s.daily_cap, s.status, COALESCE(l.n,0)::int AS sent_today " +
      "FROM lf_senders s LEFT JOIN (SELECT sender_id, COUNT(*) AS n FROM lf_outreach_log " +
      "WHERE status IN ('sent','pending') AND sent_at >= (date_trunc('day', now() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago') " +
      "GROUP BY sender_id) l ON l.sender_id = s.id WHERE s.client = $1 ORDER BY s.id",
    [client]
  );
  return r.rows.map((s) => ({ ...s, remaining: s.status === "active" ? Math.max(0, s.daily_cap - s.sent_today) : 0 }));
}

function footer(client, email) {
  const base = process.env.LEADFLOW_BASE_URL || "https://brobots.space";
  const link = base + "/api/leadflow/contacts?action=unsubscribe&client=" + encodeURIComponent(client.slug) + "&email=" + encodeURIComponent(email);
  return '<hr><p style="font-size:12px;color:#666;">' + client.mailing_address + ' <a href="' + link + '">Unsubscribe</a>: one click and we will not email you again.</p>';
}
function unsubUrl(client, email) {
  const base = process.env.LEADFLOW_BASE_URL || "https://brobots.space";
  return base + "/api/leadflow/contacts?action=unsubscribe&client=" + encodeURIComponent(client.slug) + "&email=" + encodeURIComponent(email);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!authorized(req)) return res.status(401).json({ error: "Missing or wrong x-leadflow-key." });
  try {
    if (req.method === "GET") {
      const slug = String((req.query && req.query.client) || "");
      const templates = await query("SELECT * FROM lf_templates WHERE client = $1 ORDER BY id DESC LIMIT 100", [slug]);
      const senders = await senderLoad(slug);
      return res.status(200).json({ templates: templates.rows, senders, capacity_today: senders.reduce((a, s) => a + s.remaining, 0) });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST." });

    const b = readBody(req);
    const action = String(b.action || "");
    const actor = String(b.author || "Muse").trim().slice(0, 80) || "Muse";
    const client = await getClient(b.client);
    if (!client) return res.status(404).json({ error: "Unknown client." });

    if (action === "create-template") {
      const name = String(b.name || "").trim();
      const body = String(b.body || "").trim();
      const subjects = Array.isArray(b.subject_options) ? b.subject_options.map((s) => String(s).trim()).filter(Boolean) : [];
      if (!name || !body || !subjects.length) return res.status(400).json({ error: "A template needs a name, a body, and at least one subject." });
      const hay = (body + " " + subjects.join(" ")).toLowerCase();
      const hit = client.banned_words.find((w) => hay.includes(w.toLowerCase()));
      if (hit) return res.status(400).json({ error: "This client does not allow the word '" + hit + "'." });
      const r = await query(
        "INSERT INTO lf_templates (client, name, subject_options, body, cta, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
        [client.slug, name, subjects, body, String(b.cta || "").trim(), actor]
      );
      return res.status(201).json({ template: r.rows[0], note: "Draft. Nothing can send from it until an approver approves it." });
    }

    if (action === "approve-template") {
      if (!client.approvers.includes(actor)) return res.status(403).json({ error: "Only " + client.approvers.join(" or ") + " can approve a template." });
      const r = await query(
        "UPDATE lf_templates SET status='approved', approved_by=$1, approved_at=now() WHERE id=$2 AND client=$3 AND status='draft' RETURNING *",
        [actor, Number(b.template_id), client.slug]
      );
      if (!r.rows.length) return res.status(409).json({ error: "Template not found, or not a draft." });
      return res.status(200).json({ template: r.rows[0] });
    }

    if (action === "retire-template") {
      const r = await query("UPDATE lf_templates SET status='retired' WHERE id=$1 AND client=$2 RETURNING *", [Number(b.template_id), client.slug]);
      if (!r.rows.length) return res.status(404).json({ error: "Template not found." });
      return res.status(200).json({ template: r.rows[0] });
    }

    if (action === "add-sender") {
      const from_name = String(b.from_name || "").trim();
      const from_email = String(b.from_email || "").trim().toLowerCase();
      const cap = b.daily_cap === undefined ? 40 : Number(b.daily_cap);
      if (!from_name || !EMAIL_RE.test(from_email) || !Number.isInteger(cap) || cap < 0) {
        return res.status(400).json({ error: "A sender needs a from_name, a valid from_email, and a whole-number daily_cap." });
      }
      const r = await query(
        "INSERT INTO lf_senders (client, from_name, from_email, daily_cap) VALUES ($1,$2,$3,$4) ON CONFLICT (client, from_email) DO UPDATE SET from_name=EXCLUDED.from_name, daily_cap=EXCLUDED.daily_cap RETURNING *",
        [client.slug, from_name, from_email, cap]
      );
      return res.status(201).json({ sender: r.rows[0] });
    }

    if (action === "set-sender") {
      const status = String(b.status || "");
      if (!["active", "paused"].includes(status)) return res.status(400).json({ error: "status must be 'active' or 'paused'." });
      const r = await query("UPDATE lf_senders SET status=$1 WHERE id=$2 AND client=$3 RETURNING *", [status, Number(b.sender_id), client.slug]);
      if (!r.rows.length) return res.status(404).json({ error: "Sender not found." });
      return res.status(200).json({ sender: r.rows[0] });
    }

    if (action === "run") {
      const apiKey = process.env.RESEND_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "RESEND_API_KEY is not set." });
      if (!client.mailing_address) return res.status(409).json({ error: "This client has no mailing_address. Set it first, every footer carries it." });
      const id = Number(b.template_id);
      const limit = Math.min(MAX_PER_RUN, Math.max(1, Number(b.limit) || 50));
      const t = await query("SELECT * FROM lf_templates WHERE id=$1 AND client=$2", [id, client.slug]);
      if (!t.rows.length) return res.status(404).json({ error: "Template not found." });
      const tpl = t.rows[0];
      if (tpl.status !== "approved") return res.status(409).json({ error: "Only an approved template can send. This one is " + tpl.status + "." });

      const senders = await senderLoad(client.slug);
      const audience = await query(
        "SELECT c.id, c.email, c.name FROM lf_contacts c WHERE c.client = $1 AND c.unsubscribed = FALSE " +
          "AND (cardinality($2::text[]) = 0 OR lower(btrim(c.city)) = ANY($2::text[])) " +
          "AND NOT EXISTS (SELECT 1 FROM lf_outreach_log o WHERE o.contact_id = c.id AND o.template_id = $3) " +
          "ORDER BY c.created_at ASC LIMIT $4",
        [client.slug, client.cities.map((c) => c.toLowerCase()), id, limit]
      );
      const slots = planRotation(senders, audience.rows.length);
      let sent = 0, failed = 0, raced = 0;
      for (let i = 0; i < slots.length; i += 1) {
        const c = audience.rows[i];
        const s = slots[i];
        // Claim first. If another run already claimed this contact, skip it.
        const claim = await query(
          "INSERT INTO lf_outreach_log (client, contact_id, template_id, sender_id, status) VALUES ($1,$2,$3,$4,'pending') ON CONFLICT (contact_id, template_id) DO NOTHING RETURNING id",
          [client.slug, c.id, id, s.id]
        );
        if (!claim.rows.length) { raced += 1; continue; }
        let ok = false, resendId = null;
        try {
          const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: s.from_name + " <" + s.from_email + ">",
              to: [c.email],
              subject: tpl.subject_options[i % tpl.subject_options.length],
              html: "<p>Hi " + (c.name || "there") + ",</p>" + tpl.body + (tpl.cta ? "<p><strong>" + tpl.cta + "</strong></p>" : "") + footer(client, c.email),
              headers: { "List-Unsubscribe": "<" + unsubUrl(client, c.email) + ">" },
            }),
          });
          ok = r.ok;
          if (ok) resendId = (await r.json()).id || null;
        } catch (e) {
          console.error("leadflow send threw", e.message);
        }
        await query("UPDATE lf_outreach_log SET status=$1, resend_id=$2 WHERE id=$3", [ok ? "sent" : "failed", resendId, claim.rows[0].id]);
        if (ok) sent += 1; else failed += 1;
      }
      return res.status(200).json({ ok: true, sent, failed, skipped_already_claimed: raced, unsent_for_capacity: Math.max(0, audience.rows.length - slots.length) });
    }

    return res.status(400).json({ error: "Action must be create-template, approve-template, retire-template, add-sender, set-sender, or run." });
  } catch (err) {
    console.error("leadflow outreach failed", err.message);
    return res.status(500).json({ error: "Outreach action failed." });
  }
}
