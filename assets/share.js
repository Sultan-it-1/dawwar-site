/* /share/ and /en/share/: reserve a name and get a referral link for it (see ref.js).
   The name is reserved with the service in /worker (api.dawwarapp.com), first come first served, so one name belongs
   to one person. With the name comes a key that only this person gets: it shows how many came to the site by their
   link. This browser keeps the names it reserved and their keys, and a private link (/share/#k=KEY) opens the numbers
   on any other device. The page's words are in #share-data, so this file serves both languages. */
(function () {
  "use strict";
  var t = JSON.parse(document.getElementById("share-data").textContent);
  var KEYS = "dw-my-keys", LAST = "dw-my-name", KEY = /^[A-Za-z0-9_-]{24}$/;
  var $ = function (id) { return document.getElementById(id); };
  var input = $("name"), hint = $("hint"), claim = $("claim"), out = $("out"), link = $("link"), copy = $("copy");
  var keys = {}, last = "", asked = 0, timer = 0, shownFor = "";

  /* keys: name → its key, or "" for a name reserved here before keys existed. */
  try {
    var kept = JSON.parse(localStorage.getItem(KEYS) || "{}");
    if (kept && typeof kept === "object" && !Array.isArray(kept)) {
      Object.keys(kept).forEach(function (c) { if (typeof kept[c] === "string") keys[c] = kept[c]; });
    }
    last = localStorage.getItem(LAST) || "";
    if (last && !(last in keys)) keys[last] = "";
    localStorage.removeItem("dw-my-ref");
  } catch (e) { /* nothing kept */ }
  function remember() {
    try { localStorage.setItem(KEYS, JSON.stringify(keys)); localStorage.setItem(LAST, last); } catch (e) { /* shown now only */ }
  }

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

  function api(method, path, body) {
    return fetch(t.api + path, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) { data.status = r.status; return data; });
    });
  }

  function showLink(code) {
    var url = t.base + "?ref=" + code, msg = t.msg + "\n" + url;
    link.textContent = url;
    $("wa").href = "https://wa.me/?text=" + encodeURIComponent(msg);
    $("x").href = "https://x.com/intent/tweet?text=" + encodeURIComponent(t.msg) + "&url=" + encodeURIComponent(url);
    $("tg").href = "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(t.msg);
    out.hidden = false;
    showNumbers(code);
  }

  /* The numbers of a name reserved here: from the service, with this browser's key for it. */
  function showNumbers(code) {
    var key = keys[code];
    shownFor = code;
    $("nokey").hidden = key !== "";
    $("stats").hidden = !key;
    if (!key) return;
    $("keylink").textContent = t.share + "#k=" + key;
    api("POST", "/mine", { key: key }).then(function (r) {
      if (shownFor !== code) return;
      if (r.status === 200) {
        $("n-visits").textContent = r.visits; $("n-week").textContent = r.visits7; $("n-store").textContent = r.store;
      } else if (r.status === 404 && r.error === "key") {
        /* The owner of the site gave this name a new key: this one no longer opens it. */
        keys[code] = ""; remember();
        $("stats").hidden = true; $("nokey").hidden = false;
      }
    }, function () { /* the numbers stay as they were; the link still works */ });
  }

  /* The names this browser reserved, to switch between them. */
  function listMine() {
    var names = Object.keys(keys), box = $("mynames");
    box.textContent = "";
    box.hidden = names.length < 2;
    if (box.hidden) return;
    box.appendChild(document.createTextNode(t.myNames + " "));
    names.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "refer__chip"; b.textContent = c; b.dir = "ltr";
      b.addEventListener("click", function () { input.value = c; update(); });
      box.appendChild(b);
    });
  }

  function update() {
    var raw = input.value, code = toCode(raw), my = ++asked;
    clearTimeout(timer);
    out.hidden = true; shownFor = "";
    if (code.length < 2) {
      showClaim(true, false);
      if (!raw.trim()) say(t.rules);
      else if (/[\u0600-\u06FF]/.test(raw) && !code) say(t.needLatin, "bad");
      else say(t.tooShort, "bad");
      return;
    }
    if (code in keys) {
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
        keys[code] = KEY.test(r.key || "") ? r.key : "";
        last = code;
        remember();
        showClaim(false);
        showLink(code);
        listMine();
        say(t.reserved, "good");
      } else if (r.status === 409) { say(t.taken, "bad"); showClaim(true, false); }
      else if (r.status === 429) { say(t.slow, "bad"); showClaim(true, true); }
      else { say(t.offline, "bad"); showClaim(true, true); }
    }, function () {
      if (my !== asked) return;
      say(t.offline, "bad"); showClaim(true, true);
    });
  });

  function copyText(text, button, label) {
    function done() {
      button.textContent = t.copied;
      clearTimeout(button.copiedTimer);
      button.copiedTimer = setTimeout(function () { button.textContent = label; }, 1800);
    }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { if (document.execCommand("copy")) done(); } catch (e) { /* the text stays on screen to copy by hand */ }
      ta.remove();
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  copy.addEventListener("click", function () { copyText(link.textContent, copy, t.copy); });
  $("keycopy").addEventListener("click", function () { copyText($("keylink").textContent, $("keycopy"), t.copyKey); });

  if (navigator.share) {
    $("native").hidden = false;
    $("native").addEventListener("click", function () {
      navigator.share({ title: t.title, text: t.msg, url: link.textContent }).catch(function () {});
    });
  }

  input.addEventListener("input", update);
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !claim.hidden && !claim.disabled) claim.click(); });

  /* Opened by a private numbers link: keep its key here, take it out of the address, and show that name. */
  var opened = /(?:^#|&)k=([A-Za-z0-9_-]{24})(?:&|$)/.exec(location.hash);
  if (opened) {
    history.replaceState(null, "", location.pathname + location.search);
    input.value = "";
    say(t.opening);
    api("POST", "/mine", { key: opened[1] }).then(function (r) {
      if (r.status === 200 && r.code) {
        keys[r.code] = opened[1]; last = r.code; remember();
        input.value = r.code; listMine(); update();
      } else if (r.status === 404 && r.error === "key") say(t.badKey, "bad");
      else say(t.offline, "bad");
    }, function () { say(t.offline, "bad"); });
  } else {
    if (last && !input.value) input.value = last;
    listMine();
    update();
  }
})();
