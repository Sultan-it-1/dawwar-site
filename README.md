# Dawwar · دوّار — public site

The public pages for Dawwar, a file converter for Windows: the landing page (Arabic at `/`, English at `/en/`) and the
privacy policy that the Microsoft Store links to. GitHub Pages serves this repository (Settings → Pages → Deploy from
a branch: `main`, `/`).

The source is the main (private) Dawwar repository: `docs/PRIVACY.md` and `docs/site/`. Change things there first,
then copy here. `index.html`, `en/index.html` and `assets/` are built there with `node docs/site/_src/build.mjs`, so
they are not edited by hand in this repository.

## Referral links

Anyone can share Dawwar with a link of their own: `https://dawwarapp.com/?ref=CODE` (or `/en/?ref=CODE`), where CODE
is a–z, 0–9 and `-`, 2 to 40 characters. People make their link at https://dawwarapp.com/share/ (Arabic) or
https://dawwarapp.com/en/share/ (English); the owner can make links there too and send them out.

- `assets/ref.js` keeps the code in the visitor's browser for 30 days (the newest link opened wins) and puts
  `cid=ref-CODE` on every Microsoft Store link in place of `dawwarapp-ar` / `dawwarapp-en`. Nothing is sent anywhere
  else: no server, no analytics, no cookie.
- Results: Partner Center → Apps and games → Dawwar → Analytics → Acquisitions → **App page views and conversions by
  campaign ID**. Each `ref-CODE` line shows how many people opened the Store page from that person's link and how many
  got the app. Microsoft counts an install when it happens within 24 hours of the Store-page click (on another device
  only if the same Microsoft account is signed in). The campaign ID can be seen by other developers whose apps were
  installed in the same visit, so codes should be nicknames, not phone numbers or e-mail addresses.

Not made by the build: `assets/ref.js`, `assets/share.js`, `assets/share.css`, `share/index.html` and
`en/share/index.html` live only in this repository. `index.html` and `en/index.html` carry two changes that must also
go into the build source (`docs/site/_src/`), or the next copy from the build drops them:

1. In the language script in `<head>`, the rest of the address goes along when the page switches language:
   `p=new URLSearchParams(location.search),q=p.get("lang")`, then
   `p.delete("lang");p=p.toString();history.replaceState(null,"",location.pathname+(p?"?"+p:"")+location.hash)`, and
   `location.replace("en/"+location.search+location.hash)` (`"../"` on the English page).
2. Before the `site.css` link: `<script src="/assets/ref.js?v=1" defer></script>`.
