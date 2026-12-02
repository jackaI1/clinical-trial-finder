import { DATA } from './data.js';
import { PRESETS } from './presets.js';
import { assess, evalTest, factsIn, impliedAnswers, isKnown, nextQuestion, noOtherAnswers, rank, reachKm, reqStatus, sexAnswers, trialsFor, trialsInReach } from './engine.js';

// Typing is off unless an AI endpoint is configured (see ai/README.md).
// Set window.TRIAL_FINDER_AI = 'https://your-worker.example/understand' before this script loads.
const AI_ENDPOINT = window.TRIAL_FINDER_AI || null;
let typingOff = false; // set for the rest of the visit once the day's free AI allowance runs out
const canType = () => Boolean(AI_ENDPOINT) && !typingOff;
const MAX_QUESTIONS = 8;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;

const $ = id => document.getElementById(id);
const view = $('view');

// data.js is a small index. Each condition's trials are in their own file,
// fetched the first time someone picks that condition.
DATA.trials = [];
const loaded = new Map();   // id -> promise of its file
const ready = new Set();    // ids whose file has arrived
function fetchCondition(id) {
  const c = DATA.conditions.find(x => x.id === id);
  if (!loaded.has(id)) {
    loaded.set(id, fetch(new URL(c.file, import.meta.url)).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).then(chunk => { ready.add(id); return chunk; }).catch(error => { loaded.delete(id); throw error; }));
  }
  return loaded.get(id);
}
async function loadCondition(id) {
  const chunk = await fetchCondition(id);
  Object.assign(DATA.questions, chunk.questions);
  Object.assign(DATA.phrases, chunk.phrases);
  DATA.trials = chunk.trials;
}

// ---------- state, screens and Back
//
// One screen at a time. `current` redraws the screen on show. Before any answer
// changes the state, commit() saves a copy along with that screen, so Back (the
// page's own or the browser's) can put both back exactly as they were.

let state, current = null, trail = [];
// "Start over" bumps this, so a file or AI reply that arrives late is dropped.
let run = 0;
const fresh = () => ({ condition: null, facts: {}, asked: [], answered: 0, left: null, filesAdded: [], filesDone: false, demo: false,
  open: null, extra: 0, notice: null, asking: null, view: 'start', changing: false });
function reset() {
  run += 1;
  state = fresh();
  trail = [];
  startView();
  updateTools();
}
function commit() {
  if (!current) return;
  const { notice, ...rest } = state;
  trail.push({ snap: structuredClone(rest), render: current });
  window.history.pushState({ step: trail.length }, '');
}
function back() {
  const last = trail.pop();
  if (!last) return;
  run += 1;
  state = { ...last.snap, notice: null };
  last.render();
  updateTools();
}
// The page's Back goes through the browser's history, so both behave the same.
function goBack() {
  if (busy || !trail.length) return;
  window.history.back();
}
// Takes back a commit() whose step didn't happen (a file that didn't load, a reply with nothing in it).
let ignorePop = 0;
function undoCommit() {
  trail.pop();
  ignorePop += 1;
  window.history.back();
}
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop -= 1; return; }
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  if (!busy) back();
});

// ---------- small helpers

const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(kid));
  return node;
};
const svg = (path, cls = 'ico') => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 20 20'); node.setAttribute('aria-hidden', 'true'); node.setAttribute('class', cls);
  node.innerHTML = path;
  return node;
};
const ICON = {
  file: '<path d="M5 2h7l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm7 1.5V7h3.5L12 3.5ZM7 10h6v1.5H7V10Zm0 3h6v1.5H7V13Z"/>',
  search: '<path d="M8.5 2a6.5 6.5 0 0 1 5.2 10.4l4 4-1.4 1.4-4-4A6.5 6.5 0 1 1 8.5 2Zm0 2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z"/>',
  lock: '<path d="M6 8V6a4 4 0 1 1 8 0v2h1a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h1Zm2 0h4V6a2 2 0 1 0-4 0v2Z"/>',
  send: '<path d="M3 10.8V9.2h10.2L8.6 4.6 9.7 3.5 16.2 10l-6.5 6.5-1.1-1.1 4.6-4.6H3Z"/>',
  close: '<path d="m5.2 4 4.8 4.8L14.8 4 16 5.2 11.2 10l4.8 4.8-1.2 1.2-4.8-4.8L5.2 16 4 14.8 8.8 10 4 5.2 5.2 4Z"/>',
  heart: '<path d="M10 17.3 8.9 16.3C4.6 12.4 2 10 2 7.1 2 4.8 3.8 3 6.1 3c1.3 0 2.6.6 3.4 1.6l.5.6.5-.6C11.3 3.6 12.6 3 13.9 3 16.2 3 18 4.8 18 7.1c0 2.9-2.6 5.3-6.9 9.2L10 17.3Z"/>',
  pen: '<path d="M13.6 2.6a2 2 0 0 1 2.8 0l1 1a2 2 0 0 1 0 2.8L7.3 16.5 3 17.5l1-4.3L13.6 2.6Zm-8 11.4-.4 1.6 1.6-.4 8.3-8.3-1.2-1.2L5.6 14Z"/>',
  chev: '<path d="m7.5 4 6 6-6 6-1.4-1.4 4.6-4.6-4.6-4.6L7.5 4Z"/>',
};
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;
const DX = DATA.diagnoses || {};
const PROPER = /^(English|French|Alagille|Alzheimer|Angelman|Crohn|Dravet|Duchenne|Ewing|Fabry|Friedreich|Gaucher|Hodgkin|Huntington|Lewy|Lyme|Merkel|Niemann|Parkinson|Peyronie|Phelan|Pompe|Sjögren|Tourette|Von|Waldenström|Wilms|Down|Barth|Marfan)\b/;
const lowerFirst = s => (/^[A-Z]{2}|^[A-Z][a-z]*[A-Z]/.test(s) || PROPER.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const upperFirst = s => s.charAt(0).toUpperCase() + s.slice(1);
const join = list => (list.length < 2 ? list[0] || '' : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);
const cond = () => DATA.conditions.find(c => c.id === state.condition);
// The diagnosis they picked: {value: "group" or "group/item", g, s, item}.
function mainDx() {
  const value = state.facts.dx_main?.value;
  if (!value) return null;
  const [g, s] = value.split('/');
  return { value, g, s, item: (DX[g]?.items || []).find(i => i.id === s) };
}
const conditionName = () => {
  if (state.condition === 'healthy') return 'healthy volunteers';
  const item = mainDx()?.item;
  return item ? lowerFirst(item.label) : cond()?.name ?? 'your condition';
};

// Runs one tap at a time. The tapped answer shows as picked for a moment first.
let busy = false;
async function act(fn, button) {
  if (busy) return;
  busy = true;
  try {
    if (button) {
      button.classList.add('picked');
      if (!calm) await new Promise(r => setTimeout(r, 140));
    }
    await fn();
  } finally {
    busy = false;
  }
}

// Draws a screen, moves to the top, and puts focus on its heading so keyboard
// and screen reader users start at the new question.
function paint(nodes, { focus = 'h1', title } = {}) {
  view.replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
  view.classList.remove('enter');
  void view.offsetWidth;
  view.classList.add('enter');
  window.scrollTo({ top: 0, behavior: 'auto' });
  const target = focus && view.querySelector(focus);
  if (target) {
    if (!target.matches('input, textarea, button, a')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }
  $('status').textContent = title || '';
}

// ---------- facts

function display(key, fact) {
  if (!fact) return '';
  if (fact.state === 'unsure' || fact.state === 'private') return 'Skipped';
  if (fact.label) return fact.label;
  const q = DATA.questions[key];
  if (fact.value !== undefined) {
    if (key === 'area') return DATA.areas.find(a => a.id === fact.value)?.label ?? fact.value;
    const opt = q?.options?.find(o => o.value === fact.value);
    return opt ? opt.label : fact.value;
  }
  if (key === 'years_dx') return `About ${Math.round((fact.lo + fact.hi) / 2)} years`;
  const unit = q?.unit ?? '';
  return fact.lo === fact.hi ? `${fact.lo}${unit}` : `${fact.lo} to ${fact.hi}${unit}`;
}
function factLabel(key) {
  if (key === 'condition') return 'Condition';
  if (key === 'dx_main') return 'Diagnosis';
  return DATA.questions[key]?.label ?? key;
}
// An answer worked out from another one, by the label of one of the question's tiles.
function optionFact(key, pick, from) {
  const o = DATA.questions[key]?.options?.find(pick);
  if (!o || isKnown(state.facts[key])) return;
  state.facts[key] = { ...(o.value !== undefined ? { value: o.value } : { lo: o.lo, hi: o.hi, label: o.label }), source: 'Worked out', from };
}
// A healthy volunteer has no condition to treat, so isn't on dialysis or insulin.
const HEALTHY_ANSWERS = { dialysis: 'no', insulin: 'no', b51_insulin_method: 'none', b56_aid: 'no', b57_noninsulin: 'no' };
function setFact(key, fact) {
  state.facts[key] = fact;
  for (const [k, f] of Object.entries(state.facts)) if (f?.from === key && k !== key) delete state.facts[k];
  // "Male" also answers pregnancy, "do you identify as a woman" and similar.
  if (key === 'sex') Object.assign(state.facts, sexAnswers(fact.value, state.facts));
  // Not pregnant: no "how many weeks" or "how many babies".
  if ((key === 'pregnant' && isKnown(fact) && fact.value !== 'pregnant') || (key === 'sex' && fact.value === 'male')) {
    optionFact('b23_weeks_pregnant', o => /not pregnant/i.test(o.label), key);
  }
  if (key === 'other_dx' && fact.value === 'none') applyNoOther();
  if (key === 'dx_main') {
    Object.assign(state.facts, impliedAnswers(DATA.questions, fact.value, state.facts));
    // A diagnosis can settle sex (prostate cancer), which settles pregnancy too.
    if (state.facts.sex?.source === 'Your diagnosis') Object.assign(state.facts, sexAnswers(state.facts.sex.value, state.facts));
  }
  if (key === 'dialysis' && fact.value === 'no') optionFact('b23_dialysis_months', o => /not on dialysis/i.test(o.label), key);
  if (key === 'insulin' && fact.value === 'no') optionFact('b51_insulin_method', o => o.value === 'none', key);
  // "No organ or bone marrow transplant" also answers the stem cell transplant question.
  if (key === 'transplant' && fact.value === 'no') optionFact('b03_sct', o => o.value === 'none', key);
}
// Follow-up questions that only make sense after a certain answer.
const ONLY_IF = { b23_babies: f => f.pregnant?.value === 'pregnant' || !isKnown(f.pregnant) };
const skipped = () => Object.keys(ONLY_IF).filter(k => !ONLY_IF[k](state.facts));
// Takes an answer back so it can be asked again, with the answers it settled.
function clearFact(key) {
  delete state.facts[key];
  for (const [k, f] of Object.entries(state.facts)) {
    if (f.from === key) delete state.facts[k];
    if (key === 'other_dx' && f.source === 'No other diagnoses') delete state.facts[k];
  }
  state.asked = state.asked.filter(k => k !== key);
}

// "No other diagnoses" answers every question about having some other condition
// with its "no", except questions about the diagnosis they picked.
function applyNoOther() {
  Object.assign(state.facts, noOtherAnswers(DATA.questions, state.facts.dx_main?.value, state.facts));
}

// Picking a condition, by tapping, typing or a demo patient.
function settleCondition(c, item) {
  state.condition = c.id;
  for (const [k, v] of Object.entries(c.facts || {})) if (!state.facts[k]) setFact(k, { value: v, source: 'condition' });
  if (item) setFact('dx_main', { value: `${c.id}/${item.id}`, source: 'condition' });
  else if (!(DX[c.id]?.items || []).length && !state.facts.dx_main) setFact('dx_main', { value: c.id, source: 'condition' });
  if (c.id === 'healthy') {
    if (!state.facts.other_dx) setFact('other_dx', { value: 'none', source: 'condition' });
    for (const [k, v] of Object.entries(HEALTHY_ANSWERS)) if (!isKnown(state.facts[k])) state.facts[k] = { value: v, source: 'Worked out', from: 'condition' };
  }
}

// What "Your answers" lists: the things they told us, not what was worked out from them.
const HIDDEN_SOURCES = ['condition', 'No other diagnoses', 'Your diagnosis', 'Worked out'];
function answerEntries() {
  if (!state.condition) return [];
  const entries = Object.entries(state.facts).filter(([, f]) => !HIDDEN_SOURCES.includes(f.source));
  entries.unshift(['condition', { label: state.condition === 'healthy' ? 'Healthy volunteer' : mainDx()?.item?.label ?? cond().label, source: 'You said' }]);
  return entries;
}
function updateTools() {
  const n = answerEntries().length;
  $('tools').hidden = !n;
  $('answers-n').textContent = n ? `(${n})` : '';
}

// ---------- building blocks for a screen

// Answer buttons. Two short answers sit side by side, a few sit in a grid, and long
// lists run one per row.
function choices(options, { layout, labelledby = 'q-title' } = {}) {
  const shape = layout || (options.length === 2 && options.every(o => o.label.length <= 16) ? 'pair'
    : options.length > 6 || options.some(o => o.label.length > 30) ? 'list' : 'grid');
  const wrap = el('div', { class: 'answers ' + shape, role: 'group', 'aria-labelledby': labelledby });
  for (const o of options) {
    const b = el('button', { type: 'button', class: 'answer' + (o.file ? ' file' : '') },
      o.file ? svg(ICON.file) : null,
      el('span', { class: 'answer-label', text: o.label }),
      o.more ? svg(ICON.chev, 'ico chev') : null);
    if (o.hover) { b.addEventListener('pointerenter', o.hover, { once: true }); b.addEventListener('focus', o.hover, { once: true }); }
    b.addEventListener('click', () => act(o.run, b));
    wrap.append(b);
  }
  return wrap;
}

function noticeBox() {
  const n = state.notice;
  state.notice = null;
  if (!n) return null;
  return el('div', { class: 'notice' + (n.warn ? ' warn' : ''), role: n.warn ? 'alert' : null },
    n.title ? el('p', { class: 'notice-title', text: n.title }) : null,
    n.text ? el('p', { class: 'notice-text', text: n.text }) : null,
    n.body || null,
    n.items?.length ? el('ul', { class: 'found' }, n.items.map(t => el('li', { text: t }))) : null,
    n.foot ? el('p', { class: 'notice-foot', text: n.foot }) : null);
}

// Unanswered questions that could still settle a line in a trial that's still possible.
function openFacts() {
  const open = new Set();
  const skip = skipped();
  for (const t of trialsInReach(DATA, state.facts, state.condition)) {
    if (assess(t, state.facts).notmet) continue;
    for (const r of t.reqs) if (reqStatus(r, state.facts) === 'ask') for (const f of factsIn(r.test)) if (!state.facts[f] && DATA.questions[f] && !skip.includes(f)) open.add(f);
  }
  return open;
}
const SET_QUESTIONS = ['years_dx', 'area', 'travel', 'other_dx', 'dx_main'];
const adaptiveCount = () => state.asked.filter(k => !SET_QUESTIONS.includes(k)).length;
// "About 4 questions left". The estimate only ever goes down, so it never discourages.
function progress() {
  if (!state.condition) return null;
  let left = ['dx_main', 'other_dx', 'area', 'travel'].filter(k => !state.facts[k]).length;
  left += Math.max(0, Math.min(MAX_QUESTIONS + state.extra - adaptiveCount(), openFacts().size, 4));
  left = Math.max(1, Math.min(left, state.left ?? Infinity));
  state.left = left;
  return { done: state.answered, left };
}

function navRow({ showProgress = true, label = null } = {}) {
  const p = showProgress ? progress() : null;
  return [
    el('div', { class: 'qnav' },
      trail.length ? el('button', { type: 'button', class: 'back', onclick: goBack }, el('span', { 'aria-hidden': 'true', text: '‹ ' }), 'Back') : el('span'),
      p ? el('span', { class: 'ptext', text: p.left <= 1 ? 'Almost done' : `About ${p.left} questions left` }) : label ? el('span', { class: 'ptext', text: label }) : null),
    p ? el('div', { class: 'progress', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.round((100 * p.done) / (p.done + p.left))}%` })) : null,
  ];
}

// "Checking 7 trials for ADHD that could fit you."
function remainingLine() {
  const trials = trialsInReach(DATA, state.facts, state.condition);
  const live = trials.filter(t => assess(t, state.facts).notmet === 0).length;
  const reach = reachKm(DATA, state.facts);
  return el('p', { class: 'remaining', text: live
    ? `Checking ${plural(live, 'trial')} for ${conditionName()}${reach ? ` within ${reach} km` : ''} that could fit you.`
    : `None of the trials for ${conditionName()}${reach ? ` within ${reach} km` : ''} fit so far.` });
}

function readyBanner(n) {
  if (!n) return null;
  return el('div', { class: 'ready' },
    el('p', {}, el('strong', { text: `You already look like a fit for ${plural(n, 'trial')}.` }), ' Keep going to check the others.'),
    el('button', { type: 'button', class: 'btn small', onclick: e => act(() => { commit(); return showResults(); }, e.currentTarget), text: n === 1 ? 'See it now' : 'See them now' }));
}

// Help texts written for the old buttons.
const fixHelp = s => s && s.replace(/,? ?choose ["“]?I don['’]t know["”]?/gi, ', skip this question').replace(/(choose|pick|tap) ["“]I don['’]t know["”]/gi, 'skip this question')
  .replace(/pick that tile/gi, 'pick that answer');

function screen({ title, why, body, skip, skipLabel = 'Skip this question', typing = true, forTrial = null, banner = 0, showProgress = true, label = null }) {
  state.view = 'question';
  const card = el('section', { class: 'qcard', 'aria-labelledby': 'q-title' },
    forTrial ? el('p', { class: 'context' }, 'For ', el('strong', { text: forTrial.title })) : null,
    el('h1', { id: 'q-title', text: title }),
    why ? el('p', { class: 'why', text: fixHelp(why) }) : null,
    body,
    skip || (typing && canType()) ? el('div', { class: 'qfoot' },
      skip ? el('button', { type: 'button', class: 'textbtn quiet', onclick: e => act(skip, e.currentTarget), text: skipLabel }) : null,
      typing && canType() ? typeLink() : null) : null);
  const progressShown = showProgress && !state.changing;
  paint([navRow({ showProgress: progressShown, label: state.changing ? 'Changing an answer' : label }), noticeBox(),
    progressShown && state.condition ? readyBanner(banner) : null, card,
    progressShown && state.condition ? remainingLine() : null], { title });
}

function loadingScreen(text) {
  paint([el('div', { class: 'qnav' }), el('section', { class: 'qcard loading', 'aria-busy': 'true' },
    el('span', { class: 'dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('p', { text }))], { focus: null, title: text });
}

// ---------- start

const TYPE_NOTE = 'What you type is sent securely to Cloudflare\'s AI just to fill in your answers, and is never saved.';

function startView({ text = '' } = {}) {
  current = () => startView();
  state.view = 'start';
  const input = el('input', { type: 'text', id: 'find', class: 'find', maxlength: 1000, autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
    placeholder: 'Like ADHD or asthma', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'suggest', 'aria-autocomplete': 'list' });
  input.value = text;
  const list = el('ul', { id: 'suggest', class: 'suggest', role: 'listbox', 'aria-label': 'Matching conditions', hidden: true });
  const note = el('p', { class: 'typenote', hidden: true, text: TYPE_NOTE });
  let options = [];
  let active = -1;
  const choose = i => { const o = options[i]; if (o) act(o.run); };
  const mark = i => {
    active = i;
    [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
    if (i >= 0) { input.setAttribute('aria-activedescendant', `opt-${i}`); list.children[i]?.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const close = () => { options = []; list.hidden = true; input.setAttribute('aria-expanded', 'false'); mark(-1); };
  const update = () => {
    const q = input.value.trim();
    const sentence = q.split(/\s+/).length >= 3;
    const found = q ? matches(q) : [];
    options = found.map(x => ({ label: x.item ? x.item.label : x.c.label, note: x.note, exact: x.score === 50,
      run: () => chooseCondition(x.c, x.item), hover: () => fetchCondition(x.c.id).catch(() => {}) }));
    // A sentence rather than a condition name: the AI can read it, if typing is on.
    if (sentence && canType()) options.push({ label: 'Read my sentence and fill in my answers', note: 'AI', ai: true, run: () => readTyped(q) });
    if (q && !options.length) options.push({ label: 'No condition matches that. Browse them all', run: () => { commit(); browseView(); } });
    note.hidden = !(sentence && canType());
    list.replaceChildren(...options.map((o, i) => {
      const li = el('li', { id: `opt-${i}`, role: 'option', 'aria-selected': 'false', class: o.ai ? 'ai' : '' },
        el('span', { class: 'opt-label', text: o.label }), o.note ? el('span', { class: 'opt-note', text: o.note }) : null);
      li.addEventListener('click', () => choose(i));
      li.addEventListener('pointerdown', e => e.preventDefault()); // keep focus in the box
      if (o.hover) li.addEventListener('pointerenter', o.hover, { once: true });
      return li;
    }));
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    mark(-1);
    $('status').textContent = q ? (found.length ? `${plural(found.length, 'suggestion')}` : 'No matches') : '';
  };
  input.addEventListener('input', update);
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && options.length) { event.preventDefault(); mark((active + 1) % options.length); }
    else if (event.key === 'ArrowUp' && options.length) { event.preventDefault(); mark(active <= 0 ? options.length - 1 : active - 1); }
    else if (event.key === 'Escape') close();
    else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      // Enter takes the highlighted row, or the first one when it's exactly what was typed.
      // Otherwise it highlights the first row, so nobody lands in a condition they didn't pick.
      if (active >= 0) choose(active);
      else if (options.length === 1 || options[0]?.exact) choose(0);
      else if (options.length) mark(0);
    }
  });
  const healthy = DATA.conditions.find(c => c.id === 'healthy');
  paint([
    noticeBox(),
    el('section', { class: 'hero' },
      el('h1', { text: 'Find a clinical trial in Canada that you may qualify for' }),
      el('p', { class: 'lede', text: `Answer a few questions, about 2 minutes, no sign-up. It checks all ${DATA.total.toLocaleString('en-CA')} trials recruiting in Canada and shows which ones fit you, and why.` }),
      el('div', { class: 'searchcard' },
        el('label', { for: 'find', class: 'label', text: 'What condition do you want a trial for?' }),
        el('div', { class: 'searchwrap' }, svg(ICON.search, 'ico lead'), input),
        list, note,
        el('p', { class: 'browse' }, el('button', { type: 'button', class: 'textbtn quiet', onclick: () => act(() => { commit(); browseView(); }), text: 'Not sure what it\'s called? Browse all conditions' }))),
      el('p', { class: 'or', text: 'or' }),
      el('div', { class: 'ways' },
        healthy ? way({ icon: ICON.heart, tone: 'healthy', title: 'I\'m a healthy volunteer', sub: `${healthy.count.toLocaleString('en-CA')} studies welcome people without a health condition`, run: () => chooseCondition(healthy) }) : null,
        AI_ENDPOINT ? way({ icon: ICON.pen, title: 'Describe yourself instead', sub: canType() ? 'Write a sentence or two, and AI fills in your answers' : 'Typing is off until tomorrow. You can still search or browse.', off: !canType(), run: () => { commit(); describeView(); } }) : null),
      el('p', { class: 'privacy' }, svg(ICON.lock), el('span', { text: canType()
        ? 'Your answers stay in this browser tab and aren\'t saved or tracked.'
        : 'Everything stays in this browser tab. Nothing is sent, saved or tracked.' }))),
  ], { focus: touch ? null : '#find', title: '' });
  if (text) update();
}

// A big tappable way in, below the search box.
function way({ icon, tone = '', title, sub, run, off = false }) {
  return el('button', { type: 'button', class: `way ${tone}`.trim(), disabled: off, onclick: () => act(run) },
    svg(icon, 'ico way-ico'),
    el('span', { class: 'way-text' }, el('b', { text: title }), el('small', { text: sub })),
    svg(ICON.chev, 'ico chev'));
}

// Describe yourself in a sentence or two; the AI fills in the answers it can.
const EXAMPLE = 'I\'m 58 and live in Toronto. I\'ve had type 2 diabetes for about 6 years, I take metformin, and my last A1C was 8.1.';
function describeView({ text = '' } = {}) {
  current = () => describeView();
  state.view = 'describe';
  const box = el('textarea', { id: 'describe', class: 'describe', rows: 5, maxlength: 1000, 'aria-describedby': 'describe-note',
    placeholder: 'Like: I\'m 34 and live in Calgary. I\'ve had type 1 diabetes for 10 years and use an insulin pump.' });
  box.value = text;
  const go = el('button', { type: 'submit', class: 'btn primary', text: 'Find my trials' });
  const sync = () => { go.disabled = !box.value.trim() || !canType(); };
  box.addEventListener('input', sync);
  box.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); } });
  const form = el('form', { class: 'searchcard describecard' },
    el('label', { for: 'describe', class: 'label', text: 'Tell us about yourself' }),
    el('p', { class: 'hint', text: 'Your condition, age, where you live and any treatments. Anything it fills in, you can check and change.' }),
    box,
    el('p', { class: 'typenote', id: 'describe-note', text: TYPE_NOTE }),
    el('div', { class: 'formrow' }, go,
      el('button', { type: 'button', class: 'textbtn', text: 'Use an example', onclick: () => { box.value = EXAMPLE; sync(); box.focus(); } }),
      el('button', { type: 'button', class: 'textbtn quiet', onclick: () => goBack(), text: 'Search by condition instead' })));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const t = box.value.trim();
    if (t && canType()) act(() => readTyped(t));
  });
  sync();
  if (!canType() && !state.notice) state.notice = { warn: true, title: TYPE_TROUBLE.limit[0], text: TYPE_TROUBLE.limit[1] };
  paint([
    noticeBox(),
    el('section', { class: 'hero' },
      el('h1', { text: 'Describe yourself in your own words' }),
      el('p', { class: 'lede', text: 'Write a sentence or two. AI reads it, fills in the answers it can, and then you answer only what\'s still missing.' }),
      form),
  ], { focus: touch ? null : '#describe', title: 'Describe yourself' });
}

// Conditions and specific diagnoses matching what someone types, best first. Rows
// whose visible name matches beat rows that only match a hidden search word, and
// among those the ones with more trials come first.
const FILLER = new Set(['in', 'of', 'the', 'a', 'an', 'with', 'for', 'and', 'my', 'i', 'have', 'has', 'had', 'im', 'am', 'is', 'to', 'or']);
const plain = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ');
function matches(query) {
  const words = plain(query).split(' ').filter(w => w && !FILLER.has(w));
  // "ADHD in adults": if every word together finds nothing, drop words from the end.
  for (let n = words.length; n > 0; n--) {
    const found = matchWords(words.slice(0, n));
    if (found.length) return found;
  }
  return [];
}
function matchWords(words) {
  // "Children's health (not cancer)" shouldn't come up for "cancer".
  const has = (hay, w) => (' ' + plain(hay).replace(/\bnot [a-z]+/g, '')).includes(' ' + w);
  const all = hay => words.every(w => has(hay, w));
  const phrase = words.join(' ');
  const score = (visible, hidden, low = []) => {
    if (visible.some(n => plain(n).trim() === phrase)) return 50;
    if (visible.some(n => all(n))) return 40;
    if (hidden.some(n => plain(n).trim() === phrase)) return 35;
    if (hidden.some(n => all(n))) return 20;
    if (low.length && all(low.join(' | '))) return 10;
    return 0;
  };
  const out = [];
  for (const c of DATA.conditions) {
    const d = DX[c.id] || {};
    const items = d.items || [];
    for (const item of items) {
      const s = score([item.label], item.words || []);
      // A diagnosis inside a group gets a share of the group's trials, for ordering.
      if (s) out.push({ c, item, score: s, weight: c.count / Math.max(2, items.length / 2), note: c.label });
    }
    const s = score([c.label, c.name], d.words || [], c.keywords || []);
    if (s) out.push({ c, score: s, weight: c.count, note: null });
  }
  // Typing exactly "ADHD" means ADHD, not the whole "autism, ADHD or tics" group.
  const exact = new Set(out.filter(x => x.item && x.score === 50).map(x => x.c.id));
  const perGroup = new Map();
  const labels = new Set();
  return out.filter(x => x.item || !exact.has(x.c.id))
    .sort((a, b) => b.score - a.score || b.weight - a.weight || !!a.item - !!b.item)
    .filter(x => {
      const label = plain(x.item ? x.item.label : x.c.label).trim();
      if (labels.has(label)) return false;
      const n = perGroup.get(x.c.id) || 0;
      if (n >= 3) return false;
      labels.add(label);
      perGroup.set(x.c.id, n + 1);
      return true;
    })
    .slice(0, 8);
}

function browseView() {
  current = browseView;
  screen({ title: 'Which area is your condition in?', showProgress: false, typing: false,
    body: choices(DATA.categories.map(cat => ({ label: cat.label, more: cat.groups.length > 1,
      run: () => {
        if (cat.groups.length === 1) return chooseCondition(DATA.conditions.find(c => c.id === cat.groups[0]));
        commit();
        return categoryView(cat);
      } })), { layout: 'list' }) });
}

function categoryView(cat) {
  current = () => categoryView(cat);
  screen({ title: `${cat.label}: which is closest to yours?`, showProgress: false, typing: false,
    body: choices(cat.groups.map(id => DATA.conditions.find(c => c.id === id)).map(c => ({ label: c.label,
      run: () => chooseCondition(c), hover: () => fetchCondition(c.id).catch(() => {}) })), { layout: 'list' }) });
}

// Only ask how long someone has had it when a trial mainly about that condition asks.
// (A trial filed under several groups means its own main condition, the first one.)
const usesDuration = id => trialsFor(DATA, id).some(t => t.groups[0] === id && t.reqs.some(r => factsIn(r.test).has('years_dx')));

// Fetch a condition's trials. Returns false if it failed or someone started over.
async function loading(c) {
  const mine = run;
  if (!ready.has(c.id)) {
    const prev = current;
    loadingScreen(`Loading ${plural(c.count, 'trial')} for ${c.name}`);
    try {
      await loadCondition(c.id);
    } catch {
      if (mine !== run) return false;
      state.notice = { warn: true, title: 'Those trials didn\'t load.', text: 'Check your connection and try again.' };
      undoCommit();
      prev();
      return false;
    }
    if (mine !== run) return false;
  }
  await loadCondition(c.id);
  return true;
}

async function chooseCondition(c, item = null) {
  commit();
  if (!(await loading(c))) return;
  settleCondition(c, item);
  state.answered += 1;
  updateTools();
  afterCondition();
}

// After the condition: which one exactly, any other diagnoses, how long, then where.
function afterCondition() {
  if (!state.facts.dx_main) return askWhich(afterCondition);
  if (!state.facts.other_dx) return ask('other_dx', { then: afterCondition });
  if (!state.facts.years_dx && usesDuration(state.condition)) return ask('years_dx', { then: afterCondition });
  if (state.demo && !state.filesDone) return askFiles();
  return askArea();
}

// "Which of these do you have?" for a condition group that holds several diagnoses.
function askWhich(then) {
  current = () => askWhich(then);
  const c = cond();
  const d = DX[c.id];
  state.asking = 'dx_main';
  const answer = value => {
    commit();
    state.asking = null;
    state.changing = false;
    setFact('dx_main', { value, source: 'condition' });
    state.answered += 1;
    updateTools();
    return then();
  };
  screen({ title: d.ask || 'Which of these do you have?', why: 'Trials are often for one diagnosis, so this rules out the ones that aren\'t for you.',
    body: choices([...d.items.map(item => ({ label: item.label, run: () => answer(`${c.id}/${item.id}`) })),
      { label: 'Something else', run: () => answer(`${c.id}/~other`) }]),
    skip: () => answer(c.id), skipLabel: 'I\'m not sure' });
}

// ---------- demo patients and sample files: in the demo only, never in a real patient's answers

const PRESET_LABELS = {
  short: 'Sam, who typed one line: "type 2 with jardiance"',
  medium: 'Dana, 58, type 2 diabetes, on metformin',
  long_typos: 'Raj, 64, type 2 diabetes, a long message with typos',
  af_mixed: 'Luc, 71, AFib and heart failure, in Laval',
  unsure: 'Mei, 45, not diagnosed yet',
};

function presetsView() {
  current = presetsView;
  screen({ title: 'Pick a demo patient', showProgress: false, typing: false,
    why: 'Each one described themselves in their own words. Claude Sonnet 5.5 read each description ahead of time, and the answers it found are saved here, so nothing is sent. You can then add sample medical files.',
    body: choices(PRESETS.map(p => ({ label: PRESET_LABELS[p.id] || p.label, run: () => usePreset(p) })), { layout: 'list' }) });
}

async function usePreset(p) {
  commit();
  state.demo = true;
  const c = DATA.conditions.find(x => x.id === p.condition);
  if (c && !(await loading(c))) return;
  if (c) settleCondition(c);
  const found = c ? [`Condition: ${c.label}`] : [];
  for (const [key, fact] of Object.entries(p.facts)) {
    if (!DATA.questions[key]) continue;
    setFact(key, { ...fact, source: 'You wrote' });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  state.notice = { title: found.length ? `The AI picked out ${plural(found.length, 'answer')} from this:` : 'The AI didn\'t find any answers it could use in this:',
    body: el('blockquote', { class: 'said', text: p.text }), items: found,
    foot: c ? 'I\'ll ask about the rest.' : 'It didn\'t find a diagnosis, so it didn\'t pick a condition. To keep going, pick one to try with made-up answers.' };
  updateTools();
  if (!state.condition) return startView();
  return afterCondition();
}

function askFiles() {
  const remaining = DATA.files.filter(f => f.conditions.includes(state.condition) && !state.filesAdded.includes(f.id));
  if (!remaining.length) { state.filesDone = true; return afterCondition(); }
  current = askFiles;
  const again = state.filesAdded.length > 0;
  const done = () => { commit(); state.filesDone = true; return afterCondition(); };
  screen({ title: again ? 'Any other files to add?' : 'Do you have any medical files, like a doctor\'s letter or blood test results?',
    why: 'Adding one means fewer questions. These are sample files with made-up details, so you can see how it works.', typing: false,
    body: choices([...remaining.map(f => ({ label: f.name, file: true, run: () => addFile(f) })), { label: again ? 'That\'s all' : 'Skip this', run: done }], { layout: 'list' }) });
}

function addFile(file) {
  commit();
  state.filesAdded.push(file.id);
  const found = [];
  for (const [key, v] of Object.entries(file.facts)) {
    if (state.facts[key] && isKnown(state.facts[key]) && state.facts[key].source !== 'condition') continue;
    const fact = typeof v === 'object' ? { ...v } : { value: v };
    setFact(key, { ...fact, source: file.name, file: true });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  state.notice = { title: found.length ? `Read ${file.file}. It answers ${plural(found.length, 'question')}:` : `Read ${file.file}. Nothing new in this one.`,
    items: found,
    foot: null,
    body: el('details', { class: 'docfold' }, el('summary', { text: 'Show the file' }),
      el('div', { class: 'doc' }, el('h4', {}, file.name, el('span', { class: 'sample', text: 'Sample, made up' })), file.lines.map(line => el('p', { text: line })))) };
  updateTools();
  return askFiles();
}

// ---------- questions

// Where you live: province first, then an area in it. Then how far you could travel.
function askArea() {
  if (!state.facts.area) return askProvince(askArea);
  if (!state.facts.travel) return ask('travel');
  return askNext();
}

// Most people first.
const PROVINCES = ['Ontario', 'Quebec', 'British Columbia', 'Alberta', 'Manitoba', 'Saskatchewan', 'Nova Scotia', 'New Brunswick', 'Newfoundland and Labrador', 'Prince Edward Island'];
function askProvince(then = askArea) {
  current = () => askProvince(then);
  state.asking = 'area';
  const answer = fact => {
    commit();
    state.asking = null;
    state.changing = false;
    setFact('area', { ...fact, source: 'You said' });
    state.asked.push('area');
    state.answered += 1;
    updateTools();
    return then();
  };
  const order = p => { const i = PROVINCES.indexOf(p); return i === -1 ? 99 : i; };
  const provinces = [...new Set(DATA.areas.map(a => a.province))].sort((a, b) => order(a) - order(b));
  screen({ title: 'Which province or territory do you live in?', why: 'It\'s used to find the closest place each trial is recruiting.',
    body: choices(provinces.map(p => ({ label: p, run: () => {
      const areas = DATA.areas.filter(a => a.province === p);
      if (areas.length === 1) return answer({ value: areas[0].id });
      commit();
      return askAreaIn(p, answer);
    } })), { layout: 'grid' }),
    skip: () => answer({ state: 'private' }) });
}

function askAreaIn(province, answer) {
  current = () => askAreaIn(province, answer);
  state.asking = 'area';
  screen({ title: 'Which area are you closest to?', why: `In ${province}. A general area is enough.`,
    body: choices(DATA.areas.filter(a => a.province === province).map(a => ({ label: a.label, run: () => answer({ value: a.id }) })), { layout: 'list' }) });
}

// Why a question is asked, for the ones whose data doesn't say.
const WHY = {
  age: 'Most trials are for certain ages.',
  sex: 'Some trials are only for women or only for men.',
  transplant: 'Medicines that keep a transplant safe can change how a new treatment works.',
  english: 'Some studies need forms or interviews in English.',
  dialysis: 'Dialysis changes how the body clears medicines.',
  insulin: 'Some studies are only for people on insulin, or only for people who aren\'t.',
  mri_ok: 'Some studies take MRI scans.',
  smartphone: 'Some studies use an app.',
};

function ask(key, { forTrial = null, then = null, banner = 0 } = {}) {
  if (key === 'area') return askProvince(then || askArea);
  if (key === 'dx_main') return askWhich(then || afterCondition);
  current = () => ask(key, { forTrial, then, banner });
  const q = DATA.questions[key];
  state.asking = key;
  const answer = fact => {
    commit();
    state.asking = null;
    state.changing = false;
    setFact(key, { ...fact, source: 'You said' });
    state.asked.push(key);
    state.answered += 1;
    updateTools();
    if (forTrial) return askOpen(forTrial);
    if (then) return then();
    return askNext();
  };
  // Age is typed as a number: a range like "18 to 39" can't settle a trial for ages 6 to 18.
  const body = key === 'age' ? numberBox(0, 120, n => answer({ lo: n, hi: n }))
    : choices(q.options.map(o => ({ label: o.label, run: () => answer(optionValue(o)) })));
  screen({ title: q.ask.replace('{condition}', conditionName()), why: q.help || WHY[key], body, forTrial, banner,
    skip: () => answer({ state: 'unsure' }), typing: key !== 'age' });
}
const optionValue = o => (o.value !== undefined ? { value: o.value } : { lo: o.lo, hi: o.hi, label: o.label });

function numberBox(min, max, done) {
  const input = el('input', { type: 'number', inputmode: 'numeric', min, max, step: 'any', class: 'num', id: 'num', 'aria-labelledby': 'q-title', 'aria-describedby': 'num-err' });
  const err = el('p', { class: 'err', id: 'num-err', hidden: true, text: `Enter your age in years, from ${min} to ${max}.` });
  const form = el('form', { class: 'numform', novalidate: true }, el('div', { class: 'numrow' }, input, el('button', { type: 'submit', class: 'btn primary', text: 'Continue' })), err);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const n = Number(input.value);
    if (input.value === '' || !(n >= min && n <= max)) {
      err.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    act(() => done(Math.round(n * 10) / 10));
  });
  if (!touch) requestAnimationFrame(() => input.focus());
  return form;
}

function askNext() {
  const next = nextQuestion(DATA, state.facts, state.condition, skipped());
  if (!next || adaptiveCount() >= MAX_QUESTIONS + state.extra) return showResults();
  const ready = buckets(rank(DATA, state.facts, state.condition).fits).fit.length;
  return ask(next.fact, { banner: ready });
}

// Unanswered questions behind a trial's open lines.
function openFor(trial) {
  const skip = skipped();
  const waiting = trial.reqs.filter(r => reqStatus(r, state.facts) === 'ask');
  return [...new Set(waiting.flatMap(r => [...factsIn(r.test)]).filter(f => !state.facts[f] && DATA.questions[f] && !skip.includes(f)))];
}

// Questions for one trial's open lines, asked from its result.
function askOpen(trial, first) {
  let open = openFor(trial);
  if (first && open.includes(first)) open = [first, ...open.filter(f => f !== first)];
  if (!open.length) return showResults(trial.id);
  return ask(open[0], { forTrial: trial });
}

// ---------- plain sentences

// How an answer reads in a sentence: "you're not on dialysis", "your HbA1c is 8.1%".
function phrase(key, fact) {
  const p = DATA.phrases[key];
  if (!p || !isKnown(fact)) return null;
  if (fact.value === undefined && typeof p.v === 'string') {
    // Tile labels start with a capital ("Under 18"), which reads wrong mid-sentence.
    const value = display(key, fact);
    return p.v.replace('{v}', /^[A-Z][a-z]/.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value);
  }
  if (fact.value === undefined) return p.v[String(fact.lo)] ?? null;
  return p[fact.value] ?? null;
}

function sourceLead(source) {
  if (source === 'You said') return 'You said';
  if (source === 'Worked out') return 'From your other answers,';
  if (source === 'Your diagnosis') return 'From your diagnosis,';
  if (source === 'No other diagnoses') return 'You said you have no other diagnoses, so';
  if (source === 'You wrote') return 'You wrote that';
  return DATA.files.find(f => f.name === source)?.says ?? `Your ${source.toLowerCase()} says`;
}

// The facts behind a failed check, leaving out the parts that passed.
function failing(test, out = new Set()) {
  if (!test || test[0] === 'team') return out;
  if (test[0] === 'all' || test[0] === 'any') {
    for (const part of test[1]) if (evalTest(part, state.facts) === false) failing(part, out);
    return out;
  }
  if (evalTest(test, state.facts) === false) out.add(test[0]);
  if (test[1] === 'needs') out.add('other_dx');
  return out;
}

// "You said you're not on dialysis. Your blood test results show your HbA1c is 8.1%."
function evidence(req, only) {
  const bySource = new Map();
  const keys = [...(only || factsIn(req.test))];
  for (const key of keys) {
    const fact = state.facts[key];
    if (!fact || fact.source === 'condition') continue;
    // "You said you're male" already covers what being male settles.
    if (fact.from && keys.includes(fact.from)) continue;
    const words = phrase(key, fact);
    if (!words) continue;
    if (!bySource.has(fact.source)) bySource.set(fact.source, []);
    bySource.get(fact.source).push(words);
  }
  // "You said you have no other diagnoses, so ..." already says it; don't repeat it.
  if (bySource.has('No other diagnoses')) {
    const said = bySource.get('You said') || [];
    const rest = said.filter(w => w !== DATA.phrases.other_dx?.none);
    if (rest.length) bySource.set('You said', rest); else bySource.delete('You said');
  }
  return [...bySource.entries()].map(([source, words]) => `${sourceLead(source)} ${join([...new Set(words)])}.`).join(' ');
}

function topics(req, test) {
  return [...new Set([...factsIn(req.test)].filter(test).map(k => DATA.phrases[k]?.topic).filter(Boolean))];
}

// For a healthy volunteer, a line like "retinoblastoma, or healthy" is a comparison group.
const controlSlot = req => state.condition === 'healthy' && req.test && JSON.stringify(req.test).includes('"healthy"') && factsIn(req.test).has('dx_main')
  && !/healthy|volunteer|no health condition/i.test(req.text);

function explain({ req, status }) {
  if (status === 'met') {
    if (controlSlot(req)) return 'This study also takes people without the condition, as a comparison group.';
    if (factsIn(req.test).has('dx_main')) return state.condition === 'healthy' ? 'You said you\'re a healthy volunteer.' : `You picked ${conditionName()}.`;
    const said = evidence(req);
    if (said) return said;
    if ([...factsIn(req.test)].some(k => state.facts[k]?.source === 'condition')) return `You picked ${conditionName()}.`;
    return 'Matches your answers.';
  }
  if (status === 'notmet') return [evidence(req, failing(req.test)), ruleText(req)].filter(Boolean).join(' ');
  if (status === 'ask') return `Not asked yet: ${join(topics(req, k => !state.facts[k]))}.`;
  const skippedTopics = topics(req, k => state.facts[k]?.state === 'private' || state.facts[k]?.state === 'unsure');
  if (skippedTopics.length) return [`You skipped the question about ${join(skippedTopics)}.`, ruleText(req), 'The study team can check this at screening.'].filter(Boolean).join(' ');
  const said = evidence(req);
  if (said) return `${said} The study team checks the rest at screening.`;
  return 'Only the study team can check this, at your screening visit.';
}

// A rule about a child, read by an adult: "This study is for children aged 9 to 15."
function ruleText(req) {
  const rule = req.rule || '';
  if ((state.facts.age?.lo ?? 0) >= 18) {
    const m = rule.match(/^(?:The|Your) child needs to be (?:between )?(.+?)(?: years old)?\.(.*)$/i);
    if (m) return `This study is for children aged ${m[1].replace(' and ', ' to ')}.${m[2]}`;
  }
  return rule;
}

// Why a trial is ruled out: the rule first, then what you told me.
function reason(req) {
  return [ruleText(req), evidence(req, failing(req.test))].filter(Boolean).join(' ');
}

// ---------- results

const SETTING = {
  hospital: 'People join this study during a hospital stay, surgery, birth or an emergency, so you can\'t sign up ahead of time. Ask your care team if it comes up.',
  clinic: 'Only patients of the clinic or program running it can join. Ask your own specialist.',
};
const SHOW = 8;

// Three groups. "fit": everything you could answer is met, and that's a real share of
// the list. "questions": a question or two would settle it. "team": only the study
// team can say.
function buckets(fits) {
  const out = { fit: [], questions: [], team: [] };
  for (const x of fits) {
    const r = x.result;
    if (openFor(x.trial).length) out.questions.push(x);
    else if (r.fit === 'strong' && r.met / r.total >= 0.4 && !x.trial.reqs.some(controlSlot)) out.fit.push(x);
    else out.team.push(x);
  }
  return out;
}

function showResults(focusId, { keep = null } = {}) {
  current = () => showResults();
  state.view = 'results';
  state.asking = null;
  state.changing = false;
  if (focusId) state.open = focusId;
  const { fits, notFits, far } = rank(DATA, state.facts, state.condition);
  const b = buckets(fits);
  const area = DATA.areas.find(a => a.id === state.facts.area?.value);
  const headline = b.fit.length ? `${plural(b.fit.length, 'trial')} ${b.fit.length === 1 ? 'looks' : 'look'} like a fit`
    : b.questions.length ? `${plural(b.questions.length, 'trial')} could fit, with a few more answers`
    : b.team.length ? `${plural(b.team.length, 'trial')} to ask the study team about`
    : 'No trial fits right now';
  const about = [upperFirst(conditionName()), area?.place ? `near ${area.place}` : null,
    isKnown(state.facts.travel) ? lowerFirst(display('travel', state.facts.travel)) : null].filter(Boolean);
  const reach = reachKm(DATA, state.facts);

  const nodes = [
    navRow({ showProgress: false }),
    noticeBox(),
    el('div', { class: 'rhead' },
      el('h1', { text: headline }),
      el('p', { class: 'rsub' }, about.map((part, i) => el('span', { class: 'nowrap', text: (i ? ' · ' : '') + part })),
        el('button', { type: 'button', class: 'textbtn', onclick: openAnswers, text: 'Change answers' }))),
  ];
  const groups = [['fit', 'Looks like a fit'], ['questions', 'A few questions left'], ['team', 'Ask the study team']].filter(([k]) => b[k].length);
  for (const [k, title] of groups) nodes.push(group(k, groups.length > 1 ? title : null, b[k]));
  if (!fits.length) {
    nodes.push(el('div', { class: 'nomatch' },
      el('p', { text: `None of the trials for ${conditionName()}${reach ? ` within ${reach} km` : ''} fit what you said. Trials open and close every week, so this changes.` }),
      el('div', { class: 'actions' },
        far.length ? el('button', { type: 'button', class: 'btn primary', onclick: e => act(() => { commit(); setFact('travel', { value: 'any', source: 'You said' }); state.left = null; return askNext(); }, e.currentTarget), text: `Look farther away (${plural(far.length, 'trial')})` }) : null,
        el('button', { type: 'button', class: 'btn', onclick: openAnswers, text: 'Change an answer' }),
        el('button', { type: 'button', class: 'btn', onclick: confirmRestart, text: 'Try another condition' }))));
  }
  const next = nextQuestion(DATA, state.facts, state.condition, skipped());
  if (next && fits.length) {
    nodes.push(el('p', { class: 'more' }, 'A few more questions would narrow these down. ',
      el('button', { type: 'button', class: 'textbtn', onclick: e => act(() => { commit(); state.extra = adaptiveCount() - MAX_QUESTIONS + 4; state.left = null; return askNext(); }, e.currentTarget), text: 'Answer more questions' })));
  }
  if (far.length) {
    nodes.push(outList(`Could fit, but farther than ${reach} km`, [['', far.map(x => ({ x,
      why: `Closest site: ${siteName(x)}${x.site?.city && !siteName(x).includes(x.site.city) ? `, ${x.site.city}` : ''}, about ${Math.round(x.km).toLocaleString('en-CA')} km from ${area?.place || 'you'}.` }))]], { open: !fits.length }));
  }
  if (notFits.length) nodes.push(notFitList(notFits));
  paint(nodes, { title: headline });
  const target = $(`t-${focusId || keep}`);
  if (target) {
    target.scrollIntoView({ block: keep ? 'center' : 'start' });
    target.querySelector('.trial-toggle')?.focus({ preventScroll: true });
  }
}

function group(kind, title, list) {
  const ul = el('ul', { class: 'trials' });
  const shown = list.slice(0, Math.max(SHOW, list.findIndex(x => x.trial.id === state.open) + 1));
  ul.append(...shown.map(x => trialRow(x, kind)));
  const rest = list.slice(shown.length);
  const more = rest.length ? el('button', { type: 'button', class: 'btn showmore', text: `Show ${plural(rest.length, 'more trial')}` }) : null;
  more?.addEventListener('click', () => {
    ul.append(...rest.map(x => trialRow(x, kind)));
    more.remove();
    ul.children[shown.length]?.querySelector('.trial-toggle')?.focus();
    $('status').textContent = `${plural(rest.length, 'more trial')} shown`;
  });
  return el('section', { class: 'group' + (title ? '' : ' solo'), 'aria-label': title || null },
    title ? el('h2', {}, title, ' ', el('span', { class: 'n', text: `(${list.length})` })) : null, ul, more);
}

// Registry site names, tidied: "Research Site" says nothing, and some names run on.
function siteName({ trial, site }) {
  let name = (site?.name || trial.site || '').replace(/Hosptial/g, 'Hospital').replace(/\s+/g, ' ').trim();
  if (!name || /^(research|investigational|clinical|study)? ?site\b/i.test(name)) return 'Site name not given';
  if (name.length > 60 && name.includes(',')) name = name.slice(0, name.indexOf(','));
  return name;
}

// Where, in one line: "Vancouver General Hospital, Vancouver · 3 km away".
function whereShort(x) {
  const { trial, km, site } = x;
  const name = siteName(x);
  const city = site?.city && !name.includes(site.city) ? `, ${site.city}` : '';
  const dist = km == null ? '' : km < 10 ? ' · under 10 km away' : ` · ${Math.round(km).toLocaleString('en-CA')} km away`;
  const others = (trial.sites || []).length > 1 ? ` · ${plural(trial.sites.length - 1, 'other site')}` : '';
  return `${name}${city}${dist}${others}`;
}

// Short names for what a trial checked: "age", "HbA1c", "diagnosis".
function shortTopic(key) {
  if (key === 'dx_main') return 'diagnosis';
  if (key === 'area' || key === 'travel') return 'location';
  const label = factLabel(key);
  return label.length > 24 ? null : lowerFirst(label);
}

// The line under a trial's title: why it's shown, in specifics.
function cardSentence(x, kind) {
  const r = x.result;
  // Only what they told us: not answers worked out from "no other diagnoses" and the like.
  const metKeys = [...new Set(r.rows.filter(row => row.status === 'met').flatMap(row => [...factsIn(row.req.test)])
    .filter(k => isKnown(state.facts[k]) && k !== 'other_dx' && k !== 'travel'
      && (k === 'dx_main' ? state.condition !== 'healthy' : !HIDDEN_SOURCES.includes(state.facts[k].source))))];
  const named = [...new Set(metKeys.map(shortTopic).filter(Boolean))];
  const head = named.slice(0, 3);
  const matched = named.length ? `Matches your ${join(named.length > 3 ? [...head, `${named.length - 3} more`] : head)}.` : '';
  const team = r.team ? ` The study team checks ${plural(r.team, 'more thing')}.` : '';
  if (kind === 'questions') return `Nothing rules you out so far.${matched ? ' ' + matched : ''}`;
  return (matched || 'Nothing you\'ve said rules you out.') + team;
}

// For a trial a question or two from settled: the next question, right on the card.
function inlineQuestion(x) {
  const key = openFor(x.trial)[0];
  const q = DATA.questions[key];
  if (!q || key === 'age' || !q.options || q.options.length > 5) return null;
  const id = `iq-${x.trial.id}`;
  return el('div', { class: 'inlineq' },
    el('p', { class: 'inlineq-title', id, text: q.ask.replace('{condition}', conditionName()) }),
    choices(q.options.map(o => ({ label: o.label, run: () => {
      commit();
      setFact(key, { ...optionValue(o), source: 'You said' });
      state.answered += 1;
      updateTools();
      showResults(null, { keep: x.trial.id });
    } })), { labelledby: id }));
}

function trialRow(x, kind) {
  const { trial } = x;
  const open = state.open === trial.id;
  const toggle = el('button', { type: 'button', class: 'trial-toggle', 'aria-expanded': String(open), 'aria-controls': `d-${trial.id}` }, trial.title);
  const open1 = openFor(trial);
  const label = kind === 'questions' ? (open1.length === 1 ? '1 question left' : `${open1.length} questions left`) : kind === 'team' ? 'Ask the study team' : 'Looks like a fit';
  const li = el('li', { class: `trial ${kind}${open ? ' open' : ''}`, id: `t-${trial.id}` },
    el('div', { class: 'trial-head' },
      el('p', { class: 'tstatus' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), label),
      el('h3', { class: 'trial-title' }, toggle),
      el('p', { class: 'tmeta', text: whereShort(x) }),
      el('p', { class: 'tsay', text: cardSentence(x, kind) }),
      svg(ICON.chev, 'ico chev')),
    kind === 'questions' && !open ? inlineQuestion(x) : null,
    open ? detail(x) : null);
  li.dataset.kind = kind;
  li.trialData = x;
  toggle.addEventListener('click', () => {
    // One open at a time.
    for (const other of document.querySelectorAll('.trial.open')) if (other !== li) other.replaceWith(trialRow(other.trialData, other.dataset.kind));
    state.open = open ? null : trial.id;
    const fresh = trialRow(x, kind);
    li.replaceWith(fresh);
    fresh.querySelector('.trial-toggle').focus({ preventScroll: true });
    if (!open) fresh.scrollIntoView({ block: 'nearest' });
  });
  return li;
}

const TAGS = { met: 'Met', clear: 'Clear', notmet: 'Not met', ask: 'To ask', team: 'Team' };
function reqList(rows, trial) {
  return el('ul', { class: 'reqs' }, rows.map(({ req, status: s }) => {
    const tag = s === 'met' && req.kind === 'cant' ? 'clear' : s;
    const text = tag === 'clear' ? req.text.replace(/,? as well$/i, '') : controlSlot(req) && s === 'met' ? 'Open to healthy volunteers too' : req.text;
    return el('li', { class: `req ${tag}` },
      el('span', { class: 'tag', text: TAGS[tag] }),
      el('div', {},
        el('p', { class: 'what', text }),
        el('p', { class: 'why', text: explain({ req, status: s }) }),
        s === 'ask' ? el('button', { type: 'button', class: 'textbtn', onclick: e => act(() => { commit(); return askOpen(trial, [...factsIn(req.test)].find(k => !state.facts[k])); }, e.currentTarget), text: 'Answer now' }) : null,
        req.quote ? el('blockquote', { class: 'quote', text: req.quote }) : null));
  }));
}

function detail(x) {
  const { trial, result: r } = x;
  const rows = r.rows.filter(row => row.status !== 'team');
  const need = rows.filter(row => row.req.kind !== 'cant');
  const cant = rows.filter(row => row.req.kind === 'cant');
  const team = r.rows.filter(row => row.status === 'team');
  const sites = trial.sites || [];
  const kindWord = (trial.kind || '').split(/[:\s]/)[0];
  const aboutRows = [
    ['What it is', trial.summary],
    ['Kind of study', trial.kind],
    /^Not a medicine study/.test(trial.phase || '') || (kindWord && (trial.phase || '').startsWith(kindWord)) ? null : ['Stage', trial.phase],
    /no groups/i.test(trial.comparison || '') ? null : ['Groups', [trial.comparison, trial.blinding].filter(Boolean).join(' ')],
    trial.enrollment ? ['Size', `About ${trial.enrollment.toLocaleString('en-CA')} people in total`] : null,
    sites.length > 1 ? ['Sites in Canada', sites.map(s => [s.name, s.city].filter(Boolean).join(', ')).slice(0, 12).join('; ') + (sites.length > 12 ? `; and ${sites.length - 12} more` : '')] : null,
  ].filter(row => row && row[1]);
  const box = el('div', { class: 'tdetail', id: `d-${trial.id}` });
  const quotes = r.rows.some(row => row.req.quote);
  const close = () => box.closest('.trial')?.querySelector('.trial-toggle')?.click();
  box.append(...[
    SETTING[trial.setting] ? el('p', { class: 'setting', text: SETTING[trial.setting] }) : null,
    el('div', { class: 'actions' },
      el('a', { class: 'btn primary', href: `${trial.url}#contacts-and-locations`, target: '_blank', rel: 'noopener' }, 'Contact details on ClinicalTrials.gov', el('span', { 'aria-hidden': 'true', text: ' ↗' }), el('span', { class: 'visually-hidden', text: ' (opens in a new tab)' }))),
    need.length ? [el('h4', { text: 'What you need' }), reqList(need, trial)] : null,
    cant.length ? [el('h4', { text: 'What would rule you out' }), reqList(cant, trial)] : null,
    team.length ? el('details', { class: 'fold' }, el('summary', { text: `The study team checks ${plural(team.length, 'more thing')} at screening` }), reqList(team, trial)) : null,
    el('details', { class: 'fold' }, el('summary', { text: 'About this study' }),
      el('dl', { class: 'about' }, aboutRows.map(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]))),
    el('div', { class: 'tfoot' },
      quotes ? el('label', { class: 'wording' }, el('input', { type: 'checkbox', onchange: e => box.classList.toggle('show-quotes', e.target.checked) }), 'Show the trial\'s own wording') : null,
      el('button', { type: 'button', class: 'textbtn', onclick: () => openHandoff(trial, r), text: 'Preview what the study team would see (demo)' }),
      el('button', { type: 'button', class: 'textbtn quiet', onclick: close, text: 'Close' })),
  ].flat(Infinity).filter(Boolean));
  return box;
}

const listingLink = trial => el('a', { href: trial.url, target: '_blank', rel: 'noopener' }, trial.title, el('span', { class: 'ext', 'aria-hidden': 'true', text: ' ↗' }));

// A folded list of other trials, in groups, five at a time.
function outList(title, groups, { open = false, note = null } = {}) {
  const total = groups.reduce((n, [, items]) => n + items.length, 0);
  return el('details', { class: 'out', open },
    el('summary', {}, title, ' ', el('span', { class: 'n', text: `(${total})` })),
    note ? el('p', { class: 'outnote', text: note }) : null,
    groups.map(([label, items]) => {
      const ul = el('ul', { class: 'outlist' }, items.slice(0, 5).map(({ x, why }) => el('li', {}, listingLink(x.trial), el('p', { class: 'reason', text: why }))));
      const more = items.length > 5 ? el('button', { type: 'button', class: 'textbtn', text: `Show all ${items.length}` }) : null;
      more?.addEventListener('click', () => { ul.append(...items.slice(5).map(({ x, why }) => el('li', {}, listingLink(x.trial), el('p', { class: 'reason', text: why })))); more.remove(); });
      return el('section', {}, label ? el('h2', { class: 'outhead' }, label, ' ', el('span', { class: 'n', text: `(${items.length})` })) : null, ul, more);
    }));
}

// Ruled-out trials, grouped by what ruled them out: "Your age (9)", "Diagnosis (12)".
const OUT_LABELS = { age: 'Your age', sex: 'Your sex', dx_main: 'A different diagnosis', other_dx: 'A different diagnosis', area: 'Where you live',
  english: 'Needs English', mri_ok: 'Needs an MRI', pregnant: 'Pregnancy', healthy: 'Healthy volunteers only', smartphone: 'Needs a smartphone' };
function notFitList(notFits) {
  const groups = new Map();
  for (const x of notFits) {
    const row = x.result.rows.find(r => r.status === 'notmet');
    const keys = [...failing(row.req.test)];
    const key = keys.find(k => k !== 'other_dx') || keys[0];
    const label = OUT_LABELS[key] || factLabel(key);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push({ x, why: reason(row.req) });
  }
  // Groups of one or two fold into "Other reasons".
  const big = [...groups.entries()].filter(([, items]) => items.length > 2).sort((a, b) => b[1].length - a[1].length);
  const small = [...groups.entries()].filter(([, items]) => items.length <= 2).flatMap(([, items]) => items);
  if (small.length) big.push(['Other reasons', small]);
  return outList('Not a fit', big, { note: 'Grouped by what rules you out.' });
}

// ---------- dialogs

function sheet(id, title, body, { close = true, focus = null } = {}) {
  const dialog = $(id);
  dialog.replaceChildren(el('div', { class: 'dhead' }, el('h2', { id: `${id}-title`, tabindex: '-1', text: title }),
      close ? el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onclick: () => dialog.close() }, svg(ICON.close)) : null),
    el('div', { class: 'dbody' }, body));
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  dialog.showModal();
  (focus ? dialog.querySelector(focus) : dialog.querySelector('h2')).focus();
  return dialog;
}
for (const id of ['answers', 'handoff', 'confirm']) {
  // A tap on the dimmed area outside closes it.
  $(id).addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
}

function openAnswers() {
  const entries = answerEntries();
  const dialog = sheet('answers', 'Your answers', [
    el('p', { class: 'note', text: 'They stay in this browser tab. Change any of them and the trials update.' }),
    el('dl', { class: 'facts' }, entries.map(([key, fact]) => el('div', { class: 'fact' },
      el('dt', { text: factLabel(key) }),
      el('dd', {}, display(key, fact), fact.file ? el('span', { class: 'src', text: `From your ${fact.source.toLowerCase()}` }) : fact.source === 'You wrote' ? el('span', { class: 'src', text: 'From what you typed' }) : null),
      el('button', { type: 'button', class: 'textbtn', onclick: () => { dialog.close(); change(key); }, text: 'Change' }))))]);
  return dialog;
}

function change(key) {
  if (key === 'condition') return confirmRestart();
  if (busy) return;
  const wasResults = state.view === 'results';
  commit();
  clearFact(key);
  state.changing = true;
  const resume = wasResults ? () => showResults() : afterCondition;
  updateTools();
  if (key === 'area') return askProvince(resume);
  if (key === 'dx_main') return askWhich(resume);
  return ask(key, { then: resume });
}

function confirmRestart() {
  const dialog = sheet('confirm', 'Start over?', [
    el('p', { text: 'This clears your answers.' }),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn primary', onclick: () => { dialog.close(); reset(); }, text: 'Start over' }),
      el('button', { type: 'button', class: 'btn cancel', onclick: () => dialog.close(), text: 'Cancel' }))], { close: false, focus: '.cancel' });
}

// The same facts, written for the study team: "HbA1c: 8.1% (family doctor letter)".
const TEAM_SOURCE = { 'You said': 'patient said', 'You wrote': 'patient typed', 'No other diagnoses': 'said no other diagnoses', 'Your diagnosis': 'from their diagnosis', 'Worked out': 'from their answers' };
function teamEvidence(req) {
  return [...factsIn(req.test)].filter(k => isKnown(state.facts[k]) && state.facts[k].source !== 'condition')
    .map(k => `${factLabel(k)}: ${display(k, state.facts[k])} (${TEAM_SOURCE[state.facts[k].source] || state.facts[k].source.toLowerCase()})`)
    .join('; ');
}

function openHandoff(trial, r) {
  const list = s => r.rows.filter(x => x.status === s);
  const about = ['age', 'area'].filter(k => isKnown(state.facts[k])).map(k => `${factLabel(k)}: ${display(k, state.facts[k])}`);
  const lower = req => lowerFirst(req.text.replace(/,? as well$/i, ''));
  sheet('handoff', 'What the study team would see', [
    el('p', { class: 'note', text: 'If you chose to share, the team running this study would get this summary. In this demo nothing is sent.' }),
    el('p', {}, el('strong', { text: trial.title }), ` (${trial.id}). ${r.met} of ${r.total} requirements confirmed, ${r.notmet} not met.`),
    about.length ? el('p', { text: about.join('. ') + '.' }) : null,
    el('h3', { text: `To check at screening (${list('team').length + list('ask').length})` }),
    el('ul', {}, [...list('ask'), ...list('team')].map(x => {
      const facts = [...factsIn(x.req.test)].map(k => state.facts[k]);
      const note = x.status === 'ask' ? ' (not asked yet)' : facts.some(f => f?.state) ? ' (patient skipped this question)' : '';
      return el('li', { text: (x.req.kind === 'cant' ? 'Check for: ' + lower(x.req) : x.req.text) + note });
    })),
    el('h3', { text: `Already confirmed (${list('met').length})` }),
    el('ul', {}, list('met').map(x => el('li', { text: `${x.req.kind === 'cant' ? 'Clear of: ' + lower(x.req) : x.req.text}. ${teamEvidence(x.req)}` })))]);
}

// ---------- optional typing, only when an AI endpoint is configured

const TYPE_TROUBLE = {
  limit: ['Typing is off until tomorrow.', 'Today\'s free AI allowance is used up. You can still tap answers.'],
  busy: ['A lot of people are typing right now.', 'Try again in a minute, or tap an answer.'],
  visitor: ['That\'s today\'s typing for you.', 'Typing is shared, so each person gets 15 messages a day. You can still tap answers.'],
  failed: ['That didn\'t go through.', 'Try again, or tap an answer.'],
};

// "Or type your answer" stays a quiet link until someone wants it.
function typeLink() {
  const link = el('button', { type: 'button', class: 'textbtn quiet', text: 'Or type your answer' });
  link.addEventListener('click', () => {
    const form = typeBox();
    link.closest('.qfoot').after(form);
    link.remove();
    form.querySelector('input').focus();
  });
  return link;
}

function typeBox() {
  const input = el('input', { type: 'text', class: 'typein', placeholder: 'Type your answer', 'aria-label': 'Type your answer', maxlength: 1000, autocomplete: 'off', enterkeyhint: 'send' });
  const send = el('button', { type: 'submit', class: 'send', 'aria-label': 'Send', disabled: true }, svg(ICON.send));
  const note = el('p', { class: 'typenote', text: TYPE_NOTE });
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  const form = el('form', { class: 'typeform' }, el('div', { class: 'typerow' }, input, send), note);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (text) act(() => readTyped(text));
  });
  return form;
}

async function readTyped(text) {
  const mine = run;
  const asked = state.asking;
  const backTo = current;
  loadingScreen('Reading what you typed');
  let reply;
  try {
    const res = await fetch(AI_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, condition: state.condition, asked }) });
    reply = await res.json().catch(() => ({}));
    if (!res.ok) reply.error = TYPE_TROUBLE[reply.error] ? reply.error : 'failed';
  } catch {
    reply = { error: 'failed' };
  }
  if (mine !== run) return;
  if (reply.error) {
    if (reply.error === 'limit' || reply.error === 'visitor') typingOff = true;
    const [title, more] = TYPE_TROUBLE[reply.error];
    state.notice = { warn: true, title, text: more };
    // On the start screen, keep what they typed so they don't have to type it again.
    return state.view === 'start' ? startView({ text }) : state.view === 'describe' ? describeView({ text }) : backTo();
  }
  commit();
  const c = !state.condition && DATA.conditions.find(x => x.id === reply.condition);
  if (c) {
    if (!(await loading(c))) return;
    settleCondition(c);
  }
  const found = c ? [`Condition: ${c.label}`] : [];
  const facts = Object.entries(reply.facts || {});
  // The diagnosis first, so "no other diagnoses" knows which questions are about it.
  facts.sort(([a], [b]) => (b === 'dx_main') - (a === 'dx_main') || (a === 'other_dx') - (b === 'other_dx'));
  for (const [key, fact] of facts) {
    if (key === 'dx_main') {
      const [g, s] = String(fact.value).split('/');
      const item = g === state.condition && (DX[g]?.items || []).find(i => i.id === s);
      if (!item) continue;
      setFact('dx_main', { value: `${g}/${s}`, source: 'condition' });
      // "Diagnosis: ADHD" says more than "Condition: Autism or ADHD".
      if (found[0]?.startsWith('Condition:')) found.shift();
      found.unshift(`Diagnosis: ${item.label}`);
      continue;
    }
    if (!DATA.questions[key]) continue;
    setFact(key, { ...fact, source: 'You wrote' });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  if (found.length) state.answered += 1;
  updateTools();
  if (!found.length) {
    undoCommit();
    state.notice = { warn: true, title: 'The AI didn\'t find anything it could use in that.',
      text: state.view === 'start' ? 'Type the name of your condition in the box, or browse all conditions.' : 'Try saying it another way, or tap an answer.' };
    return state.view === 'start' ? startView({ text }) : state.view === 'describe' ? describeView({ text }) : backTo();
  }
  state.notice = { title: `The AI picked out ${plural(found.length, 'answer')}:`, items: found,
    foot: 'I\'ll ask about the rest. Wrong? Change it in "Your answers" at the top.' };
  if (!state.condition) {
    state.notice.foot = 'It couldn\'t tell which condition you have. Type it in the box, or browse.';
    return startView();
  }
  return afterCondition();
}

// ---------- page chrome

$('restart').addEventListener('click', confirmRestart);
$('answers-btn').addEventListener('click', openAnswers);
$('demo-btn').addEventListener('click', () => {
  if (busy) return;
  run += 1;
  state = fresh();
  trail = [];
  current = () => startView();
  commit();
  presetsView();
  updateTools();
});
$('retrieved').textContent = 'checked ' + new Date(DATA.retrieved + 'T12:00:00').toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });
reset();
