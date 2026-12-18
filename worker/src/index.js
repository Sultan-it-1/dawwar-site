/* Reserves referral names for dawwarapp.com/share/, first come first served, so that a name belongs to one person.

   GET  /names/CODE         → 200 {code, free}            is the name still free?
   POST /names  {"code"}    → 201 {code}                  reserved for you
                              409 {error: "taken"}        someone has it (or it is kept back)
                              400 {error: "invalid"}      not a–z, 0–9 and single dashes, 2 to 40 characters
                              429 {error: "slow"}         too many reservations from one address
                              403 {error: "origin"}       only the site's own pages may reserve

   Only the name and the time it was reserved are stored; nothing about the person. The list:
   npm run names (or Cloudflare dashboard → D1 → dawwar-names → Console: SELECT * FROM names). */

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/* Names nobody can reserve, so that no one passes for the app or its maker. */
const KEPT = new Set([
  "dawwar", "dawwarapp", "mihwar", "admin", "administrator", "support", "help", "official", "team", "staff",
  "owner", "developer", "microsoft", "store", "test", "api", "www", "mail", "ref", "share", "null", "undefined",
]);
const SCHEMA = "CREATE TABLE IF NOT EXISTS names (code TEXT PRIMARY KEY, " +
  "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))";

const valid = (code) => typeof code === "string" && code.length >= 2 && code.length <= 40 && NAME.test(code);

/* The table is made the first time it is needed, so a deploy needs no separate step. */
async function withTable(env, query) {
  try {
    return await query();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await env.DB.prepare(SCHEMA).run();
    return query();
  }
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const list = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(origin) ? origin : "";
}

function reply(status, body, origin) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Origin" };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  async fetch(request, env) {
    const origin = allowedOrigin(request, env);
    if (request.method === "OPTIONS") {
      const headers = { Vary: "Origin", "Access-Control-Max-Age": "86400" };
      if (origin) Object.assign(headers, {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      return new Response(null, { status: 204, headers });
    }

    const path = new URL(request.url).pathname.match(/^\/names(?:\/([^/]+))?\/?$/);
    if (!path) return reply(404, { error: "not-found" }, origin);

    if (request.method === "GET" && path[1]) {
      let code;
      try { code = decodeURIComponent(path[1]).toLowerCase(); } catch { return reply(400, { error: "invalid" }, origin); }
      if (!valid(code)) return reply(400, { error: "invalid" }, origin);
      if (KEPT.has(code)) return reply(200, { code, free: false }, origin);
      const row = await withTable(env, () => env.DB.prepare("SELECT 1 FROM names WHERE code = ?").bind(code).first());
      return reply(200, { code, free: !row }, origin);
    }

    if (request.method === "POST" && !path[1]) {
      if (!origin) return reply(403, { error: "origin" }, origin);
      if (env.CLAIMS) {
        const { success } = await env.CLAIMS.limit({ key: request.headers.get("CF-Connecting-IP") || "?" });
        if (!success) return reply(429, { error: "slow" }, origin);
      }
      let code;
      try { code = String((await request.json()).code || "").toLowerCase(); } catch { return reply(400, { error: "invalid" }, origin); }
      if (!valid(code)) return reply(400, { error: "invalid" }, origin);
      if (KEPT.has(code)) return reply(409, { error: "taken" }, origin);
      /* One statement, so two people pressing at the same moment can't both get the name. */
      const result = await withTable(env, () =>
        env.DB.prepare("INSERT INTO names (code) VALUES (?) ON CONFLICT(code) DO NOTHING").bind(code).run());
      return result.meta.changes === 1 ? reply(201, { code }, origin) : reply(409, { error: "taken" }, origin);
    }

    return reply(405, { error: "method" }, origin);
  },
};
