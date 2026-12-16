// Hanging Ball — live score storage on Netlify Blobs.
// GET  /api/state  -> players (handicap + hole scores), config, banter
// POST /api/write  -> { path, op, data }
//   players/p01  update|set  { hcp?, h1..h18? }   one field per blob, so two phones never clash
//   config/main  update|set  {...}                 merged like the page does, safe against clashes
//   banter       add         { name, text }        newest 150 kept

import { getStore } from "@netlify/blobs";

const ID = /^p(0[1-9]|[1-3][0-9]|4[0-8])$/;
const FIELD = /^(hcp|h([1-9]|1[0-8]))$/;

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
const bad = msg => json({ error: msg }, 400);
const stamp = () => String(Date.now()).padStart(13, "0") + "_" + Math.random().toString(36).slice(2, 8);
const isObj = v => v && typeof v === "object" && !Array.isArray(v);
const merge = (a, b) => { const o = Object.assign({}, a); Object.keys(b).forEach(k => { o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k]; }); return o; };

// read-change-write that retries if another phone saved in between
async function safeUpdate(store, key, change) {
  for (let i = 0; i < 6; i++) {
    const cur = await store.getWithMetadata(key, { type: "json" });
    const next = change(cur ? cur.data : null);
    const res = cur && cur.etag
      ? await store.setJSON(key, next, { onlyIfMatch: cur.etag })
      : await store.setJSON(key, next, { onlyIfNew: true });
    if (res && res.modified !== false) return next;
    await new Promise(r => setTimeout(r, 60 + Math.random() * 120));
  }
  throw new Error("busy");
}

export default async (req) => {
  const store = getStore({ name: "hanging-ball", consistency: "strong" });
  const path = new URL(req.url).pathname;

  if (req.method === "GET" && path.endsWith("/state")) {
    const [{ blobs }, config, banter] = await Promise.all([
      store.list({ prefix: "p/" }),
      store.get("config", { type: "json" }),
      store.get("banter", { type: "json" })
    ]);
    const newest = {};
    for (const b of blobs) {
      const parts = b.key.split("/");            // p / p01 / h7 / <ts>_<rand>_<val>
      if (parts.length !== 4) continue;
      const bits = parts[3].split("_");
      if (bits.length < 3) continue;
      const cell = parts[1] + "/" + parts[2], ts = bits[0], val = bits.slice(2).join("_");
      if (!newest[cell] || ts > newest[cell].ts) newest[cell] = { ts, val };
    }
    const players = {};
    for (const [cell, { val }] of Object.entries(newest)) {
      const [id, field] = cell.split("/");
      players[id] = players[id] || {};
      if (val !== "X") players[id][field] = +val;
    }
    return json({ players, config: config || null, banter: Array.isArray(banter) ? banter : [], t: Date.now() }, 200, {
      "cache-control": "public, max-age=0, must-revalidate",
      // Netlify's edge shares one answer for 3 s, so 48 phones checking in cost very little.
      "netlify-cdn-cache-control": "public, s-maxage=3, stale-while-revalidate=3"
    });
  }

  if (req.method === "POST" && path.endsWith("/write")) {
    let b;
    try { b = await req.json(); } catch { return bad("Bad request"); }
    if (!isObj(b) || typeof b.path !== "string" || !isObj(b.data)) return bad("Bad request");
    const { path: p, op, data } = b;

    if (p.startsWith("players/")) {
      const id = p.slice(8);
      if (!ID.test(id) || (op !== "update" && op !== "set")) return bad("Unknown player");
      const entries = Object.entries(data);
      if (!entries.length || entries.length > 20) return bad("Nothing to save");
      const writes = [];
      for (const [f, v] of entries) {
        if (!FIELD.test(f)) return bad("Unknown field");
        let val;
        if (v === null) val = "X";
        else {
          const n = Number(v);
          if (f === "hcp") { if (!(n >= -9 && n <= 54)) return bad("Handicap must be -9 to 54"); val = String(Math.round(n * 10) / 10); }
          else { if (!(Number.isInteger(n) && n >= 1 && n <= 15)) return bad("Score must be 1 to 15"); val = String(n); }
        }
        writes.push({ prefix: "p/" + id + "/" + f + "/", val });
      }
      await Promise.all(writes.map(async w => {
        const key = w.prefix + stamp() + "_" + w.val;
        await store.set(key, "1");
        const { blobs } = await store.list({ prefix: w.prefix });
        await Promise.all(blobs.filter(x => x.key < key).map(x => store.delete(x.key)));
      }));
      return json({ ok: true });
    }

    if (p === "config/main") {
      if (op !== "update" && op !== "set") return bad("Bad request");
      if (JSON.stringify(data).length > 40000) return bad("Setup too large");
      try { await safeUpdate(store, "config", cur => op === "set" ? data : merge(cur || {}, data)); }
      catch { return json({ error: "Busy, try again" }, 503); }
      return json({ ok: true });
    }

    if (p === "banter" && op === "add") {
      const name = String(data.name || "").trim().slice(0, 30), text = String(data.text || "").trim().slice(0, 280);
      if (!name || !text) return bad("Name and message needed");
      const m = { name, text, ts: Date.now() };
      try { await safeUpdate(store, "banter", cur => [m].concat(Array.isArray(cur) ? cur : []).slice(0, 150)); }
      catch { return json({ error: "Busy, try again" }, 503); }
      return json({ ok: true, message: m });
    }

    return bad("Unknown action");
  }

  return json({ error: "Not found" }, 404);
};

export const config = { path: "/api/*" };
