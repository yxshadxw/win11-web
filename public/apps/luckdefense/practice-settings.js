// 혼자 연습 설정: 난이도와 레인 수를 고르고 localStorage에 기억합니다.
// 게임 번들은 이 값을 window.__ldPractice 로 읽어 연습 게임을 만듭니다.
(function () {
  var KEY = "lucky-defense/practice";
  var DIFFICULTIES = [
    { id: "easy", label: "쉬움" },
    { id: "normal", label: "보통" },
    { id: "hard", label: "어려움" },
  ];
  var LANES = [1, 4];

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || "{}");
      var difficulty = DIFFICULTIES.some(function (d) { return d.id === raw.difficulty; }) ? raw.difficulty : "normal";
      return { difficulty: difficulty, lanes: raw.lanes === 4 ? 4 : 1, open: raw.open !== false };
    } catch (e) {
      return { difficulty: "normal", lanes: 1, open: true };
    }
  }

  var state = load();
  var root = null;
  var mounted = false;

  function publish() {
    window.__ldPractice = { difficulty: state.difficulty, lanes: state.lanes };
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {}
    publish();
    render();
  }

  function pill(label, active, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("aria-pressed", active ? "true" : "false");
    b.style.cssText =
      "font:inherit;font-size:12px;line-height:1;padding:7px 10px;border-radius:999px;cursor:pointer;" +
      "border:1px solid " + (active ? "rgba(124,232,196,.85)" : "rgba(148,170,198,.28)") + ";" +
      "background:" + (active ? "rgba(124,232,196,.18)" : "rgba(255,255,255,.04)") + ";" +
      "color:" + (active ? "#b8ffe6" : "#c8d5e6") + ";transition:background .15s,border-color .15s;";
    b.addEventListener("click", onClick);
    return b;
  }

  function row(title, nodes) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:8px;";
    var t = document.createElement("span");
    t.textContent = title;
    t.style.cssText = "font-size:11px;color:#8fa3bb;min-width:34px;letter-spacing:.02em;";
    wrap.appendChild(t);
    var group = document.createElement("div");
    group.style.cssText = "display:flex;gap:5px;flex-wrap:wrap;";
    nodes.forEach(function (n) { group.appendChild(n); });
    wrap.appendChild(group);
    return wrap;
  }

  function render() {
    if (!root) return;
    root.innerHTML = "";
    var card = document.createElement("div");
    card.style.cssText =
      "pointer-events:auto;width:250px;border-radius:14px;padding:11px 12px 10px;" +
      "background:rgba(12,19,31,.94);border:1px solid rgba(124,232,196,.22);" +
      "box-shadow:0 10px 30px rgba(0,0,0,.45);color:#e6eefb;font:13px/1.35 system-ui,'Malgun Gothic',sans-serif;" +
      "backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);";

    var head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;";
    var title = document.createElement("b");
    title.textContent = "연습 설정";
    title.style.cssText = "font-size:12.5px;letter-spacing:.02em;color:#d7f7ec;";
    var toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = state.open ? "접기" : "펼치기";
    toggle.setAttribute("aria-expanded", state.open ? "true" : "false");
    toggle.style.cssText =
      "font:inherit;font-size:11px;padding:4px 8px;border-radius:8px;cursor:pointer;color:#9fd8c8;" +
      "border:1px solid rgba(148,170,198,.25);background:rgba(255,255,255,.04);";
    toggle.addEventListener("click", function () {
      state.open = !state.open;
      save();
    });
    head.appendChild(title);
    head.appendChild(toggle);
    card.appendChild(head);

    if (state.open) {
      card.appendChild(
        row(
          "난이도",
          DIFFICULTIES.map(function (d) {
            return pill(d.label, state.difficulty === d.id, function () {
              state.difficulty = d.id;
              save();
            });
          })
        )
      );
      card.appendChild(
        row(
          "레인",
          LANES.map(function (n) {
            return pill(n + "레인", state.lanes === n, function () {
              state.lanes = n;
              save();
            });
          })
        )
      );
      var note = document.createElement("p");
      note.textContent = "‘혼자 연습하기’로 시작할 때 적용돼요.";
      note.style.cssText = "margin:9px 0 0;font-size:10.5px;line-height:1.4;color:#8fa3bb;";
      card.appendChild(note);
    }

    root.appendChild(card);
  }

  function mount() {
    if (mounted) return;
    root = document.createElement("div");
    root.id = "ld-practice-settings";
    root.style.cssText =
      "position:fixed;left:14px;bottom:14px;z-index:2147482000;pointer-events:none;" +
      "transition:opacity .18s ease,transform .18s ease;";
    document.documentElement.appendChild(root);
    mounted = true;
    render();
    watch();
  }

  function soloHomeVisible() {
    var buttons = document.getElementsByTagName("button");
    for (var i = 0; i < buttons.length; i++) {
      var text = buttons[i].textContent || "";
      if (text.indexOf("혼자 연습하기") >= 0) return true;
    }
    return false;
  }

  function watch() {
    setInterval(function () {
      if (!root || !root.isConnected) {
        mounted = false;
        mount();
        return;
      }
      var show = soloHomeVisible();
      root.style.display = show ? "block" : "none";
    }, 600);
  }

  publish();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
