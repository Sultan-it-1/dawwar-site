/* Referral links. Someone shares https://dawwarapp.com/?ref=CODE (CODE: a–z, 0–9 and "-", 2 to 40 characters;
   people reserve their CODE on /share/). This browser keeps the code for 30 days, and every link to the Microsoft
   Store then carries the campaign ID "ref-CODE" in place of the site's own one, so Partner Center → Analytics →
   Acquisitions shows Store-page views and installs for each person's link. The newest link opened wins.

   It also counts, with the name service (worker/, api.dawwarapp.com): one "visit" when a browser comes in by a link,
   and one "store" when it then presses a Store link, each once per browser and name, so that the owner sees how many
   people each link brought even if they never got to the Store. Only the name and the kind are sent: nothing about
   the visitor, no cookie, no identifier. Robots and link previews aren't counted. If the service can't be reached,
   nothing else changes. */
(function () {
  "use strict";
  var KEY = "dw-ref", SENT = "dw-ref-sent", DAYS = 30, CODE = /^[a-z0-9][a-z0-9-]{1,39}$/;
  var HITS = "https://api.dawwarapp.com/hits";
  function clean(s) { s = String(s || "").trim().toLowerCase(); return CODE.test(s) ? s : ""; }

  var fromLink = clean(new URLSearchParams(location.search).get("ref")), code = fromLink;
  try {
    if (code) {
      localStorage.setItem(KEY, JSON.stringify({ c: code, t: Date.now() }));
    } else {
      var saved = JSON.parse(localStorage.getItem(KEY) || "null");
      if (saved && clean(saved.c) && Date.now() - saved.t < DAYS * 864e5) code = saved.c;
      else localStorage.removeItem(KEY);
    }
  } catch (e) { /* storage off: the code in the address, if any, still counts for this visit */ }
  if (!code) return;

  var robot = navigator.webdriver ||
    /bot|crawl|spider|facebookexternalhit|whatsapp|preview|lighthouse/i.test(navigator.userAgent);
  function count(kind) {
    if (robot || !navigator.sendBeacon) return;
    var sent = {};
    try { sent = JSON.parse(localStorage.getItem(SENT) || "{}") || {}; } catch (e) { /* none yet */ }
    var had = String(sent[code] || "");
    if (had.indexOf(kind.charAt(0)) >= 0) return;
    /* A plain-text beacon: no preflight, and it still goes out when a click leaves the page. */
    try { if (!navigator.sendBeacon(HITS, JSON.stringify({ code: code, kind: kind }))) return; } catch (e) { return; }
    sent[code] = had + kind.charAt(0);
    try { localStorage.setItem(SENT, JSON.stringify(sent)); } catch (e) { /* counted again next time: fine */ }
  }
  if (fromLink) count("visit");

  function tag(a) {
    try {
      var u = new URL(a.href);
      if (u.hostname !== "apps.microsoft.com") return false;
      u.searchParams.set("cid", "ref-" + code);
      if (a.href !== u.href) a.href = u.href;
      return true;
    } catch (e) { return false; /* not a URL we know */ }
  }
  function tagAll() { Array.prototype.forEach.call(document.querySelectorAll('a[href*="apps.microsoft.com"]'), tag); }
  /* Links shown later (or changed by other scripts) are tagged at the moment they are used. */
  function onUse(e) {
    var a = e.target && e.target.closest && e.target.closest("a[href]");
    /* A press counts as going to the Store: a click or a middle click, not a right click. */
    if (a && tag(a) && (e.type === "click" || (e.type === "auxclick" && e.button === 1))) count("store");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tagAll);
  else tagAll();
  document.addEventListener("click", onUse, true);
  document.addEventListener("auxclick", onUse, true);
  document.addEventListener("contextmenu", onUse, true);
})();
