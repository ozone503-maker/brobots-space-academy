// /api/leadflow/reels  (header x-leadflow-key required)
//   GET ?client=x            reels + upcoming posts
//   GET ?client=x&due=1      queued posts for the Buffer bot
//   POST add-reels | schedule | mark | stats | promote
import { query, readBody, authorized, getClient } from "./_lib.js";

const URL_RE = /^https?:\/\/\S+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Pure: lay reels across `days` days x `times`, round-robin.
export function buildCalendar(reelIds, startDate, days, times) {
  const out = [];
  const [y, m, d] = startDate.split("-").map(Number);
  let k = 0;
  for (let day = 0; day < days; day += 1) {
    const date = new Date(Date.UTC(y, m - 1, d + day)).toISOString().slice(0, 10);
    for (const time of times) { out.push({ reel_id: reelIds[k % reelIds.length], date, time }); k += 1; }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!authorized(req)) return res.status(401).json({ error: "Missing or wrong x-leadflow-key." });
  try {
    if (req.method === "GET") {
      const slug = String((req.query && req.query.client) || "");
      if (req.query && req.query.due) {
        const r = await query(
          "SELECT p.id, p.platform, p.scheduled_for, r.title, r.file_url, r.caption FROM lf_posts p JOIN lf_reels r ON r.id = p.reel_id WHERE p.client = $1 AND p.status = 'queued' ORDER BY p.scheduled_for LIMIT 50",
          [slug]
        );
        return res.status(200).json({ queued: r.rows });
      }
      const reels = await query(
        "SELECT r.*, COALESCE(MAX(s.views),0)::int AS best_views FROM lf_reels r LEFT JOIN lf_reel_stats s ON s.reel_id = r.id WHERE r.client = $1 GROUP BY r.id ORDER BY best_views DESC, r.id",
        [slug]
      );
      const posts = await query(
        "SELECT p.*, r.title FROM lf_posts p JOIN lf_reels r ON r.id = p.reel_id WHERE p.client = $1 AND p.scheduled_for >= now() - interval '1 day' ORDER BY p.scheduled_for LIMIT 200",
        [slug]
      );
      return res.status(200).json({ reels: reels.rows, posts: posts.rows });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST." });

    const b = readBody(req);
    const action = String(b.action || "");
    const actor = String(b.author || "Muse").trim().slice(0, 80) || "Muse";
    const client = await getClient(b.client);
    if (!client) return res.status(404).json({ error: "Unknown client." });

    if (action === "add-reels") {
      const rows = Array.isArray(b.reels) ? b.reels.slice(0, 50) : [];
      let added = 0;
      const skipped = [];
      for (const [i, r] of rows.entries()) {
        const title = String((r && r.title) || "").trim();
        const file_url = String((r && r.file_url) || "").trim();
        const caption = String((r && r.caption) || "").trim();
        if (!title || !URL_RE.test(file_url) || !caption) { skipped.push({ row: i + 1, reason: "needs title, http(s) file_url, and caption" }); continue; }
        const ins = await query(
          "INSERT INTO lf_reels (client, title, file_url, caption, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (client, file_url) DO NOTHING RETURNING id",
          [client.slug, title, file_url, caption, actor]
        );
        if (ins.rows.length) added += 1; else skipped.push({ row: i + 1, reason: "already in library" });
      }
      return res.status(201).json({ added, skipped });
    }

    if (action === "schedule") {
      const startDate = String(b.start_date || "");
      const days = Math.min(60, Math.max(1, Number(b.days) || 30));
      const times = Array.isArray(b.times) && b.times.length ? b.times.map(String) : ["10:00"];
      if (!DATE_RE.test(startDate) || !times.every((t) => TIME_RE.test(t))) return res.status(400).json({ error: "start_date must be YYYY-MM-DD and times HH:MM (Central)." });
      const reels = await query("SELECT id FROM lf_reels WHERE client = $1 AND status IN ('ready','promote') ORDER BY id", [client.slug]);
      if (!reels.rows.length) return res.status(409).json({ error: "No reels in the library yet." });
      const plan = buildCalendar(reels.rows.map((r) => r.id), startDate, days, times);
      for (const p of plan) {
        await query(
          "INSERT INTO lf_posts (client, reel_id, scheduled_for) VALUES ($1,$2, (($3 || ' ' || $4)::timestamp AT TIME ZONE 'America/Chicago'))",
          [client.slug, p.reel_id, p.date, p.time]
        );
      }
      return res.status(201).json({ scheduled: plan.length, first: plan[0], last: plan[plan.length - 1] });
    }

    if (action === "mark") {
      const status = String(b.status || "scheduled");
      if (!["scheduled", "posted", "failed"].includes(status)) return res.status(400).json({ error: "status must be scheduled, posted or failed." });
      const r = await query(
        "UPDATE lf_posts SET status=$1, buffer_post_id=COALESCE($2, buffer_post_id) WHERE id=$3 AND client=$4 RETURNING *",
        [status, b.buffer_post_id ? String(b.buffer_post_id) : null, Number(b.post_id), client.slug]
      );
      if (!r.rows.length) return res.status(404).json({ error: "Post not found." });
      return res.status(200).json({ post: r.rows[0] });
    }

    if (action === "stats") {
      const n = (k) => Math.max(0, Math.floor(Number(b[k]) || 0));
      const own = await query("SELECT id FROM lf_reels WHERE id=$1 AND client=$2", [Number(b.reel_id), client.slug]);
      if (!own.rows.length) return res.status(404).json({ error: "Reel not found." });
      await query("INSERT INTO lf_reel_stats (reel_id, views, likes, shares, saves) VALUES ($1,$2,$3,$4,$5)", [own.rows[0].id, n("views"), n("likes"), n("shares"), n("saves")]);
      return res.status(201).json({ ok: true });
    }

    if (action === "promote") {
      const r = await query("UPDATE lf_reels SET status='promote' WHERE id=$1 AND client=$2 RETURNING *", [Number(b.reel_id), client.slug]);
      if (!r.rows.length) return res.status(404).json({ error: "Reel not found." });
      return res.status(200).json({ reel: r.rows[0], note: "Flagged for ad spend. The spend itself is a human call." });
    }

    return res.status(400).json({ error: "Action must be add-reels, schedule, mark, stats, or promote." });
  } catch (err) {
    console.error("leadflow reels failed", err.message);
    return res.status(500).json({ error: "Reels action failed." });
  }
}
