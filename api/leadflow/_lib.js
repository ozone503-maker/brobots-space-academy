// Shared helpers for BroBots Lead Flow. The underscore keeps Vercel from routing this file.
import pg from "pg";

let pool = null;
export async function query(text, params) {
  if (!pool) {
    const cs = process.env.LEADFLOW_DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL;
    if (!cs) throw new Error("LEADFLOW_DATABASE_URL is not set.");
    pool = new pg.Pool({ connectionString: cs, max: 5 });
  }
  return pool.query(text, params || []);
}

export function readBody(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "string") {
    try { return JSON.parse(b); } catch { return {}; }
  }
  return b;
}

// Every call except the public unsubscribe link needs the shared key.
export function authorized(req) {
  const key = process.env.LEADFLOW_KEY;
  if (!key) return false; // no key configured = closed
  return req.headers["x-leadflow-key"] === key;
}

export async function getClient(slug) {
  const r = await query("SELECT * FROM lf_clients WHERE slug = $1", [String(slug || "")]);
  return r.rows[0] || null;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
