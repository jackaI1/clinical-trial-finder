import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DATA } from '../../web/trial-finder/data.js';
import { assess, distanceKm, evalTest, nextQuestion, rank, reqStatus, sexAnswers, trialsInReach } from '../../web/trial-finder/engine.js';

// The page loads one condition file at a time; the tests load them all.
const byId = new Map();
for (const c of DATA.conditions) {
  const chunk = JSON.parse(readFileSync(new URL(`../../web/trial-finder/${c.file}`, import.meta.url), 'utf8'));
  assert.equal(chunk.id, c.id);
  assert.equal(chunk.trials.length, c.count, `${c.id}: count in the index matches its file`);
  Object.assign(DATA.questions, chunk.questions);
  Object.assign(DATA.phrases, chunk.phrases);
  for (const t of chunk.trials) byId.set(t.id, t);
}
DATA.trials = [...byId.values()];

const fact = (value, source = 'You said') => (typeof value === 'object' ? { ...value, source } : { value, source });

test('ranges settle a limit only when the whole range is on one side', () => {
  const t = ['hba1c', 'between', [7, 10.5]];
  assert.equal(evalTest(t, { hba1c: { lo: 8, hi: 8.99 } }), true);
  assert.equal(evalTest(t, { hba1c: { lo: 10.51, hi: 25 } }), false);
  assert.equal(evalTest(['hba1c', '>=', 7.5], { hba1c: { lo: 7, hi: 7.99 } }), null);
  assert.equal(evalTest(['age', '>', 40], { age: { lo: 40, hi: 54.99 } }), null);
  assert.equal(evalTest(['age', '>', 40], { age: { lo: 41, hi: 41 } }), true);
});

test('unsure and private answers never pass or fail a line', () => {
  for (const state of ['unsure', 'private']) {
    assert.equal(evalTest(['pancreatitis', 'is', 'no'], { pancreatitis: { state } }), null);
  }
  const req = { test: ['pancreatitis', 'is', 'no'] };
  assert.equal(reqStatus(req, {}), 'ask');
  assert.equal(reqStatus(req, { pancreatitis: { state: 'unsure' } }), 'team');
});

test('all, any, map and team combine with three-valued logic', () => {
  const t = ['any', [['bmi', '>=', 30], ['all', [['bmi', '>=', 27], ['team']]]]];
  assert.equal(evalTest(t, { bmi: { lo: 31, hi: 31 } }), true);
  assert.equal(evalTest(t, { bmi: { lo: 28, hi: 28 } }), null);
  assert.equal(evalTest(t, { bmi: { lo: 25, hi: 25 } }), false);
  const m = ['glp1', 'map', { no: true, now: false }];
  assert.equal(evalTest(m, { glp1: fact('recent') }), null);
  assert.equal(evalTest(m, { glp1: fact('now') }), false);
});

test('the match number counts study-team lines as not confirmed', () => {
  const trial = DATA.trials.find(t => t.id === 'NCT07351058');
  const facts = { age: { lo: 58, hi: 58 }, hba1c: { lo: 8.1, hi: 8.1 }, treatment_stable: fact('yes'), insulin: fact('no'),
    bmi: { lo: 31.4, hi: 31.4 }, weight_attempt: fact('yes'), t1d_dka: fact('no'), severe_hypo: fact('no'),
    weight_stable: fact('under3'), obesity_surgery: fact('no'), recent_cv: fact('no'), glp1: fact('no'), dx_main: fact('t2d') };
  const r = assess(trial, facts);
  assert.equal(r.notmet, 0);
  assert.equal(r.met, r.canCheck);
  assert.ok(r.team > 0);
  assert.equal(r.percent, Math.round((100 * r.met) / r.total));
  assert.ok(r.percent < 100);
});

test('the next question is the one that settles lines in the most live trials', () => {
  const facts = { area: fact('east_van'), years_dx: { lo: 5, hi: 9.99 } };
  const q = nextQuestion(DATA, facts, 't2d');
  assert.ok(q);
  for (const key of Object.keys(DATA.questions)) {
    if (facts[key] || key === q.fact) continue;
    const other = nextQuestion(DATA, facts, 't2d', [q.fact]);
    assert.ok(!other || other.trials <= q.trials);
    break;
  }
  facts[q.fact] = { state: 'private' };
  assert.notEqual(nextQuestion(DATA, facts, 't2d')?.fact, q.fact);
});

test('a failed line moves a trial to not a fit, and distance sorting works', () => {
  const facts = { area: fact('fraser_valley'), insulin: fact('no'), glp1: fact('no') };
  const { fits, notFits } = rank(DATA, facts, 't2d');
  assert.ok(notFits.some(x => x.trial.id === 'NCT07664553'));
  assert.ok(notFits.some(x => x.trial.id === 'NCT07776509'));
  const byDistance = rank(DATA, facts, 't2d', 'distance').fits.map(x => x.km);
  const known = byDistance.filter(k => k != null);
  assert.deepEqual([...known].sort((a, b) => a - b), known);
  assert.deepEqual(byDistance.slice(known.length).filter(k => k != null), []);
  // Distance is to each trial's nearest recruiting site.
  const at = DATA.areas.find(a => a.id === 'fraser_valley').at;
  for (const x of fits) {
    const nearest = Math.min(...x.trial.sites.map(s => distanceKm(at, s.at)));
    assert.equal(x.km, nearest);
  }
});

test('the index lists every trial once, and travel distance keeps far trials apart', () => {
  assert.equal(DATA.trials.length, DATA.total);
  const facts = { area: fact('downtown'), travel: fact('k50') };
  const near = trialsInReach(DATA, facts, 'breast_cancer');
  assert.ok(near.length > 0);
  const at = DATA.areas.find(a => a.id === 'downtown').at;
  for (const t of near) assert.ok(Math.min(...t.sites.map(s => distanceKm(at, s.at))) <= 50 || !t.sites.length);
  const { fits, far } = rank(DATA, facts, 'breast_cancer');
  for (const x of fits) assert.ok(x.km == null || x.km <= 50);
  for (const x of far) assert.ok(x.km > 50);
  assert.equal(rank(DATA, { area: fact('downtown'), travel: fact('any') }, 'breast_cancer').far.length, 0);
});

test('every place has a province and coordinates', () => {
  for (const a of DATA.areas) assert.ok(a.province && a.at && a.place, a.id);
});

test('location can rule a trial out: the urine salt study is only for the VCH and Providence area', () => {
  const trial = DATA.trials.find(t => t.id === 'NCT07369856');
  assert.equal(assess(trial, { area: fact('surrey') }).notmet, 1);
  assert.equal(assess(trial, { area: fact('north_shore') }).notmet, 0);
  assert.equal(assess(trial, { area: fact('toronto') }).notmet, 1);
});

test('every requirement quotes its source and every trial belongs to a condition', () => {
  for (const t of DATA.trials) {
    assert.ok(t.groups.every(g => DATA.conditions.some(c => c.id === g)));
    // Some lines are just "Male". A diagnosis line added from the trial's tags has no quote.
    for (const r of t.reqs) assert.ok(r.quote ? r.quote.length >= 3 : r.test?.[1] === 'needs', `${t.id}: ${r.text}`);
  }
});

test('every requirement a person can check has a plain sentence, and every answer has a phrase', () => {
  for (const t of DATA.trials) {
    for (const r of t.reqs) {
      const checkable = JSON.stringify(r.test || []).match(/"[a-z_0-9]+","(>=|>|<=|<|between|is|map)"/);
      if (checkable) assert.ok(r.rule && /^[A-Z].*\.$/.test(r.rule), `${t.id}: ${r.text}`);
    }
  }
  for (const [key, q] of Object.entries(DATA.questions)) {
    const p = DATA.phrases[key];
    assert.ok(p && p.topic, key);
    if (q.type === 'choice' && key !== 'area') for (const o of q.options) assert.ok(p[o.value], `${key}: ${o.value}`);
  }
});

test('a match is labelled strong only when everything a person could check is confirmed', () => {
  const trial = DATA.trials.find(t => t.id === 'NCT05963698');
  const facts = { af_type: fact('persistent'), anticoag: fact('yes'), age: { lo: 69, hi: 69 }, prior_ablation: fact('no'), dx_main: fact('af') };
  const r = assess(trial, facts);
  assert.equal(r.met, r.canCheck);
  assert.equal(r.fit, 'strong');
  assert.ok(r.percent < 50);
  assert.equal(assess(trial, { ...facts, prior_ablation: fact('yes') }).fit, 'worth');
});

test('a trial for another diagnosis is ruled out once someone says they have no other diagnoses', () => {
  const tics = DATA.trials.find(t => t.id === 'NCT06873841');
  const adhd = { dx_main: fact('neurodevelopmental/adhd'), age: { lo: 20, hi: 20 } };
  assert.equal(assess(tics, adhd).needs, null, 'ADHD and maybe tics too: can\'t tell yet');
  assert.equal(assess(tics, { ...adhd, other_dx: fact('none') }).needs, false);
  assert.equal(assess(tics, { ...adhd, other_dx: fact('none') }).fit, 'notfit');
  assert.equal(assess(tics, { dx_main: fact('neurodevelopmental/tics'), other_dx: fact('none') }).needs, true);
  // "Not sure which" leaves it open; a situation (like surgery) is never ruled out by "no other diagnoses".
  assert.equal(evalTest(['dx_main', 'needs', [['neurodevelopmental/tics']]], { dx_main: fact('neurodevelopmental'), other_dx: fact('none') }), null);
  assert.equal(evalTest(['dx_main', 'needs', [['~surgery_anesthesia']]], { dx_main: fact('ibd/crohns'), other_dx: fact('none') }), null);
  assert.equal(evalTest(['dx_main', 'needs', [['ibd/crohns', 'healthy']]], { dx_main: fact('healthy'), other_dx: fact('none') }), true);
});

test('trials for the exact diagnosis rank first', () => {
  const facts = { dx_main: fact('neurodevelopmental/adhd'), other_dx: fact('some'), age: { lo: 12, hi: 12 }, sex: fact('male') };
  const { fits } = rank(DATA, facts, 'neurodevelopmental');
  const firstOther = fits.findIndex(x => !(x.result.needs === true && x.trial.needs.some(c => c.includes('neurodevelopmental/adhd'))));
  assert.ok(firstOther > 0, 'at least one ADHD trial comes first');
  assert.ok(fits.slice(firstOther).every(x => !(x.result.needs === true && x.trial.needs.some(c => c.includes('neurodevelopmental/adhd')))));
});

test('saying male or female also answers gender and the questions about the other sex', () => {
  const male = sexAnswers('male');
  assert.equal(male.pregnant.value, 'no');
  assert.equal(male.b44_woman.value, 'no');
  assert.equal(sexAnswers('female').b44_woman.value, 'yes');
  // A real answer is never overwritten.
  assert.equal(sexAnswers('male', { pregnant: { value: 'pregnant', source: 'You said' } }).pregnant, undefined);
  // "Female, or identifies as a woman" rules out a man.
  const facts = { sex: { value: 'male' }, ...male };
  assert.equal(evalTest(['any', [['sex', 'is', 'female'], ['b44_woman', 'is', 'yes']]], facts), false);
});
