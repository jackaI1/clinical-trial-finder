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

// true = passes, false = fails, null = can't tell yet.
export function evalTest(test, facts) {
  if (!test) return null;
  const [head, op, value] = test;
  if (head === 'team') return null;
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
  else if (test[0] !== 'team') out.add(test[0]);
  return out;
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
    percent, fit, sureness: canCheck / trial.reqs.length,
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
  return best.length ? { fact: best[0][0], trials: best[0][1] } : null;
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

// Matches first (best fit, then most of the trial we could check, then
// closest), and trials that are not a fit right now last. Trials that could fit
// but are farther than the person can travel are kept apart in `far`, closest first.
export function rank(data, facts, condition, sort = 'fit') {
  const area = data.areas.find(a => a.id === facts.area?.value);
  const reach = reachKm(data, facts);
  const list = trialsFor(data, condition).map(trial => {
    const near = nearestSite(trial, area?.at);
    return { trial, result: assess(trial, facts), km: near.km, site: near.site };
  });
  // Trials whose listing doesn't name a site have no distance and sort after the rest.
  const dist = x => (x.km == null ? Number.MAX_VALUE : x.km);
  const byFit = (a, b) => b.result.percent - a.result.percent || a.result.ask - b.result.ask || dist(a) - dist(b);
  const byDistance = (a, b) => dist(a) - dist(b) || byFit(a, b);
  const tooFar = x => reach != null && x.km != null && x.km > reach;
  const fits = list.filter(x => x.result.fit !== 'notfit' && !tooFar(x)).sort(sort === 'distance' ? byDistance : byFit);
  const far = list.filter(x => x.result.fit !== 'notfit' && tooFar(x)).sort(byDistance);
  const notFits = list.filter(x => x.result.fit === 'notfit').sort(byFit);
  return { fits, notFits, far };
}
