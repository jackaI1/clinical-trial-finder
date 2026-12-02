// Matching logic for the trial finder. No network, no storage: everything here
// works on the facts held in memory by app.js.
//
// A fact is one of:
//   {lo, hi, source}            a number, or a range like "8 to 9%"
//   {value, source}             a choice like "yes" or "persistent"
//   {state: 'unsure' | 'private', source}   "I don't know" or "I'd rather not say"
// A missing fact hasn't been asked yet.

export function isKnown(fact) {
  return Boolean(fact) && !fact.state;
}

// Whether the person has one of the diagnoses a trial is for.
// dx_main is the condition they picked: "group" or "group/item" ("group/~other" for
// something else in that group). other_dx is "none" once they say they have no
// other diagnoses. Items: "group", "group/item", "healthy", or "~group" for a
// situation (like surgery or pregnancy) rather than a diagnosis.
function hasItem(item, main, other) {
  const [mainG, mainS] = main.split('/');
  const situation = item.startsWith('~');
  const [g, s] = (situation ? item.slice(1) : item).split('/');
  if (g === 'healthy') return mainG === 'healthy';
  if (g === mainG) {
    if (!s || s === mainS) return true;
    if (!mainS) return null;            // they haven't said which one yet
    return other === 'none' ? false : null;
  }
  if (situation) return null;
  if (mainG === 'healthy') return false;
  return other === 'none' ? false : null;
}

export function evalNeeds(clauses, facts) {
  const main = isKnown(facts.dx_main) ? facts.dx_main.value : null;
  if (!main) return null;
  const other = isKnown(facts.other_dx) ? facts.other_dx.value : null;
  let unsure = false;
  for (const clause of clauses) {
    const parts = clause.map(item => hasItem(item, main, other));
    if (parts.includes(true)) continue;
    if (parts.every(p => p === false)) return false;
    unsure = true;
  }
  return unsure ? null : true;
}

// The answers "no other diagnoses" gives: every question about having some other
// condition gets its "no", except questions about the diagnosis they picked (which
// get their "yes" when the question is about exactly that diagnosis).
export function noOtherAnswers(questions, main, facts = {}) {
  const [mainG, mainS] = String(main || '').split('/');
  const out = {};
  for (const [key, q] of Object.entries(questions)) {
    if (!q.dx || isKnown(facts[key])) continue;
    const about = q.dx.about || [];
    const mine = about.some(a => { const [g, s] = a.split('/'); return main && g === mainG && (!s || !mainS || s === mainS); });
    if (!mine) out[key] = { ...q.dx.no, source: 'No other diagnoses' };
    else if (q.dx.yes && about.length === 1 && about[0] === main) out[key] = { ...q.dx.yes, source: 'Worked out' };
  }
  return out;
}

// What someone's sex already answers. Someone who just says "male" is a man: he isn't
// pregnant, can't become pregnant, doesn't identify as a woman, and the questions only
// about women's bodies are a no. "Female" likewise means a woman, with no prostate.
export const SEX_ANSWERS = {
  male: { pregnant: 'no', b91_can_conceive: 'male', b44_woman: 'no', b71_hrt: 'never', b27_pcos: 'no' },
  female: { b44_woman: 'yes', b24_bph: 'no', b02_turp: 'no', b02_prostate_tx: 'none' },
};
export function sexAnswers(sex, facts = {}) {
  const out = {};
  for (const [key, value] of Object.entries(SEX_ANSWERS[sex] || {})) if (!isKnown(facts[key])) out[key] = { value, source: 'Worked out', from: 'sex' };
  return out;
}

// Answers the picked diagnosis already gives ("Which kind of IBD?" for Crohn's disease).
export function impliedAnswers(questions, main, facts = {}) {
  const out = {};
  for (const [key, q] of Object.entries(questions)) {
    const fact = q.implied?.[main];
    if (fact && !isKnown(facts[key])) out[key] = { ...fact, source: 'Your diagnosis' };
  }
  return out;
}

// true = passes, false = fails, null = can't tell yet.
export function evalTest(test, facts) {
  if (!test) return null;
  const [head, op, value] = test;
  if (head === 'team') return null;
  if (op === 'needs') return evalNeeds(value, facts);
  if (head === 'all' || head === 'any') {
    const parts = op.map(t => evalTest(t, facts));
    if (head === 'all') {
      if (parts.includes(false)) return false;
      return parts.every(p => p === true) ? true : null;
    }
    if (parts.includes(true)) return true;
    return parts.every(p => p === false) ? false : null;
  }
  const fact = facts[head];
  if (!isKnown(fact)) return null;
  if (op === 'is') return fact.value === value;
  if (op === 'map') {
    const out = Object.prototype.hasOwnProperty.call(value, fact.value) ? value[fact.value] : null;
    return out === undefined ? null : out;
  }
  const { lo, hi } = fact;
  switch (op) {
    case '>=': return lo >= value ? true : hi < value ? false : null;
    case '>': return lo > value ? true : hi <= value ? false : null;
    case '<=': return hi <= value ? true : lo > value ? false : null;
    case '<': return hi < value ? true : lo >= value ? false : null;
    case 'between': return lo >= value[0] && hi <= value[1] ? true : hi < value[0] || lo > value[1] ? false : null;
    default: return null;
  }
}

export function factsIn(test, out = new Set()) {
  if (!test) return out;
  if (test[0] === 'all' || test[0] === 'any') test[1].forEach(t => factsIn(t, out));
  else if (test[1] === 'needs') out.add('dx_main').add('other_dx');
  else if (test[0] !== 'team') out.add(test[0]);
  return out;
}

// A line still open even though part of it already fails, like "female, or
// identifies as a woman" for someone who said male. Likely a no, so it ranks lower.
function shaky(test, facts) {
  if (!test || evalTest(test, facts) !== null) return false;
  const leaves = [];
  (function walk(t) { if (!t) return; if (t[0] === 'all' || t[0] === 'any') t[1].forEach(walk); else leaves.push(t); })(test);
  return leaves.some(t => evalTest(t, facts) === false);
}

// met, notmet, ask (a question would help) or team (the study team checks it).
export function reqStatus(req, facts) {
  const result = evalTest(req.test, facts);
  if (result === true) return 'met';
  if (result === false) return 'notmet';
  const open = [...factsIn(req.test)].filter(f => !facts[f]);
  return open.length ? 'ask' : 'team';
}

export function checkable(req) {
  return factsIn(req.test).size > 0;
}

export function assess(trial, facts) {
  const rows = trial.reqs.map(req => ({ req, status: reqStatus(req, facts) }));
  const needs = trial.needs ? evalNeeds(trial.needs, facts) : null;
  const count = s => rows.filter(r => r.status === s).length;
  const canCheck = trial.reqs.filter(checkable).length;
  const met = count('met');
  const notmet = count('notmet');
  // Share of the whole list confirmed. Lines only the study team can check
  // count as not confirmed yet, so a trial that checks a lot at screening
  // can't look like a sure thing.
  const percent = trial.reqs.length ? Math.round((100 * met) / trial.reqs.length) : 0;
  // "strong" means everything a person could settle is confirmed. The percent
  // still shows how much of the whole list that is.
  let fit = 'worth';
  if (notmet) fit = 'notfit';
  else if (canCheck > 0 && met === canCheck) fit = 'strong';
  return {
    rows, met, notmet, ask: count('ask'), team: count('team'), canCheck, total: trial.reqs.length,
    percent, fit, sureness: canCheck / trial.reqs.length, needs, shaky: rows.filter(r => shaky(r.req.test, facts)).length,
    firstProblem: rows.find(r => r.status === 'notmet')?.req.text ?? null,
  };
}

export function trialsFor(data, condition) {
  return data.trials.filter(t => t.groups.includes(condition));
}

// How far the person said they could travel, in km. null means no limit (or not asked yet).
export function reachKm(data, facts) {
  const v = facts.travel?.value;
  return v && data.travel ? data.travel[v] ?? null : null;
}

// Trials with a recruiting site within the person's travel distance. A trial whose
// listing has no site coordinates stays in, since we can't tell.
export function trialsInReach(data, facts, condition) {
  const area = data.areas.find(a => a.id === facts.area?.value);
  const reach = reachKm(data, facts);
  const all = trialsFor(data, condition);
  if (reach == null || !area?.at) return all;
  return all.filter(t => { const { km } = nearestSite(t, area.at); return km == null || km <= reach; });
}

// The unanswered question that would settle lines in the most trials that are
// still possible. Ties go to the order in data.priority.
export function nextQuestion(data, facts, condition, skip = []) {
  const live = trialsInReach(data, facts, condition).filter(t => assess(t, facts).notmet === 0);
  const score = new Map();
  for (const trial of live) {
    const touched = new Set();
    for (const req of trial.reqs) {
      if (reqStatus(req, facts) !== 'ask') continue;
      for (const f of factsIn(req.test)) if (!facts[f] && data.questions[f]) touched.add(f);
    }
    for (const f of touched) score.set(f, (score.get(f) || 0) + 1);
  }
  const order = f => { const i = data.priority.indexOf(f); return i === -1 ? 999 : i; };
  const best = [...score.entries()]
    .filter(([f]) => !skip.includes(f))
    .sort((a, b) => b[1] - a[1] || order(a[0]) - order(b[0]));
  if (!best.length) return null;
  // Ask sex before pregnancy: for a man the answer settles it without asking.
  if (best[0][0] === 'pregnant' && !facts.sex && data.questions.sex && !skip.includes('sex')) return { fact: 'sex', trials: best[0][1] };
  return { fact: best[0][0], trials: best[0][1] };
}

export function distanceKm(a, b) {
  if (!a || !b) return null;
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// The trial's nearest recruiting site to where the person lives. Older data
// has a single trial.at instead of a site list.
export function nearestSite(trial, at) {
  const sites = trial.sites || (trial.at ? [{ name: trial.site, at: trial.at }] : []);
  let best = null;
  for (const s of sites) {
    const km = distanceKm(at, s.at);
    if (km != null && (!best || km < best.km)) best = { site: s, km };
  }
  return best || { site: sites[0] || null, km: null };
}

// How closely a trial is about what the person has: a trial for their exact
// diagnosis first, then one mainly about their condition, then the rest.
export function focus(trial, result, condition, main = null) {
  let score = 0;
  if (result.needs === true) {
    // Named exactly ("ADHD") beats matching a whole group ("autism, ADHD or tics").
    const exact = main && trial.needs.some(c => c.includes(main) || c.includes('~' + main));
    // For a healthy volunteer, "retinoblastoma, or healthy" is a comparison-group slot in a
    // study about a disease, which ranks below a study that is about healthy people.
    const control = main === 'healthy' && !trial.needs.some(c => c.length === 1 && c[0] === 'healthy');
    score += exact && !control ? 9 : 6;
    if (exact && !control && trial.needs.some(c => c.length <= 2 && c.includes(main))) score += 1;
  } else if (!trial.needs || !trial.needs.length) score += 3;
  if (trial.groups[0] === condition) score += 2;
  // A line that already half-fails ("female, or identifies as a woman" for a man) is likely a no.
  if (result.shaky) score -= 6;
  return score;
}

// Matches first: the trials most about the person's own diagnosis, then the best
// fit, then roughly how far, then the fewest open questions, then the closest. Trials that are not a fit
// right now come last. Trials that could fit but are farther than the person can
// travel are kept apart in `far`, closest first.
export function rank(data, facts, condition, sort = 'fit') {
  const area = data.areas.find(a => a.id === facts.area?.value);
  const reach = reachKm(data, facts);
  const list = trialsFor(data, condition).map(trial => {
    const near = nearestSite(trial, area?.at);
    const result = assess(trial, facts);
    return { trial, result, km: near.km, site: near.site, focus: focus(trial, result, condition, isKnown(facts.dx_main) ? facts.dx_main.value : null) };
  });
  // Trials whose listing doesn't name a site have no distance and sort after the rest.
  const dist = x => (x.km == null ? Number.MAX_VALUE : x.km);
  const sure = x => (x.result.fit === 'strong' ? 1 : 0);
  const checked = x => (x.result.canCheck ? x.result.met / x.result.canCheck : 0);
  // Near (100 km), a drive (500 km), far, then no named site: a trial across the
  // country shouldn't top the list over an equal one in town.
  const band = x => (x.km == null ? 3 : x.km <= 100 ? 0 : x.km <= 500 ? 1 : 2);
  const byFit = (a, b) => b.focus - a.focus || sure(b) - sure(a) || band(a) - band(b) || a.result.ask - b.result.ask || checked(b) - checked(a) || dist(a) - dist(b);
  const byDistance = (a, b) => dist(a) - dist(b) || byFit(a, b);
  const tooFar = x => reach != null && x.km != null && x.km > reach;
  const fits = list.filter(x => x.result.fit !== 'notfit' && !tooFar(x)).sort(sort === 'distance' ? byDistance : byFit);
  const far = list.filter(x => x.result.fit !== 'notfit' && tooFar(x)).sort(byDistance);
  const notFits = list.filter(x => x.result.fit === 'notfit').sort(byFit);
  return { fits, notFits, far };
}
