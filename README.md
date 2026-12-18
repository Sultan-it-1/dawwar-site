# Dawwar · دوّار — public site

The public pages for Dawwar, a file converter for Windows: the landing page (Arabic at `/`, English at `/en/`) and the
privacy policy that the Microsoft Store links to. GitHub Pages serves this repository (Settings → Pages → Deploy from
a branch: `main`, `/`).

The source is the main (private) Dawwar repository: `docs/PRIVACY.md` and `docs/site/`. Change things there first,
then copy here. `index.html`, `en/index.html` and `assets/` are built there with `node docs/site/_src/build.mjs`, so
they are not edited by hand in this repository.

## Referral links

Anyone can share Dawwar with a link of their own: `https://dawwarapp.com/?ref=CODE` (or `/en/?ref=CODE`), where CODE
is a–z, 0–9 and single dashes, 2 to 40 characters. People reserve their name and get their link at
https://dawwarapp.com/share/ (Arabic) or https://dawwarapp.com/en/share/ (English). A name, once reserved, belongs to
that person: nobody else can reserve it.

- `assets/ref.js` keeps the code in the visitor's browser for 30 days (the newest link opened wins) and puts
  `cid=ref-CODE` on every Microsoft Store link in place of `dawwarapp-ar` / `dawwarapp-en`.
- It also tells the name service, once per browser and name, that someone came by the link ("visit") and, if they
  then pressed a Store link, "store". Only the name and the kind go out: nothing about the visitor, no cookie, no
  identifier. Robots and link previews aren't counted, and only reserved names are stored. If the service is down,
  the page works as before.
- Each person sees their own numbers on the share page, under their link: visitors, visitors in the last 7 days,
  visitors who pressed download. With the name comes a key that only they get (the service keeps its SHA-256 digest);
  their browser keeps it, and a private link, `/share/#k=KEY`, opens the numbers on any other device. The key is in the
  part of the address after `#`, so it never reaches GitHub Pages, and the page takes it out of the address once read.
  A browser that reserved several names lists them, to switch between them.
- Visitors per link, for every name: https://api.dawwarapp.com/stats (asks for the stats key once on each device). For
  each name: visitors, visitors in the last 7 days, visitors who pressed download, the last day with a visit, and a
  button that makes a numbers link for that name to send to its owner: for names reserved before keys existed, or when
  someone lost their link. A new link stops the old one.
- Installs per link: Partner Center → Apps and games → Dawwar → Analytics → Acquisitions → **App page views and
  conversions by campaign ID**. Each `ref-CODE` line shows how many people opened the Store page from that person's
  link and how many got the app. Microsoft counts an install when it happens within 24 hours of the Store-page click
  (on another device only if the same Microsoft account is signed in). The campaign ID can be seen by other developers
  whose apps were installed in the same visit, so codes should be nicknames, not phone numbers or e-mail addresses.

### The name service (`worker/`)

A Cloudflare Worker at `https://api.dawwarapp.com` with a D1 database, both on the free plan. It stores each name with
the time it was reserved, the digest of its key, and a number per name, day and kind (visit, store); nothing about
people. `POST /mine {key}` answers with that name's numbers; `POST /stats/key {code}` (with the stats key) gives a name
a new key. `/share/` asks it
whether a name is free (`GET /names/CODE`) and reserves it (`POST /names`); a name is taken by one atomic insert, so two
people can't get the same one. A few names (dawwar, mihwar, admin, support, official, microsoft…) are kept back.
Per address and minute it takes at most 3 reservations, 30 counts, 10 looks at all the numbers and 20 at one's own. The counts are honest
for ordinary visitors, but someone set on it could still raise a name's visits from many addresses: for rewards, go by
the installs in Partner Center. Jekyll leaves the folder out of the site (`_config.yml`).

Deploy from GitHub (works from a phone): put two repository secrets in Settings → Secrets and variables → Actions:
`CLOUDFLARE_API_TOKEN` (Cloudflare → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template, plus
Account · D1 · Edit and Zone · Zone · Read, for your account and the dawwarapp.com zone) and `STATS_KEY` (the key that
opens /stats; make it long). `.github/workflows/deploy-worker.yml` then deploys whenever `worker/` changes, or from
Actions → Deploy name service → Run workflow.

Or deploy from a PC with Node.js, signed in to the Cloudflare account that holds dawwarapp.com:

```
cd worker
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put STATS_KEY
```

The last command asks for the key that opens https://api.dawwarapp.com/stats: make it long (a phrase of five or
six words); run it again to change the key. The first deploy created the `dawwar-names` database and the
`api.dawwarapp.com` address; each deploy after it keeps that database, and the tables are made on first use.
Check: https://api.dawwarapp.com/names/test answers `{"code":"test","free":false}`.

The names alone: `npm run names`, or Cloudflare dashboard → Storage & databases → D1 → dawwar-names → Console:
`SELECT * FROM names`. To free a name: `DELETE FROM names WHERE code = '…'` (and `DELETE FROM hits WHERE code = '…'`).
To try it all locally: `npx wrangler dev --var "ALLOWED_ORIGINS:http://127.0.0.1:8765" --var "STATS_KEY:any-key"`,
and serve the site on port 8765.

Not made by the build: `404.html` (GitHub Pages shows it for any address without a page; English under `/en/`, else
as the language script decides), `assets/ref.js`, `assets/share.js`, `assets/share.css`, `assets/promo.css`,
`share/index.html`, `en/share/index.html` and `worker/` live only in this repository. `index.html` and `en/index.html`
carry three changes that must also go into the build source (`docs/site/_src/`), or the next copy from the build drops
them:

1. In the language script in `<head>`, the rest of the address goes along when the page switches language:
   `p=new URLSearchParams(location.search),q=p.get("lang")`, then
   `p.delete("lang");p=p.toString();history.replaceState(null,"",location.pathname+(p?"?"+p:"")+location.hash)`, and
   `location.replace("en/"+location.search+location.hash)` (`"../"` on the English page).
2. Before the `site.css` link: `<script src="/assets/ref.js?v=1" defer></script>`; after it,
   `<link rel="stylesheet" href="assets/promo.css?v=1">` (`../assets/` on the English page).
3. Right after the skip link, the strip that leads to the share page: `<a class="promo" href="/share/">…</a>`
   (`/en/share/` on the English page). Copy it whole from the page: a dot, a long text, a short text for phones, and
   "احصل على رابطك" / "Get your link" with an arrow.
