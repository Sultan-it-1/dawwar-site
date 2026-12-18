/* The service behind dawwarapp.com's referral links (see assets/ref.js and /share/).

   Names, first come first served, so that a name belongs to one person:
   GET  /names/CODE              → 200 {code, free}          is the name still free?
   POST /names  {"code"}         → 201 {code}                reserved for you
                                   409 {error: "taken"}      someone has it (or it is kept back)
                                   400 {error: "invalid"}    not a–z, 0–9 and single dashes, 2 to 40 characters
                                   429 {error: "slow"}       too many tries from one address
                                   403 {error: "origin"}     only the site's own pages may call it

   Each reservation comes with a key that only its owner gets (kept here as a digest), so they can see their own numbers:
   POST /mine   {"key"}          → 200 {code, visits, visits7, store, last_day, created_at}
                                   404 {error: "key"}        no name has this key

   Counts, for reserved names only:
   POST /hits   {"code", "kind"} → 204                       kind "visit": came to the site by the link;
                                                             kind "store": pressed a Microsoft Store link.
                                                             The site sends each once per browser and name.

   The numbers, for the owner (key set with: npx wrangler secret put STATS_KEY):
   GET  /stats                   → a page that asks for the key and shows the table
   GET  /stats.json              → the table, with "Authorization: Bearer KEY"
   POST /stats/key {"code"}      → 200 {code, key, link}     a new key for a name (the old one stops working), for a name
                                                             reserved before keys existed or whose owner lost theirs

   Stored: each name with the time it was reserved, the digest of its key, and a number per name, day and kind.
   Nothing about the people: no address, no cookie, no identifier. */

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/* Names nobody can reserve, so that no one passes for the app or its maker. */
const KEPT = new Set([
  "dawwar", "dawwarapp", "mihwar", "admin", "administrator", "support", "help", "official", "team", "staff",
  "owner", "developer", "microsoft", "store", "test", "api", "www", "mail", "ref", "share", "null", "undefined",
]);
const KINDS = new Set(["visit", "store"]);
const KEY = /^[A-Za-z0-9_-]{24}$/;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS names (code TEXT PRIMARY KEY, " +
    "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))",
  "CREATE TABLE IF NOT EXISTS hits (code TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, " +
    "n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (code, day, kind))",
  "CREATE TABLE IF NOT EXISTS owners (code TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE)",
];
/* A name's numbers; ?1 is the first day of the last seven. */
const TOTALS =
  "SELECT n.code, n.created_at, " +
  "COALESCE(SUM(CASE WHEN h.kind = 'visit' THEN h.n END), 0) AS visits, " +
  "COALESCE(SUM(CASE WHEN h.kind = 'visit' AND h.day >= ?1 THEN h.n END), 0) AS visits7, " +
  "COALESCE(SUM(CASE WHEN h.kind = 'store' THEN h.n END), 0) AS store, " +
  "MAX(h.day) AS last_day ";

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

/* 18 random bytes, 24 characters that are safe in a link. */
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}
async function digest(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/* Gives the name a new key, in place of any old one, and returns it. Only the digest is kept. */
async function giveKey(env, code) {
  const key = newKey();
  await withTables(env, async () => env.DB.prepare(
    "INSERT INTO owners (code, key_hash) VALUES (?1, ?2) ON CONFLICT (code) DO UPDATE SET key_hash = excluded.key_hash"
  ).bind(code, await digest(key)).run());
  return key;
}
const weekStart = () => new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);

/* Compares digests, so the time taken says nothing about how much of the key was right. */
async function sameKey(given, wanted) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, wanted].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

/* The owner of the site: null when the request carries the stats key, else the answer to send. */
async function notOwner(request, env) {
  if (!env.STATS_KEY) return reply(503, { error: "no-key" });
  if (!(await underLimit(env.STATS, "stats:" + ip(request)))) return reply(429, { error: "slow" });
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!given || !(await sameKey(given, env.STATS_KEY))) return reply(401, { error: "key" });
  return null;
}

async function stats(request, env) {
  const refused = await notOwner(request, env);
  if (refused) return refused;
  const { results } = await withTables(env, () => env.DB.prepare(
    TOTALS + ", (SELECT COUNT(*) FROM owners o WHERE o.code = n.code) AS has_key " +
    "FROM names n LEFT JOIN hits h ON h.code = n.code " +
    "GROUP BY n.code ORDER BY visits DESC, n.created_at"
  ).bind(weekStart()).all());
  return reply(200, { today: new Date().toISOString().slice(0, 10), names: results });
}

/* The owner of the site hands someone a key for their name, as a link to their numbers. */
async function ownerKey(request, env) {
  const refused = await notOwner(request, env);
  if (refused) return refused;
  const code = String((await readJson(request)).code || "").toLowerCase();
  if (!valid(code)) return reply(400, { error: "invalid" });
  const row = await withTables(env, () => env.DB.prepare("SELECT 1 FROM names WHERE code = ?").bind(code).first());
  if (!row) return reply(404, { error: "no-name" });
  const key = await giveKey(env, code);
  const site = String(env.ALLOWED_ORIGINS || "").split(",")[0].trim() || "https://dawwarapp.com";
  return reply(200, { code, key, link: site + "/share/#k=" + key });
}

/* Someone's own numbers, for the key they got with their name. */
async function mine(request, env, origin) {
  if (!(await underLimit(env.MINE, ip(request)))) return reply(429, { error: "slow" }, origin);
  const key = String((await readJson(request)).key || "");
  if (!KEY.test(key)) return reply(404, { error: "key" }, origin);
  const row = await withTables(env, async () => env.DB.prepare(
    TOTALS + "FROM owners o JOIN names n ON n.code = o.code LEFT JOIN hits h ON h.code = n.code " +
    "WHERE o.key_hash = ?2 GROUP BY n.code"
  ).bind(weekStart(), await digest(key)).first());
  return row ? reply(200, row, origin) : reply(404, { error: "key" }, origin);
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
    if (pathname === "/stats/key" && request.method === "POST") return ownerKey(request, env);
    if (pathname === "/mine" && request.method === "POST") return mine(request, env, origin);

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
      if (result.meta.changes !== 1) return reply(409, { error: "taken" }, origin);
      /* The name is theirs either way; without a key they ask the site's owner for one (POST /stats/key). */
      let key = "";
      try { key = await giveKey(env, code); } catch (e) { console.error("key for " + code, e); }
      return reply(201, key ? { code, key } : { code }, origin);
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
  td button { margin: 0; padding: 6px 12px; font-size: 13.5px; }
  .keyout { margin: 14px 0 0; padding: 14px 16px; border-radius: 14px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); }
  .keyout code { display: block; margin-top: 6px; color: var(--sky); font-family: ui-monospace, Consolas, monospace; overflow-wrap: anywhere; user-select: all; }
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
        <thead><tr><th>الاسم</th><th>زوّار</th><th>آخر 7 أيام</th><th>ضغطوا تحميل</th><th>آخر زيارة</th><th>حُجز في</th><th>رابط أرقامه</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
    <div class="keyout" id="keyout" hidden><span id="keytext"></span><code id="keylink" dir="ltr"></code></div>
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
      var td = document.createElement("td"), b = document.createElement("button");
      b.type = "button"; b.className = "quiet"; b.textContent = r.has_key ? "رابط جديد" : "أنشئ رابطًا";
      b.addEventListener("click", function () { giveKey(r.code, r.has_key); });
      td.appendChild(b); tr.appendChild(td);
      rows.appendChild(tr); t.v += r.visits; t.w += r.visits7; t.s += r.store;
    });
    if (!data.names.length) { var tr = document.createElement("tr"), td = document.createElement("td"); td.colSpan = 7; td.className = "empty"; td.textContent = "لم يحجز أحد اسمًا بعد."; tr.appendChild(td); rows.appendChild(tr); }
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
  /* A link that opens one name's numbers, to send to whoever reserved it. A new one stops the old one. */
  function giveKey(code, had) {
    if (had && !confirm("رابط أرقام " + code + " القديم سيتوقف. تكمل؟")) return;
    var key = ""; try { key = localStorage.getItem(K) || ""; } catch (e) {}
    fetch("/stats/key", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify({ code: code }) })
      .then(function (r) { return r.json().then(function (d) { d.status = r.status; return d; }); })
      .then(function (d) {
        if (d.status !== 200) { $("keytext").textContent = d.status === 429 ? "محاولات كثيرة. انتظر دقيقة." : "تعذّر إنشاء الرابط."; $("keylink").textContent = ""; $("keyout").hidden = false; return; }
        $("keylink").textContent = d.link; $("keyout").hidden = false;
        $("keytext").textContent = "رابط أرقام " + code + ". أرسله له وحده: من يفتحه يرى أرقام هذا الاسم.";
        if (navigator.clipboard) navigator.clipboard.writeText(d.link).then(function () { $("keytext").textContent += " (نسخته لك)"; }, function () {});
        load(key);
      }, function () { $("keytext").textContent = "تعذّر الاتصال."; $("keyout").hidden = false; });
  }
  $("login").addEventListener("submit", function (e) { e.preventDefault(); load($("key").value); });
  $("refresh").addEventListener("click", function () { try { load(localStorage.getItem(K) || ""); } catch (e) {} });
  $("logout").addEventListener("click", function () { try { localStorage.removeItem(K); } catch (e) {} $("key").value = ""; $("data").hidden = true; $("login").hidden = false; });
  try { var saved = localStorage.getItem(K); if (saved) load(saved); } catch (e) {}
})();
</script>
</body>
</html>`;
