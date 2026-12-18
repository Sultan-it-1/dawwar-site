/* /share/ and /en/share/: reserve a name and get a referral link for it (see ref.js).
   The name is reserved with the service in /worker (api.dawwarapp.com), first come first served, so one name belongs
   to one person. This browser remembers the name it reserved and shows its link again next time.
   The page's words are in #share-data, so this file serves both languages. */
(function () {
  "use strict";
  var t = JSON.parse(document.getElementById("share-data").textContent);
  var MINE = "dw-my-name";
  var $ = function (id) { return document.getElementById(id); };
  var input = $("name"), hint = $("hint"), claim = $("claim"), out = $("out"), link = $("link"), copy = $("copy");
  var mine = "", asked = 0, timer = 0;

  try { mine = localStorage.getItem(MINE) || ""; localStorage.removeItem("dw-my-ref"); } catch (e) { /* none */ }

  /* "Sara Design" → "sara-design". Only a–z, 0–9 and single dashes, as the service accepts. */
  function toCode(s) {
    return String(s).trim().toLowerCase()
      .replace(/[\s_.]+/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "");
  }

  function say(text, kind) {
    hint.textContent = text;
    hint.classList.toggle("is-bad", kind === "bad");
    hint.classList.toggle("is-good", kind === "good");
  }
  function showClaim(on, enabled) {
    claim.hidden = !on;
    claim.disabled = !enabled;
    claim.textContent = t.claim;
  }

  function showLink(code) {
    var url = t.base + "?ref=" + code, msg = t.msg + "\n" + url;
    link.textContent = url;
    $("wa").href = "https://wa.me/?text=" + encodeURIComponent(msg);
    $("x").href = "https://x.com/intent/tweet?text=" + encodeURIComponent(t.msg) + "&url=" + encodeURIComponent(url);
    $("tg").href = "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(t.msg);
    out.hidden = false;
  }

  function api(method, path, body) {
    return fetch(t.api + path, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) { data.status = r.status; return data; });
    });
  }

  function update() {
    var raw = input.value, code = toCode(raw), my = ++asked;
    clearTimeout(timer);
    out.hidden = true;
    if (code.length < 2) {
      showClaim(true, false);
      if (!raw.trim()) say(t.rules);
      else if (/[\u0600-\u06FF]/.test(raw) && !code) say(t.needLatin, "bad");
      else say(t.tooShort, "bad");
      return;
    }
    if (code === mine) {
      showClaim(false);
      showLink(code);
      say(t.yours, "good");
      return;
    }
    var shown = code === raw.trim() ? "" : " " + t.asCode.replace("{0}", code);
    showClaim(true, false);
    say(t.checking + shown);
    timer = setTimeout(function () {
      api("GET", "/names/" + code).then(function (r) {
        if (my !== asked) return;
        if (r.status === 200 && r.free) { say(t.free + shown, "good"); showClaim(true, true); }
        else if (r.status === 200) { say(t.taken, "bad"); showClaim(true, false); }
        else { say(t.offline, "bad"); showClaim(true, true); }
      }, function () {
        if (my !== asked) return;
        say(t.offline, "bad"); showClaim(true, true);
      });
    }, 300);
  }

  claim.addEventListener("click", function () {
    var code = toCode(input.value), my = ++asked;
    if (code.length < 2) return;
    claim.disabled = true;
    claim.textContent = t.claiming;
    api("POST", "/names", { code: code }).then(function (r) {
      if (my !== asked) return;
      if (r.status === 201) {
        mine = code;
        try { localStorage.setItem(MINE, code); } catch (e) { /* shown now, not remembered */ }
        showClaim(false);
        showLink(code);
        say(t.reserved, "good");
      } else if (r.status === 409) { say(t.taken, "bad"); showClaim(true, false); }
      else if (r.status === 429) { say(t.slow, "bad"); showClaim(true, true); }
      else { say(t.offline, "bad"); showClaim(true, true); }
    }, function () {
      if (my !== asked) return;
      say(t.offline, "bad"); showClaim(true, true);
    });
  });

  function copied() {
    copy.textContent = t.copied;
    clearTimeout(copied.timer);
    copied.timer = setTimeout(function () { copy.textContent = t.copy; }, 1800);
  }
  copy.addEventListener("click", function () {
    var text = link.textContent;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(copied, fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { if (document.execCommand("copy")) copied(); } catch (e) { /* the link stays on screen to copy by hand */ }
      ta.remove();
    }
  });

  if (navigator.share) {
    $("native").hidden = false;
    $("native").addEventListener("click", function () {
      navigator.share({ title: t.title, text: t.msg, url: link.textContent }).catch(function () {});
    });
  }

  input.addEventListener("input", update);
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !claim.hidden && !claim.disabled) claim.click(); });
  if (mine && !input.value) input.value = mine;
  update();
})();
