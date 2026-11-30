// Runs the real handlers against a real Postgres (LEADFLOW_DATABASE_URL) with Resend stubbed.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import outreach, { planRotation } from "../api/leadflow/outreach.js";
import reels, { buildCalendar } from "../api/leadflow/reels.js";
import contacts from "../api/leadflow/contacts.js";
import clients from "../api/leadflow/clients.js";

process.env.LEADFLOW_KEY = "k";
process.env.LEADFLOW_DATABASE_URL = process.env.LEADFLOW_DATABASE_URL || "shim";
process.env.RESEND_API_KEY = "r";

function call(handler, { method = "POST", body, query, key = "k" } = {}) {
  const req = { method, body, query, headers: key ? { "x-leadflow-key": key } : {} };
  const res = { h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, send(s) { this.body = s; return this; } };
  return Promise.resolve(handler(req, res)).then(() => res);
}

let sends;
globalThis.fetch = async (url, opts) => { const p = JSON.parse(opts.body); sends.push(p); return { ok: !String(p.to[0]).startsWith("bad"), json: async () => ({ id: "re_" + sends.length }) }; };

describe("pure helpers", () => {
  it("rotation spreads and respects caps", () => {
    const s = planRotation([{ id: 1, remaining: 2 }, { id: 2, remaining: 5 }], 6);
    assert.equal(s.length, 6);
    assert.equal(s.filter((x) => x.id === 1).length, 2);
  });
  it("calendar rotates reels", () => {
    const p = buildCalendar([1, 2, 3], "2026-12-01", 3, ["10:00", "16:00"]);
    assert.equal(p.length, 6);
    assert.notEqual(p[0].reel_id, p[1].reel_id);
  });
});

describe("against real Postgres", () => {
  let tid;
  before(async () => {
    sends = [];
    const r = await call(clients, { body: { slug: "acme", name: "Acme", cities: ["Houston"], mailing_address: "1 Main St, Houston TX", banned_words: ["guaranteed"] } });
    assert.equal(r.code, 201);
  });

  it("rejects calls without the key", async () => {
    assert.equal((await call(outreach, { method: "GET", query: { client: "acme" }, key: null })).code, 401);
  });
  it("adds contacts, dedupes, skips bad emails", async () => {
    const r = await call(contacts, { body: { action: "add-contacts", client: "acme", contacts: [
      { email: "a@x.com", city: "Houston" }, { email: "A@x.com", city: "Houston" }, { email: "b@x.com", city: "Houston" },
      { email: "bad@x.com", city: "Houston" }, { email: "c@x.com", city: "Austin" }, { email: "nope" } ] } });
    assert.deepEqual([r.body.added, r.body.duplicate, r.body.skipped.length], [4, 1, 1]);
  });
  it("banned word blocks a template", async () => {
    const r = await call(outreach, { body: { action: "create-template", client: "acme", name: "t", body: "guaranteed savings", subject_options: ["hi"] } });
    assert.equal(r.code, 400);
  });
  it("draft cannot send, non-approver cannot approve, approver can", async () => {
    const t = await call(outreach, { body: { action: "create-template", client: "acme", name: "t1", body: "<p>Hello</p>", subject_options: ["s1", "s2"], cta: "Reply here." } });
    tid = t.body.template.id;
    await call(outreach, { body: { action: "add-sender", client: "acme", from_name: "Sam", from_email: "sam@acme.test", daily_cap: 2 } });
    await call(outreach, { body: { action: "add-sender", client: "acme", from_name: "Pat", from_email: "pat@acme.test", daily_cap: 5 } });
    assert.equal((await call(outreach, { body: { action: "run", client: "acme", template_id: tid } })).code, 409);
    assert.equal((await call(outreach, { body: { action: "approve-template", client: "acme", template_id: tid, author: "Muse" } })).code, 403);
    assert.equal((await call(outreach, { body: { action: "approve-template", client: "acme", template_id: tid, author: "Jessie" } })).code, 200);
  });
  it("run sends only to in-territory, mailable, new contacts; logs failures; footer + header present", async () => {
    sends = [];
    const r = await call(outreach, { body: { action: "run", client: "acme", template_id: tid, limit: 50 } });
    assert.equal(r.code, 200);
    assert.deepEqual([r.body.sent, r.body.failed], [2, 1]);              // a, b ok; bad@ fails; Austin excluded
    assert.ok(sends.every((p) => p.html.includes("1 Main St") && p.html.includes("Unsubscribe")));
    assert.ok(sends.every((p) => /action=unsubscribe/.test(p.headers["List-Unsubscribe"])));
    assert.ok(!sends.some((p) => p.to[0] === "c@x.com"));
  });
  it("second run sends nothing new (no double send)", async () => {
    sends = [];
    const r = await call(outreach, { body: { action: "run", client: "acme", template_id: tid } });
    assert.deepEqual([r.body.sent, r.body.failed, sends.length], [0, 0, 0]);
  });
  it("unsubscribe is public and stops future sends", async () => {
    await call(contacts, { method: "GET", query: { action: "unsubscribe", client: "acme", email: "a@x.com" }, key: null });
    const t2 = await call(outreach, { body: { action: "create-template", client: "acme", name: "t2", body: "<p>2</p>", subject_options: ["x"] } });
    await call(outreach, { body: { action: "approve-template", client: "acme", template_id: t2.body.template.id, author: "Jessie" } });
    sends = [];
    await call(outreach, { body: { action: "run", client: "acme", template_id: t2.body.template.id } });
    assert.ok(!sends.some((p) => p.to[0] === "a@x.com"));
  });
  it("reels: add, dedupe, schedule 30 days, due list, mark, stats, promote", async () => {
    const add = await call(reels, { body: { action: "add-reels", client: "acme", reels: [
      { title: "r1", file_url: "https://x.test/1.mp4", caption: "c1" }, { title: "r2", file_url: "https://x.test/2.mp4", caption: "c2" },
      { title: "r2 dup", file_url: "https://x.test/2.mp4", caption: "c" }, { title: "bad", file_url: "nope", caption: "c" } ] } });
    assert.deepEqual([add.body.added, add.body.skipped.length], [2, 2]);
    const sch = await call(reels, { body: { action: "schedule", client: "acme", start_date: "2026-12-01", days: 30, times: ["10:00"] } });
    assert.equal(sch.body.scheduled, 30);
    const due = await call(reels, { method: "GET", query: { client: "acme", due: "1" } });
    assert.equal(due.body.queued.length, 30);
    const m = await call(reels, { body: { action: "mark", client: "acme", post_id: due.body.queued[0].id, status: "scheduled", buffer_post_id: "buf1" } });
    assert.equal(m.body.post.buffer_post_id, "buf1");
    const reelId = (await call(reels, { method: "GET", query: { client: "acme" } })).body.reels[0].id;
    assert.equal((await call(reels, { body: { action: "stats", client: "acme", reel_id: reelId, views: 900 } })).code, 201);
    assert.equal((await call(reels, { body: { action: "promote", client: "acme", reel_id: reelId } })).body.reel.status, "promote");
  });
  it("a client cannot touch another client's data", async () => {
    await call(clients, { body: { slug: "other", name: "Other" } });
    assert.equal((await call(reels, { body: { action: "promote", client: "other", reel_id: 1 } })).code, 404);
  });
});
