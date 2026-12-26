// =======================================================
// 四択・記述・論述 トレーニング（学習エンジン）
// 別の試験に移植するときは、下の SITE と data/questions.json を差し替える。
// =======================================================
const SITE = {
  examName: "歴史能力検定 日本史2級",
  passLine: 60, // 合格点（正答した問題数の割合で判定）
  // 既定の学習モード。追加モードは data/modes.json に書く
  mainMode: { id: "past", label: "過去問トレーニング", file: "questions.json", storageKey: "rk2-nihonshi-progress-v1" }
};

const ERAS = ["原始", "古墳", "飛鳥", "奈良", "平安", "鎌倉", "室町", "戦国・安土桃山", "江戸", "明治", "大正", "昭和戦前", "戦後"];
const CATEGORIES = ["政治", "社会・経済", "外交", "文化"];
const TYPE_LABELS = { choice: "四択", written: "記述", essay: "論述" };
const STAGES = [
  { key: "triple", label: "トリプル" }, { key: "double", label: "ダブル" },
  { key: "hit", label: "ヒット" }, { key: "miss", label: "ミス" }, { key: "new", label: "未出題" }
];
const MAX_STREAK = 3;
// 形式ごとの出題問数の選択肢と初期値
const TYPE_COUNTS = {
  choice: { options: [0, 1, 2, 4, 5, 10, 20, 45], initial: 45 },
  written: { options: [0, 1, 2, 4, 5], initial: 5 }
};
const LONG_PRESS_MS = 3000;

// 絞り込みカードの定義。get は問題が持つ値の配列を返す。
const FILTERS = [
  { key: "exam", title: "年度", desc: "各年度のボタンを3秒間長押しすると、その年度だけの進捗をリセットできます。",
    get: q => [String(q.exam)], values: qs => uniq(qs.map(q => q.exam)).sort((a, b) => a - b).map(y => [String(y), `${y}年`]) },
  { key: "category", title: "ジャンル", get: q => [q.category], values: qs => present(qs, CATEGORIES, q => [q.category]) },
  { key: "era", title: "時代", get: q => q.era || [], values: qs => present(qs, ERAS, q => q.era || []) },
  { key: "range", title: "問題番号", desc: "各年度の通し番号（1〜50）を10問単位で選びます。",
    get: q => [String(Math.floor((q.number - 1) / 10))],
    values: qs => uniq(qs.map(q => Math.floor((q.number - 1) / 10))).sort((a, b) => a - b).map(i => [String(i), `${i * 10 + 1}〜${i * 10 + 10}`]) },
  { key: "stage", title: "出題状態", desc: "ミスと未出題だけに絞ると弱点を集中して回せます。",
    get: q => [stageOf(q.id)], values: () => [...STAGES].reverse().map(s => [s.key, s.label]) },
  { key: "freq", title: "頻出度", desc: "正解になった用語が、何年分の過去問（1級・2級）で正解に登場したかの目安です。用語の文字一致で集計しています。",
    get: q => [q.rounds >= 3 ? "high" : q.rounds === 2 ? "mid" : "low"],
    values: qs => present(qs, ["high", "mid", "low"], q => [q.rounds >= 3 ? "high" : q.rounds === 2 ? "mid" : "low"])
      .map(([v]) => [v, { high: "3回以上", mid: "2回", low: "1回のみ" }[v]]) }
];

const state = {
  modes: [], mode: null,
  questions: [], sections: {}, progress: {},
  session: [], answers: {}, index: 0, entries: [],
  // 利用者が選んだ問数。条件で足りないときは一時的に下げ、条件を戻すと復元する
  wanted: Object.fromEntries(Object.entries(TYPE_COUNTS).map(([type, c]) => [type, c.initial]))
};

const $ = id => document.getElementById(id);
function uniq(list) { return [...new Set(list)]; }
function present(qs, order, get) {
  const found = new Set(qs.flatMap(get));
  return [...order.filter(v => found.has(v)), ...[...found].filter(v => !order.includes(v))].map(v => [v, v]);
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
// 問題データ中の <u> <ruby> <rt> <br> だけを生かして、ほかは文字として表示する
function rich(tag, className, text) {
  const node = el(tag, className);
  node.innerHTML = String(text ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/&lt;(\/?(?:u|ruby|rt|rp|br))&gt;/g, "<$1>");
  return node;
}
function plain(text) {
  return String(text ?? "").replace(/<rt>(.*?)<\/rt>/g, "（$1）").replace(/<[^>]*>/g, "");
}

// -----------------------
// 進捗
// -----------------------
function loadProgress(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    console.warn("進捗を読み込めませんでした", error);
    return {};
  }
}
function saveProgress() {
  try {
    localStorage.setItem(state.mode.storageKey, JSON.stringify(state.progress));
  } catch (error) {
    $("mastery-note").textContent = "この環境では進捗を保存できません。閉じるとリセットされます。";
  }
}
function stageFromStreak(streak) {
  if (streak === undefined) return "new";
  if (streak >= MAX_STREAK) return "triple";
  return ["miss", "hit", "double"][streak] ?? "miss";
}
function stageOf(id) { return stageFromStreak(state.progress[id]); }
function stageLabel(key) { return STAGES.find(s => s.key === key).label; }

function renderMastery() {
  const total = state.questions.length;
  const counts = { new: 0, miss: 0, hit: 0, double: 0, triple: 0 };
  state.questions.forEach(q => { counts[stageOf(q.id)] += 1; });
  STAGES.forEach(({ key }) => {
    $(`seg-${key}`).style.width = `${total ? counts[key] / total * 100 : 0}%`;
    $(`count-${key}`).textContent = counts[key];
  });
  const percent = total ? Math.floor(counts.triple / total * 100) : 0;
  $("mastery-headline").textContent = `トリプル ${counts.triple} / ${total}　（${percent}%）`;
  $("mastery-bar").setAttribute("aria-valuenow", percent);
}

function resetProgress(year) {
  const targets = state.questions.filter(q => year === undefined || String(q.exam) === year);
  const answered = targets.filter(q => stageOf(q.id) !== "new").length;
  if (!answered) return;
  const name = year === undefined ? "このモードの全問" : `${year}年度`;
  if (!window.confirm(`${name}の進捗を消しますか？\n${answered}問分の記録を「未出題」に戻します。\nこの操作は取り消せません。`)) return;
  targets.forEach(q => { delete state.progress[q.id]; });
  saveProgress();
  renderMastery();
  updateCounts();
}

// -----------------------
// 絞り込み
// -----------------------
function buildFilters() {
  const area = $("filter-area");
  area.innerHTML = "";
  FILTERS.forEach(filter => {
    const values = filter.values(state.questions);
    const section = el("section", "panel");
    const head = el("div", "panel-head");
    const toggle = el("button", "btn-ghost btn-small", "すべて解除");
    toggle.type = "button";
    head.append(el("h2", "panel-title", filter.title), el("p", "panel-note", "複数選択可"), toggle);
    section.append(head);
    if (filter.desc) section.append(el("p", "panel-desc", filter.desc));
    const group = el("div", "chip-group");
    group.id = `${filter.key}-options`;
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", filter.title);
    values.forEach(([value, label], i) => {
      const input = el("input");
      input.type = "checkbox";
      input.id = `f-${filter.key}-${i}`;
      input.name = filter.key;
      input.value = value;
      input.checked = true;
      const chip = el("label", "chip", label);
      chip.htmlFor = input.id;
      chip.append(el("span", "chip-count", "0"));
      group.append(input, chip);
    });
    toggle.addEventListener("click", () => {
      const inputs = [...group.querySelectorAll("input")];
      const next = !inputs.every(x => x.checked);
      inputs.forEach(x => { x.checked = next; });
      updateCounts();
    });
    section.append(group);
    area.append(section);
    if (filter.key === "exam") installLongPress(group);
  });
}

function selected(key) {
  return new Set([...document.querySelectorAll(`input[name="${key}"]:checked`)].map(x => x.value));
}
// except の条件だけを外して絞り込む（各チップの件数表示に使う）
function filterPool(except) {
  const chosen = FILTERS.filter(f => f.key !== except).map(f => [f, selected(f.key)]);
  return state.questions.filter(q => chosen.every(([f, set]) => f.get(q).some(v => set.has(v))));
}

function updateCounts() {
  FILTERS.forEach(filter => {
    const tally = {};
    filterPool(filter.key).forEach(q => filter.get(q).forEach(v => { tally[v] = (tally[v] || 0) + 1; }));
    const inputs = [...$(`${filter.key}-options`).querySelectorAll("input")];
    inputs.forEach(input => {
      input.nextElementSibling.querySelector(".chip-count").textContent = tally[input.value] || 0;
    });
    $(`${filter.key}-options`).parentElement.querySelector("button").textContent =
      inputs.every(x => x.checked) ? "すべて解除" : "すべて選択";
  });

  const pool = filterPool(null);
  let total = 0;
  Object.entries(TYPE_COUNTS).forEach(([type, { options }]) => {
    const available = pool.filter(q => q.type === type).length;
    const value = Math.max(...options.filter(n => n <= Math.min(state.wanted[type], available)));
    document.querySelectorAll(`input[name="count-${type}"]`).forEach(input => {
      input.disabled = Number(input.value) > available;
      input.checked = Number(input.value) === value;
    });
    $(`available-${type}`).textContent = `対象${available}問`;
    total += value;
  });
  $("count-availability").textContent = `合計${total}問を出題`;
  $("start-btn").disabled = !total;
  $("start-error").hidden = true;
}

function buildCountChips() {
  Object.entries(TYPE_COUNTS).forEach(([type, { options }]) => {
    const head = el("div", "count-head");
    const available = el("span", "panel-note");
    available.id = `available-${type}`;
    head.append(el("h3", "count-title", TYPE_LABELS[type]), available);
    const group = el("div", "chip-group count-group");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", `${TYPE_LABELS[type]}の出題問数`);
    options.forEach(n => {
      const input = el("input");
      input.type = "radio";
      input.name = `count-${type}`;
      input.id = `count-${type}-${n}`;
      input.value = n;
      input.addEventListener("change", () => { state.wanted[type] = n; updateCounts(); });
      const label = el("label", "chip", `${n}問`);
      label.htmlFor = input.id;
      group.append(input, label);
    });
    $("count-options").append(head, group);
  });
}

// 3秒長押しでその年度だけリセット（スクロール操作では発動しない）
function installLongPress(group) {
  let timer = null, pressed = null, x = 0, y = 0, suppress = null;
  const clear = () => {
    clearTimeout(timer);
    pressed?.classList.remove("is-long-pressing");
    pressed = null;
  };
  group.addEventListener("pointerdown", event => {
    clear();
    suppress = null;
    const label = event.target.closest("label.chip");
    if (!label || event.button !== 0 || !event.isPrimary) return;
    pressed = label;
    x = event.clientX;
    y = event.clientY;
    label.classList.add("is-long-pressing");
    timer = setTimeout(() => {
      clear();
      suppress = label;
      try { navigator.vibrate?.(40); } catch (_) { /* 非対応 */ }
      resetProgress($(label.htmlFor).value);
    }, LONG_PRESS_MS);
  });
  group.addEventListener("pointermove", e => { if (pressed && Math.hypot(e.clientX - x, e.clientY - y) > 10) clear(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach(type => group.addEventListener(type, clear));
  window.addEventListener("scroll", clear, true);
  window.addEventListener("blur", clear);
  group.addEventListener("click", event => {
    if (suppress && (event.target.closest("label.chip") === suppress || event.target.id === suppress.htmlFor)) {
      event.preventDefault();
      suppress = null;
    }
  }, true);
  group.addEventListener("contextmenu", e => { if (e.target.closest("label.chip")) e.preventDefault(); });
}

// -----------------------
// 出題
// -----------------------
function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function startSession() {
  const pool = filterPool(null);
  let picked = shuffle(Object.keys(TYPE_COUNTS).flatMap(type => {
    const count = Number(document.querySelector(`input[name="count-${type}"]:checked`)?.value || 0);
    return shuffle(pool.filter(q => q.type === type)).slice(0, count);
  }));
  if (!picked.length) return;
  if (document.querySelector('input[name="order"]:checked').value === "number") {
    picked.sort((a, b) => a.exam - b.exam || a.number - b.number);
  }
  state.session = picked.map(q => {
    if (q.type !== "choice") return q;
    const indices = q.choices.map((_, i) => i);
    const fixed = q.choices.every(c => /^[①②③④]$/.test(c));
    return { ...q, order: fixed ? indices : shuffle(indices) };
  });
  state.answers = {};
  state.index = 0;
  showScreen("screen-quiz");
  renderQuestion();
}

function metaLabel(q) { return `${q.exam}年度　第${q.number}問（${TYPE_LABELS[q.type]}）`; }

function renderPassage(q) {
  const box = $("passage");
  box.innerHTML = "";
  const section = state.sections[q.section];
  if (!section) return;
  box.append(rich("p", "passage-lead", section.lead));
  const focus = el("div", "passage-body");
  section.passage.filter(p => q.focus.includes(p.id)).forEach(p => focus.append(rich("p", "", p.text)));
  box.append(focus);

  const details = el("details", "passage-full");
  details.append(el("summary", "", "本文全体を読む"));
  const body = el("div", "passage-body");
  let paragraph = null, current = null;
  section.passage.forEach(p => {
    if (p.paragraph !== paragraph) {
      paragraph = p.paragraph;
      current = el("p");
      body.append(current);
    }
    current.append(rich("span", q.focus.includes(p.id) ? "is-focus" : "", p.text));
  });
  details.append(body);
  box.append(details);
}

function textField(value, label, onInput) {
  const field = el("input", "text-answer");
  field.type = "text";
  field.value = value || "";
  field.setAttribute("aria-label", label);
  field.autocomplete = "off";
  field.addEventListener("input", () => onInput(field.value));
  return field;
}

function renderQuestion() {
  const q = state.session[state.index];
  const total = state.session.length;
  $("question-meta").textContent = metaLabel(q);
  const stage = stageOf(q.id);
  $("question-stage").textContent = stageLabel(stage);
  $("question-stage").className = `stage-tag stage-${stage}`;
  $("question-counter").textContent = `${state.index + 1} / ${total}`;
  const percent = Math.round((state.index + 1) / total * 100);
  $("progress-fill").style.width = `${percent}%`;
  $("progress-bar").setAttribute("aria-valuenow", percent);
  renderPassage(q);
  $("question-text").replaceWith(Object.assign(rich("h2", "question-text", q.text), { id: "question-text", tabIndex: -1 }));

  const figure = $("question-figure");
  figure.innerHTML = "";
  if (q.image) {
    const img = el("img", "question-image");
    img.src = q.image;
    img.alt = "設問の図版";
    figure.append(img);
  }

  const area = $("answer-area");
  area.innerHTML = "";
  let hint = "";
  if (q.type === "choice") {
    hint = "キー 1〜4 で選択 ／ Enter で次へ";
    q.order.forEach((original, i) => {
      const button = el("button", "choice-btn");
      button.type = "button";
      const marker = el("span", "choice-marker", String(i + 1));
      marker.setAttribute("aria-hidden", "true");
      button.append(marker, rich("span", "choice-text", q.choices[original]));
      const mark = () => {
        const on = state.answers[q.id] === original;
        button.classList.toggle("is-selected", on);
        button.setAttribute("aria-pressed", String(on));
      };
      button.addEventListener("click", () => {
        state.answers[q.id] = original;
        area.querySelectorAll(".choice-btn").forEach(b => {
          b.classList.toggle("is-selected", b === button);
          b.setAttribute("aria-pressed", String(b === button));
        });
      });
      mark();
      area.append(button);
    });
  } else if (q.type === "written") {
    if (q.hint) area.append(el("p", "answer-help", `ヒント：${q.hint}`));
    area.append(textField(state.answers[q.id], "解答", v => { state.answers[q.id] = v; }));
  } else {
    area.append(el("p", "answer-help", "模範解答の空欄を埋めてください。すべて合うと正解です。"));
    area.append(el("p", "cloze-text", q.cloze.text.replace(/\[([A-Z])\]/g, "［ $1 ］")));
    const values = state.answers[q.id] || {};
    q.cloze.blanks.forEach(blank => {
      const row = el("label", "cloze-row");
      row.append(el("span", "cloze-id", blank.id), textField(values[blank.id], `空欄${blank.id}`, v => {
        state.answers[q.id] = { ...state.answers[q.id], [blank.id]: v };
      }));
      area.append(row);
    });
  }
  $("quiz-hint").textContent = hint;
  $("next-btn").textContent = state.index === total - 1 ? "結果を見る" : "次へ";
  $("prev-btn").disabled = state.index === 0;
  window.scrollTo(0, 0);
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    $("question-text").focus({ preventScroll: true });
  }
}

function move(step) {
  const next = state.index + step;
  if (next < 0) return;
  if (next >= state.session.length) { showResult(); return; }
  state.index = next;
  renderQuestion();
}

function handleKeys(event) {
  if ($("screen-quiz").hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  // 日本語入力の確定キーでは進まない
  if (event.isComposing || event.keyCode === 229) return;
  const tag = event.target.tagName;
  if (tag !== "INPUT" && ["1", "2", "3", "4"].includes(event.key)) {
    const button = document.querySelectorAll("#answer-area .choice-btn")[Number(event.key) - 1];
    if (button) { button.click(); event.preventDefault(); }
  } else if (event.key === "Enter" &&
      (!["BUTTON", "SUMMARY"].includes(tag) || event.target.classList.contains("choice-btn"))) {
    move(1);
    event.preventDefault();
  }
}

// -----------------------
// 採点
// -----------------------
function normalize(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\s『』「」"'・]/g, "").replace(/溪/g, "渓").replace(/國/g, "国");
}
function matches(input, accepted) {
  return accepted.some(a => normalize(a) === normalize(input));
}
function isBlankAnswer(q, answer) {
  if (answer === undefined) return true;
  if (typeof answer === "object") return Object.values(answer).every(v => !v.trim());
  return String(answer).trim() === "";
}
function acceptedChoices(q) {
  return (q.acceptedAnswers || [q.answer]).map(n => n - 1);
}
function judge(q, answer) {
  if (q.type === "choice") return acceptedChoices(q).includes(answer);
  if (isBlankAnswer(q, answer)) return false;
  if (q.type === "written") return matches(answer, q.answer);
  return q.cloze.blanks.every(b => matches(answer[b.id], b.answers));
}
// 判定を反映する。採点を直したときは、出題前の記録から計算し直す。
function applyVerdict(entry, verdict) {
  entry.correct = verdict;
  state.progress[entry.q.id] = verdict ? Math.min((entry.streakBefore ?? 0) + 1, MAX_STREAK) : 0;
  saveProgress();
}

function correctText(q) {
  if (q.type === "choice") return acceptedChoices(q).map(i => q.choices[i]).join(" ／ ");
  if (q.type === "written") return q.answerDisplay || q.answer.join(" ／ ");
  return q.modelAnswer;
}
function userText(entry) {
  const { q, answer } = entry;
  if (isBlankAnswer(q, answer)) return "未回答";
  if (q.type === "choice") return q.choices[answer];
  if (typeof answer === "object") return q.cloze.blanks.map(b => `${b.id}：${answer[b.id] || "（空欄）"}`).join("　");
  return answer;
}

function showResult() {
  state.entries = state.session.map(q => {
    const entry = { q, answer: state.answers[q.id], streakBefore: state.progress[q.id] };
    applyVerdict(entry, judge(q, entry.answer));
    return entry;
  });
  showScreen("screen-result");
  $("result-list").replaceChildren(...state.entries.map(createResultItem));
  updateScore();
  const eligible = state.entries.length >= 10 && state.entries.length <= 100;
  $("session-ai-panel").hidden = !eligible;
  $("session-ai-copy-btn").textContent = "AI学習相談プロンプトをコピー";
  window.scrollTo(0, 0);
}

function updateScore() {
  const total = state.entries.length;
  const right = state.entries.filter(e => e.correct).length;
  const percent = Math.round(right / total * 100);
  $("score").replaceChildren("得点 ", el("span", "score-num", String(right)), ` / ${total}`);
  $("score-percent").textContent = `正答率 ${percent}%`;
  $("score-sub").textContent = percent === 100 ? "全問正解です。見事。" :
    percent >= SITE.passLine ? `合格ライン（${SITE.passLine}%）に到達しています。` : `合格ラインは${SITE.passLine}%です。復習して再挑戦しましょう。`;
  const promoted = state.entries.filter(e => e.correct && e.streakBefore === MAX_STREAK - 1).length;
  const dropped = state.entries.filter(e => !e.correct && e.streakBefore > 0).length;
  $("score-changes").textContent = [promoted && `トリプル到達 ${promoted}問`, dropped && `ミスに後退 ${dropped}問`].filter(Boolean).join("　／　");
}

function createResultItem(entry, index) {
  const { q } = entry;
  const item = el("li", "result-item");
  const badge = el("span", "result-badge");
  const body = el("div", "result-body");
  const meta = el("p", "result-meta", `Q${index + 1}　${metaLabel(q)}　${q.category}・${q.era.join("・")}`);
  if (q.rounds >= 2) meta.append("　", el("span", "freq-tag", `頻出 ${q.rounds}回：${q.term}`));
  body.append(meta, rich("p", "result-question", q.text));
  if (q.image) {
    const img = el("img", "question-image");
    img.src = q.image;
    img.alt = "設問の図版";
    img.loading = "lazy";
    body.append(img);
  }

  const answers = el("dl", "result-answers");
  const line = (label, value, className) => {
    const row = el("div");
    row.append(el("dt", "", label), rich("dd", className, value));
    return row;
  };
  const mine = el("dd");
  if (q.type === "essay") {
    answers.append(line("空欄の正解", q.cloze.blanks.map(b => `${b.id}：${b.answers.join("／")}`).join("　"), "answer-correct"));
  }
  const userRow = line("あなたの答え", "", "");
  userRow.lastChild.textContent = userText(entry);
  answers.append(line(q.type === "essay" ? "模範解答" : "正解", correctText(q), "answer-correct"), userRow);
  body.append(answers);

  const transition = el("p", "result-transition");
  const judgeRow = el("div", "judge-row");
  const refresh = () => {
    const v = entry.correct;
    item.className = `result-item ${v ? "is-correct" : "is-incorrect"}`;
    badge.textContent = v ? "○" : "×";
    userRow.lastChild.className = v ? "answer-correct" : "answer-wrong";
    const before = stageFromStreak(entry.streakBefore);
    const after = stageOf(q.id);
    transition.replaceChildren(el("span", `stage-tag stage-${before}`, stageLabel(before)), " → ",
      el("span", `stage-tag stage-${after}`, stageLabel(after)));
    judgeRow.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(v))));
  };

  // 記述・論述は自分で採点を直せる（表記ゆれ・部分的な言い換えへの対応）
  if (q.type !== "choice" && !isBlankAnswer(q, entry.answer)) {
    judgeRow.append(el("span", "judge-label", "採点を直す"));
    [[true, "正解にする"], [false, "不正解にする"]].forEach(([v, label]) => {
      const button = el("button", "btn-ghost btn-small", label);
      button.type = "button";
      button.dataset.v = String(v);
      button.addEventListener("click", () => { applyVerdict(entry, v); refresh(); updateScore(); });
      judgeRow.append(button);
    });
    body.append(judgeRow);
  }
  body.append(transition);
  body.append(explanationBlock(q));
  body.append(copyButton("生成AI相談プロンプト", () => questionPrompt(entry), "ai-prompt-copy"));
  item.append(badge, body);
  refresh();
  return item;
}

function explanationBlock(q) {
  const x = q.explanation || {};
  const box = el("div", "result-explanation");
  box.append(el("span", "result-explanation-label", "解説"), x.point || "");
  if (x.comment) box.append(rich("p", "", x.comment));
  if (x.choices) {
    const list = el("ol", "choice-notes");
    (q.order || x.choices.map((_, i) => i)).forEach(i => {
      const li = el("li");
      li.append(rich("span", "choice-note-text", q.choices[i]), rich("span", "choice-note", x.choices[i]));
      list.append(li);
    });
    box.append(list);
  }
  if (x.needsCheck) box.append(el("p", "needs-check", "※この解説は未確認の点があります。資料で確かめてください。"));
  return box;
}

// -----------------------
// AI相談プロンプト
// -----------------------
function passageText(q) {
  const section = state.sections[q.section];
  return section ? section.passage.filter(p => q.focus.includes(p.id)).map(p => plain(p.text)).join("") : "";
}

function questionPrompt(entry) {
  const { q } = entry;
  const lines = [`${SITE.examName}の次の問題を解説してください。`, "", "【出典】", `${state.mode.label}　${metaLabel(q)}`];
  if (passageText(q)) lines.push("", "【関連する本文】", passageText(q));
  lines.push("", "【問題】", plain(q.text));
  if (q.image) lines.push("（この設問には図版があります。必要なら画像を添付して相談します）");
  if (q.type === "choice") lines.push("", "【選択肢】", ...q.choices.map((c, i) => `${"①②③④"[i]} ${plain(c)}`));
  lines.push("", q.type === "essay" ? "【模範解答】" : "【正解】", plain(correctText(q)), "", "【私の回答】", plain(userText(entry)), "");
  lines.push("正解の理由、私の回答の判断ポイント、紛らわしい事項との見分け方、覚え方を説明してください。");
  return lines.join("\n");
}

function sessionPrompt() {
  const entries = state.entries;
  const right = entries.filter(e => e.correct).length;
  const tally = (title, get) => {
    const map = new Map();
    entries.forEach(e => get(e.q).forEach(name => {
      const s = map.get(name) || [0, 0];
      s[0] += e.correct ? 1 : 0;
      s[1] += 1;
      map.set(name, s);
    }));
    return [`【${title}】`, ...[...map].map(([n, [c, t]]) => `- ${n}：${c}/${t}問（${Math.round(c / t * 100)}%）`)];
  };
  const lines = [
    `あなたは${SITE.examName}の学習コーチです。`,
    "以下は非公式の学習アプリの1回分の採点結果です。強点・弱点と復習方針を、結果を根拠に提案してください。",
    "問題数が1〜2問の分野は評価を保留し、データにないことは推測で補わないでください。解説は非公式なので誤りがあり得ます。",
    "", `【得点】${right}/${entries.length}問（${Math.round(right / entries.length * 100)}%）`
  ];
  lines.push(...tally("分野別", q => [q.category]), ...tally("時代別", q => q.era), ...tally("形式別", q => [TYPE_LABELS[q.type]]), "", "【各問の結果】");
  entries.forEach((e, i) => {
    const q = e.q;
    lines.push(`${i + 1}. ${e.correct ? "○" : "×"} ${metaLabel(q)} / ${q.category}・${q.era.join("・")}`);
    lines.push(`   論点：${q.explanation?.point || ""}`, `   問題：${plain(q.text).replace(/\s+/g, " ")}`);
    if (!e.correct) lines.push(`   自分の回答：${plain(userText(e))}`, `   正答：${plain(correctText(q))}`);
  });
  lines.push("", "【お願い】",
    "1. 得意と考えられる知識", "2. 弱点を原因別に整理（因果関係・人物の混同・史料読解・年代順・漢字表記など）",
    "3. 優先して復習するテーマを最大5つ（該当する問題番号つき）", "4. 20〜30分でできる復習メニュー", "日本語で具体的・簡潔に回答してください。");
  return lines.join("\n");
}

async function copyText(text) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return; } catch (_) { /* 下の方法を試す */ }
  }
  const area = el("textarea");
  area.value = text;
  area.style.cssText = "position:fixed;left:-9999px;top:0;font-size:16px";
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("コピーできませんでした");
}

function bindCopy(button, label, build) {
  let timer;
  button.onclick = async () => {
    try {
      await copyText(build());
      button.textContent = "コピーしました";
    } catch (error) {
      button.textContent = "コピーできませんでした";
    }
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = label; }, 1800);
  };
}
function copyButton(label, build, className) {
  const button = el("button", className, label);
  button.type = "button";
  bindCopy(button, label, build);
  return button;
}

// -----------------------
// 画面とモード
// -----------------------
function showScreen(id) {
  ["screen-start", "screen-quiz", "screen-result"].forEach(s => { $(s).hidden = s !== id; });
}
function backToStart() {
  state.session = [];
  state.answers = {};
  renderMastery();
  updateCounts();
  showScreen("screen-start");
  window.scrollTo(0, 0);
}

async function loadJson(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} を読み込めませんでした（HTTP ${response.status}）`);
  return response.json();
}

async function selectMode(mode) {
  const data = mode.data || (mode.data = await loadJson(`data/${mode.file}`));
  state.mode = mode;
  state.questions = data.questions;
  state.sections = data.sections || {};
  state.progress = loadProgress(mode.storageKey);
  const years = uniq(state.questions.map(q => q.exam));
  $("app-lead").textContent = `${years.length}回分・${state.questions.length}問すべてをトリプルにするのが目標です。`;
  document.querySelectorAll(".mode-tab").forEach(tab => {
    const on = tab.dataset.mode === mode.id;
    tab.classList.toggle("is-active", on);
    tab.setAttribute("aria-selected", String(on));
  });
  buildFilters();
  renderMastery();
  updateCounts();
}

async function init() {
  try {
    buildCountChips();
    let extra = [];
    try { extra = (await loadJson("data/modes.json")).filter(m => m.active !== false); } catch (error) { console.warn(error); }
    state.modes = [SITE.mainMode, ...extra];
    const requested = new URLSearchParams(location.search).get("mode");
    await selectMode(state.modes.find(m => m.id === requested) || SITE.mainMode);
    if (extra.length) {
      const nav = $("mode-switch");
      state.modes.forEach(mode => {
        const tab = el("button", "mode-tab mode-tab-past", mode.label);
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.dataset.mode = mode.id;
        const on = mode === state.mode;
        tab.classList.toggle("is-active", on);
        tab.setAttribute("aria-selected", String(on));
        tab.addEventListener("click", () => {
          selectMode(mode).catch(error => { $("start-error").textContent = error.message; $("start-error").hidden = false; });
        });
        nav.append(tab);
      });
      nav.hidden = false;
    }
    $("start-btn").addEventListener("click", startSession);
    $("next-btn").addEventListener("click", () => move(1));
    $("prev-btn").addEventListener("click", () => move(-1));
    $("quit-btn").addEventListener("click", () => {
      if (window.confirm("中断しますか？　今回の解答は記録されません。")) backToStart();
    });
    $("back-to-start-btn").addEventListener("click", backToStart);
    $("reset-progress-btn").addEventListener("click", () => resetProgress());
    bindCopy($("session-ai-copy-btn"), "AI学習相談プロンプトをコピー", sessionPrompt);
    document.addEventListener("keydown", handleKeys);
    document.addEventListener("change", event => {
      if (FILTERS.some(f => f.key === event.target.name)) updateCounts();
    });
    window.addEventListener("beforeunload", event => { if (!$("screen-quiz").hidden) event.preventDefault(); });
  } catch (error) {
    $("start-error").textContent = error.message;
    $("start-error").hidden = false;
  }
}
window.addEventListener("DOMContentLoaded", init);
