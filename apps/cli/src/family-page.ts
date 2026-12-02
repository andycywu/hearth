/**
 * The family page itself: one file, no build, nothing fetched from anywhere but the box that served it.
 *
 * It is written for a phone held by someone who is worried and in a hurry: one sentence about the television, one
 * button, and what happened lately. The sentences come from the box, in the household's language; only the page's
 * own labels follow the phone's.
 */
export const FAMILY_PAGE = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Hearth</title>
<style>
:root { color-scheme: light dark; --bg: #f6f4f0; --card: #ffffff; --ink: #1d1b18; --soft: #6b665e; --line: #e2ddd4; --go: #b4531a; --go-ink: #ffffff; --good: #2f6b3a; --bad: #a3341f; }
@media (prefers-color-scheme: dark) { :root { --bg: #171614; --card: #22201d; --ink: #f1ede6; --soft: #a59e92; --line: #38342e; --go: #e0803f; --go-ink: #1a1207; --good: #7fc48c; --bad: #f08a72; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.55 system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif; }
main { max-width: 34rem; margin: 0 auto; padding: 1.25rem 1.1rem 3rem; }
h1 { font-size: 1.05rem; font-weight: 600; margin: 0 0 1rem; color: var(--soft); letter-spacing: .02em; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 1.1rem 1.1rem 1.2rem; margin-bottom: 1rem; }
#sentence { font-size: 1.3rem; line-height: 1.5; margin: 0; overflow-wrap: anywhere; }
#sentence.good { border-left: 4px solid var(--good); padding-left: .8rem; }
#sentence.bad { border-left: 4px solid var(--bad); padding-left: .8rem; }
.when { color: var(--soft); font-size: .85rem; margin: .7rem 0 0; }
button { width: 100%; font: inherit; font-size: 1.15rem; font-weight: 600; padding: .95rem 1rem; border-radius: 12px; border: 0; background: var(--go); color: var(--go-ink); }
button:disabled { opacity: .45; }
button.quiet { background: transparent; color: var(--soft); font-size: .9rem; font-weight: 400; padding: .6rem; text-decoration: underline; }
#answer { margin: 1rem 0 0; overflow-wrap: anywhere; }
label { display: block; font-size: .9rem; color: var(--soft); margin: .9rem 0 .3rem; }
input { width: 100%; font: inherit; font-size: 1.2rem; padding: .7rem .8rem; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); }
#code { letter-spacing: .3em; font-variant-numeric: tabular-nums; }
.note { color: var(--soft); font-size: .9rem; margin: .9rem 0 0; }
.error { color: var(--bad); margin: .9rem 0 0; min-height: 1.5em; }
h2 { font-size: .9rem; font-weight: 600; color: var(--soft); margin: 0 0 .5rem; }
ol { list-style: none; margin: 0; padding: 0; }
li { padding: .65rem 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
li:first-child { border-top: 0; padding-top: 0; }
li small { display: block; color: var(--soft); font-size: .82rem; }
[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1 id="title"></h1>

  <section id="pairing" class="card" hidden>
    <p id="pair-how" style="margin:0"></p>
    <label for="name" id="name-label"></label>
    <input id="name" maxlength="20" autocomplete="given-name">
    <label for="code" id="code-label"></label>
    <input id="code" inputmode="numeric" maxlength="7" autocomplete="one-time-code">
    <p class="error" id="pair-error" role="alert"></p>
    <button id="pair"></button>
    <p class="note" id="pair-note"></p>
  </section>

  <section id="home" hidden>
    <div class="card">
      <p id="sentence" aria-live="polite"></p>
      <p class="when" id="when"></p>
    </div>
    <div class="card">
      <button id="fix"></button>
      <p id="answer" aria-live="polite" hidden></p>
      <p class="note" id="fix-note"></p>
    </div>
    <div class="card" id="events-card" hidden>
      <h2 id="events-title"></h2>
      <ol id="events"></ol>
    </div>
    <button class="quiet" id="leave"></button>
  </section>
</main>
<script>
(function () {
  "use strict";
  var zh = /^zh/i.test(navigator.language || "zh");
  var T = zh ? {
    title: "Hearth · 家裡的電視",
    how: "請家裡的人對 Hearth 說「配對手機」。它會念出一組六位數的號碼，電視上也會顯示。",
    name: "你的名字（Hearth 會在客廳說出來）", code: "配對號碼", pair: "配對",
    pairNote: "這支手機只能看電視的狀態，和按「把電視修好」。它看不到家人在看什麼，也聽不到客廳的聲音。",
    fix: "把電視修好", fixing: "正在處理…", reading: "正在讀電視…",
    fixNote: "按下去之後，Hearth 會把電視轉回平常看電視的畫面、打開聲音，並在客廳說出是你按的。",
    cantFix: "Hearth 還不知道這個家看電視是哪個畫面，所以這個按鈕現在不能用。",
    events: "最近", home: "家裡", leave: "取消這支手機的配對", read: "讀取時間 ",
    lost: "連不到 Hearth。這個頁面只有在家裡的 Wi-Fi 上才打得開。", busy: "Hearth 正在處理另一次修復，請等一下。", failed: "沒有成功：",
    refused: { "no-code": "Hearth 現在沒有在等配對。請家裡的人先對它說「配對手機」。", expired: "這組號碼過期了。請家裡的人再說一次「配對手機」。", wrong: "號碼不對，請再看一次。", locked: "錯太多次了，這組號碼作廢。請家裡的人再說一次「配對手機」。", name: "請填一個名字，20 個字以內，不要有符號。" }
  } : {
    title: "Hearth · the television at home",
    how: "Ask someone at home to tell Hearth \\"pair a phone\\". It says a six-digit number aloud and shows it on the television.",
    name: "Your name (Hearth says it aloud in the living room)", code: "Pairing number", pair: "Pair",
    pairNote: "This phone can only see how the television is, and press \\"Fix the television\\". It cannot see what anyone is watching or hear the room.",
    fix: "Fix the television", fixing: "Working…", reading: "Reading the television…",
    fixNote: "Hearth puts the set back on the picture the house normally watches, turns the sound on, and says aloud in the living room that you pressed this.",
    cantFix: "Hearth does not know yet which picture is television in this house, so this button cannot be used.",
    events: "Lately", home: "At home", leave: "Unpair this phone", read: "Read at ",
    lost: "Hearth can't be reached. This page only opens on the home Wi-Fi.", busy: "Hearth is in the middle of another fix. Give it a moment.", failed: "That didn't work: ",
    refused: { "no-code": "Hearth isn't waiting to pair. Ask someone at home to tell it \\"pair a phone\\" first.", expired: "That number has expired. Ask for a new one.", wrong: "That isn't the number. Look again.", locked: "Too many wrong tries; that number is void. Ask for a new one.", name: "Give a name: up to 20 characters, letters and digits only." }
  };
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "hearth.family.token";
  var token = null;
  try { token = localStorage.getItem(KEY); } catch (e) { /* a private window: paired for as long as the page is open */ }

  $("title").textContent = T.title; document.title = T.title;
  $("pair-how").textContent = T.how; $("name-label").textContent = T.name; $("code-label").textContent = T.code;
  $("pair").textContent = T.pair; $("pair-note").textContent = T.pairNote; $("fix").textContent = T.fix;
  $("fix-note").textContent = T.fixNote; $("events-title").textContent = T.events; $("leave").textContent = T.leave;
  document.documentElement.lang = zh ? "zh-Hant" : "en";

  function call(method, path, body) {
    var headers = {};
    if (token) headers.authorization = "Bearer " + token;
    if (body) headers["content-type"] = "application/json";
    return fetch(path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); });
  }
  function clock(iso) { var d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString(zh ? "zh-TW" : undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
  function show(paired) { $("pairing").hidden = paired; $("home").hidden = !paired; }
  function unpair() { token = null; try { localStorage.removeItem(KEY); } catch (e) {} show(false); }

  function paint(data) {
    var s = data.state;
    var el = $("sentence");
    el.textContent = s.sentence;
    el.className = s.ok === true ? "good" : s.ok === false ? "bad" : "";
    $("when").textContent = T.read + clock(s.at);
    if (!busy) { $("fix").disabled = !s.canFix; $("fix-note").textContent = s.canFix ? T.fixNote : T.cantFix; }
    var list = $("events"); list.textContent = "";
    (data.events || []).forEach(function (e) {
      var li = document.createElement("li"), small = document.createElement("small");
      small.textContent = clock(e.at) + " · " + (e.by === null ? T.home : e.by);
      li.appendChild(small); li.appendChild(document.createTextNode(e.text)); list.appendChild(li);
    });
    $("events-card").hidden = !(data.events && data.events.length);
  }

  var busy = false, timer = null;
  function refresh() {
    if (!token || busy || document.hidden) return;
    call("GET", "/api/state").then(function (r) {
      if (r.status === 401) return unpair();
      if (r.status === 200) paint(r.body);
    }).catch(function () { $("sentence").textContent = T.lost; $("sentence").className = ""; });
  }

  $("pair").addEventListener("click", function () {
    $("pair-error").textContent = "";
    call("POST", "/api/pair", { name: $("name").value, code: $("code").value }).then(function (r) {
      if (r.status !== 200) { $("pair-error").textContent = T.refused[r.body.refused] || T.lost; return; }
      token = r.body.token; try { localStorage.setItem(KEY, token); } catch (e) {}
      $("code").value = ""; show(true); $("sentence").textContent = T.reading; refresh();
    }).catch(function () { $("pair-error").textContent = T.lost; });
  });

  $("fix").addEventListener("click", function () {
    busy = true; $("fix").disabled = true; $("fix").textContent = T.fixing; $("answer").hidden = true;
    call("POST", "/api/fix").then(function (r) {
      if (r.status === 401) return unpair();
      $("answer").hidden = false;
      if (r.status === 200) { $("answer").textContent = r.body.text; busy = false; paint(r.body); }
      else $("answer").textContent = r.status === 409 ? T.busy : T.failed + (r.body.error || r.status);
    }).catch(function () { $("answer").hidden = false; $("answer").textContent = T.lost; })
      .then(function () { busy = false; $("fix").textContent = T.fix; refresh(); });
  });

  $("leave").addEventListener("click", function () {
    // The box forgets this phone too. If it cannot be reached the phone forgets anyway; the box is told at home ("forget all phones").
    call("POST", "/api/leave").catch(function () {}).then(unpair);
  });
  document.addEventListener("visibilitychange", refresh);
  show(Boolean(token));
  if (token) { $("sentence").textContent = T.reading; refresh(); }
  timer = setInterval(refresh, 5000);
})();
</script>
</body>
</html>
`;
