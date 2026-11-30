"""List every question a spec writer can reuse: the shared ones and those other batches wrote.

    python3 scripts/facts_catalog.py              # all of them
    python3 scripts/facts_catalog.py egfr kidney  # only questions whose id or wording mentions a word
    python3 scripts/facts_catalog.py --full b05_lung_gene   # one question in full (options, help, phrases)
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_spec import AREA, library  # noqa: E402


def main(args):
    rows = []
    for name in ('facts_core.json', 'facts_demo.json'):
        for k, q in json.loads((AREA / name).read_text(encoding='utf-8'))['facts'].items():
            rows.append((k, q, name.split('_')[1].split('.')[0]))
    lib, _ = library()
    rows += [(k, q, 'batch') for k, q in sorted(lib.items())]
    if args[:1] == ['--full']:
        for k, q, _ in rows:
            if k in args[1:]:
                print(k, json.dumps(q, indent=1, ensure_ascii=False))
        return
    words = [a.lower() for a in args]
    for k, q, src in rows:
        text = f"{k} {q.get('ask', '')} {q.get('label', '')}".lower()
        if words and not any(w in text for w in words):
            continue
        if q.get('type') == 'choice':
            vals = '/'.join(o['value'] for o in q.get('options', []))
        else:
            vals = 'range: ' + ', '.join(o['label'] for o in q.get('options', []))
        print(f"{k} [{src}] {q.get('ask', '')}  ->  {vals}")


if __name__ == '__main__':
    main(sys.argv[1:])
