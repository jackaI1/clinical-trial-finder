"""Merge a fragment {"facts": {...}, "trials": {...}} into data/area/specs/<batch>.json.

    python3 scripts/spec_add.py b07 /path/to/fragment.json
Later entries replace earlier ones with the same key.
"""
import json, sys
from pathlib import Path

batch, frag = sys.argv[1], Path(sys.argv[2])
out = Path(__file__).resolve().parent.parent / 'data' / 'area' / 'specs' / f'{batch}.json'
spec = json.loads(out.read_text(encoding='utf-8')) if out.exists() else {'batch': batch, 'facts': {}, 'trials': {}}
part = json.loads(frag.read_text(encoding='utf-8'))
spec['facts'].update(part.get('facts', {}))
spec['trials'].update(part.get('trials', {}))
out.write_text(json.dumps(spec, indent=1, ensure_ascii=False), encoding='utf-8')
print(f'{out.name}: {len(spec["trials"])} trials, {len(spec["facts"])} facts')
