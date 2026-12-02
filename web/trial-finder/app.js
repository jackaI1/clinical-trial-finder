import { DATA } from './data.js';
import { PRESETS } from './presets.js';
import { assess, evalTest, factsIn, impliedAnswers, isKnown, nextQuestion, noOtherAnswers, rank, reachKm, reqStatus, sexAnswers, trialsFor, trialsInReach } from './engine.js';

// Typing is off unless an AI endpoint is configured (see ai/README.md).
// Set window.TRIAL_FINDER_AI = 'https://your-worker.example/understand' before this script loads.
const AI_ENDPOINT = window.TRIAL_FINDER_AI || null;
const MAX_QUESTIONS = 8;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = id => document.getElementById(id);
const thread = $('thread');
const choicesEl = $('choices');
const resultsEl = $('results');
const talkEl = $('talk');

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

let state;
// Each conversation gets a number. "Start over" bumps it, and anything still
// typing for the old conversation stops instead of appearing in the new one.
let run = 0;
class Stale extends Error {}
function reset() {
  run += 1;
  state = { condition: null, facts: {}, asked: [], filesAdded: [], offered: false, sort: 'fit', index: 0, busy: false };
  thread.innerHTML = '';
  choicesEl.innerHTML = '';
  resultsEl.hidden = true;
  talkEl.hidden = false;
  renderPanel();
  start();
}

// ---------- small helpers

const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null) node.append(kid.nodeType ? kid : document.createTextNode(kid));
  return node;
};
const wait = ms => new Promise(r => setTimeout(r, calm ? Math.min(ms, 150) : ms));
const DX = DATA.diagnoses || {};
const PROPER = /^(Alagille|Alzheimer|Angelman|Crohn|Dravet|Duchenne|Ewing|Fabry|Friedreich|Gaucher|Hodgkin|Huntington|Lewy|Lyme|Merkel|Niemann|Parkinson|Peyronie|Phelan|Pompe|Sjögren|Tourette|Von|Waldenström|Wilms|Down|Barth|Marfan)\b/;
const lowerFirst = s => (/^[A-Z]{2}|^[A-Z][a-z]*[A-Z]/.test(s) || PROPER.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
// The diagnosis they picked: {value: "group" or "group/item", g, s, item}.
function mainDx() {
  const value = state.facts.dx_main?.value;
  if (!value) return null;
  const [g, s] = value.split('/');
  return { value, g, s, item: (DX[g]?.items || []).find(i => i.id === s) };
}
const conditionName = () => {
  const item = mainDx()?.item;
  return item ? lowerFirst(item.label) : DATA.conditions.find(c => c.id === state.condition)?.name ?? 'your condition';
};
const fileIcon = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M5 2h7l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm7 1.5V7h3.5L12 3.5ZM7 10h6v1.5H7V10Zm0 3h6v1.5H7V13Z"/>';
  return svg;
};

// A message shown at once, with no typing dots (the opening line would be ready before anyone types).
function sayNow(...parts) {
  thread.append(el('li', { class: 'msg bot' }, el('span', { class: 'who', text: 'Trial finder' }),
    parts.map(p => (typeof p === 'string' ? el('p', { text: p }) : p))));
}

async function say(...parts) {
  const mine = run;
  const typing = el('li', { class: 'msg bot' }, el('span', { class: 'typing' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i'))));
  const label = parts.find(p => p && p.typingLabel);
  if (label) typing.firstChild.append(label.typingLabel);
  thread.append(typing);
  scrollDown();
  const length = parts.filter(p => typeof p === 'string').join(' ').length;
  await wait(Math.min(1500, 600 + length * 9) + (label ? 700 : 0));
  typing.remove();
  if (mine !== run) throw new Stale();
  const msg = el('li', { class: 'msg bot' }, el('span', { class: 'who', text: 'Trial finder' }),
    parts.filter(p => !(p && p.typingLabel)).map(p => (typeof p === 'string' ? el('p', { text: p }) : p)));
  thread.append(msg);
  scrollDown();
}
function you(content) {
  thread.append(el('li', { class: 'msg user' }, content));
  scrollDown();
}
function scrollDown() {
  requestAnimationFrame(() => {
    if (!resultsEl.hidden) return;
    window.scrollTo({ top: document.body.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
  });
}
function offer(options, lead) {
  choicesEl.innerHTML = '';
  if (lead) choicesEl.append(lead);
  for (const o of options) {
    const b = el('button', { type: 'button', class: 'choice' + (o.quiet ? ' quiet' : '') + (o.file ? ' file' : '') }, o.file ? fileIcon() : null, o.label,
      o.count != null ? el('span', { class: 'n', 'aria-label': `${o.count} ${o.count === 1 ? 'trial' : 'trials'}`, text: String(o.count) }) : null);
    if (o.hover) { b.addEventListener('pointerenter', o.hover, { once: true }); b.addEventListener('focus', o.hover, { once: true }); }
    b.addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      choicesEl.innerHTML = '';
      try {
        await o.run();
      } catch (error) {
        if (!(error instanceof Stale)) throw error;
      } finally {
        state.busy = false;
      }
    });
    choicesEl.append(b);
  }
}

// ---------- facts

function display(key, fact) {
  if (!fact) return '';
  if (fact.state === 'unsure') return 'Not sure';
  if (fact.state === 'private') return 'Not shared';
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
function setFact(key, fact) {
  state.facts[key] = fact;
  // "Male" also answers pregnancy, "do you identify as a woman" and similar. If they
  // change their answer, the old worked-out answers go with it.
  if (key === 'sex') {
    for (const [k, f] of Object.entries(state.facts)) if (f?.from === 'sex') delete state.facts[k];
    Object.assign(state.facts, sexAnswers(fact.value, state.facts));
  }
  if (key === 'other_dx' && fact.value === 'none') applyNoOther();
  if (key === 'dx_main') Object.assign(state.facts, impliedAnswers(DATA.questions, fact.value, state.facts));
  // "No organ or bone marrow transplant" also answers the stem cell transplant question.
  if (key === 'transplant' && fact.value === 'no' && DATA.questions.b03_sct && !isKnown(state.facts.b03_sct)) state.facts.b03_sct = { value: 'none', source: 'Worked out' };
}

// "No other diagnoses" answers every question about having some other condition
// with its "no", except questions about the diagnosis they picked.
function applyNoOther() {
  Object.assign(state.facts, noOtherAnswers(DATA.questions, state.facts.dx_main?.value, state.facts));
}

// Picking a condition, by tapping, typing or a simulated patient.
function settleCondition(c, item) {
  state.condition = c.id;
  $('composer').classList.remove('starting');
  for (const [k, v] of Object.entries(c.facts || {})) if (!state.facts[k]) setFact(k, { value: v, source: 'condition' });
  if (item) setFact('dx_main', { value: `${c.id}/${item.id}`, source: 'condition' });
  else if (!(DX[c.id]?.items || []).length && !state.facts.dx_main) setFact('dx_main', { value: c.id, source: 'condition' });
  if (c.id === 'healthy' && !state.facts.other_dx) setFact('other_dx', { value: 'none', source: 'condition' });
}

function renderPanel() {
  const facts = $('facts');
  facts.innerHTML = '';
  const entries = Object.entries(state.facts).filter(([k, f]) => !['condition', 'No other diagnoses', 'Your diagnosis'].includes(f.source));
  if (state.condition) entries.unshift(['condition', { label: mainDx()?.item?.label ?? DATA.conditions.find(c => c.id === state.condition).label, source: 'You said' }]);
  $('known-count').textContent = entries.length;
  if (!entries.length) {
    facts.append(el('div', { class: 'empty', text: 'Nothing yet. Answers and file details show up here, with where each one came from.' }));
  }
  for (const [key, fact] of entries) {
    facts.append(el('div', { class: 'fact' + (fact.state ? ' ' + fact.state : '') },
      el('dt', { text: factLabel(key) }), el('dd', { text: display(key, fact) }),
      el('span', { class: 'src' + (fact.file ? ' file' : ''), text: fact.source })));
  }
  const narrow = $('narrow');
  if (!state.condition) { narrow.hidden = true; return; }
  const trials = trialsInReach(DATA, state.facts, state.condition);
  const live = trials.filter(t => assess(t, state.facts).notmet === 0);
  narrow.hidden = false;
  const label = DATA.conditions.find(c => c.id === state.condition).label;
  const reach = reachKm(DATA, state.facts);
  $('narrow-text').textContent = `${live.length} of ${trials.length} ${trials.length === 1 ? 'trial' : 'trials'} for ${label.charAt(0).toLowerCase() + label.slice(1)}${reach ? ` within ${reach} km` : ''} still possible`;
  const tubes = $('tubes');
  tubes.innerHTML = '';
  tubes.classList.toggle('many', trials.length > 16);
  tubes.classList.toggle('lots', trials.length > 80);
  for (const t of trials) {
    const r = assess(t, state.facts);
    const tube = el('span', { class: 'tube' + (r.notmet ? ' out' : ''), title: t.title });
    tube.style.setProperty('--fill', `${r.percent}%`);
    tubes.append(tube);
  }
}

// ---------- the conversation

async function start() {
  sayNow(`Hi. I can help you find clinical trials recruiting in Canada. I know all ${DATA.total.toLocaleString('en-CA')} that have a recruiting site here.`,
    'What condition do you want to find a trial for?');
  offerConditions();
}

const conditionChoice = c => ({ label: c.label, count: c.count, run: () => chooseCondition(c), hover: () => fetchCondition(c.id).catch(() => {}) });
const itemChoice = (c, item) => ({ label: item.label, run: () => chooseCondition(c, false, item), hover: () => fetchCondition(c.id).catch(() => {}) });

// Conditions and specific diagnoses matching what someone types, best first.
// Every word typed has to start a word in the name or its search words.
function matches(query) {
  const plain = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ');
  const words = plain(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const has = (hay, w) => (' ' + plain(hay)).includes(' ' + w);
  const all = (hay) => words.every(w => has(hay, w));
  const phrase = words.join(' ');
  const same = n => plain(n).trim() === phrase;
  const out = [];
  for (const c of DATA.conditions) {
    const d = DX[c.id] || {};
    for (const item of d.items || []) {
      const names = [item.label, ...(item.words || [])];
      if (names.some(n => all(n))) out.push({ c, item, score: names.some(same) ? 40 : 30 });
    }
    const label = `${c.label} ${c.name}`.toLowerCase();
    const extra = [...(d.words || []), ...(c.keywords || [])].join(' | ').toLowerCase();
    if (all(label)) out.push({ c, score: 20 });
    else if (words.every(w => has(label, w) || has(extra, w))) out.push({ c, score: 10 });
  }
  const seen = new Set();
  return out.sort((a, b) => b.score - a.score || b.c.count - a.c.count)
    .filter(x => { const k = x.c.id + '/' + (x.item?.id || ''); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 8);
}

function searchBox() {
  const input = el('input', { type: 'search', class: 'find', placeholder: 'Type a condition, like "ADHD" or "asthma"', 'aria-label': 'Your condition', autocomplete: 'off', enterkeyhint: 'search' });
  const note = el('p', { class: 'help', hidden: true, text: AI_ENDPOINT ? TYPE_NOTE : '' });
  const wrap = el('div', { class: 'findwrap' }, input, note);
  input.addEventListener('input', () => {
    const q = input.value.trim();
    note.hidden = true;
    if (!q) return offerConditions({ keep: wrap });
    const found = matches(q).map(x => (x.item ? itemChoice(x.c, x.item) : conditionChoice(x.c)));
    // A sentence rather than a condition name: the AI can read it, if typing is on.
    if (AI_ENDPOINT && q.split(/\s+/).length >= 3) {
      note.hidden = false;
      found.push({ label: 'Let the AI read this', run: async () => { you(q); await readTyped(q); } });
    }
    if (!found.length) found.push({ label: 'No condition matches that. Browse them all', quiet: true, run: browse });
    offer(found, wrap);
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    choicesEl.querySelector('button.choice')?.click();
  });
  return wrap;
}

// The opening: one search box, plus a few quiet ways in.
function offerConditions({ keep } = {}) {
  const fresh = !state.condition && !Object.keys(state.facts).length;
  $('composer').classList.toggle('starting', !state.condition);
  const healthy = DATA.conditions.find(c => c.id === 'healthy');
  offer([
    ...(healthy ? [{ label: 'I\'m a healthy volunteer', quiet: true, run: () => chooseCondition(healthy) }] : []),
    { label: 'Browse all conditions', quiet: true, run: browse },
    ...(fresh ? [{ label: 'Try a simulated patient', quiet: true, run: pickPreset }] : []),
  ], keep || searchBox());
  if (keep || !matchMedia('(pointer: coarse)').matches) choicesEl.querySelector('input.find')?.focus();
}

async function browse() {
  you('Browse all conditions');
  await say('Here they all are, by area.');
  offer([...DATA.categories.map(cat => ({ label: cat.label, count: cat.count, run: () => chooseCategory(cat) })),
    { label: 'Back', quiet: true, run: async () => { you('Back'); offerConditions(); } }]);
}

async function chooseCategory(cat) {
  if (cat.groups.length === 1) return chooseCondition(DATA.conditions.find(c => c.id === cat.groups[0]));
  you(cat.label);
  await say('Which of these is closest?');
  offer([...cat.groups.map(id => conditionChoice(DATA.conditions.find(c => c.id === id))),
    { label: 'Back', quiet: true, run: async () => { you('Back'); await browse(); } }]);
}

// Only ask how long someone has had it when a trial mainly about that condition asks.
// (A trial filed under several groups means its own main condition, the first one.)
const usesDuration = id => trialsFor(DATA, id).some(t => t.groups[0] === id && t.reqs.some(r => factsIn(r.test).has('years_dx')));

// ---------- simulated patients: descriptions an AI model read ahead of time (see presets.js)

async function pickPreset() {
  you('Try a simulated patient');
  await say('Pick a made-up patient. Each one wrote a description in their own words, and Claude Sonnet 5.5 read it ahead of time to pull out the facts trials ask about. The result is saved here, so nothing is sent.');
  offer([...PRESETS.map(p => ({ label: p.label, run: () => usePreset(p) })),
    { label: 'Back', quiet: true, run: async () => { you('Back'); offerConditions(); } }]);
}

async function usePreset(p) {
  you(p.text);
  const c = DATA.conditions.find(x => x.id === p.condition);
  if (c && !(await loading(c))) return;
  if (c) settleCondition(c);
  const found = [];
  for (const [key, fact] of Object.entries(p.facts)) {
    if (!DATA.questions[key]) continue;
    setFact(key, { ...fact, source: 'You wrote' });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  if (c) found.unshift(`Condition: ${c.label}`);
  await say({ typingLabel: 'AI reading your description' },
    found.length ? `The AI pulled out ${found.length} ${found.length === 1 ? 'fact' : 'facts'}:` : 'The AI didn\'t find any facts it could use.',
    found.length ? el('ul', { class: 'found' }, found.map(f => el('li', { text: f }))) : null,
    el('p', { class: 'help', text: 'Anything not clearly stated is left blank, so I\'ll ask about it instead of guessing.' }));
  renderPanel();
  if (!state.condition) {
    await say('It didn\'t find a diagnosis, so it didn\'t pick a condition for you. To keep going, pick one to try with made-up answers.');
    return offerConditions();
  }
  return carryOn();
}

// Fetch a condition's trials, with a typing indicator. Returns false if it failed.
async function loading(c) {
  if (!ready.has(c.id)) {
    const typing = el('li', { class: 'msg bot' }, el('span', { class: 'typing' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')),
      `Loading ${c.count} ${c.count === 1 ? 'trial' : 'trials'}`));
    thread.append(typing);
    scrollDown();
    try {
      await loadCondition(c.id);
    } catch {
      typing.remove();
      await say('I couldn\'t load those trials just now. Check your connection and try again.');
      offer([{ label: 'Try again', run: () => chooseCondition(c, true) }, { label: 'Pick another condition', quiet: true, run: async () => offerConditions() }]);
      return false;
    } finally {
      typing.remove();
    }
  }
  await loadCondition(c.id);
  return true;
}

async function chooseCondition(c, retry = false, item = null) {
  if (!retry) you(item ? item.label : c.label);
  if (!(await loading(c))) return;
  settleCondition(c, item);
  renderPanel();
  await afterCondition();
}

// After the condition: which one exactly, any other diagnoses, how long, then files.
async function afterCondition({ files = true } = {}) {
  if (!state.facts.dx_main) return askWhich(() => afterCondition({ files }));
  if (!state.facts.other_dx) return ask('other_dx', { then: () => afterCondition({ files }) });
  if (!state.facts.years_dx && usesDuration(state.condition)) return ask('years_dx', { then: files ? askFiles : askArea });
  if (files && !state.filesAdded.length) return askFiles();
  return askArea();
}

// "Which of these do you have?" for a condition group that holds several diagnoses.
async function askWhich(then) {
  const c = DATA.conditions.find(x => x.id === state.condition);
  const d = DX[c.id];
  state.asking = 'dx_main';
  await say(d.ask || 'Which of these do you have?', el('p', { class: 'help', text: 'Trials are often for one diagnosis, so this rules out the ones that aren\'t for you.' }));
  const answer = async (label, value) => {
    state.asking = null;
    you(label);
    setFact('dx_main', { value, source: 'condition' });
    renderPanel();
    return then();
  };
  offer([...d.items.map(item => ({ label: item.label, run: () => answer(item.label, `${c.id}/${item.id}`) })),
    { label: 'Something else', quiet: true, run: () => answer('Something else', `${c.id}/~other`) },
    { label: 'I\'m not sure', quiet: true, run: () => answer('I\'m not sure', c.id) }]);
}

async function askFiles(again = false) {
  const remaining = DATA.files.filter(f => f.conditions.includes(state.condition) && !state.filesAdded.includes(f.id));
  if (!remaining.length) return askArea();
  if (!again) {
    await say('Do you have any medical files, like a doctor\'s letter or blood test results? Adding one means fewer questions.',
      el('p', { class: 'help', text: 'These are sample files with made-up details, so you can see how it works.' }));
  } else {
    await say('Anything else to add?');
  }
  offer([...remaining.map(f => ({ label: f.name, file: true, run: () => addFile(f) })),
    { label: again ? 'That\'s all' : 'Skip this', quiet: true, run: async () => { you(again ? 'That\'s all' : 'Skip this'); await askArea(); } }]);
}

async function addFile(file) {
  you(el('span', { class: 'filechip' }, fileIcon(), file.file));
  state.filesAdded.push(file.id);
  const found = [];
  for (const [key, v] of Object.entries(file.facts)) {
    if (state.facts[key] && isKnown(state.facts[key]) && state.facts[key].source !== 'condition') continue;
    const fact = typeof v === 'object' ? { ...v } : { value: v };
    setFact(key, { ...fact, source: file.name, file: true });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  await say({ typingLabel: `Reading ${file.file}` },
    el('div', { class: 'doc' }, el('h4', {}, file.name, el('span', { class: 'sample', text: 'Sample, made up' })),
      file.lines.map(line => el('p', { text: line }))),
    found.length ? `I found ${found.length} ${found.length === 1 ? 'thing' : 'things'} trials ask about:` : 'Nothing new in this one.',
    found.length ? el('ul', { class: 'found' }, found.map(f => el('li', { text: f }))) : null);
  renderPanel();
  await askFiles(true);
}

// Where you live: province first, then an area in it. Then how far you could travel.
async function askArea() {
  if (!state.facts.area) return askProvince();
  if (!state.facts.travel) return ask('travel');
  return askNext();
}

async function askProvince() {
  const q = DATA.questions.area;
  state.asking = 'area';
  await say('Which province or territory do you live in?', el('p', { class: 'help', text: 'I use it to find the closest place each trial is recruiting.' }));
  const provinces = [...new Set(DATA.areas.map(a => a.province))];
  const answer = async (label, fact) => {
    state.asking = null;
    you(label);
    setFact('area', { ...fact, source: 'You said' });
    state.asked.push('area');
    renderPanel();
    return askArea();
  };
  offer([...provinces.map(p => ({ label: p, run: async () => {
    const areas = DATA.areas.filter(a => a.province === p);
    if (areas.length === 1) return answer(areas[0].label, { value: areas[0].id });
    you(p);
    await say(q.ask);
    offer([...areas.map(a => ({ label: a.label, run: () => answer(a.label, { value: a.id }) })),
      { label: 'Back', quiet: true, run: async () => { you('Back'); await askProvince(); } }]);
  } })),
  { label: 'I\'d rather not say', quiet: true, run: () => answer('I\'d rather not say', { state: 'private' }) }]);
}

async function ask(key, { forTrial = false, then = null } = {}) {
  if (key === 'area') return askProvince();
  const q = DATA.questions[key];
  const text = q.ask.replace('{condition}', conditionName());
  state.asking = key;
  await say(text, q.help ? el('details', { class: 'help' }, el('summary', { text: 'How do I find this?' }), el('p', { text: q.help })) : null);
  const answer = async (label, fact) => {
    state.asking = null;
    you(label);
    setFact(key, { ...fact, source: 'You said' });
    state.asked.push(key);
    renderPanel();
    if (forTrial) return askOpen(forTrial);
    if (then) return then();
    if (key === 'years_dx') return askFiles();
    if (key === 'travel') return askNext();
    return askNext();
  };
  const unsure = [
    { label: 'I don\'t know', quiet: true, run: () => answer('I don\'t know', { state: 'unsure' }) },
    { label: 'I\'d rather not say', quiet: true, run: () => answer('I\'d rather not say', { state: 'private' }) },
  ];
  // Age is typed as a number: a range like "18 to 39" can't settle a trial for ages 6 to 18.
  if (key === 'age') return offer(unsure, numberBox('Your age', 0, 120, n => answer(String(n), { lo: n, hi: n })));
  offer([
    ...q.options.map(o => ({ label: o.label, run: () => answer(o.label, o.value !== undefined ? { value: o.value } : { lo: o.lo, hi: o.hi, label: o.label }) })),
    ...unsure,
  ]);
}

function numberBox(label, min, max, done) {
  const input = el('input', { type: 'number', inputmode: 'numeric', min, max, step: 'any', class: 'find num', placeholder: label, 'aria-label': label });
  const form = el('form', { class: 'numform' }, input, el('button', { type: 'submit', class: 'choice', text: 'OK' }));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const n = Number(input.value);
    if (input.value === '' || !(n >= min && n <= max) || state.busy) { input.focus(); return; }
    state.busy = true;
    choicesEl.innerHTML = '';
    try {
      await done(Math.round(n * 10) / 10);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    } finally {
      state.busy = false;
    }
  });
  if (!matchMedia('(pointer: coarse)').matches) requestAnimationFrame(() => input.focus());
  return form;
}

async function askNext() {
  const adaptive = state.asked.filter(k => k !== 'years_dx' && k !== 'area' && k !== 'travel').length;
  const { fits } = rank(DATA, state.facts, state.condition);
  const ready = fits.filter(x => x.result.fit === 'strong' && x.result.ask === 0);
  const next = nextQuestion(DATA, state.facts, state.condition);
  if (!next || adaptive >= MAX_QUESTIONS) return finish();
  if (ready.length && !state.offered) {
    state.offered = true;
    await say(`Everything you could check already matches for ${ready.length} ${ready.length === 1 ? 'trial' : 'trials'}. I can show you now, or ask a few more questions to check the others.`);
    offer([{ label: 'Show my matches', run: async () => { you('Show my matches'); await finish(); } },
      { label: 'Ask more questions', quiet: true, run: async () => { you('Ask more questions'); await ask(next.fact); } }]);
    return;
  }
  await ask(next.fact);
}

async function finish() {
  const { fits } = rank(DATA, state.facts, state.condition);
  await say(fits.length ? 'That\'s everything I need for now. Here\'s what I found.' : 'I\'ve checked every trial I know about for you.');
  offer([]);
  state.index = 0;
  showResults();
}

// Questions for one trial's open lines, asked from its match card.
async function askOpen(trial, first) {
  // Only lines still waiting on an answer, so settled lines don't bring up extra questions.
  const waiting = trial.reqs.filter(r => reqStatus(r, state.facts) === 'ask');
  let open = [...new Set(waiting.flatMap(r => [...factsIn(r.test)]).filter(f => !state.facts[f] && DATA.questions[f]))];
  if (first && open.includes(first)) open = [first, ...open.filter(f => f !== first)];
  if (!open.length) { state.index = 0; return showResults(trial.id); }
  await ask(open[0], { forTrial: trial });
}

// ---------- plain sentences

const join = list => (list.length < 2 ? list[0] || '' : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);
const isClause = topic => /^(whether|how|what|where)\b/.test(topic);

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
  for (const key of only || factsIn(req.test)) {
    const fact = state.facts[key];
    if (!fact || fact.source === 'condition') continue;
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
  return [...bySource.entries()].map(([source, words]) => `${sourceLead(source)} ${join(words)}.`).join(' ');
}

function topics(req, test) {
  return [...factsIn(req.test)].filter(test).map(k => DATA.phrases[k]?.topic).filter(Boolean);
}

function explain({ req, status }) {
  const said = evidence(req);
  if (status === 'met') return said || 'Confirmed.';
  if (status === 'notmet') return [evidence(req, failing(req.test)), req.rule].filter(Boolean).join(' ');
  if (status === 'ask') {
    const open = topics(req, k => !state.facts[k]);
    return isClause(open[0] || '') ? `I haven't asked ${open.join(' or ')} yet.` : `I haven't asked about ${join(open)} yet.`;
  }
  const kept = topics(req, k => state.facts[k]?.state === 'private');
  if (kept.length) return [`You chose not to share ${kept.join(' or ')}.`, req.rule, 'The study team will ask you about it at screening.'].filter(Boolean).join(' ');
  const unsure = topics(req, k => state.facts[k]?.state === 'unsure');
  if (unsure.length) {
    const lead = isClause(unsure[0]) ? `You weren't sure ${unsure.join(' or ')}.` : `You didn't know ${join(unsure)}.`;
    return [lead, req.rule, 'The study team can check this at screening.'].filter(Boolean).join(' ');
  }
  if (said) return `${said} The study team checks the rest at screening.`;
  return 'Only the study team can check this, at your screening visit.';
}

// Why a trial is ruled out: the rule first, then what you told me.
function reason(req) {
  return [req.rule, evidence(req, failing(req.test))].filter(Boolean).join(' ');
}

const MARKS = { met: '✓', notmet: '✕', ask: '?', team: '·' };

// ---------- results

function showResults(focusId) {
  const { fits, notFits, far } = rank(DATA, state.facts, state.condition, state.sort);
  if (focusId) state.index = Math.max(0, fits.findIndex(x => x.trial.id === focusId));
  talkEl.hidden = true;
  resultsEl.hidden = false;
  resultsEl.innerHTML = '';
  const head = el('div', { class: 'results-head' }, el('h2', { text: 'Your matches' }),
    el('div', { class: 'sort', role: 'group', 'aria-label': 'Sort matches' },
      el('button', { type: 'button', 'aria-pressed': String(state.sort === 'fit'), onclick: () => { state.sort = 'fit'; state.index = 0; showResults(); }, text: 'Best match' }),
      el('button', { type: 'button', 'aria-pressed': String(state.sort === 'distance'), onclick: () => { state.sort = 'distance'; state.index = 0; showResults(); }, text: 'Closest' })));
  resultsEl.append(head);

  if (!fits.length) {
    resultsEl.append(el('div', { class: 'nomatch' }, el('h3', { text: 'No trial fits right now' }),
      el('p', { text: 'None of the trials in this group fit what you told me. Trials open and close every week, so this changes.' }),
      far.length ? el('p', { text: `${far.length} more ${far.length === 1 ? 'trial could fit but is' : 'trials could fit but are'} farther than you said you could travel. They're listed below.` }) : null,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', onclick: reset, text: 'Start over' }))));
  } else {
    resultsEl.append(card(fits[state.index], state.index, fits.length));
  }
  if (far.length) {
    const area = DATA.areas.find(a => a.id === state.facts.area?.value);
    resultsEl.append(el('details', { class: 'others' }, el('summary', { text: `Could fit, but farther than ${reachKm(DATA, state.facts)} km (${far.length})` }),
      el('ul', {}, far.map(x => el('li', {}, el('a', { href: x.trial.url, target: '_blank', rel: 'noopener', text: x.trial.title }), el('br'),
        el('span', { class: 'reason', text: `Closest site: ${x.site?.name || 'not named'}${x.site?.city ? `, ${x.site.city}` : ''}, about ${Math.round(x.km).toLocaleString('en-CA')} km from ${area?.place || 'you'}.` }))))));
  }
  if (notFits.length) {
    resultsEl.append(el('details', { class: 'others' }, el('summary', { text: `Not a fit right now (${notFits.length})` }),
      el('ul', {}, notFits.map(x => el('li', {}, el('a', { href: x.trial.url, target: '_blank', rel: 'noopener', text: x.trial.title }), el('br'),
        el('span', { class: 'reason', text: reason(x.result.rows.find(r => r.status === 'notmet').req) }))))));
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
  requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
}

const SETTING = {
  hospital: 'People join this study during a hospital stay, surgery, birth or an emergency, so you can\'t sign up ahead of time. Ask your care team if it comes up.',
  clinic: 'Only patients of the clinic or program running it can join. Ask your own specialist.',
};

function card({ trial, result: r, km, site }, i, n) {
  const fitText = { strong: 'Everything you could check is met', worth: 'Worth asking about', notfit: 'Not a fit right now' }[r.fit];
  const area = DATA.areas.find(a => a.id === state.facts.area?.value);
  const sites = trial.sites || [];
  const name = site?.name || trial.site || 'Site not named';
  const generic = /^(research site|site|investigational site|clinical site)\b/i.test(name) || name === trial.site && trial.named_site === false;
  const others = sites.length > 1 ? ` (${sites.length} sites in Canada)` : '';
  const city = site?.city && !name.includes(site.city) ? `, ${site.city}` : '';
  const dist = km != null && area?.place ? `, about ${Math.max(1, Math.round(km)).toLocaleString('en-CA')} km from ${area.place}` : '';
  const where = generic ? `${name}${city}${dist}. The listing doesn't name the exact site.` : `${name}${city}${dist}${others}`;
  const pct = v => `${(100 * v) / r.total}%`;
  const fill = el('div', { class: 'fill grow', role: 'img', 'aria-label': `${r.met} confirmed, ${r.ask} you could answer, ${r.team} checked by the study team, ${r.notmet} not met` },
    el('span', { class: 'met', style: `width:${pct(r.met)}` }), el('span', { class: 'ask', style: `width:${pct(r.ask)}` }),
    el('span', { class: 'team', style: `width:${pct(r.team)}` }), el('span', { class: 'notmet', style: `width:${pct(r.notmet)}` }));
  const groups = [['need', 'What you need'], ['cant', 'What you can\'t have']];
  return el('article', { class: 'card' },
    el('div', { class: 'card-top' },
      el('span', { class: 'fitlabel ' + r.fit, text: fitText }),
      el('span', { class: 'pager' },
        el('button', { type: 'button', 'aria-label': 'Previous match', disabled: i === 0, onclick: () => { state.index--; showResults(); }, text: '‹' }),
        `${i + 1} of ${n}`,
        el('button', { type: 'button', 'aria-label': 'Next closest match', disabled: i === n - 1, onclick: () => { state.index++; showResults(); }, text: '›' }))),
    el('h3', {}, el('a', { href: trial.url, target: '_blank', rel: 'noopener', text: trial.title })),
    el('p', { class: 'site', text: where }),
    SETTING[trial.setting] ? el('p', { class: 'setting', text: SETTING[trial.setting] }) : null,
    el('div', { class: 'score' },
      el('div', { class: 'big' }, String(r.percent), el('small', { text: '%' })),
      el('p', { class: 'score-say', text: `of the ${r.total} requirements listed below confirmed. ${r.team ? `${r.team} can only be checked by the study team at screening.` : ''}` }),
      fill,
      el('ul', { class: 'legend' },
        el('li', { class: 'met' }, el('i'), `${r.met} confirmed`),
        r.ask ? el('li', { class: 'ask' }, el('i'), `${r.ask} you could answer`) : null,
        el('li', { class: 'team' }, el('i'), `${r.team} for the study team`),
        r.notmet ? el('li', { class: 'notmet' }, el('i'), `${r.notmet} not met`) : null)),
    el('dl', { class: 'about' },
      el('dt', { text: 'What it is' }), el('dd', { text: trial.summary }),
      el('dt', { text: 'Kind of study' }), el('dd', { text: trial.kind }),
      el('dt', { text: 'Stage' }), el('dd', { text: trial.phase }),
      el('dt', { text: 'Groups' }), el('dd', { text: [trial.comparison, trial.blinding].filter(Boolean).join(' ') }),
      el('dt', { text: 'Size' }), el('dd', { text: trial.enrollment ? `About ${trial.enrollment.toLocaleString('en-CA')} people in total` : 'Not listed' }),
      el('dt', { text: 'Payment' }), el('dd', { text: 'Not listed. Ask the study team about pay and travel costs.' })),
    groups.map(([kind, title]) => [el('h4', { text: title }),
      el('ul', { class: 'reqs' }, r.rows.filter(x => x.req.kind === kind).map(({ req, status }) =>
        el('li', { class: 'req ' + status },
          el('span', { class: 'ico', 'aria-label': { met: 'Met', notmet: 'Not met', ask: 'Open question', team: 'Study team checks' }[status], text: MARKS[status] }),
          el('div', {}, el('p', { class: 'what', text: req.text }), el('p', { class: 'why', text: explain({ req, status }) }),
            status === 'ask' ? el('button', { type: 'button', class: 'linkish', onclick: () => backToTalk(trial, [...factsIn(req.test)].find(k => !state.facts[k])), text: 'Answer now' }) : null,
            req.quote ? el('details', {}, el('summary', { text: 'The trial\'s wording' }), el('blockquote', { text: req.quote })) : null))))]),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn primary', onclick: () => openHandoff(trial, r), text: 'See what the study team would get' }),
      r.ask ? el('button', { type: 'button', class: 'btn', onclick: () => backToTalk(trial), text: `Answer ${r.ask} open ${r.ask === 1 ? 'question' : 'questions'}` }) : null,
      el('a', { class: 'btn', href: trial.url, target: '_blank', rel: 'noopener', text: 'Official listing' })));
}

async function backToTalk(trial, first) {
  resultsEl.hidden = true;
  talkEl.hidden = false;
  try {
    await askOpen(trial, first);
  } catch (error) {
    if (!(error instanceof Stale)) throw error;
  }
}

// The same facts, written for the study team: "HbA1c: 8.1% (blood test results)".
function teamEvidence(req) {
  return [...factsIn(req.test)].filter(k => isKnown(state.facts[k]) && state.facts[k].source !== 'condition')
    .map(k => `${factLabel(k)}: ${display(k, state.facts[k])} (${state.facts[k].source === 'You said' ? 'they said' : state.facts[k].source.toLowerCase()})`)
    .join('; ');
}

function openHandoff(trial, r) {
  const dialog = $('handoff');
  const list = status => r.rows.filter(x => x.status === status);
  const about = ['age', 'area'].filter(k => isKnown(state.facts[k])).map(k => `${factLabel(k)}: ${display(k, state.facts[k])}`);
  dialog.innerHTML = '';
  dialog.append(el('div', { class: 'inner' },
    el('button', { type: 'button', class: 'btn close', onclick: () => dialog.close(), text: 'Close' }),
    el('h3', { id: 'handoff-title', text: `New possible participant for ${trial.id}` }),
    el('p', { class: 'note', text: 'This is what the study team would see if you chose to share. In this demo nothing is sent.' }),
    el('p', {}, `${trial.title}. ${r.met} of ${r.total} requirements confirmed, ${r.notmet} not met.`),
    about.length ? el('p', { text: about.join('. ') + '.' }) : null,
    el('h4', { text: `To check at screening (${list('team').length + list('ask').length})` }),
    el('ul', {}, [...list('ask'), ...list('team')].map(x => {
      const facts = [...factsIn(x.req.test)].map(k => state.facts[k]);
      const note = x.status === 'ask' ? ' (not asked yet)' : facts.some(f => f?.state === 'private') ? ' (they chose not to share this)'
        : facts.some(f => f?.state === 'unsure') ? ' (they weren\'t sure)' : '';
      return el('li', { text: (x.req.kind === 'cant' ? 'Check for: ' + x.req.text.charAt(0).toLowerCase() + x.req.text.slice(1) : x.req.text) + note });
    })),
    el('h4', { text: `Already confirmed (${list('met').length})` }),
    el('ul', {}, list('met').map(x => el('li', { text: `${x.req.kind === 'cant' ? 'Clear of: ' + x.req.text.charAt(0).toLowerCase() + x.req.text.slice(1) : x.req.text}. ${teamEvidence(x.req)}` })))));
  dialog.showModal();
}

// ---------- optional typing, only when an AI endpoint is configured

const TYPE_NOTE = 'What you type is sent securely to Cloudflare\'s AI just to fill in your answers, and is never saved.';
const TYPE_TROUBLE = {
  limit: 'Typing has used up today\'s free AI allowance, so it\'s off until tomorrow. You can still tap answers.',
  busy: 'A lot of people are typing right now. Try again in a minute, or tap an answer.',
  failed: 'I couldn\'t read that just now. Tap an answer instead.',
};

// Where the conversation goes after typed facts arrive.
async function carryOn() {
  if (!state.condition) {
    await say('I couldn\'t tell which condition you have. Type it in the box above, or browse.');
    return offerConditions();
  }
  return afterCondition({ files: false });
}

async function readTyped(text) {
  const mine = run;
  const typing = el('li', { class: 'msg bot' }, el('span', { class: 'typing' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), 'AI reading your description'));
  thread.append(typing);
  scrollDown();
  let reply;
  const asked = state.asking;
  state.asking = null;
  try {
    const res = await fetch(AI_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, condition: state.condition, asked }) });
    reply = await res.json().catch(() => ({}));
    if (!res.ok) reply.error = TYPE_TROUBLE[reply.error] ? reply.error : 'failed';
  } catch {
    reply = { error: 'failed' };
  } finally {
    typing.remove();
  }
  if (mine !== run) throw new Stale();
  if (reply.error) {
    await say(TYPE_TROUBLE[reply.error]);
    return state.condition ? carryOn() : offerConditions();
  }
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
      found.push(`Diagnosis: ${item.label}`);
      continue;
    }
    if (!DATA.questions[key]) continue;
    setFact(key, { ...fact, source: 'You wrote' });
    found.push(`${factLabel(key)}: ${display(key, state.facts[key])}`);
  }
  renderPanel();
  await say(found.length ? `The AI picked out ${found.length} ${found.length === 1 ? 'answer' : 'answers'}:` : 'The AI didn\'t find anything it could use in that.',
    found.length ? el('ul', { class: 'found' }, found.map(f => el('li', { text: f }))) : null,
    el('p', { class: 'help', text: found.length ? 'Anything you didn\'t clearly say is left blank, so I\'ll ask instead of guessing. If one is wrong, just type the right answer.' : 'Try saying things like your age, where you live, your medicines or test results, or tap an answer.' }));
  return carryOn();
}

if (AI_ENDPOINT) {
  const box = $('typebox');
  const input = $('say');
  box.classList.add('on');
  input.disabled = false;
  input.maxLength = 1000;
  box.querySelector('button').disabled = false;
  input.placeholder = 'Or type your answer';
  $('typenote').textContent = TYPE_NOTE;
  $('privacy').textContent = 'Your answers stay in this browser tab and aren\'t saved or tracked. Typed text is sent securely to fill them in, then thrown away.';
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); box.requestSubmit(); }
  });
  box.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || state.busy) return;
    input.value = '';
    state.busy = true;
    choicesEl.innerHTML = '';
    you(text);
    try {
      await readTyped(text);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    } finally {
      state.busy = false;
    }
  });
}

$('restart').addEventListener('click', reset);
// On a phone the facts start folded so the conversation stays in view.
if (matchMedia('(max-width: 980px)').matches) $('panel-fold').open = false;
$('retrieved').textContent = 'checked ' + new Date(DATA.retrieved + 'T12:00:00').toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });
reset();
