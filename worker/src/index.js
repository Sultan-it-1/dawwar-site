/* The service behind dawwarapp.com's referral links (see assets/ref.js and /share/).

   Names, first come first served, so that a name belongs to one person:
   GET  /names/CODE              → 200 {code, free}          is the name still free?
   POST /names  {"code"}         → 201 {code}                reserved for you
                                   409 {error: "taken"}      someone has it (or it is kept back)
                                   400 {error: "invalid"}    not a–z, 0–9 and single dashes, 2 to 40 characters
                                   429 {error: "slow"}       too many tries from one address
                                   403 {error: "origin"}     only the site's own pages may call it

   Counts, for reserved names only:
   POST /hits   {"code", "kind"} → 204                       kind "visit": came to the site by the link;
                                                             kind "store": pressed a Microsoft Store link.
                                                             The site sends each once per browser and name.

   The numbers, for the owner (key set with: npx wrangler secret put STATS_KEY):
   GET  /stats                   → a page that asks for the key and shows the table
   GET  /stats.json              → the table, with "Authorization: Bearer KEY"

   Stored: each name with the time it was reserved, and a number per name, day and kind. Nothing about the people:
   no address, no cookie, no identifier. */

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/* Names nobody can reserve, so that no one passes for the app or its maker. */
const KEPT = new Set([
  "dawwar", "dawwarapp", "mihwar", "admin", "administrator", "support", "help", "official", "team", "staff",
  "owner", "developer", "microsoft", "store", "test", "api", "www", "mail", "ref", "share", "null", "undefined",
]);
const KINDS = new Set(["visit", "store"]);
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS names (code TEXT PRIMARY KEY, " +
    "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))",
  "CREATE TABLE IF NOT EXISTS hits (code TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, " +
    "n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (code, day, kind))",
];

const valid = (code) => typeof code === "string" && code.length >= 2 && code.length <= 40 && NAME.test(code);
const ip = (request) => request.headers.get("CF-Connecting-IP") || "?";

/* The tables are made the first time they are needed, so a deploy needs no separate step. */
async function withTables(env, query) {
  try {
    return await query();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
    return query();
  }
}

async function underLimit(limiter, key) {
  if (!limiter) return true;
  const { success } = await limiter.limit({ key });
  return success;
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const list = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(origin) ? origin : "";
}

function reply(status, body, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

/* A name and a kind fit in far less than a kilobyte; anything bigger is not from the site, and is not read. */
async function readJson(request) {
  if (Number(request.headers.get("Content-Length") || 0) > 1024) return {};
  try {
    const text = await request.text();
    return text.length > 1024 ? {} : JSON.parse(text) || {};
  } catch { return {}; }
}

/* Compares digests, so the time taken says nothing about how much of the key was right. */
async function sameKey(given, wanted) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, wanted].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

async function stats(request, env) {
  if (!env.STATS_KEY) return reply(503, { error: "no-key" });
  if (!(await underLimit(env.STATS, "stats:" + ip(request)))) return reply(429, { error: "slow" });
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!given || !(await sameKey(given, env.STATS_KEY))) return reply(401, { error: "key" });
  const today = new Date();
  const weekAgo = new Date(today.getTime() - 6 * 864e5).toISOString().slice(0, 10);
  const { results } = await withTables(env, () => env.DB.prepare(
    "SELECT n.code, n.created_at, " +
    "COALESCE(SUM(CASE WHEN h.kind = 'visit' THEN h.n END), 0) AS visits, " +
    "COALESCE(SUM(CASE WHEN h.kind = 'visit' AND h.day >= ?1 THEN h.n END), 0) AS visits7, " +
    "COALESCE(SUM(CASE WHEN h.kind = 'store' THEN h.n END), 0) AS store, " +
    "MAX(h.day) AS last_day " +
    "FROM names n LEFT JOIN hits h ON h.code = n.code " +
    "GROUP BY n.code ORDER BY visits DESC, n.created_at"
  ).bind(weekAgo).all());
  return reply(200, { today: today.toISOString().slice(0, 10), names: results });
}

export default {
  async fetch(request, env) {
    const origin = allowedOrigin(request, env);
    const { pathname } = new URL(request.url);

    if (request.method === "OPTIONS") {
      const headers = { Vary: "Origin", "Access-Control-Max-Age": "86400" };
      if (origin) Object.assign(headers, {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      return new Response(null, { status: 204, headers });
    }

    if (pathname === "/stats" && request.method === "GET") {
      return new Response(STATS_PAGE, { headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
          "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      } });
    }
    if (pathname === "/stats.json" && request.method === "GET") return stats(request, env);

    if (pathname === "/hits" && request.method === "POST") {
      if (!origin) return reply(403, { error: "origin" }, origin);
      if (!(await underLimit(env.HITS, ip(request)))) return reply(429, { error: "slow" }, origin);
      const body = await readJson(request);
      const code = String(body.code || "").toLowerCase(), kind = String(body.kind || "");
      if (!valid(code) || !KINDS.has(kind)) return reply(400, { error: "invalid" }, origin);
      /* Only reserved names are counted, so nobody can fill the table with made-up ones. */
      await withTables(env, () => env.DB.prepare(
        "INSERT INTO hits (code, day, kind, n) SELECT ?1, ?2, ?3, 1 WHERE EXISTS (SELECT 1 FROM names WHERE code = ?1) " +
        "ON CONFLICT (code, day, kind) DO UPDATE SET n = n + 1"
      ).bind(code, new Date().toISOString().slice(0, 10), kind).run());
      return reply(204, null, origin);
    }

    const path = pathname.match(/^\/names(?:\/([^/]+))?\/?$/);
    if (!path) return reply(404, { error: "not-found" }, origin);

    if (request.method === "GET" && path[1]) {
      let code;
      try { code = decodeURIComponent(path[1]).toLowerCase(); } catch { return reply(400, { error: "invalid" }, origin); }
      if (!valid(code)) return reply(400, { error: "invalid" }, origin);
      if (KEPT.has(code)) return reply(200, { code, free: false }, origin);
      const row = await withTables(env, () => env.DB.prepare("SELECT 1 FROM names WHERE code = ?").bind(code).first());
      return reply(200, { code, free: !row }, origin);
    }

    if (request.method === "POST" && !path[1]) {
      if (!origin) return reply(403, { error: "origin" }, origin);
      if (!(await underLimit(env.CLAIMS, ip(request)))) return reply(429, { error: "slow" }, origin);
      const code = String((await readJson(request)).code || "").toLowerCase();
      if (!valid(code)) return reply(400, { error: "invalid" }, origin);
      if (KEPT.has(code)) return reply(409, { error: "taken" }, origin);
      /* One statement, so two people pressing at the same moment can't both get the name. */
      const result = await withTables(env, () =>
        env.DB.prepare("INSERT INTO names (code) VALUES (?) ON CONFLICT(code) DO NOTHING").bind(code).run());
      return result.meta.changes === 1 ? reply(201, { code }, origin) : reply(409, { error: "taken" }, origin);
    }

    return reply(405, { error: "method" }, origin);
  },
};

/* The owner's page. It keeps the key in this browser after the first time, and reads /stats.json with it. */
const STATS_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>روابط دوّار · الأرقام</title>
<style>
  :root { color-scheme: dark; --bg: #0c0d10; --card: #17181d; --line: rgba(255,255,255,.08); --text: #f4f4f5; --dim: #a1a1aa; --sky: #38bdf8; --green: #2bb673; --amber: #f5a524; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.7 "IBM Plex Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif; }
  main { width: min(980px, 100% - 32px); margin: 40px auto 64px; }
  h1 { margin: 0 0 6px; font-size: 30px; }
  .dim { color: var(--dim); margin: 0 0 24px; }
  form, .card { background: var(--card); border-radius: 18px; padding: 20px; box-shadow: inset 0 0 0 1px var(--line); }
  label { display: block; font-weight: 600; margin-bottom: 8px; }
  input { width: 100%; padding: 12px 14px; border: 0; border-radius: 12px; background: #0f1014; color: var(--text); font: inherit; box-shadow: inset 0 0 0 1px rgba(255,255,255,.16); }
  button { margin-top: 12px; padding: 11px 20px; border: 0; border-radius: 12px; background: var(--sky); color: #07131c; font: 600 15px/1.3 inherit; cursor: pointer; }
  button.quiet { background: transparent; color: var(--dim); box-shadow: inset 0 0 0 1px rgba(255,255,255,.16); }
  .bad { color: var(--amber); min-height: 1.7em; margin: 8px 0 0; }
  .sum { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
  .sum div { flex: 1 1 160px; background: var(--card); border-radius: 16px; padding: 14px 18px; box-shadow: inset 0 0 0 1px var(--line); }
  .sum b { display: block; font-size: 28px; }
  .sum span { color: var(--dim); font-size: 14px; }
  .wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 10px 12px; text-align: start; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--dim); font-weight: 500; font-size: 14px; }
  td.num { font-variant-numeric: tabular-nums; }
  td.code { font-family: ui-monospace, Consolas, monospace; color: var(--sky); }
  .empty { color: var(--dim); padding: 18px 12px; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>روابط دوّار</h1>
  <p class="dim">كم زائرًا دخل الموقع من رابط كل شخص، وكم منهم ضغط زر التحميل. يُحسب كل متصفح مرة واحدة لكل اسم. أما التحميلات الفعلية فهي في Partner Center، في سطر ref- متبوعًا بالاسم.</p>
  <form id="login">
    <label for="key">مفتاح الإحصاءات</label>
    <input id="key" type="password" autocomplete="current-password" dir="ltr" required>
    <button type="submit">اعرض الأرقام</button>
    <p class="bad" id="err" aria-live="polite"></p>
  </form>
  <section id="data" hidden>
    <div class="sum">
      <div><b id="t-names">0</b><span>اسم محجوز</span></div>
      <div><b id="t-visits">0</b><span>زائر من الروابط</span></div>
      <div><b id="t-week">0</b><span>زائر في آخر 7 أيام</span></div>
      <div><b id="t-store">0</b><span>ضغطوا تحميل</span></div>
    </div>
    <div class="card wrap">
      <table>
        <thead><tr><th>الاسم</th><th>زوّار</th><th>آخر 7 أيام</th><th>ضغطوا تحميل</th><th>آخر زيارة</th><th>حُجز في</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
    <button class="quiet" id="refresh" type="button">تحديث</button>
    <button class="quiet" id="logout" type="button">خروج</button>
  </section>
</main>
<script>
(function () {
  var K = "dw-stats-key", $ = function (id) { return document.getElementById(id); };
  function cell(tr, text, cls) { var td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); }
  function show(data) {
    var rows = $("rows"), t = { v: 0, w: 0, s: 0 };
    rows.textContent = "";
    data.names.forEach(function (r) {
      var tr = document.createElement("tr");
      cell(tr, r.code, "code"); cell(tr, r.visits, "num"); cell(tr, r.visits7, "num"); cell(tr, r.store, "num");
      cell(tr, r.last_day || "—", "num"); cell(tr, String(r.created_at).slice(0, 10), "num");
      rows.appendChild(tr); t.v += r.visits; t.w += r.visits7; t.s += r.store;
    });
    if (!data.names.length) { var tr = document.createElement("tr"), td = document.createElement("td"); td.colSpan = 6; td.className = "empty"; td.textContent = "لم يحجز أحد اسمًا بعد."; tr.appendChild(td); rows.appendChild(tr); }
    $("t-names").textContent = data.names.length; $("t-visits").textContent = t.v; $("t-week").textContent = t.w; $("t-store").textContent = t.s;
    $("login").hidden = true; $("data").hidden = false;
  }
  function load(key) {
    $("err").textContent = "";
    fetch("/stats.json", { headers: { Authorization: "Bearer " + key } }).then(function (r) {
      if (r.status === 200) return r.json().then(function (d) { try { localStorage.setItem(K, key); } catch (e) {} show(d); });
      try { localStorage.removeItem(K); } catch (e) {}
      $("login").hidden = false; $("data").hidden = true;
      $("err").textContent = r.status === 401 ? "المفتاح غير صحيح." : r.status === 429 ? "محاولات كثيرة. انتظر دقيقة." :
        r.status === 503 ? "لم يُضبط مفتاح بعد. من مجلد worker: npx wrangler secret put STATS_KEY" : "تعذّر جلب الأرقام.";
    }, function () { $("err").textContent = "تعذّر الاتصال."; });
  }
  $("login").addEventListener("submit", function (e) { e.preventDefault(); load($("key").value); });
  $("refresh").addEventListener("click", function () { try { load(localStorage.getItem(K) || ""); } catch (e) {} });
  $("logout").addEventListener("click", function () { try { localStorage.removeItem(K); } catch (e) {} $("key").value = ""; $("data").hidden = true; $("login").hidden = false; });
  try { var saved = localStorage.getItem(K); if (saved) load(saved); } catch (e) {}
})();
</script>
</body>
</html>`;
