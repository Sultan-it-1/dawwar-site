/* Referral links. Someone shares https://dawwarapp.com/?ref=CODE (CODE: a–z, 0–9 and "-", 2 to 40 characters).
   This browser keeps the code for 30 days, and every link to the Microsoft Store then carries the campaign ID
   "ref-CODE" in place of the site's own one. Partner Center → Analytics → Acquisitions shows page views and
   installs by campaign ID, so each person's link has its own line there. The code goes nowhere else: no server,
   no analytics, no cookie. The newest link opened wins. Links are made on /share/ (and /en/share/). */
(function () {
  "use strict";
  var KEY = "dw-ref", DAYS = 30, CODE = /^[a-z0-9][a-z0-9-]{1,39}$/;
  function clean(s) { s = String(s || "").trim().toLowerCase(); return CODE.test(s) ? s : ""; }

  var code = clean(new URLSearchParams(location.search).get("ref"));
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

  function tag(a) {
    try {
      var u = new URL(a.href);
      if (u.hostname !== "apps.microsoft.com") return;
      u.searchParams.set("cid", "ref-" + code);
      if (a.href !== u.href) a.href = u.href;
    } catch (e) { /* not a URL we know */ }
  }
  function tagAll() { Array.prototype.forEach.call(document.querySelectorAll('a[href*="apps.microsoft.com"]'), tag); }
  /* Links shown later (or changed by other scripts) are tagged at the moment they are used. */
  function onUse(e) { var a = e.target && e.target.closest && e.target.closest("a[href]"); if (a) tag(a); }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tagAll);
  else tagAll();
  document.addEventListener("click", onUse, true);
  document.addEventListener("auxclick", onUse, true);
  document.addEventListener("contextmenu", onUse, true);
})();
