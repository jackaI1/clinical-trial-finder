"""Check a trial spec file written for the Metro Vancouver trial finder.

    python3 scripts/check_spec.py data/area/specs/b07.json            # one batch
    python3 scripts/check_spec.py data/area/specs/b07.json --partial  # allow unfinished batch

Exits non-zero on errors. Warnings are printed but don't fail.
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AREA = ROOT / 'data' / 'area'
OPS = {'>=', '>', '<=', '<', 'between', 'is', 'map'}
RESERVED = {'age', 'years_dx', 'area'}   # asked by the page itself
KINDS = {'need', 'cant'}
SETTINGS = {'community', 'hospital', 'clinic'}
# The pregnancy question used to be yes/no. Specs written then still say 'yes';
# build_area.py's fix_test turns those rows into the four-answer form.
LEGACY_PREGNANT = {'yes'}


def norm(s):
    s = s.replace('\\', '')
    s = re.sub(r'[‘’]', "'", s)
    s = re.sub(r'[“”]', '"', s)
    return re.sub(r'\s+', ' ', s).strip().casefold()


def library(skip=None):
    """Questions other batches already wrote, minus the ones merged into another (fact_aliases.json)."""
    alias_doc = json.loads((AREA / 'fact_aliases.json').read_text(encoding='utf-8'))
    merged = set(alias_doc.get('aliases', {}))
    facts = dict(alias_doc.get('facts', {}))
    for path in sorted((AREA / 'specs').glob('b*.json')):
        if path.stem == skip:
            continue
        try:
            spec = json.loads(path.read_text(encoding='utf-8'))
        except ValueError:
            continue   # another writer is mid-save
        facts.update({k: v for k, v in (spec.get('facts') or {}).items() if k.startswith(path.stem + '_')})
    return {k: v for k, v in facts.items() if k not in merged}, merged


def load_facts(batch_id):
    facts = {}
    for name in ('facts_core.json', 'facts_demo.json'):
        facts.update(json.loads((AREA / name).read_text(encoding='utf-8'))['facts'])
    lib, merged = library(batch_id)
    facts.update(lib)
    return facts, set(facts), merged


def criteria_lines(text):
    lines = []
    for raw in text.splitlines():
        t = raw.strip()
        if not t:
            continue
        if re.match(r'^(inclusion|exclusion)\s+criteria', t, re.I) or t.endswith(':') and len(t) < 60:
            continue
        lines.append(t)
    return lines


def check_test(test, facts, where, errors, used, merged=frozenset()):
    if not isinstance(test, list) or not test:
        errors.append(f'{where}: test must be a non-empty list, got {test!r}')
        return
    head = test[0]
    if head == 'team':
        if len(test) != 1:
            errors.append(f'{where}: ["team"] takes no arguments')
        return
    if head in ('all', 'any'):
        if len(test) != 2 or not isinstance(test[1], list) or len(test[1]) < 2:
            errors.append(f'{where}: ["{head}", [test, test, ...]] needs at least two parts')
            return
        for part in test[1]:
            check_test(part, facts, where, errors, used, merged)
        return
    if len(test) != 3:
        errors.append(f'{where}: a fact test is [fact, op, value], got {test!r}')
        return
    fact, op, value = test
    if fact in merged and fact not in facts:
        used.add(fact)
        return   # an older batch's question that the build maps onto a shared one
    if fact in ('age', 'years_dx'):
        pass
    elif fact not in facts:
        errors.append(f'{where}: unknown fact {fact!r} (define it in "facts" with your batch prefix, or use a shared one; '
                      'python3 scripts/facts_catalog.py lists them)')
        return
    used.add(fact)
    if op not in OPS:
        errors.append(f'{where}: unknown op {op!r}')
        return
    q = facts.get(fact, {'type': 'range'})
    if op in ('is', 'map'):
        if q['type'] != 'choice':
            errors.append(f'{where}: {fact} is a range fact; use >=, >, <=, < or between')
            return
        values = {o['value'] for o in q['options']}
        if fact == 'pregnant':
            values |= LEGACY_PREGNANT
        if op == 'is' and value not in values:
            errors.append(f'{where}: {fact} has no value {value!r} (values: {sorted(values)})')
        if op == 'map':
            if not isinstance(value, dict) or not value:
                errors.append(f'{where}: map needs an object like {{"no": true}}')
            else:
                bad = set(value) - values
                if bad:
                    errors.append(f'{where}: {fact} has no values {sorted(bad)} (values: {sorted(values)})')
                if any(v not in (True, False, None) for v in value.values()):
                    errors.append(f'{where}: map results must be true, false or null')
    else:
        if q['type'] != 'range':
            errors.append(f'{where}: {fact} is a choice fact; use "is" or "map"')
            return
        if op == 'between':
            if not (isinstance(value, list) and len(value) == 2 and all(isinstance(v, (int, float)) for v in value) and value[0] <= value[1]):
                errors.append(f'{where}: between needs [low, high]')
        elif not isinstance(value, (int, float)):
            errors.append(f'{where}: {op} needs a number')


def check(path, partial=False):
    spec = json.loads(Path(path).read_text(encoding='utf-8'))
    batch_id = spec.get('batch') or Path(path).stem
    source = json.loads((AREA / 'batches' / f'{batch_id}.json').read_text(encoding='utf-8'))
    prefix = source['fact_prefix']
    studies = {t['nctId']: t for t in source['trials']}
    groups = {g['id'] for c in json.loads((AREA / 'groups.json').read_text(encoding='utf-8'))['categories'] for g in c['groups']}
    errors, warnings = [], []
    facts, shared, merged = load_facts(batch_id)
    for key, q in (spec.get('facts') or {}).items():
        w = f'fact {key}'
        if key in shared or key in RESERVED:
            errors.append(f'{w}: already a shared fact; use it instead of redefining')
            continue
        if not key.startswith(prefix):
            errors.append(f'{w}: new facts must start with {prefix!r}')
        for field in ('ask', 'type', 'options', 'label', 'phrases'):
            if field not in q:
                errors.append(f'{w}: missing {field}')
        if q.get('type') not in ('choice', 'range'):
            errors.append(f'{w}: type must be choice or range')
            continue
        opts = q.get('options') or []
        if len(opts) < 2:
            errors.append(f'{w}: needs at least 2 options')
        ph = q.get('phrases') or {}
        if 'topic' not in ph:
            errors.append(f'{w}: phrases needs a "topic"')
        if q['type'] == 'choice':
            for o in opts:
                if not {'label', 'value'} <= set(o):
                    errors.append(f'{w}: choice options need label and value')
                elif o['value'] not in ph:
                    errors.append(f'{w}: phrases has no sentence for value {o["value"]!r}')
            if any(o.get('value') in ('unsure', 'private') for o in opts):
                errors.append(f'{w}: don\'t add "I don\'t know"/"rather not say" options; the page adds them')
        else:
            for o in opts:
                if not ({'label', 'lo', 'hi'} <= set(o)) or o['lo'] > o['hi']:
                    errors.append(f'{w}: range options need label, lo <= hi')
            if 'v' not in ph:
                errors.append(f'{w}: range facts need phrases.v ("... {{v}}" or an object keyed by each option\'s lo)')
        facts[key] = q
    trials = spec.get('trials') or {}
    missing = set(studies) - set(trials)
    extra = set(trials) - set(studies)
    if extra:
        errors.append(f'trials not in this batch: {sorted(extra)}')
    if missing and not partial:
        errors.append(f'{len(missing)} trials still missing: {sorted(missing)}')
    used_facts = set()
    for nct, t in trials.items():
        if nct not in studies:
            continue
        w0 = nct
        text = studies[nct]['eligibilityCriteria']
        ntext = norm(text)
        for field in ('groups', 'short', 'summary', 'kind', 'setting', 'reqs'):
            if field not in t:
                errors.append(f'{w0}: missing {field}')
        g = t.get('groups') or []
        if not 1 <= len(g) <= 3 or set(g) - groups:
            errors.append(f'{w0}: groups must be 1 to 3 ids from groups.json, got {g}')
        if t.get('setting') not in SETTINGS:
            errors.append(f'{w0}: setting must be one of {sorted(SETTINGS)}')
        if len(t.get('short', '')) > 80:
            warnings.append(f'{w0}: short title over 80 characters')
        if len(t.get('summary', '')) > 360:
            warnings.append(f'{w0}: summary over 360 characters')
        reqs = t.get('reqs') or []
        if not reqs:
            errors.append(f'{w0}: no reqs')
        srcs = []
        for i, r in enumerate(reqs):
            w = f'{w0} req {i + 1} ({r.get("text", "")[:40]!r})'
            if r.get('kind') not in KINDS:
                errors.append(f'{w}: kind must be need or cant')
            if not r.get('text'):
                errors.append(f'{w}: missing text')
            elif len(r['text']) > 150:
                warnings.append(f'{w}: text over 150 characters')
            src = r.get('src')
            if not src:
                errors.append(f'{w}: missing src')
            else:
                ns = norm(src)
                if len(ns) < 12 and ns != ntext:
                    whole = any(norm(l).lstrip('*-0123456789. ') == ns for l in text.splitlines())
                    if not whole:
                        warnings.append(f'{w}: src is very short; quote at least 12 characters so it points at one line')
                if ns not in ntext:
                    errors.append(f'{w}: src not found in the criteria text: {src[:80]!r}')
                srcs.append(ns)
            test = r.get('test')
            if test is not None:
                check_test(test, facts, w, errors, used_facts, merged if int(batch_id[1:]) < 20 else frozenset())
                if test != ['team'] and not r.get('say'):
                    errors.append(f'{w}: a checkable req needs a "say" sentence')
        dupes = {s for s in srcs if srcs.count(s) > 1}
        if dupes:
            warnings.append(f'{w0}: the same src is used twice: {[d[:50] for d in dupes]}')
        lines = criteria_lines(text)
        covered = sum(1 for l in lines if any(s in norm(l) or norm(l) in s for s in srcs))
        if lines and covered / len(lines) < 0.6:
            warnings.append(f'{w0}: only {covered} of {len(lines)} criteria lines are quoted by a req; every line should be covered (merging related lines is fine)')
    unused = set(spec.get('facts') or {}) - used_facts
    if unused:
        warnings.append(f'facts defined but never used: {sorted(unused)}')
    done = len(set(trials) & set(studies))
    for w in warnings:
        print('warning:', w)
    for e in errors:
        print('ERROR:', e)
    print(f'{batch_id}: {done}/{len(studies)} trials, {sum(len(t.get("reqs", [])) for t in trials.values())} reqs, '
          f'{len(spec.get("facts") or {})} new facts, {len(errors)} errors, {len(warnings)} warnings')
    return not errors


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('path')
    ap.add_argument('--partial', action='store_true')
    a = ap.parse_args()
    sys.exit(0 if check(a.path, a.partial) else 1)
