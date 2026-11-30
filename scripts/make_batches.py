"""Split the trials that don't have a spec yet into topic batches for spec writers.

    python3 scripts/make_batches.py --snapshot data/canada.json --start 20 --size 40

Each batch groups trials on one topic so a writer can reuse the same questions.
Writes data/area/batches/bNN.json in the same format as the first 19 batches.
"""
import argparse
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AREA = ROOT / 'data' / 'area'

CANCER = re.compile(r'neoplasm|cancer|carcinoma|tumou?r|lymphoma|leuka?emia|myeloma|sarcoma|glioma|glioblastoma|melanoma|malignan|myelodysplastic|myeloproliferative|blastoma|mesothelioma', re.I)
ONC = [
    ('onc_blood', r'leuka?emia|lymphoma|myeloma|myelodysplastic|myeloproliferative|hematologic|haematologic|amyloidosis|waldenstr|macroglobulin|graft.vs.host|stem cell transplant'),
    ('onc_breast_gyn', r'breast|ovar|cervi[cx]|endometri|uter|vulv|fallopian|gyn'),
    ('onc_gu', r'prostat|bladder|urothel|renal cell|kidney|testic|penile|genitourinary'),
    ('onc_lung', r'lung|nsclc|sclc|mesothel|thora|thymic'),
    ('onc_gi', r'colorect|colon|rect|gastric|stomach|pancrea|hepatocell|liver|esophag|oesophag|biliar|cholangio|anal |gastro|bowel|neuroendocrine'),
]
TOPICS = [
    ('heart', r'cardiovascular diseases|heart|cardi|atrial|coronary|hypertension|vascular|aort|arrhythm|thrombo|embolism|valve|stenosis'),
    ('mental', r'mental disorders|behavio|substance|alcohol|opioid|depress|anxiety|schizo|bipolar|autism|adhd|psych|eating disorder|suicid|smoking cessation|tobacco'),
    ('neuro', r'nervous system diseases|stroke|dementia|alzheimer|parkinson|sclerosis|epilep|spinal cord|brain injury|neuropath|migraine|headache|concussion|cerebral palsy|neuromuscular|dystroph'),
    ('metab', r'diabet|obes|nutritional and metabolic|thyroid|metabolic|lipid|cholesterol|endocrine|growth hormone|adrenal'),
    ('gi_kidney', r'digestive system diseases|kidney|renal|urolog|liver|hepat|crohn|colitis|bowel|celiac|gastro|bladder|urinary|prostat'),
    ('lung', r'respiratory tract diseases|asthma|copd|pulmonary|lung|sleep apnea|cystic fibrosis|bronch'),
    ('infect', r'infection|infectious|virus|viral|bacteri|hiv|covid|influenza|vaccin|sepsis|hepatitis|tuberculosis|fung'),
    ('immune_skin', r'skin|connective tissue|immune system|arthritis|lupus|psoria|dermat|eczema|vasculitis|allerg|urticaria|hidradenitis|alopecia'),
    ('musculo', r'musculoskeletal|pain|fracture|orthop|osteo|joint|tendon|back|knee|hip|spine|rehabilit|sarcopenia'),
    ('women_kids', r'pregnan|obstetric|labor|labour|birth|infant|neonat|preterm|newborn|female urogenital|fertility|menopaus|contracep'),
]


def blob(s):
    return ' '.join(s.get('conditions', []) + s.get('mesh', []) + s.get('meshAncestors', []) + s.get('keywords', [])
                    + [s.get('briefTitle') or '']).lower()


def years(v):
    if not v:
        return None
    n, unit = float(v.split()[0]), (v.split()[1].lower() if len(v.split()) > 1 else 'years')
    return n / {'year': 1, 'years': 1, 'month': 12, 'months': 12, 'week': 52, 'weeks': 52, 'day': 365, 'days': 365}.get(unit, 1)


def topic(s):
    b = blob(s)
    if CANCER.search(b) and not re.search(r'cancer screening|survivor', b) or 'neoplasms' in b:
        hi = years(s['eligibility'].get('maximumAge'))
        if hi is not None and hi <= 21:
            return 'onc_peds', ''
        for key, pat in ONC:
            if re.search(pat, b):
                return key, ''
        return 'onc_other', ''
    for key, pat in TOPICS:
        if re.search(pat, b):
            return key, ''
    return 'other', ''


def to_batch_trial(s):
    e = s['eligibility']
    return {
        'nctId': s['nctId'], 'briefTitle': s['briefTitle'], 'officialTitle': s['officialTitle'], 'studyType': s['studyType'],
        'phases': s['phases'], 'allocation': s['allocation'], 'armTypes': s['armTypes'], 'interventions': s['interventions'],
        'conditions': s['conditions'], 'keywords': s['keywords'], 'mesh': s['mesh'], 'briefSummary': s['briefSummary'],
        'registry': {'sex': e.get('sex'), 'minimumAge': e.get('minimumAge'), 'maximumAge': e.get('maximumAge'),
                     'healthyVolunteers': e.get('healthyVolunteers')},
        'nearbySites': sorted({x.get('facility') or x.get('city') for x in s['sites']})[:8],
        'eligibilityCriteria': e.get('eligibilityCriteria') or '',
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--snapshot', default=str(ROOT / 'data' / 'canada.json'))
    ap.add_argument('--start', type=int, required=True)
    ap.add_argument('--size', type=int, default=40)
    a = ap.parse_args()
    done = set()
    for p in (AREA / 'batches').glob('b*.json'):
        done |= {t['nctId'] for t in json.loads(p.read_text(encoding='utf-8'))['trials']}
    sys_path = ROOT / 'scripts'
    import sys
    sys.path.insert(0, str(sys_path))
    from demo_spec import TRIALS
    done |= set(TRIALS)
    studies = [s for s in json.loads(Path(a.snapshot).read_text(encoding='utf-8'))['studies'] if s['nctId'] not in done]
    by = {}
    for s in studies:
        by.setdefault(topic(s)[0], []).append(s)
    n = a.start
    for key in sorted(by):
        items = sorted(by[key], key=lambda s: (sorted(s['mesh'])[:1] or [''], s['conditions'][:1] or [''], s['nctId']))
        chunks = max(1, math.ceil(len(items) / a.size))
        per = math.ceil(len(items) / chunks)
        for i in range(chunks):
            part = items[i * per:(i + 1) * per]
            if not part:
                continue
            bid = f'b{n:02d}'
            doc = {'batch': bid, 'topic': key if chunks == 1 else f'{key}_{i + 1}', 'fact_prefix': f'{bid}_',
                   'trials': [to_batch_trial(s) for s in part]}
            (AREA / 'batches' / f'{bid}.json').write_text(json.dumps(doc, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
            print(bid, doc['topic'], len(part))
            n += 1


if __name__ == '__main__':
    main()
