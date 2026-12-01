// Runs made-up patients through the trial finder's matching and checks the results
// make sense. Hard checks fail the run; the report lists each patient's top matches
// so a person can read them.
//
//   node scripts/check_personas.mjs              # checks, plus a summary
//   node scripts/check_personas.mjs --report     # also writes docs/persona_report.md
import { readFileSync, writeFileSync } from 'node:fs';
import { DATA } from '../web/trial-finder/data.js';
import { evalNeeds, impliedAnswers, nextQuestion, noOtherAnswers, rank } from '../web/trial-finder/engine.js';
import { PERSONAS } from './personas.mjs';

const root = new URL('../', import.meta.url);
const byId = new Map();
for (const c of DATA.conditions) {
  const chunk = JSON.parse(readFileSync(new URL(`web/trial-finder/${c.file}`, root), 'utf8'));
  Object.assign(DATA.questions, chunk.questions);
  for (const t of chunk.trials) byId.set(t.id, t);
}
DATA.trials = [...byId.values()];
const registry = new Map(JSON.parse(readFileSync(new URL('data/canada.json', root), 'utf8')).studies.map(s => [s.nctId, s.eligibility]));
const years = v => { const m = /([\d.]+)\s*(year|month|week|day)/i.exec(v || ''); if (!m) return null; const n = Number(m[1]); return { year: n, month: n / 12, week: n / 52, day: n / 365 }[m[2].toLowerCase()]; };

// The facts a made-up patient has given by the time results show.
export function factsFor(p) {
  const f = {};
  const put = (k, v) => { f[k] = typeof v === 'object' ? { ...v, source: 'You said' } : { value: v, source: 'You said' }; };
  const c = DATA.conditions.find(x => x.id === p.dx.split('/')[0]);
  if (!c) throw new Error(`${p.name}: no condition ${p.dx}`);
  const [g, s] = p.dx.split('/');
  if (s && !(DATA.diagnoses[g]?.items || []).some(i => i.id === s) && s !== '~other') throw new Error(`${p.name}: no diagnosis ${p.dx}`);
  for (const [k, v] of Object.entries(c.facts || {})) put(k, v);
  put('dx_main', p.dx);
  Object.assign(f, impliedAnswers(DATA.questions, p.dx, f));
  put('age', { lo: p.age, hi: p.age });
  put('sex', p.sex);
  if (p.sex === 'male') put('pregnant', 'no');
  put('area', p.area || 'toronto');
  put('travel', p.travel || 'any');
  if (p.other) put('other_dx', p.other);
  if (p.other === 'none') Object.assign(f, noOtherAnswers(DATA.questions, p.dx, f));
  for (const [k, v] of Object.entries(p.facts || {})) put(k, v);
  return f;
}

// Registry entries known to be wrong, checked by hand against the trial's own text.
const REGISTRY_WRONG = {
  NCT07512076: 'lists the sex as female, but it is a prostate cancer study for men',
};

// What the registry itself says about sex and age, as a check that doesn't use our own encoding.
function registryProblem(trial, p) {
  const e = registry.get(trial.id);
  if (!e || REGISTRY_WRONG[trial.id]) return null;
  if (e.sex === 'FEMALE' && p.sex === 'male' && !trial.reqs.some(r => /identif|gender/i.test(r.text))) return `registry says female only`;
  if (e.sex === 'MALE' && p.sex === 'female') return `registry says male only`;
  const parentTakesPart = trial.reqs.some(r => /parent or family is who takes part|caregiver|parent/i.test(r.text) && !r.test);
  if (parentTakesPart) return null;
  const lo = years(e.minimumAge), hi = years(e.maximumAge);
  if (lo != null && p.age < lo) return `registry minimum age ${e.minimumAge}`;
  if (hi != null && p.age > hi + 0.999) return `registry maximum age ${e.maximumAge}`;
  return null;
}

export function check(p) {
  const facts = factsFor(p);
  const condition = p.dx.split('/')[0];
  const { fits, notFits } = rank(DATA, facts, condition);
  const problems = [];
  for (const x of fits) {
    const why = registryProblem(x.trial, p);
    if (why) problems.push(`${x.trial.id} is shown as a match but ${why} (${x.trial.title})`);
    if (p.other === 'none' && x.trial.needs && x.result.needs === false) problems.push(`${x.trial.id} needs another diagnosis but is a match`);
  }
  for (const id of p.expectOut || []) if (fits.some(x => x.trial.id === id)) problems.push(`${id} should be ruled out`);
  // belowMatches: trials that may show but must rank under every trial confirmed for their diagnosis.
  for (const id of p.belowMatches || []) {
    const at = fits.findIndex(x => x.trial.id === id);
    if (at >= 0 && fits.slice(at + 1).some(x => x.result.needs === true)) problems.push(`${id} ranks above a trial for their own diagnosis`);
  }
  const top = fits.slice(0, p.top || 5);
  // Open only because of a situation (pregnancy, surgery) is fine; open on a diagnosis isn't.
  const openOnDiagnosis = t => (t.needs || []).some(c => !c.some(i => i.startsWith('~')) && evalNeeds([c], facts) === null);
  for (const x of top) if (p.other === 'none' && openOnDiagnosis(x.trial) && !p.dx.includes('/~') && p.dx.includes('/')) {
    problems.push(`${x.trial.id} is in the top ${top.length} without a confirmed diagnosis match (${x.trial.title})`);
  }
  const next = nextQuestion(DATA, facts, condition);
  return { p, facts, fits, notFits, problems, next };
}

const report = process.argv.includes('--report');
let failed = 0;
const lines = ['# Made-up patients and their top matches', '', 'Generated by `node scripts/check_personas.mjs --report`. Each patient picked a condition, said whether they have other diagnoses, and gave their age, sex and city. Nothing else was answered yet.', ''];
for (const p of PERSONAS) {
  const r = check(p);
  failed += r.problems.length;
  for (const pr of r.problems) console.log(`✕ ${p.name}: ${pr}`);
  lines.push(`## ${p.name}`, '', `${p.sex}, ${p.age}, ${p.dx}${p.other ? `, other diagnoses: ${p.other}` : ''}. ${r.fits.length} possible, ${r.notFits.length} ruled out. Next question: ${r.next ? DATA.questions[r.next.fact]?.ask : 'none'}`, '');
  r.fits.slice(0, 5).forEach((x, i) => lines.push(`${i + 1}. ${x.trial.title} (${x.trial.id}) — ${x.result.fit}, ${x.result.met}/${x.result.canCheck} checkable met`));
  lines.push('');
}
console.log(`${PERSONAS.length} made-up patients, ${failed} problems`);
if (report) writeFileSync(new URL('docs/persona_report.md', root), lines.join('\n'));
if (failed) process.exitCode = 1;
