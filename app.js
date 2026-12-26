// The rules of the lesson. Reads the tables in data.json and decides what to show.
// Four parts: 1 the record, 2 what comes next, 3 the screens, 4 start.

const CONCEPT = "8";              // the one concept this page teaches
const FADE_DAYS = 7;              // solid turns to fading after this many untouched days
const SAVED_AS = "concept-graph-record-v1";
const NAMES = { not_seen: "Not seen", struggling: "Struggling", learned: "Learned", solid: "Solid", fading: "Fading" };

let data;                                     // the tables from data.json
let record = { attempts: [], steps: [], skipped_days: 0 }; // one row per answer, one per step, kept in this browser
let canSave = true;
// Where you are. step belongs to screen 1 (x is the point, reach is the right end of its trail),
// idea to screen 2, view and picked to a question. from is the question to go back to from the idea.
// sum is how far a question's fraction has been split and cancelled, part and blanks the bracket being
// filled in, card the message under the maths, and order the shuffled order of a question's options.
// bad lists what is marked wrong until it's changed (blank numbers, "box" or a bracket), tried the wrong options
// so far, given is true when a part came already split, and redo is true from a wrong final answer until the
// steps have been done.
const FRESH = { name: "hook", step: "draw", x: 0.5, reach: 0.5, guess: null, idea: "split", from: null,
  question: null, view: "ask", picked: null, review: false, draft: "",
  sum: null, part: null, blanks: [], locked: [], card: null, shape: false, order: null, bad: [], tried: [], given: false, redo: false };
let screen = { ...FRESH };


// ---------- 1. THE RECORD ----------

function loadRecord() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_AS));
    if (saved && Array.isArray(saved.attempts)) record = { steps: [], ...saved };   // older records have no steps
  } catch { canSave = false; }
}

function saveRecord() {
  try { localStorage.setItem(SAVED_AS, JSON.stringify(record)); canSave = true; }
  catch { canSave = false; }
}

// Today as a day number, so that "days between" is a subtraction.
function today() {
  const now = new Date();
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000) + record.skipped_days;
}

function dayText(day) {
  return new Date(day * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

// Works out the state from the attempts, oldest first. Nothing stores the state itself.
function workOutState(attempts, questionIds, now) {
  let state = "not_seen", path = ["not_seen"], learnedOn = null, lastDay = null;
  const right = new Set(), missed = new Set();
  const move = (to) => { if (to !== state) { state = to; path.push(to); } };

  for (const a of attempts) {
    if (state === "solid" && a.day - lastDay >= FADE_DAYS) move("fading");
    if (!a.right && a.counts === false) {
      if (!right.has(a.question)) missed.add(a.question);   // ask it again later, but the state stays as it was
    } else if (!a.right) {
      right.delete(a.question); missed.add(a.question);
      move("struggling");
    } else {
      right.add(a.question); missed.delete(a.question);
      if (state === "not_seen" || state === "struggling") {
        if (questionIds.every((id) => right.has(id))) { move("learned"); learnedOn = a.day; }
      } else if (state === "learned" && a.day > learnedOn) move("solid");
      else if (state === "fading") move("solid");
    }
    lastDay = a.day;
  }
  if (state === "solid" && now - lastDay >= FADE_DAYS) move("fading");
  return { state, path, right, missed, learnedOn };
}

function currentState() {
  return workOutState(record.attempts, questionsHere().map((q) => q.id), today());
}


// ---------- 2. WHAT COMES NEXT ----------

function questionsHere() { return data.questions.filter((q) => q.concept === CONCEPT); }

// The next question, or null when there is nothing to ask today.
function nextQuestion(justAsked) {
  const now = currentState(), all = questionsHere();
  if (now.state === "not_seen" || now.state === "struggling") {
    const fresh = all.filter((q) => !now.right.has(q.id) && !now.missed.has(q.id));
    const missed = all.filter((q) => now.missed.has(q.id));
    const list = [...fresh, ...missed];
    return list.find((q) => q.id !== justAsked) || list[0];
  }
  const reviewDue = now.state === "fading" || (now.state === "learned" && today() > now.learnedOn);
  if (!reviewDue) return null;
  // One question: the one answered longest ago.
  const lastRow = (q) => record.attempts.findLastIndex((a) => a.question === q.id);
  return [...all].sort((a, b) => lastRow(a) - lastRow(b))[0];
}

// Finds the row for what they answered. "anything else" is the fallback row.
function findAnswer(question, answer) {
  const rows = data.answers.filter((a) => a.question === question.id);
  const same = (row) => row.answer === answer ||
    (question.type === "number" && answer !== "none" && Math.abs(Number(row.answer) - Number(answer)) < 1e-9);
  return rows.find(same) || rows.find((row) => row.answer === "anything else");
}

// "3", "3.0", "12/4" and "−1" all count as numbers. Anything else gives null.
function readNumber(text) {
  const t = text.replace(/\s/g, "").replace(/−/g, "-");
  const m = t.match(/^(-?(?:\d+\.?\d*|\.\d+))(?:\/(-?(?:\d+\.?\d*|\.\d+)))?$/);
  if (!m) return null;
  if (m[2] === undefined) return String(Number(m[1]));
  return Number(m[2]) === 0 ? "none" : String(Number(m[1]) / Number(m[2]));
}

// A wrong option counts against the concept at once. A wrong number doesn't say which step went wrong, so it
// waits (points_to is empty) until the steps show it. Older rows have no "counts" and still count.
function saveAttempt(question, answer) {
  const row = findAnswer(question, answer);
  let points_to = row.right ? "" : row.points_to, counts = true;
  if (!row.right && question.type === "number") {
    const stuck = data.splits.find((s) => s.question === question.id && splitMisses(question, s.part) > 0);
    points_to = screen.sum?.cut ? question.concept : stuck ? stuck.points_to : "";
    counts = points_to === question.concept;
  }
  record.attempts.push({ day: today(), question: question.id, answer, right: row.right, points_to, counts });
  saveRecord();
  return row;
}

// Steps sit beside the attempts. The same slip checked twice is still one slip.
function saveStep(question, step, entered, right, points_to) {
  const last = record.steps.at(-1), day = today();
  if (!right && last && !last.right && last.day === day && last.question === question.id && last.step === step && last.entered === entered) return;
  record.steps.push({ day, question: question.id, step, entered, right, points_to: right ? "" : points_to });
  if (!right && screen.redo) settle(question, points_to);
  saveRecord();
}

// The first step that breaks says what a waiting wrong answer was about. Only this concept's own steps count against it.
function settle(question, points_to) {
  const waiting = record.attempts.findLast((a) => a.question === question.id);
  if (!waiting || waiting.right || waiting.points_to) return;
  waiting.points_to = points_to;
  waiting.counts = points_to === question.concept;
}

// Today's misses on splitting this part, since it last came out right.
function splitMisses(question, part) {
  let n = 0;
  for (const s of record.steps) {
    if (s.question !== question.id || s.day !== today() || !s.step.startsWith(`split ${part}`)) continue;
    if (!s.right) n++;
    else if (s.step === `split ${part}`) n = 0;
  }
  return n;
}

function missesInARow(question) {
  let n = 0;
  for (const a of record.attempts) if (a.question === question.id && a.day === today()) n = a.right ? 0 : n + 1;
  return n;
}


// ---------- 3. THE SCREENS ----------

const main = document.getElementById("main");
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const letters = (t) => esc(t).replace(/(x[²³]?) ([−+=]) (?=\d)/g, "$1\u00a0$2\u00a0").replace(/(^|[^&#A-Za-z_])x(?![a-z])/g, "$1<i>x</i>");   // x in italics, as in a textbook, and x − 2 never split over two lines
const frac = (top, bottom) => `<span class="frac"><span>${top}</span><span>${bottom}</span></span>`;

// The footer. Part-way through it counts what's right, and it only says "Struggling" while the last answer was
// the miss, so it never argues with a right answer that's still on the screen.
let shownState = null;
function showState() {
  const now = currentState(), done = now.right.size, total = questionsHere().length, last = record.attempts.at(-1);
  const going = last && (now.state === "not_seen" || (now.state === "struggling" && (last.right || last.counts === false)));
  const text = going ? `${done} of ${total} right` : now.state === "struggling" ? `Struggling, ${done} of ${total} right` : NAMES[now.state];
  $("state").textContent = text;
  $("state").dataset.s = going ? "going" : now.state;
  $("state").style.setProperty("--done", `${(done / total) * 100}%`);
  $("state").classList.remove("changed");
  if (shownState && shownState !== text) { void $("state").offsetWidth; $("state").classList.add("changed"); }
  shownState = text;
}

// Shows a screen from its beginning. "extra" is anything that screen needs to know.
const isReview = () => ["learned", "fading"].includes(currentState().state);
function show(name, question = null, extra = {}) {
  const review = isReview();
  screen = { ...screen, name, question: question && question.id, draft: "", view: "ask", picked: null, card: null, bad: [], idea: "split", from: null, review, ...extra };
  draw();
  if (document.activeElement?.id !== "box") main.focus({ preventScroll: true });   // on a computer you can type straight away
}

function goOn(justAsked) {
  const q = nextQuestion(justAsked);
  q ? ask(q) : show("done");
}

// A question fresh on the screen: nothing split yet, and its options in a new order.
function ask(q) {
  const sum = splitBefore(q);
  show("question", q, { sum, given: Boolean(sum), redo: false, tried: [], part: null, blanks: [], locked: [], shape: false, order: shuffled(data.answers.filter((a) => a.question === q.id).length) });
}
// Parts already split right in another question come split, so the same work isn't asked for twice.
// Not in a later day's review, where doing it again is the point.
function splitBefore(q) {
  if (writesAlone(q)) return null;
  const sum = {};
  for (const { part } of data.splits.filter((s) => s.question === q.id)) {
    const done = record.steps.findLast((s) => {
      const other = data.questions.find((row) => row.id === s.question), where = s.step.replace("split ", "");
      return s.right && s.step.startsWith("split ") && other && other.id !== q.id && other[where] === q[part];
    });
    if (done) sum[part] = tidy(readBrackets(done.entered));
  }
  return Object.keys(sum).length ? sum : null;
}
function shuffled(n) {
  const list = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}

function draw() {
  const how = location.hash === "#how";
  $("flip").textContent = how ? "Back to the lesson" : "How this works";
  $("flip").href = how ? "#lesson" : "#how";
  showState();
  main.scrollTop = 0;
  if (how) return drawHow();
  ({ hook: drawHook, idea: drawIdea, question: drawQuestion, done: drawDone })[screen.name]();
}

// Every lesson screen has the same four parts, top to bottom, and fits the phone without scrolling:
//   goal   what this screen is for. It never changes while you're on the screen.
//   field  the picture. It takes whatever height is left.
//   act    what you do or read next. New words always land here or beside what you tapped.
//   bar    the main button, always in the same place at the bottom.
const bar = (label, second = "") => `<div class="bar">${second ? `<button type="button" id="second">${second}</button>` : ""}<button class="go" id="next">${label}</button></div>`;


// ---------- Right, wrong and hints ----------
// One message at a time, always straight under the maths. A miss has a cross, a red edge and says what's wrong.
// Once the wrong thing is being changed the message stays to be read, but it stops being red.
//   miss    wrong, just now        cool   the same words while they fix it
//   hint    help they asked for    right  right, with the working

function cardHtml(c) {
  if (!c) return "";
  const mark = { miss: "✕", cool: "✕", right: "✓" }[c.kind];
  return `<div id="say" class="say ${c.kind}" role="${c.kind === "miss" ? "alert" : "status"}"><p>${mark ? `<span class="mark" aria-hidden="true">${mark}</span> ` : ""}${c.lead ? `<b>${letters(c.lead)}</b> ` : ""}${letters(c.text)}</p>
    ${c.small ? `<p class="small">${esc(c.small)}</p>` : ""}</div>`;
}
const miss = (lead, text, small = "") => ({ kind: "miss", lead, text, small });
const hint = (text) => ({ kind: "hint", lead: "Hint:", text });
const asHint = (c) => c && c.kind !== "hint" ? hint(c.text) : c;            // a miss that's carried on to the next screen

function coolCard() {
  if (screen.card?.kind !== "miss") return;
  screen.card = { ...screen.card, kind: "cool" };
  $("say")?.classList.replace("miss", "cool");
}

const isNarrow = () => main.clientWidth <= 560;                             // the same width as in index.html

// Makes the maths as big as this screen allows, up to a set size. Words never shrink.
function fitMaths() {
  const sum = $("sum"), field = sum?.closest(".field");
  if (!field) return;
  const edge = getComputedStyle(field), room = field.clientWidth - parseFloat(edge.paddingLeft) - parseFloat(edge.paddingRight);
  field.style.minHeight = "";
  const over = () => field.scrollHeight > field.clientHeight;
  let size = isNarrow() ? Math.min(60, field.clientWidth * 0.145) : 84;
  for (; ; size -= 2) {
    sum.style.fontSize = `${size}px`;
    if (size <= 24 || (sum.scrollWidth <= room + 1 && !over())) break;
  }
  if (over()) field.style.minHeight = `${field.scrollHeight + 8}px`;         // very large text: let the page scroll instead
}
document.fonts?.addEventListener?.("loadingdone", () => fitMaths());


// ---------- The number pad (phones only) ----------

// "?phone" in the address turns the phone layout on with a mouse too. Only phone.html, the test page, uses it.
const FORCE_PHONE = new URLSearchParams(location.search).has("phone");
const onPhone = () => FORCE_PHONE || Boolean(window.matchMedia?.("(pointer: coarse)").matches);
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "/", "−", "⌫"];
const BLANK_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "+", "−", "→", "⌫"];
const BRACKET_KEYS = ["1", "2", "3", "4", "5", "x", "6", "7", "8", "9", "0", "x²", "(", ")", "+", "−", "⌫"];
const SPOKEN = { ".": "point", "/": "slash, for a fraction", "+": "plus", "−": "minus", "⌫": "delete", "→": "next blank", "x²": "x squared", "(": "open bracket", ")": "close bracket" };

// inputmode="none" keeps the phone's own keyboard away. Computers type as usual and see no pad.
const numberBox = (placeholder) => `<input id="box" inputmode="${onPhone() ? "none" : "text"}" autocomplete="off" maxlength="9" placeholder="${placeholder}">`;
const pad = (keys) => !onPhone() ? "" : `<div class="pad${keys === BRACKET_KEYS ? " six" : ""}" role="group" aria-label="Keys">${keys.map((k) =>
  `<button type="button" data-k="${k}"${SPOKEN[k] ? ` aria-label="${SPOKEN[k]}"` : ""}>${k}</button>`).join("")}</div><span id="heard" class="unseen" role="status"></span>`;

// Sends each key to the box that box() returns. next() runs for the → key. When fresh() is true the key replaces what's there.
function wirePad(box, most, next = () => {}, fresh = () => false) {
  main.querySelectorAll(".pad button").forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.k, into = box();
      if (k === "→") return next();
      if (!into) return;
      const old = fresh() ? "" : into.value;
      into.value = k === "⌫" ? old.replace(/x²$|.$/u, "") : old.length + k.length > most ? old : old + k;
      into.oninput();
      $("heard").textContent = into.value || "empty";
    };
  });
}

// Keeps the box, the saved draft and the main button in step. The button works once there's a number to check.
// edited() runs on every change. While isWrong() is true the next key replaces the number, and it can't be checked again as it is.
function wireNumber(edited = () => {}, isWrong = () => false) {
  const box = $("box");
  const changed = () => { screen.draft = box.value; $("next").disabled = readNumber(box.value) === null || isWrong(); };
  box.value = screen.draft;
  box.classList.toggle("picked", isWrong() && onPhone());
  box.oninput = () => { edited(); box.classList.remove("picked"); changed(); };
  wirePad(() => box, 9, undefined, isWrong);
  changed();
}


// ---------- The graph ----------

const HOLE = 3, START = 0.5;

// Draws y = x + 3 from START to reach. Returns a function that turns a finger's position into x.
function plot(svg, { reach, point = null, falling = false, gap = "", above = "", level = false }) {
  const w = svg.clientWidth || 340, h = svg.clientHeight || 220, left0 = 34, top = 10, low = 27;
  const scale = Math.max(4, (h - top - low) / 9.4);
  const wide = Math.min((w - 2 * left0) / 6.3, Math.max(scale * 2.4, 44));   // never so narrow that it's hard to drag
  const left = (w - wide * 6.3) / 2, X = (x) => left + x * wide, Y = (y) => h - low - y * scale;
  const every = scale >= 17 ? 1 : scale >= 9 ? 2 : 3;      // on a short screen, number fewer heights
  const heights = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => n % every === 0);
  const r = scale < 14 ? 8 : 10;
  svg.innerHTML = `
    <g stroke="currentColor" stroke-width="1.5" fill="none" class="axes"><path d="M${X(0)} ${Y(9.4)}V${Y(0)}H${X(6.3)}"/>
      ${[1, 2, 3, 4, 5, 6].map((n) => `<path d="M${X(n)} ${Y(0)}v5"/><text x="${X(n)}" y="${Y(0) + 20}" text-anchor="middle">${n}</text>`).join("")}
      ${heights.map((n) => `<path d="M${X(0)} ${Y(n)}h-5"/><text x="${X(0) - 11}" y="${Y(n) + 5}" text-anchor="end">${n}</text>`).join("")}</g>
    ${level ? `<path d="M${X(0)} ${Y(6)}H${X(HOLE)}" stroke="var(--point)" stroke-width="2.5" stroke-dasharray="5 5"/>` : ""}
    <path d="M${X(START)} ${Y(START + 3)}L${X(reach)} ${Y(reach + 3)}" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
    ${gap ? `<circle class="gap ${gap}" cx="${X(HOLE)}" cy="${Y(6)}" r="${r}" fill="var(--field)" stroke="${level ? "var(--point)" : "currentColor"}" stroke-width="3"/>` : ""}
    ${above ? `<text class="ask" x="${X(HOLE)}" y="${Y(6) - r - 8}" text-anchor="middle">${above}</text>` : ""}
    ${point === null ? "" : `<circle class="point ${falling ? "falling" : ""}" style="--drop:${Y(0) - Y(6)}px" cx="${X(point)}" cy="${Y(point + 3)}" r="${r}" fill="var(--point)"/>`}`;
  return (px) => (px - left) / wide;
}

// Redraws only when the size really changes, because a redraw restarts the animation.
function onResize(svg, redraw) {
  if (!window.ResizeObserver) return;
  let was = `${svg.clientWidth} ${svg.clientHeight}`;
  const watch = new ResizeObserver(() => {
    if (!svg.isConnected) return watch.disconnect();
    const now = `${svg.clientWidth} ${svg.clientHeight}`;
    if (now !== was) { was = now; redraw(); }
  });
  watch.observe(svg);
}


// ---------- Screen 1: draw the graph ----------
// Steps: draw > break > guess > compare > seen > carry > past.

const FALL_MS = 1400, PAUSE_MS = 600;   // the break plays, then a moment with no new words
const CARRY_MS = 1400;                   // the line finishing itself past the hole

// y = (x² − 9)/(x − 3), worked out for real. At x = 3 it is 0/0, which JavaScript calls NaN.
const height = (x) => (x * x - 9) / (x - 3);
const short = (n) => String(Number(n.toFixed(2))).replace("-", "−");   // 4.00 reads as 4

const HOOK_BUTTON = { draw: "", break: "", guess: "That’s my guess", compare: "Put 3 into the formula", seen: "Draw past the hole", carry: "", past: "Why is there a hole?" };

function drawHook() {
  if (screen.step === "break") screen.step = "guess";   // the page was left mid-animation
  if (screen.step === "carry") screen = { ...screen, step: "past", x: 6, reach: 6 };
  main.innerHTML = `
    <div class="goal"><h1 class="side"><span>Let’s draw the graph of</span> <span class="maths" role="img" aria-label="y = (x² − 9)/(x − 3)"><i>y</i> = ${frac(letters("x² − 9"), letters("x − 3"))}</span></h1></div>
    <div class="field plot"><div class="readout maths"><span id="rx"></span><span id="ry"></span></div><svg id="graph" role="img"></svg></div>
    <div class="act steady" aria-live="polite">
      <div id="drag"><p id="text"></p><input id="slide" type="range" min="0.5" max="6" step="0.01" aria-label="Move the point"></div>
      <form id="ask" class="ask"><label for="box">What should y be at x&nbsp;=&nbsp;3?</label>${numberBox("y")}${pad(KEYS)}</form>
      <div id="tell"></div>
    </div>
    ${bar("")}`;
  const svg = $("graph"), slide = $("slide");
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let toX = () => screen.x, usingKeys = false;

  function graph() {
    const { x, reach, step } = screen, after = step === "seen" || step === "carry" || step === "past";
    const pointHere = step === "draw" || step === "break" || (after && step !== "seen" && x !== HOLE);
    // The reading goes in first, because its height decides how much room the graph has.
    const y = x !== HOLE ? short(height(x)) : after ? "0/0" : "?";
    $("rx").innerHTML = `<i>x</i> = ${short(x)}`;
    $("ry").innerHTML = `<i>y</i> = ${y}`;
    slide.value = x;
    slide.setAttribute("aria-valuetext", `x = ${short(x)}, y = ${y}`);
    toX = plot(svg, {
      reach, point: pointHere ? x : null, falling: step === "break",
      gap: step === "draw" ? "" : step === "break" ? "opening" : "open",
      above: step === "guess" || step === "compare" ? "?" : "",
    });
  }

  // Shows the words and controls that belong to the current step.
  function dress() {
    const step = screen.step, next = $("next");
    $("drag").hidden = step !== "draw" && step !== "break";
    $("drag").classList.toggle("quiet", step === "break");   // keeps its place, shows nothing
    slide.disabled = step === "break";
    $("ask").hidden = step !== "guess";
    $("tell").hidden = !["compare", "seen", "carry", "past"].includes(step);
    $("text").innerHTML = "<b>Drag the point right to change x.</b> Its height is the y the formula gives.";
    $("tell").innerHTML = step === "compare"
      ? `<p>${screen.guess === "6" ? "You said 6, and the line points there too." : `You said ${esc(screen.guess)}. The line points to 6.`}</p><p>Now see what the formula says.</p>`
      : step === "past" ? "<p>The line carries on past the hole. Only the point at x = 3 is missing.</p>"
      : step === "seen" || step === "carry" ? `<p class="maths sum">${frac("9 − 9", "3 − 3")} = ${frac("0", "0")}</p><p>0/0 isn’t a number, so there’s no y at x = 3. The line has a hole there.</p>` : "";
    next.textContent = HOOK_BUTTON[step];
    next.classList.toggle("quiet", !HOOK_BUTTON[step]);
    next.disabled = step === "guess" && readNumber(screen.draft) === null;
    svg.setAttribute("aria-label", step === "draw" ? "A point on a graph. Moving it draws its path."
      : ["seen", "carry", "past"].includes(step) ? "A straight line with a hole in it at x = 3, height 6." : "The path has a gap at x = 3.");
    graph();
  }
  const setStep = (step) => { screen.step = step; dress(); };

  // Moves the point on from the hole to the end by itself, drawing the line as it goes.
  function carryOn() {
    const done = () => { screen.x = screen.reach = 6; setStep("past"); $("next").focus({ preventScroll: true }); };
    if (still) return done();
    setStep("carry");
    let began = null;
    requestAnimationFrame(function frame(now) {
      if (!svg.isConnected || screen.step !== "carry") return;
      began ??= now;
      const part = Math.min(1, (now - began) / CARRY_MS);
      if (part === 1) return done();
      screen.x = screen.reach = HOLE + (6 - HOLE) * part;
      graph();
      requestAnimationFrame(frame);
    });
  }

  function setX(to) {
    if (screen.step !== "draw" && screen.step !== "past") return;
    const x = Math.round(Math.min(6, Math.max(START, to)) * 100) / 100;
    // A fast drag can jump from 2.8 to 3.4, so look for crossing 3, not for landing on it.
    const crossed = screen.step === "draw" && (screen.x - HOLE) * (x - HOLE) <= 0;
    screen.x = crossed ? HOLE : x;
    screen.reach = Math.max(screen.reach, screen.x);
    if (crossed) return breakLine();
    graph();
  }

  function breakLine() {
    setStep("break");
    setTimeout(() => {
      if (!svg.isConnected || screen.step !== "break") return;
      setStep("guess");
      if (usingKeys || !onPhone()) $("box").focus({ preventScroll: true });
    }, still ? PAUSE_MS : FALL_MS + PAUSE_MS);
  }

  slide.oninput = () => setX(Number(slide.value));
  slide.onkeydown = (e) => {
    usingKeys = true;
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (way && screen.step === "draw") { e.preventDefault(); setX(screen.x + way * 0.1); }  // bigger steps, so it isn't 250 presses
  };
  slide.onpointerdown = () => { usingKeys = false; };
  svg.onpointerdown = (e) => { usingKeys = false; svg.setPointerCapture(e.pointerId); setX(toX(e.offsetX)); };
  svg.onpointermove = (e) => { if (e.buttons) setX(toX(e.offsetX)); };

  function guessed() {
    const n = readNumber($("box").value);
    if (n === null) return;
    screen.guess = n === "none" ? "there isn’t one" : short(Number(n));
    setStep("compare");
    $("next").focus();
  }
  $("ask").onsubmit = (e) => { e.preventDefault(); guessed(); };
  $("next").onclick = () => {
    const step = screen.step;
    if (step === "guess") return guessed();
    if (step === "compare") return setStep("seen");
    if (step === "seen") return carryOn();
    if (step === "past") show("idea");
  };

  wireNumber();
  dress();
  if (screen.step === "guess" && !onPhone()) $("box").focus({ preventScroll: true });
  onResize(svg, graph);
}


// ---------- Screen 2: the idea, done by tapping ----------
// Steps: split > cancel > why > left.

function drawIdea() {
  const back = screen.from ? "Back to the question" : "Back to the graph";
  main.innerHTML = `
    <div class="goal"><h1>What is y heading to as x gets close to 3? That’s the limit.</h1></div>
    <div class="field idea"><div class="maths" id="sum"></div><p id="words" aria-live="polite"></p><svg id="graph" role="img" aria-label="The line you drew. The hole at x = 3 is at height 6." hidden></svg></div>
    ${bar("", back)}`;
  const tap = (label, spoken) => `<button type="button" class="tap" aria-label="${spoken}">${letters(label)}</button>`;
  const br = (sign) => `(<i>x</i> ${sign} 3)`;
  const guess = screen.guess === "6" ? "the height you guessed" : "the height of the hole you drew";

  const steps = {
    split: {
      sum: () => `<i>y</i> = ${frac(tap("x² − 9", "Split x² − 9"), letters("x − 3"))}`,
      words: "Tap <b>x² − 9</b> to split it into two brackets.",
    },
    cancel: {
      sum: () => `<i>y</i> = ${frac(`${tap("(x − 3)", "Cancel x − 3")}${br("+")}`, tap("x − 3", "Cancel x − 3"))}`,
      words: "x − 3 is on the top and the bottom. Tap it to cancel.",
    },
    why: {
      sum: () => `<i>y</i> = ${frac(`<s class="now">${br("−")}</s>${br("+")}`, `<s class="now"><i>x</i> − 3</s>`)}`,
      words: "That’s allowed because x is near 3, never exactly 3. So x − 3 isn’t zero.",
      button: "See what’s left",
    },
    left: {
      sum: () => `<i>y</i> = <i>x</i> + 3 → 6`,
      words: `Near 3, x + 3 gets close to 6. That’s ${guess}. So the limit is 6, even though there’s no y at 3 itself.`,
      button: screen.from ? "Back to the question" : "Try one",
    },
  };

  function dress(moveFocus) {
    const now = steps[screen.idea], next = $("next"), last = screen.idea === "left";
    $("sum").innerHTML = now.sum();
    $("words").innerHTML = now.words;
    next.textContent = now.button || "";
    next.classList.toggle("quiet", !now.button);
    $("second").hidden = last && Boolean(screen.from);   // the main button already goes there
    $("graph").toggleAttribute("hidden", !last);
    fitMaths();
    if (last) picture();
    const taps = $("sum").querySelectorAll(".tap");
    taps.forEach((b) => { b.onclick = () => go(screen.idea === "split" ? "cancel" : "why"); });
    if (moveFocus) (taps[0] || next).focus({ preventScroll: true });
  }
  const picture = () => { if (screen.idea === "left") plot($("graph"), { reach: 6, gap: "open", level: true }); };
  const go = (idea) => { screen.idea = idea; dress(true); };
  const toQuestion = () => backTo(data.questions.find((q) => q.id === screen.from));

  $("next").onclick = () => {
    if (screen.idea === "why") return go("left");
    screen.from ? toQuestion() : goOn();
  };
  $("second").onclick = () => screen.from ? toQuestion() : show("hook");
  dress(false);
  onResize($("graph"), picture);
  onResize(main.querySelector(".field"), fitMaths);
}


// ---------- Brackets ----------
// x² + 2x + 4 is kept as [4, 2, 1]: the plain number, how many x, how many x². A null means "not known yet".

const signed = (n) => `${n < 0 ? "−" : "+"} ${Math.abs(n)}`;             // "− 2", "+ 4"
const plain = (n) => String(n).replace("-", "−");                        // "−2", "4"

function readPoly(text) {
  const t = text.replace(/\s/g, "").replace(/−/g, "-").replace(/²|\^2/g, "2").replace(/³|\^3/g, "3");
  const c = [0, 0, 0, 0], term = /([+-]?)(\d*)(x([23]?))?/y;
  let at = 0;
  while (at < t.length) {
    term.lastIndex = at;
    const m = term.exec(t);
    if (!m || (!m[2] && !m[3]) || (at > 0 && !m[1])) return null;        // every term after the first needs a sign
    c[m[3] ? Number(m[4] || 1) : 0] += (m[1] === "-" ? -1 : 1) * (m[2] === "" ? 1 : Number(m[2]));
    at = term.lastIndex;
  }
  return t ? c : null;
}

function writePoly(c) {
  let out = "";
  for (let d = c.length - 1; d >= 0; d--) {
    if (c[d] === 0) continue;
    const x = ["", "x", "x²", "x³"][d] ?? `x^${d}`, n = c[d] === null ? "?" : Math.abs(c[d]) === 1 && d > 0 ? "" : Math.abs(c[d]);
    out += (c[d] < 0 ? (out ? " − " : "−") : out ? " + " : "") + n + x;
  }
  return out || "0";
}

// "(x − 4)(x + 1)" to its two brackets. Null if it isn't brackets.
function readBrackets(text) {
  const t = text.replace(/\s/g, "");
  if (!/^(\([^()]+\))+$/.test(t)) return null;
  const list = t.slice(1, -1).split(")(").map(readPoly);
  return list.includes(null) ? null : list;
}

// Multiplies two brackets out, term by term. Anything that depends on a null stays null.
function times(p, q) {
  const out = Array(p.length + q.length - 1).fill(0);
  p.forEach((a, i) => q.forEach((b, j) => {
    if (a === 0 || b === 0) return;
    out[i + j] = a === null || b === null || out[i + j] === null ? null : out[i + j] + a * b;
  }));
  return out;
}
const multiply = (brackets) => brackets.reduce(times, [1]);
const same = (p, q) => Array.from({ length: Math.max(p.length, q.length) }, (_, i) => (p[i] ?? 0) === (q[i] ?? 0)).every(Boolean);
const degree = (c) => c.findLastIndex((n) => n !== 0);
const tidy = (brackets) => brackets.map((b) => writePoly(b[degree(b)] < 0 ? b.map((n) => -n) : b));   // (2 − x) is written x − 2

// Every way to fill the blanks of (x _)(…): try each whole number in the first bracket and divide by that bracket.
function waysToFill(target) {
  const top = degree(target), ways = [];
  for (let a = -30; a <= 30; a++) {
    const left = [];                                                     // what's left, highest power first
    let carry = 0;
    for (let d = top; d >= 0; d--) { carry = target[d] - a * carry; left.push(carry); }
    if (left.pop() === 0) ways.push([a, ...left.slice(1)]);
  }
  return ways;
}


// ---------- Screen 3: a question ----------
// view is where they are in it: ask, split, work (tapping the fraction), redo (a wrong answer that needs its
// steps), right or working. The maths stays in the same place through all of them.

const splitRow = (q, part) => data.splits.find((s) => s.question === q.id && s.part === part);
// The brackets a part is made of so far. Null while it still has to be split.
const factors = (q, part) => screen.sum?.[part] || (splitRow(q, part) ? null : [q[part]]);

// Changes part of the screen and draws it again, then puts the focus on what comes next.
let cutNow = false;                                                       // true while the strike should be drawn, not just shown
function change(extra) {
  screen = { ...screen, ...extra };
  draw();
  cutNow = false;
  const typing = !onPhone() && (screen.view === "split" ? main.querySelector(".blank.on") : screen.view === "ask" ? $("box") : null);
  const next = $("next") && !$("next").classList.contains("quiet") && !$("next").disabled ? $("next") : null;
  // Never on one of several choices: a stray Enter would pick it, and it could be the right one.
  const taps = screen.view === "work" ? main.querySelectorAll(".tap") : [];
  const to = typing || (taps.length === 1 ? taps[0] : null) || next || main;
  to.focus({ preventScroll: true });
  if (typing && screen.bad.length) typing.select();                       // the wrong number is selected, so typing replaces it
}

// Back to the question as it stood, with its hint. After a wrong answer that means its steps, not the answer box.
const backTo = (q) => show("question", q, { card: asHint(screen.card), ...(screen.redo ? { view: "work" } : {}) });

function openSplit(part) {
  const again = screen.part === part;                                    // keep what was filled in before
  change({ view: "split", part, card: screen.redo ? asHint(screen.card) : null, draft: "", bad: [], ...(again ? {} : { blanks: [], locked: [], shape: false }) });
}

function tapFactor(q, f, part) {
  const cancels = factors(q, "top").includes(f) && factors(q, "bottom").includes(f);
  saveStep(q, "cancel", f, cancels, q.concept);
  cutNow = cancels;
  if (cancels) change({ sum: { ...screen.sum, cut: f }, view: "ask", card: null, bad: [] });
  else change({ view: "work", bad: [`${part} ${f}`], card: miss("Not that one.", `${f} is only on the ${part}, so it can’t cancel.`) });
}

// The fraction as it stands: whole parts to split, brackets to cancel, or what's left.
function sumHtml(q, canTap) {
  const cut = screen.sum?.cut, bothSplit = factors(q, "top") && factors(q, "bottom");
  const half = (part) => {
    const list = factors(q, part);
    if (!list) return canTap ? `<button type="button" class="tap" data-split="${part}" aria-label="Split ${q[part]}">${letters(q[part])}</button>` : letters(q[part]);
    let used = false;
    return list.map((f) => {
      const text = letters(list.length > 1 ? `(${f})` : f);
      if (cut && f === cut && !used) { used = true; return `<s class="${cutNow ? "now" : ""}">${text}</s>`; }
      const wrong = screen.bad.includes(`${part} ${f}`);
      return canTap && bothSplit && !cut && (list.length > 1 || screen.sum) ? `<button type="button" class="tap ${wrong ? "bad" : ""}" data-part="${part}" data-factor="${f}" aria-label="Cancel ${f}${wrong ? ", wrong" : ""}">${text}</button>` : text;
    }).join("");
  };
  return frac(half("top"), half("bottom"));
}

function drawQuestion() {
  const q = data.questions.find((row) => row.id === screen.question);
  if (screen.view === "split") return drawSplit(q);
  const rows = data.answers.filter((a) => a.question === q.id);
  const choices = (screen.order || rows.map((_, i) => i)).map((i) => rows[i]);   // shuffled once, when the question arrived
  const isNumber = q.type === "number", { view, redo } = screen;
  const whole = isNumber ? ["top", "bottom"].filter((part) => !factors(q, part)) : [];
  const cut = screen.sum?.cut, half = whole.length === 1 && screen.sum;
  const finished = view === "right" || view === "working", wrongBox = screen.bad.includes("box");
  const said = screen.picked === "none" ? "nothing" : isNumber && screen.picked !== null ? short(Number(screen.picked)) : "";

  // The answer belongs to the maths, so it's typed, marked and finished right after the arrow.
  const slot = !isNumber ? ""
    : view === "ask" ? `<span class="slot"><span aria-hidden="true">→</span><span class="cell ${wrongBox ? "bad" : ""}">${numberBox("5 or 1/2")}</span></span>`
    : view === "redo" ? `<span class="slot"><span aria-hidden="true">→</span><span class="cell bad"><span class="given ${said === "nothing" ? "word" : ""}">${said}</span></span></span>`
    : view === "right" ? `<span class="slot done"><span aria-hidden="true">→</span> <b>${said}</b><span class="mark" aria-hidden="true">✓</span></span>` : "";
  const option = (c, i) => {
    const wrong = screen.tried.includes(c.answer), right = view === "right" && c.right;
    return `<button type="button" data-i="${i}" class="${wrong ? "bad" : right ? "good" : ""}" ${wrong || finished ? "disabled" : ""}>${esc(c.answer)}${wrong ? `<span class="unseen">, wrong</span>` : right ? `<span class="unseen">, right</span>` : ""}</button>`;
  };
  const under = !isNumber ? `<div class="options">${choices.map(option).join("")}</div>`
    : view === "ask" ? `<div class="answer"><button type="button" id="none" class="${screen.bad.includes("none") ? "bad" : ""}">It doesn’t go to anything</button>${pad(KEYS)}</div>` : "";

  const card = view === "right" ? { kind: "right", lead: "Right.", text: q.working }
    : view === "working" ? { kind: "plain", text: q.working, small: "You’ll get this one again, without the working." } : screen.card;
  // Help comes one step at a time: the idea after a first miss, the working after a second.
  const missed = view === "redo" || (view === "ask" && screen.card);
  const help = view === "work" ? (redo ? "" : "Type the answer") : !missed ? "" : missesInARow(q) >= 2 ? "Show me the working" : "See the idea again";

  // One line under the fraction says what can be done to it now. A message about a miss takes its place.
  const words = !isNumber || finished || (screen.card && screen.card.kind !== "hint" && view !== "redo") ? ""
    : cut ? `Now work out what’s left near x = ${q.at}.`
    : view === "redo" ? "Do it in steps, to see which one breaks."
    : view === "work" ? (!whole.length ? "Now tap the bracket that cancels." : half ? `Now split ${q[whole[0]]} too.` : `Tap ${whole.length === 1 ? q[whole[0]] : "a part"} to split it.`)
    : !whole.length ? "Tap what cancels, or type the answer."
    : half && screen.given ? `You’ve already split ${q[whole[0] === "top" ? "bottom" : "top"]}. Split ${q[whole[0]]} too, or type the answer.`
    : `${half ? "Split" : "Tap"} ${whole.length === 1 ? q[whole[0]] : "a part"} ${half ? "too" : "to split it"}, or type the answer.`;

  const mainButton = isNumber || finished ? { ask: "Check", redo: "Do it in steps", work: "" }[view] ?? "Next" : null;   // options are their own buttons
  main.innerHTML = `
    <div class="goal">${screen.review ? `<p class="small">Quick check, to see if it stuck</p>` : ""}<h1>${letters(q.ask)}</h1></div>
    <div class="field idea sums"><div class="maths line" id="sum">${isNumber ? sumHtml(q, !finished) : frac(letters(q.top), letters(q.bottom))}${slot}</div>
      ${cardHtml(card)}${words ? `<p id="words">${letters(words)}</p>` : ""}</div>
    ${under ? `<div class="act">${under}</div>` : ""}
    ${mainButton !== null ? bar(mainButton, help) : help ? `<div class="bar"><button type="button" id="second">${help}</button></div>` : ""}`;

  function check(answer) {
    if (answer === null) return;
    const row = saveAttempt(q, answer);
    if (row.right) return change({ view: "right", picked: answer, draft: "", card: null, bad: [], redo: false });
    const points_to = record.attempts.at(-1).points_to;
    // Only when the hint is about factorising too. Under a hint about limits it would say the opposite.
    const small = points_to === "P2" && row.points_to !== q.concept ? "This looks like a factorising slip, not a limits one." : "";
    if (!isNumber) return change({ picked: answer, tried: [...screen.tried, answer], card: miss("Not quite.", row.hint) });
    if (!cut) return change({ view: "redo", picked: answer, draft: "", bad: [], redo: true, card: miss("Not quite.", row.hint, small) });
    change({ picked: answer, bad: [answer === "none" ? "none" : "box"], card: miss("Not quite.", `Your steps are right. Now put ${q.at} in place of x in what’s left.`) });
  }

  main.querySelectorAll("[data-split]").forEach((b) => { b.onclick = () => openSplit(b.dataset.split); });
  main.querySelectorAll("[data-factor]").forEach((b) => { b.onclick = () => tapFactor(q, b.dataset.factor, b.dataset.part); });
  main.querySelectorAll(".options button").forEach((b) => { b.onclick = () => check(choices[b.dataset.i].answer); });
  main.querySelectorAll(".tap").forEach((b) => b.setAttribute("aria-describedby", $("say") ? "say" : "words"));
  if (help) $("second").onclick = () => help === "Show me the working" ? change({ view: "working", card: null, bad: [] })
    : help === "Type the answer" ? change({ view: "ask", card: null, bad: [] }) : show("idea", null, { from: q.id, card: screen.card });

  if (view === "work") $("next").classList.add("quiet");
  else if (view !== "ask") {
    if ($("say")) $("next").setAttribute("aria-describedby", "say");     // a screen reader reads the message with the button
    $("next").onclick = () => finished ? goOn(q.id) : whole.length === 1 ? openSplit(whole[0]) : change({ view: "work", card: asHint(screen.card) });
  } else if (isNumber) {
    const box = $("box");
    wireNumber(() => { screen.bad = []; box.parentElement.classList.remove("bad"); $("none").classList.remove("bad"); coolCard(); }, () => screen.bad.includes("box"));
    $("none").onclick = () => check("none");
    $("next").onclick = () => check(readNumber(box.value));
    box.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); if (!$("next").disabled) check(readNumber(box.value)); } };
    box.setAttribute("aria-label", q.ask);
    if ($("say")) box.setAttribute("aria-describedby", "say");
    if (!onPhone()) box.focus({ preventScroll: true });
  }
  fitMaths();
  onResize(main.querySelector(".field"), fitMaths);
}


// ---------- Splitting one part into brackets ----------
// The page does the writing and multiplies out. The student finds the numbers.

// A blank always shows its sign, so a typed 4 reads "+4" and never "x times 4". A sign typed after the digits flips it.
function withSign(text, before) {
  const t = text.replace(/-/g, "−").replace(/[^0-9+−]/g, ""), digits = t.replace(/[+−]/g, "").slice(0, 2);
  const signs = t.replace(/\d/g, ""), old = /^[+−]/.test(before) ? before[0] : "";
  if (!digits && signs === "+" && before.length > 1) return "";          // the last digit was deleted, and the + came with it
  const sign = signs.length > 1 && old ? signs.replace(old, "")[0] : signs[0];
  return (sign ?? (digits ? "+" : "")) + digits;
}

// Reviews on a later day don't give the bracket shape: once it's been answered right on an earlier day, they write it.
const writesAlone = (q) => record.attempts.some((a) => a.question === q.id && a.right && a.day < today());

function drawSplit(q) {
  const row = splitRow(q, screen.part), target = readPoly(q[screen.part]), pieces = row.shape.split("_");
  const alone = writesAlone(q) && !screen.shape, oneByOne = !alone && row.fill === "one by one";
  const count = alone ? 1 : pieces.length - 1;
  const turn = oneByOne ? [0, ...Array.from({ length: count - 1 }, (_, i) => count - 1 - i)] : [...Array(count).keys()];   // first bracket, last number, then the middle
  const values = Array.from({ length: count }, (_, i) => screen.blanks[i] || ""), locked = Array.from({ length: count }, (_, i) => Boolean(screen.locked[i]));
  const isMiddle = (i) => pieces[i + 1].startsWith("x");                 // the number in front of an x
  // After a wrong number, stay on it. The next key replaces it.
  const isBad = (i) => screen.bad.includes(i) && !locked[i], wrong = turn.find(isBad);
  let active = wrong ?? turn.find((i) => !locked[i] && !values[i]) ?? turn.find((i) => !locked[i]), fresh = wrong !== undefined, untouched = fresh;

  // What a blank holds as a number. Null while it isn't one yet.
  const number = (i) => {
    const m = values[i].match(/^([+−]?)(\d{0,2})$/);
    if (!m || (!m[2] && !(isMiddle(i) && m[1]))) return null;
    return (m[1] === "−" ? -1 : 1) * (m[2] ? Number(m[2]) : 1);
  };
  const filled = () => pieces.map((t, i) => t + (i < count ? signed(number(i)).replace(" ", "") : "")).join("");
  // The brackets so far, with a null for each blank that isn't filled in.
  function soFar() {
    if (alone) return readBrackets(values[0]);
    const list = row.shape.slice(1, -1).split(")(").map((b) => (b.includes("²") ? [0, 0, 1] : [0, 1]));
    let i = 0;
    row.shape.slice(1, -1).split(")(").forEach((b, n) => b.replace(/_(x?)/g, (_, x) => { list[n][x ? 1 : 0] = number(i++); }));
    return list;
  }

  const typed = () => values.some((v, i) => v && !locked[i]);
  const ready = () => alone ? typed() : typed() && values.every((v, i) => (v ? number(i) !== null : oneByOne));
  const misses = splitMisses(q, screen.part);
  // Reasoning for one blank, worked out from the numbers in the question. Never the number itself.
  function hintFor(i) {
    const whole = q[screen.part], a = number(0);
    if (!oneByOne) return `Which two numbers multiply to ${plain(target[0])} and add to ${plain(target[1])}?`;
    if (i === 0) return `x = ${q.at} makes ${whole} zero. Which bracket is zero when x is ${q.at}?`;
    if (i === count - 1) return `The last numbers multiply to ${plain(target[0])}.${locked[0] ? ` So ${plain(a)} times what gives ${plain(target[0])}?` : ""}`;
    return target[2] === 0 ? `${whole} has no x² term.${locked[0] ? ` You already have ${writePoly([0, 0, a])}, so what cancels it?` : ""}`
      : `${whole} needs ${writePoly([0, 0, target[2]])}.${locked[0] ? ` You already have ${writePoly([0, 0, a])}, so how many more?` : ""}`;
  }
  const start = alone ? "Write it as two brackets." : oneByOne ? "Start with the first bracket, or fill in all three." : "Fill in both numbers, with their signs.";
  // While the steps are being redone they can't be skipped, so the way out is the working.
  const second = alone && misses ? "Show me the shape" : !screen.redo ? "Type the answer" : misses ? "Show me the working" : "";

  const blank = (i, extra, label) => `<span class="cell ${isBad(i) ? "bad" : ""}"><input class="blank ${extra}" data-b="${i}" aria-label="${label}"></span>`;
  const brackets = alone ? blank(0, "free", `${q[screen.part]} as brackets`)
    : `<span class="br">${pieces.map((t, i) => letters(t) + (i === count ? "" : locked[i] ? `<b>${signed(number(i))}</b>` : blank(i, "", `blank ${i + 1} of ${count}`))).join("").replaceAll(")(", `)</span><span class="br">(`)}</span>`;
  const card = screen.card;
  main.innerHTML = `
    <div class="goal"><h1>Split ${letters(q[screen.part])} into brackets</h1></div>
    <div class="field idea sums"><div class="maths split" id="sum"><div>${letters(q[screen.part])} =</div><div class="brs ${oneByOne ? "stack" : ""}">${brackets}</div>
      ${oneByOne || alone ? `<div id="sofar" class="small-maths" aria-live="polite"></div>` : ""}</div>
      ${card?.kind === "yes" ? `<p id="words"><b class="yes">✓ Yes.</b> ${card.text}</p>` : card ? cardHtml(card) : `<p id="words">${letters(start)}</p>`}</div>
    <div class="act">${pad(alone ? BRACKET_KEYS : BLANK_KEYS)}</div>
    ${bar("Check", second)}`;

  const box = (i) => main.querySelector(`[data-b="${i}"]`);
  function refresh() {
    main.querySelectorAll(".blank").forEach((b) => { const on = Number(b.dataset.b) === active; b.classList.toggle("on", on); b.classList.toggle("picked", on && fresh && onPhone()); });
    const made = oneByOne || alone ? soFar() : null;
    if ($("sofar")) $("sofar").innerHTML = made && (oneByOne || made.length > 1) ? `so far: ${letters(writePoly(multiply(made)))}` : "";
    $("next").textContent = typed() ? "Check" : alone ? "Show me the shape" : "Give me a hint";
    if (second === "Show me the shape") $("second").hidden = !typed();     // the main button already says it
    $("next").disabled = typed() && (!ready() || untouched);              // the same wrong numbers can’t be checked twice
  }
  const keep = (extra) => change({ blanks: values, locked, bad: [], card: null, ...extra });
  // Moving to a number that is still marked wrong makes it ready to be typed over, like the first one.
  const moveTo = (i) => { active = i; fresh = !alone && isBad(i); refresh(); };
  const nextBlank = () => {
    const open = turn.filter((i) => !locked[i]);
    moveTo(open[(open.indexOf(active) + 1) % open.length]);
    if (!onPhone()) { box(active).focus(); if (fresh) box(active).select(); }
  };

  // From the second slip on, it says which skill this is. The record already knows it as P2.
  const notLimits = () => splitMisses(q, screen.part) >= 2 ? "This part is factorising, not limits." : "";
  // Which of the two numbers to mark. If one of them fits a right split, only the other is wrong.
  function wrongOnes() {
    const ways = waysToFill(target), fits = (i) => ways.some((way) => way[i] === number(i));
    return fits(0) ? [1] : fits(1) ? [0] : [0, 1];
  }

  // Multiplies the brackets out and compares. This is the only test of a whole split.
  function judge(brackets) {
    const made = multiply(brackets), right = same(made, target), entered = brackets.map((b) => `(${writePoly(b)})`).join("");
    saveStep(q, `split ${screen.part}`, entered, right, row.points_to);
    if (!right) {
      const more = !alone && splitMisses(q, screen.part) >= 2 ? ` ${hintFor(0)}` : "";
      return keep({ card: miss("Not quite.", `${entered} gives ${writePoly(made)}, not ${q[screen.part]}.${more}`, notLimits()), bad: alone ? [0] : wrongOnes() });
    }
    change({ sum: { ...screen.sum, [screen.part]: tidy(brackets) }, bad: [], card: null, view: "work", part: null, blanks: [], locked: [], shape: false });
  }

  function check() {
    if (alone) {
      const brackets = readBrackets(values[0]);
      if (!brackets) return keep({ card: hint("Write it as brackets multiplied, like (x + 1)(x + 5).") });
      if (brackets.filter((b) => degree(b) > 0).length < 2) return keep({ card: hint("That isn’t split yet. It needs two brackets with an x in each.") });
      return judge(brackets);
    }
    if (!oneByOne) return judge(readBrackets(filled()));
    // One by one: a number is right if some way of filling the rest still gives the target.
    for (const i of turn) {
      if (locked[i] || !values[i]) continue;
      if (waysToFill(target).some((way) => way[i] === number(i) && way.every((n, k) => !locked[k] || n === number(k)))) { locked[i] = true; continue; }
      saveStep(q, `split ${screen.part}, number ${i + 1}`, plain(number(i)), false, row.points_to);
      return keep({ card: miss(`${number(i) > 0 ? "+" : ""}${plain(number(i))} doesn’t work.`, hintFor(i), notLimits()), bad: [i] });
    }
    const left = turn.find((i) => !locked[i]);
    if (left === undefined) return judge(readBrackets(filled()));
    keep({ card: { kind: "yes", text: left === count - 1 ? "Next, the last number." : left === 0 ? "Next, the first bracket." : "Now the middle one." } });
  }

  main.querySelectorAll(".blank").forEach((b) => {
    const i = Number(b.dataset.b);
    b.inputMode = onPhone() ? "none" : "text";
    b.autocomplete = "off";
    b.setAttribute("aria-describedby", $("say") ? "say" : "words");
    b.value = values[i];
    b.onfocus = b.onclick = () => moveTo(i);
    b.oninput = () => {
      b.value = alone ? b.value.replace(/-/g, "−").replace(/\^2/g, "²").slice(0, 24) : withSign(b.value, values[i]);
      values[i] = b.value;
      screen.bad = screen.bad.filter((k) => k !== i);
      b.parentElement.classList.remove("bad");
      coolCard();
      untouched = false;
      screen.blanks = values;
      fresh = false;
      refresh();
    };
    b.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); typed() && ready() ? check() : nextBlank(); } };
  });
  wirePad(() => box(active), alone ? 24 : 3, nextBlank, () => fresh);
  const giveShape = () => change({ shape: true, blanks: [], locked: [], card: null, bad: [] });
  $("next").onclick = () => typed() ? check() : alone ? giveShape() : keep({ card: hint(hintFor(active)) });
  if (second) $("second").onclick = () => second === "Show me the shape" ? giveShape() : change({ view: second === "Show me the working" ? "working" : "ask", card: null, bad: [] });
  refresh();
  fitMaths();
  onResize(main.querySelector(".field"), fitMaths);
}


// ---------- Screen 4: done ----------

function drawDone() {
  const now = currentState();
  const words = {
    learned: ["Learned, for today", "You’ve got all three right. That could still be short-term memory, so one quick question on another day decides if it’s solid."],
    solid: ["Solid", "You got it right again on a later day. Nothing to do here until it’s been left alone for a week."],
  }[now.state];
  main.innerHTML = `
    <div class="field"><ol class="path" aria-label="How your state moved">${now.path.slice(-6).map((s) => `<li>${NAMES[s]}</li>`).join("")}</ol></div>
    <div class="act"><h1>${words[0]}</h1><p>${words[1]}</p>
      ${canSave ? "" : `<p class="small">This browser isn’t letting the page save, so your answers will go when you close it.</p>`}</div>
    ${bar(now.state === "solid" ? "Pretend a week passes" : "Pretend it’s tomorrow", "See the lesson again").replace('"bar"', '"bar tall"')}`;
  $("next").onclick = () => skipDays(now.state === "solid" ? 7 : 1);
  $("second").onclick = () => { screen = { ...FRESH }; show("hook"); };
}

function skipDays(n) {
  record.skipped_days += n;
  saveRecord();
  if (location.hash === "#how") return draw();
  goOn();
}


// ---------- The "How this works" page ----------

function table(rows, columns = Object.keys(rows[0] || {})) {
  if (!rows.length) return `<p class="small">No rows yet.</p>`;
  return `<div class="scroll"><table><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${columns.map((c) => `<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function drawHow() {
  const attempts = record.attempts.map((a) => ({ ...a, day: dayText(a.day), counts: a.right || a.counts !== false }));
  const now = currentState();
  const needs = data.links.filter((l) => l.from === "8" && l.kind === "requires");
  const hint = data.answers.filter((a) => a.question === "8.3" && a.answer === "2");
  const full = [["concepts", data.concepts], ["links", data.links], ["questions", data.questions], ["splits", data.splits], ["answers", data.answers]];
  const steps = (record.steps || []).map((s) => ({ ...s, day: dayText(s.day) }));
  main.innerHTML = `<div class="how">
    <h1>How this page works</h1>
    <p>It’s three files. <b>data.json</b> holds the tables, <b>app.js</b> holds the rules that read them, and <b>index.html</b> is the layout and colours. There’s no server and no database.</p>

    <h2>The links table decides what a concept needs</h2>
    <p>In SQL you’d ask for concept 8’s prerequisites like this:</p>
    <pre>SELECT * FROM links
WHERE "from" = '8' AND kind = 'requires';</pre>
    <p>The page does the same in JavaScript. <code>filter</code> is WHERE, and the part after <code>=&gt;</code> is the condition, checked on each row <code>l</code>:</p>
    <pre>data.links.filter(l =&gt; l.from === "8" &amp;&amp; l.kind === "requires")</pre>
    ${table(needs)}
    <p>A “requires” link decides order. A “covers” link only gives credit: 12p covers 12, so passing the proof would mark the result as learned.</p>

    <h2>The answers table picks the hint</h2>
    <p>Each wrong answer we expect has its own row. Someone who types 2 for question 8.3 gets this one:</p>
    ${table(hint, ["question", "answer", "hint", "points_to"])}
    <p><code>points_to</code> is our guess at where the mistake comes from. An answer we didn’t expect gets the “anything else” row.</p>

    <h2>The step that breaks decides what a mistake means</h2>
    <p>A wrong final number doesn’t say what went wrong, so by itself it changes nothing. The page asks you to do the question again in steps, and the first step that breaks decides:</p>
    ${table([
      { step: "Splitting into brackets", points_to: "P2, factoring", "counts against this concept": "No" },
      { step: "Cancelling", points_to: "8, this concept", "counts against this concept": "Yes" },
      { step: "The final value, after cancelling", points_to: "8, this concept", "counts against this concept": "Yes" }])}
    <p>If every step comes out right the second time, it was a slip and nothing is marked. The question about the hole has no steps, so a wrong option there counts straight away.</p>

    <h2>Your record is one more table</h2>
    <p>Each answer you give adds a row. The state isn’t stored: it’s worked out from these rows every time, like a view. Right now it says <b>${NAMES[now.state]}</b>.</p>
    ${table(attempts, ["day", "question", "answer", "right", "points_to", "counts"])}
    <p>The state skips rows where <code>counts</code> is false, like adding <code>WHERE counts</code>. An empty <code>points_to</code> on a wrong answer means no step has broken.</p>
    <p>Part-way through, the bottom of the page counts what’s right instead. It only says Struggling while your last answer is a miss that counts.</p>
    <p>When you split or cancel inside a question, each step goes in a second table. Checking the same wrong thing twice adds one row.</p>
    ${table(steps, ["day", "question", "step", "entered", "right", "points_to"])}
    ${table([
      { state: "Not seen", rule: "No answers yet. Part-way through with no miss that counts is also this." },
      { state: "Struggling", rule: "A miss counted, until every question’s latest answer is right" },
      { state: "Learned", rule: "Every question’s latest answer is right" },
      { state: "Solid", rule: "Right again on a later day" },
      { state: "Fading", rule: "Was solid, then no answers for 7 days" }])}

    <h2>Your progress stays on this device</h2>
    <p>The record is kept in this browser only. Another phone or laptop starts from zero, and clearing the browser’s data wipes it.${canSave ? "" : " This browser isn’t letting the page save, so it goes when you close the page."}</p>
    <p>To see the later states without waiting, skip ahead. The page thinks today is ${dayText(today())}.</p>
    <div class="row"><button id="day">Skip a day</button><button id="week">Skip a week</button><button id="reset">Start from zero</button></div>

    <h2>What isn’t built yet</h2>
    <p>Only concept 8 has a lesson. When a mistake points to a prerequisite, the page tells you but doesn’t test that prerequisite. No rule uses “covers” links yet, because 12p has no lesson.</p>

    <h2>Every row in data.json</h2>
    <p>To change a question or a hint, change its row. The rules don’t need touching.</p>
    ${full.map(([name, rows]) => `<details><summary>${name}, ${rows.length} rows</summary>${table(rows)}</details>`).join("")}
  </div>`;
  $("day").onclick = () => skipDays(1);
  $("week").onclick = () => skipDays(7);
  $("reset").onclick = () => {
    if ($("reset").dataset.sure) {
      record = { attempts: [], steps: [], skipped_days: 0 };
      saveRecord();
      screen = { ...FRESH };
      return draw();
    }
    $("reset").dataset.sure = "yes";
    $("reset").textContent = "Erase all my answers?";
  };
}


// ---------- 4. START ----------

async function start(kept) {
  try {
    data = await (await fetch("data.json")).json();
  } catch {
    main.innerHTML = `<div class="words"><h1>The lesson didn’t load</h1><p>Reload the page to try again.</p></div>`;
    return;
  }
  loadRecord();
  const q = nextQuestion();
  if (kept && kept.name) screen = { ...FRESH, ...kept };                      // the page was updated while open
  else if (record.attempts.length) screen.name = "done";
  if (screen.name === "question" && !data.questions.some((row) => row.id === screen.question)) screen.name = "hook";
  addEventListener("hashchange", () => {
    // Coming back from "How this works": days may have been skipped, so check again.
    if (location.hash !== "#how" && screen.name === "done") return goOn();
    draw();
  });
  screen.name === "done" && q ? ask(q) : draw();
}

if (window.claude?.hot?.snapshot) window.claude.hot.snapshot(() => screen);
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
