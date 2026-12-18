/* /share/ and /en/share/: turn a name into a referral link (see ref.js) and offer ways to send it.
   The page's words are in #share-data, so this file serves both languages. */
(function () {
  "use strict";
  var t = JSON.parse(document.getElementById("share-data").textContent);
  var MINE = "dw-my-ref";
  var $ = function (id) { return document.getElementById(id); };
  var input = $("name"), hint = $("hint"), out = $("out"), link = $("link"), copy = $("copy");

  /* "Sara Design" → "sara-design". Only a–z, 0–9 and "-", as ref.js accepts. */
  function toCode(s) {
    return String(s).trim().toLowerCase()
      .replace(/[\s_.]+/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "");
  }

  function say(text, bad) { hint.textContent = text; hint.classList.toggle("is-bad", !!bad); }

  function update() {
    var raw = input.value, code = toCode(raw);
    if (code.length < 2) {
      out.hidden = true;
      if (!raw.trim()) say(t.rules);
      else if (/[\u0600-\u06FF]/.test(raw) && !code) say(t.needLatin, true);
      else say(t.tooShort, true);
      return;
    }
    var url = t.base + "?ref=" + code, msg = t.msg + "\n" + url;
    link.textContent = url;
    $("wa").href = "https://wa.me/?text=" + encodeURIComponent(msg);
    $("x").href = "https://x.com/intent/tweet?text=" + encodeURIComponent(t.msg) + "&url=" + encodeURIComponent(url);
    $("tg").href = "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(t.msg);
    out.hidden = false;
    say(code === raw.trim() ? t.ok : t.yourCode.replace("{0}", code));
    try { localStorage.setItem(MINE, code); } catch (e) { /* not kept: fine */ }
  }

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
  try { var mine = localStorage.getItem(MINE); if (mine && !input.value) input.value = mine; } catch (e) { /* none */ }
  update();
})();
