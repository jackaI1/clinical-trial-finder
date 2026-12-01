"""Build the trial finder's data for every recruiting trial in Canada.

Combines the 17 hand-read trials (scripts/demo_spec.py) with the spec files in
data/area/specs/, checks every quote against the snapshot in data/canada.json,
adds the registry's age and sex limits where the criteria text doesn't state
them, and writes the page's data in two parts so it loads quickly:

- web/trial-finder/data.js: a small index (conditions, places, shared questions)
- web/trial-finder/data/<condition>.<hash>.json: one file per condition with its
  trials and the extra questions they use, fetched only when someone picks it.
  The hash changes with the content, so browsers can cache each file for good.

    python3 scripts/build_area.py            # write the data file
    python3 scripts/build_area.py --check    # fail if it is out of date
    python3 scripts/build_area.py --partial  # skip trials whose spec isn't written yet
"""
import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
from build_demo import MASKING, comparison_text, phase_text, rule_sentence  # noqa: E402
from demo_questions import AREAS, CONDITIONS, FILES, PHRASES, PRIORITY, QUESTIONS, TRAVEL  # noqa: E402
from demo_spec import TRIALS  # noqa: E402

AREA = ROOT / 'data' / 'area'
SNAPSHOT = ROOT / 'data' / 'canada.json'
OLD_SOURCE = ROOT / 'data' / 'demo_trials_source.json'
OUTPUT = ROOT / 'web' / 'trial-finder' / 'data.js'
CHUNKS = 'data'   # folder next to data.js
# Answers that picking a condition already gives, so the page never asks them.
IMPLIED = {'t2d': {'diabetes': 'type2'}, 't1d': {'diabetes': 'type1'}}
CORE_ORDER = ['age', 'sex', 'cancer_spread', 'cancer_course', 'ecog', 'brain_mets', 'prior_chemo', 'prior_io',
              'other_cancer_years', 'pregnant', 'egfr', 'bmi', 'diabetes', 'mi_months', 'stroke_months', 'dialysis',
              'transplant', 'hiv', 'hepatitis', 'autoimmune', 'steroids', 'cirrhosis', 'device', 'smoking',
              'healthy', 'other_trial', 'mri_ok', 'english', 'smartphone']


def norm_map(text):
    """Normalized text plus, for each normalized character, its index in the original."""
    out, idx, prev_space = [], [], False
    swap = {'‘': "'", '’': "'", '“': '"', '”': '"'}
    for i, ch in enumerate(text):
        if ch == '\\':
            continue
        ch = swap.get(ch, ch)
        if ch.isspace():
            if prev_space or not out:
                continue
            ch, prev_space = ' ', True
        else:
            prev_space = False
        out.append(ch.casefold())
        idx.append(i)
    return ''.join(out), idx


def norm(s):
    return norm_map(s)[0].strip()


def quote_for(text, src):
    """The whole criterion line that src points into, cleaned for display."""
    ntext, idx = norm_map(text)
    pos = ntext.find(norm(src))
    if pos < 0:
        return None
    start = idx[pos]
    line_start = text.rfind('\n', 0, start) + 1
    line_end = text.find('\n', start)
    line = text[line_start:line_end if line_end != -1 else len(text)].strip()
    return re.sub(r'^[*\-•\s]*(\d+[.)]\s*)?', '', line).replace('\\', '').strip()


def years(value):
    if not value:
        return None
    n, unit = value.split()[0], value.split()[1].lower() if len(value.split()) > 1 else 'years'
    n = float(n)
    return round(n / {'year': 1, 'years': 1, 'month': 12, 'months': 12, 'week': 52, 'weeks': 52, 'day': 365, 'days': 365}.get(unit, 1), 3)


def fmt(v):
    return f'{v:g}' if v >= 1 else (f'{round(v * 12)} months' if v >= 1 / 12 else f'{round(v * 365)} days')


def registry_age(e):
    lo, hi = years(e.get('minimumAge')), years(e.get('maximumAge'))
    if lo is None and hi is None:
        return None
    quote = f"Registry age range: {e.get('minimumAge') or 'no minimum'} to {e.get('maximumAge') or 'no maximum'}"
    if lo is not None and hi is not None:
        hi_cap = hi + 0.99 if hi >= 1 else hi
        return dict(kind='need', text=f'Age {fmt(lo)} to {fmt(hi)}', quote=quote, test=['age', 'between', [lo, hi_cap]],
                    rule=f'You need to be between {fmt(lo)} and {fmt(hi)} years old.' if lo >= 1 else f'You need to be between {fmt(lo)} and {fmt(hi)} old.')
    if lo is not None:
        return dict(kind='need', text=f'Age {fmt(lo)} or older', quote=quote, test=['age', '>=', lo],
                    rule=f'You need to be at least {fmt(lo)}.')
    hi_cap = hi + 0.99 if hi >= 1 else hi
    return dict(kind='need', text=f'Age {fmt(hi)} or younger', quote=quote, test=['age', '<=', hi_cap],
                rule=f'You need to be {fmt(hi)} or younger.')


def evaluate(test, facts):
    """Three-valued check of a test against number facts (True, False or None), like engine.js."""
    if not test or test[0] == 'team':
        return None
    if test[0] in ('all', 'any'):
        parts = [evaluate(t, facts) for t in test[1]]
        if test[0] == 'all':
            return False if False in parts else (True if all(p is True for p in parts) else None)
        return True if True in parts else (False if parts and all(p is False for p in parts) else None)
    if test[0] not in facts or test[1] in ('is', 'map', 'needs'):
        return None
    n, op, v = facts[test[0]], test[1], test[2]
    if op == 'between':
        return v[0] <= n <= v[1]
    return {'>=': lambda: n >= v, '>': lambda: n > v, '<=': lambda: n <= v, '<': lambda: n < v}.get(op, lambda: None)()


def age_limit_missing(reqs, e):
    """True when the registry's age limits rule out someone the written requirements don't,
    like a children's study whose criteria only say "age 4 or older"."""
    lo, hi = years(e.get('minimumAge')), years(e.get('maximumAge'))
    # A registry maximum of 90 or more isn't a real limit ("18 to 100").
    for age in ([hi + 1] if hi is not None and hi < 90 else []) + ([lo - 0.5] if lo else []):
        if not any(evaluate(r['test'], {'age': age}) is False for r in reqs):
            return True
    return False


def sex_maps(test):
    """A sex test that names only one sex ("female: yes") also rules out the other."""
    if not test:
        return test
    if test[0] in ('all', 'any'):
        return [test[0], [sex_maps(t) for t in test[1]]]
    if test[0] == 'sex' and test[1] == 'map' and len(test[2]) == 1:
        (k, v), = test[2].items()
        other = 'male' if k == 'female' else 'female'
        return ['sex', 'map', {k: v, other: (not v) if isinstance(v, bool) else None}]
    return test


def registry_sex(e):
    s = e.get('sex')
    if s not in ('FEMALE', 'MALE'):
        return None
    v = s.lower()
    return dict(kind='need', text=f'{"Women" if v == "female" else "Men"} only (sex assigned at birth)',
                quote=f'Registry: {"female" if v == "female" else "male"} participants only', test=['sex', 'is', v],
                rule=f'This study is only for people whose sex assigned at birth is {v}.')


def facts_in(test, out):
    if not test:
        return out
    if test[0] in ('all', 'any'):
        for t in test[1]:
            facts_in(t, out)
    elif len(test) > 1 and test[1] == 'needs':
        out.update(('dx_main', 'other_dx'))
    elif test[0] != 'team':
        out.add(test[0])
    return out


# Diagnoses named after people or places keep their capital ("Tourette syndrome", "Crohn's disease").
PROPER = re.compile(r"(Alagille|Alzheimer|Angelman|Crohn|Dravet|Duchenne|Ewing|Fabry|Friedreich|Gaucher|Hodgkin|Huntington|Lewy|Lyme|"
                    r"Merkel|Niemann|Parkinson|Peyronie|Phelan|Pompe|Sjögren|Tourette|Von|Waldenström|Wilms|Down|Barth|Marfan)\b")


def lower_first(s):
    return s if re.match(r'[A-Z]{2}|[A-Z][a-z]*[A-Z]', s) or PROPER.match(s) else s[:1].lower() + s[1:]


class Diagnoses:
    """The specific diagnoses in each condition group (data/area/diagnoses.json), each trial's
    tags saying which ones it's for (data/area/trial_dx.json), and which questions are
    about having another diagnosis (data/area/dx_questions.json)."""

    def __init__(self, groups_doc):
        load = lambda name: json.loads((AREA / name).read_text(encoding='utf-8')) if (AREA / name).exists() else {}
        self.vocab, self.tags, self.questions = load('diagnoses.json'), load('trial_dx.json'), load('dx_questions.json')
        self.implied = load('implied.json')
        self.tags = self.tags.get('trials', self.tags)
        self.labels = {g['id']: g['label'] for cat in groups_doc['categories'] for g in cat['groups']}

    def item(self, it, problems, nct):
        g, _, s = it.partition('/')
        if it == 'healthy':
            return it, 'no health conditions (a healthy volunteer)'
        v = self.vocab.get(g)
        if g not in self.labels or v is None:
            problems.append(f'{nct}: unknown diagnosis group {it!r}')
            return None, None
        label = lower_first(self.labels[g])
        if s:
            match = [x for x in v.get('items', []) if x['id'] == s]
            if not match:
                problems.append(f'{nct}: unknown diagnosis {it!r}')
                return None, None
            label = lower_first(match[0]['label'])
        return ('~' if v.get('kind') == 'situation' else '') + it, label

    def apply(self, nct, reqs, problems):
        """Adds the trial's diagnosis check to its diagnosis line (or as a new line). Returns the clauses."""
        tag = self.tags.get(nct)
        if not tag or not tag.get('needs'):
            return None
        clauses, words = [], []
        for clause in tag['needs']:
            items = [self.item(it, problems, nct) for it in clause]
            if any(i is None for i, _ in items):
                return None
            clauses.append([i for i, _ in items])
            words.append(' or '.join(dict.fromkeys(l for _, l in items)))
        who = ', and '.join(words)
        test = ['dx_main', 'needs', clauses]
        rule = 'This study is only for healthy volunteers.' if clauses == [['healthy']] else f'This study is for people with {who}.'
        row = tag.get('row')
        if isinstance(row, int) and 0 <= row < len(reqs) and reqs[row]['kind'] == 'need':
            r = reqs[row]
            r['test'] = test if not r['test'] else ['all', [r['test'], test]]
            r['rule'] = r['rule'] or rule
        else:
            reqs.insert(0, dict(kind='need', text=f'Has {who}' if clauses != [['healthy']] else 'Healthy volunteers only',
                                quote=None, test=test, rule=rule))
        return clauses

    def index(self):
        return {g: {k: v[k] for k in ('kind', 'ask', 'items', 'words') if k in v} for g, v in self.vocab.items()}

    def annotate(self, questions, problems):
        """Marks each question about having another diagnosis with the answer that means
        "no", so saying "no other diagnoses" can answer it, and each question the picked
        diagnosis already answers ("Which kind of IBD?" for Crohn's) with that answer."""
        def pick(key, q, want):
            for o in q['options']:
                if o.get('value', o['label']) == want or o['label'] == want:
                    return {'value': o['value']} if 'value' in o else {'lo': o['lo'], 'hi': o['hi'], 'label': o['label']}
            problems.append(f'{key}: no option {want!r}')
        for key, d in self.questions.items():
            q = questions.get(key)
            if not q:
                continue
            out = {'no': pick(key, q, d['no']), 'about': d.get('about', [])}
            if d.get('yes') is not None:
                out['yes'] = pick(key, q, d['yes'])
            q['dx'] = out
        for key, by_dx in self.implied.items():
            q = questions.get(key)
            if q:
                q['implied'] = {dx: pick(key, q, want) for dx, want in by_dx.items()}


PLAN = re.compile(r'plan|intend|wish|desire|become pregnant|get pregnant|conceiv', re.I)
CONTRA = re.compile(r'contracept|birth control|childbearing|child-bearing|reproductive potential', re.I)
NURSE = re.compile(r'breast|lactat|nursing', re.I)
PARENT = re.compile(r'\b(parents?|caregivers?|guardians?|mothers?|fathers?)\s+(of|to|who|whose)\b', re.I)
# "No X within 14 days before the first dose": the window ends at a future date, so someone
# taking X today may stop in time. For medicine questions, such a line can't fail anyone.
FUTURE_WINDOW = re.compile(r'within\s+\d+\s*(days?|weeks?|months?|hours?)\s+(before|prior to|of)\s+(the\s+)?'
                           r'(first|initiation|start|randomi|enrol|study|day 1|treatment|anticipated|planned|surgery|procedure|radio|dosing|baseline|screening|cycle)'
                           r'|\b(prior to|before)\s+(the\s+)?(first dose|randomi|study (drug|treatment|intervention)|day 1|enrol)', re.I)
MEDICINES = {'steroids', 'b14_immune_med', 'glp1', 'insulin', 'metformin_1500', 'b11_cannabis', 'b60_opioid', 'b07_sglt2',
             'b59_wl_med', 'b47_benzo', 'b55_sleep_meds', 'b13_antibiotics', 'b09_antibiotics', 'b25_anticoag', 'anticoag',
             'b25_antiplatelet', 'b57_noninsulin', 'b58_lipid_meds', 'b49_anticonvulsant', 'b71_hrt', 'b45_ad_meds',
             'b41_asthma_bio', 'b17_biologic'}
STUDY = re.compile(r'(participat|enrol|taking part)\w*\b.{0,60}\b(another|other|concurrent|any|second|different)\b.{0,40}\b(study|studies|trial|trials|investigation|research)', re.I)


def answers(op, value, keys):
    return {k: (k == value) for k in keys} if op == 'is' else {k: value.get(k) for k in keys}


def fix_test(test, quote):
    """Rules from the accuracy audits, applied to every row.

    Pregnancy: the question has separate answers for pregnant, breastfeeding and planning. A row that
    rules out pregnancy only rules out breastfeeding when its wording says so, and planning only when it
    says plan or intend (a contraception rule leaves planning for the study team).
    Brain spread: a row that failed "not treated or growing" now fails only "growing or causing
    symptoms"; untreated spread with no symptoms goes to the study team.
    Another study: being in another study only fails a row about taking part in another study."""
    if not test:
        return test
    if test[0] in ('all', 'any'):
        return [test[0], [fix_test(x, quote) for x in test[1]]]
    if test[0] == 'team':
        return test
    fact, op, value = test
    if fact == 'pregnant' and (op == 'is' and value in ('yes', 'no') or op == 'map' and set(value) <= {'yes', 'no'}):
        old = answers(op, value, ('yes', 'no'))
        if old['no'] is True:
            new = {'no': True, 'pregnant': False if old['yes'] is not False or 'pregnan' in quote.lower() else None,
                   'breastfeeding': False if NURSE.search(quote) else True,
                   'planning': False if PLAN.search(quote) else (None if CONTRA.search(quote) else True)}
            if old['yes'] is None and 'pregnan' not in quote.lower():
                new['pregnant'] = None
        else:
            new = {'no': old['no'], 'pregnant': old['yes'],
                   'breastfeeding': old['yes'] if NURSE.search(quote) else old['no'],
                   'planning': old['yes'] if PLAN.search(quote) else old['no']}
        return ['pregnant', 'map', {k: v for k, v in new.items() if v is not None}]
    if fact == 'brain_mets' and op in ('is', 'map'):
        old = answers(op, value, ('no', 'treated', 'active'))
        new = dict(old)
        # any spread excluded (treated too) means untreated is excluded; otherwise untreated goes to the team
        new['untreated'] = False if old['treated'] is False and old['active'] is False else (None if old['active'] is False else old['active'])
        return ['brain_mets', 'map', {k: v for k, v in new.items() if v is not None}]
    if fact in MEDICINES and FUTURE_WINDOW.search(quote):
        if op == 'map':
            res = {k: v for k, v in value.items() if v is not False}
            return [fact, 'map', res] if res else None
        if op == 'is':
            return [fact, 'map', {value: True}]
    if fact == 'other_trial' and not STUDY.search(quote):
        res = answers(op, value, ('yes', 'no')) if op == 'is' else dict(value)
        res.pop('yes', None)
        res = {k: v for k, v in res.items() if v is not None}
        return ['other_trial', 'map', res] if res else None
    return test


def fix_say(say, quote, test):
    if say and 'pregnant' in json.dumps(test) and not PLAN.search(quote):
        say = re.sub(r'pregnant, breastfeeding,? or (are )?planning (a pregnancy|to become pregnant|a baby)', 'pregnant or breastfeeding', say)
        say = re.sub(r'pregnant,? or (are )?planning (a pregnancy|to become pregnant|a baby)', 'pregnant', say)
        say = re.sub(r',? or (are )?planning (a pregnancy|to become pregnant|a baby)', '', say)
    return say


def tuples_to_lists(x):
    if isinstance(x, (tuple, list)):
        return [tuples_to_lists(i) for i in x]
    if isinstance(x, dict):
        return {k: tuples_to_lists(v) for k, v in x.items()}
    return x


def build(partial=False):
    snap = json.loads(SNAPSHOT.read_text(encoding='utf-8'))
    studies = {s['nctId']: s for s in snap['studies']}
    old = {s['nctId']: s for s in json.loads(OLD_SOURCE.read_text(encoding='utf-8'))['studies']}
    groups_doc = json.loads((AREA / 'groups.json').read_text(encoding='utf-8'))
    core = json.loads((AREA / 'facts_core.json').read_text(encoding='utf-8'))['facts']
    dx = Diagnoses(groups_doc)

    questions = {k: dict(v) for k, v in QUESTIONS.items()}
    phrases = {k: dict(v) for k, v in PHRASES.items()}
    for key, q in core.items():
        questions[key] = {k: v for k, v in q.items() if k != 'phrases'}
        phrases[key] = q['phrases']

    specs, batch_facts = {}, {}
    for path in sorted((AREA / 'specs').glob('b*.json')):
        spec = json.loads(path.read_text(encoding='utf-8'))
        for key, q in (spec.get('facts') or {}).items():
            batch_facts[key] = q
        for nct, t in spec.get('trials', {}).items():
            specs[nct] = t
    alias_doc = json.loads((AREA / 'fact_aliases.json').read_text(encoding='utf-8')) if (AREA / 'fact_aliases.json').exists() else {}
    aliases = alias_doc.get('aliases', {})
    for key, q in list(batch_facts.items()) + list(alias_doc.get('facts', {}).items()):
        if key in aliases:
            continue
        questions[key] = {k: v for k, v in q.items() if k != 'phrases'}
        phrases[key] = q['phrases']

    def alias(test):
        """Rewrite a test on a merged question onto the shared one, value by value."""
        if not test:
            return test
        if test[0] in ('all', 'any'):
            return [test[0], [alias(t) for t in test[1]]]
        if test[0] == 'team':
            return test
        fact, op, value = test
        a = aliases.get(fact)
        if not a:
            return test
        if isinstance(a, str):
            return [a, op, value]
        to, vmap = a['to'], {k: [v] if isinstance(v, str) else v for k, v in a['values'].items()}
        # old result for each old answer: 'is' passes one answer and fails the rest; 'map' is explicit, unlisted stays open
        old = {k: (k == value) for k in vmap} if op == 'is' else {k: value.get(k) for k in vmap}
        new_vals = [o['value'] for o in questions[to]['options']]
        out = {}
        for nv in new_vals:
            res = {old[k] for k, targets in vmap.items() if nv in targets}
            if len(res) == 1:
                r = res.pop()
                if r is not None:
                    out[nv] = r
        return [to, 'map', out]

    ov_doc = json.loads((AREA / 'overrides.json').read_text(encoding='utf-8')) if (AREA / 'overrides.json').exists() else {'rows': []}

    def override(nct, r):
        for o in ov_doc['rows']:
            if o['trial'] != nct:
                continue
            if o.get('match_test_fact'):
                if o['match_test_fact'] in facts_in(r.get('test'), set()):
                    return o
            elif o['text'] and r['text'].startswith(o['text']):
                return o
        return None

    ex_doc = json.loads((AREA / 'exclude.json').read_text(encoding='utf-8')) if (AREA / 'exclude.json').exists() else {}
    excluded, reg_fix = ex_doc.get('trials', {}), ex_doc.get('registry_fixes', {})
    studies = {k: v for k, v in studies.items() if k not in excluded}
    trials, problems, applied = [], [], set()
    known = set(questions) | {'area', 'travel', 'dx_main'}
    for nct, s in studies.items():
        hand = TRIALS.get(nct)
        spec = specs.get(nct)
        if not hand and not spec:
            if partial:
                continue
            problems.append(f'{nct}: no spec')
            continue
        text = s['eligibility']['eligibilityCriteria'] or ''
        reqs = []
        if hand:
            for r in hand['reqs']:
                if r.get('registry'):
                    reqs.append(dict(kind='need', text=r['text'], quote=registry_age(s['eligibility'])['quote'] if registry_age(s['eligibility']) else 'Registry age range',
                                     test=tuples_to_lists(r['test']), rule=rule_sentence(r)))
                    continue
                q = quote_for(text, r['src']) or quote_for(old[nct]['eligibility']['eligibilityCriteria'], r['src'])
                if q is None:
                    problems.append(f'{nct}: hand src not found: {r["src"][:60]!r}')
                    continue
                test = fix_test(tuples_to_lists(r['test']), q)
                reqs.append(dict(kind=r['kind'], text=r['text'], quote=q, test=test, rule=fix_say(rule_sentence(r), q, test) if test else None))
            meta = dict(groups=hand['groups'], short=hand['short'], summary=hand['summary'], kind=hand['kind'], setting='community')
        else:
            for r in spec['reqs']:
                q = quote_for(text, r['src'])
                if q is None:
                    problems.append(f'{nct}: src not found: {r["src"][:60]!r}')
                    continue
                if re.fullmatch(r'(none|n/?a|not applicable|nil|-+)\.?', q.strip(), re.I) or re.match(r'(exclusion criteria:?\s*)?(none|n/?a)\b', q.strip(), re.I) and len(q) < 40:
                    continue   # "Exclusion criteria: None" isn't a requirement
                if not r.get('test') and re.match(r'(the trial lists )?no (other )?(exclusions?|reasons)\b', r['text'], re.I):
                    continue   # a writer's note that nothing is excluded
                o = override(nct, r)
                say = r.get('say')
                if o:
                    test = o['test'] if 'test' in o else fix_test(alias(r.get('test')), q)
                    say = o.get('say', say)
                    applied.add(id(o))
                else:
                    test = fix_test(alias(r.get('test')), q)
                if test == ['team']:
                    test = None
                reqs.append(dict(kind=r['kind'], text=r['text'], quote=q, test=test, rule=fix_say(say, q, test) if test else None))
            meta = spec
        used = set()
        for r in reqs:
            facts_in(r['test'], used)
        if 'age' not in used and 'age' not in reg_fix.get(nct, {}).get('skip', []):
            a = registry_age(s['eligibility'])
            child = reg_fix.get(nct, {}).get('child_age') or PARENT.search(' '.join(r['text'] for r in reqs if r['kind'] == 'need'))
            if a and child and (years(s['eligibility'].get('maximumAge')) or 99) < 18:
                # The registry's ages are the child's, but a parent or caregiver is the one taking part.
                e = s['eligibility']
                span = ' to '.join(x.lower() for x in (e.get('minimumAge'), e.get('maximumAge')) if x)
                a = dict(kind='need', text=f"The child is {span} old (the parent or family is who takes part)", quote=a['quote'], test=None, rule=None)
            if a:
                reqs.insert(0, a)
        if 'sex' not in used and 'sex' not in reg_fix.get(nct, {}).get('skip', []):
            x = registry_sex(s['eligibility'])
            if x:
                reqs.insert(1 if reqs and reqs[0]['quote'].startswith('Registry age') else 0, x)
        for r in reqs:
            r['test'] = sex_maps(r['test'])
        # Diagnosis tags point at lines by position, so add them before any line below.
        needs = dx.apply(nct, reqs, problems)
        if 'age' in used and 'age' not in reg_fix.get(nct, {}).get('skip', []) and age_limit_missing(reqs, s['eligibility']):
            a = registry_age(s['eligibility'])
            child = reg_fix.get(nct, {}).get('child_age') or PARENT.search(' '.join(r['text'] for r in reqs if r['kind'] == 'need'))
            if a and not (child and (years(s['eligibility'].get('maximumAge')) or 99) < 18):
                reqs.insert(0, a)
        used = set()
        for r in reqs:
            facts_in(r['test'], used)
        if used - known:
            problems.append(f'{nct}: unknown facts {sorted(used - known)}')
        seen, sites = set(), []
        for site in s['sites']:
            name = site.get('facility') or site.get('city')
            if name in seen:
                continue
            seen.add(name)
            sites.append(dict(name=name, city=site.get('city'), at=[round(site['at'][0], 3), round(site['at'][1], 3)]))
        trials.append(dict(
            id=nct, title=meta['short'], officialTitle=s['briefTitle'], groups=meta['groups'], summary=meta['summary'],
            kind=meta['kind'], setting=meta.get('setting', 'community'), phase=phase_text(s), comparison=comparison_text(s),
            blinding=MASKING.get(s['masking']) if s['studyType'] == 'INTERVENTIONAL' else None,
            enrollment=s['enrollment'], healthy=bool(s['eligibility'].get('healthyVolunteers')), sites=sites,
            url='https://clinicaltrials.gov/study/' + nct, reqs=reqs, hand=bool(hand), **({'needs': needs} if needs else {})))
    for o in ov_doc['rows']:
        if id(o) not in applied and not partial:
            problems.append(f"override never matched: {o['trial']} {o.get('text') or o.get('match_test_fact')}")
    if problems and not partial:
        raise SystemExit('\n'.join(problems))
    for p in problems:
        print('warning:', p, file=sys.stderr)

    # Conditions: every group that has at least one trial, with words people might type.
    demo_cond = {c['id']: c for c in CONDITIONS}
    count = Counter(g for t in trials for g in t['groups'])
    words = {}
    for t in trials:
        s = studies[t['id']]
        for g in t['groups']:
            words.setdefault(g, Counter()).update(c.lower() for c in s['conditions'] + s['keywords'][:3])
    categories, conditions = [], []
    for cat in groups_doc['categories']:
        ids = []
        for g in cat['groups']:
            if not count[g['id']]:
                continue
            ids.append(g['id'])
            c = dict(id=g['id'], label=g['label'], name=g['name'], category=cat['id'], count=count[g['id']],
                     keywords=[w for w, _ in words[g['id']].most_common(12)])
            implied = dict(demo_cond.get(g['id'], {}).get('facts') or {})
            implied.update(IMPLIED.get(g['id'], {}))
            if implied:
                c['facts'] = implied
            conditions.append(c)
        if ids:
            categories.append(dict(id=cat['id'], label=cat['label'], groups=ids, count=len({t['id'] for t in trials if set(t['groups']) & set(ids)})))

    use = Counter(f for t in trials for r in t['reqs'] for f in facts_in(r['test'], set()))
    priority = list(dict.fromkeys(PRIORITY + CORE_ORDER + [k for k, _ in sorted(use.items(), key=lambda kv: (-kv[1], kv[0]))]))
    priority = [k for k in priority if k in questions]
    used_any = set(use) | {'area', 'travel', 'years_dx', 'age', 'other_dx'} | {f for file in FILES for f in file['facts']}
    questions = {k: v for k, v in questions.items() if k in used_any}
    dx.annotate(questions, problems)
    if problems and not partial:
        raise SystemExit('\n'.join(problems))
    phrases = {k: v for k, v in phrases.items() if k in questions}
    return split(dict(retrieved=snap['retrieved_at'][:10], total=len(trials), categories=categories, conditions=conditions,
                      areas=AREAS, travel=TRAVEL, diagnoses=dx.index(), questions=questions, phrases=phrases, priority=priority, files=FILES),
                 trials, set(QUESTIONS) | set(core)), len(trials), problems


def dumps(x):
    return json.dumps(tuples_to_lists(x), ensure_ascii=False, separators=(',', ':'))


def split(index, trials, shared):
    """The index (data.js) and one file per condition. Shared questions live in the index;
    a condition's file carries only the other questions its trials use."""
    files = {}
    q_all, p_all = index['questions'], index['phrases']
    index['questions'] = {k: v for k, v in q_all.items() if k in shared}
    index['phrases'] = {k: v for k, v in p_all.items() if k in shared}
    for c in index['conditions']:
        group = [t for t in trials if c['id'] in t['groups']]
        used = sorted({f for t in group for r in t['reqs'] for f in facts_in(r['test'], set())} - set(index['questions']))
        body = dumps(dict(id=c['id'], trials=group, questions={k: q_all[k] for k in used if k in q_all},
                          phrases={k: p_all[k] for k in used if k in p_all}))
        name = f"{CHUNKS}/{c['id']}.{hashlib.sha256(body.encode()).hexdigest()[:10]}.json"
        c['file'] = name
        files[name] = body + '\n'
    files['data.js'] = ('// Generated by scripts/build_area.py from data/canada.json and data/area/specs. Do not edit by hand.\n'
                        '// Each condition\'s trials are in its own file (conditions[].file), loaded when someone picks it.\n'
                        f'export const DATA = {dumps(index)};\n')
    return files


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--partial', action='store_true')
    ap.add_argument('--output', default=str(OUTPUT))
    a = ap.parse_args()
    files, n, _ = build(a.partial)
    base = Path(a.output).parent
    old = {f'{CHUNKS}/{p.name}' for p in (base / CHUNKS).glob('*.json')}
    if a.check:
        stale = [k for k, v in files.items() if not (base / k).exists() or (base / k).read_text(encoding='utf-8') != v]
        extra = old - set(files)
        if stale or extra:
            ap.exit(1, f'{base} is out of date ({len(stale)} changed, {len(extra)} left over). Run python3 scripts/build_area.py\n')
        print(f'{base / "data.js"} and {len(files) - 1} condition files are up to date')
        return
    (base / CHUNKS).mkdir(parents=True, exist_ok=True)
    for name in old - set(files):
        (base / name).unlink()
    for name, body in files.items():
        (base / name).write_text(body, encoding='utf-8')
    sizes = sorted(((len(v.encode()), k) for k, v in files.items() if k != 'data.js'), reverse=True)
    print(f"Wrote {base / 'data.js'} ({len(files['data.js'].encode()) // 1024} KB) and {len(sizes)} condition files for {n} trials; "
          f"largest {sizes[0][1]} {sizes[0][0] // 1024} KB, total {sum(x for x, _ in sizes) // 1024} KB")


if __name__ == '__main__':
    main()
