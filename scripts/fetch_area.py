"""Download every recruiting study with a recruiting site near Vancouver, or anywhere in Canada.

Keeps only what the trial finder needs: identifiers, titles, design, eligibility,
condition tags and the nearby recruiting sites (no contact details).

    python3 scripts/fetch_area.py --output data/metro_vancouver.json
    python3 scripts/fetch_area.py --canada --output data/canada.json
"""
import argparse, json, math, time
from datetime import datetime, timezone
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ENDPOINT = 'https://clinicaltrials.gov/api/v2/studies'
CENTRE = (49.2827, -123.1207)   # downtown Vancouver
RADIUS_KM = 50


def km(a, b):
    r = math.radians
    h = math.sin(r(b[0] - a[0]) / 2) ** 2 + math.cos(r(a[0])) * math.cos(r(b[0])) * math.sin(r(b[1] - a[1]) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def get(params):
    url = ENDPOINT + '?' + urlencode(params)
    req = Request(url, headers={'Accept': 'application/json', 'User-Agent': 'trial-criteria-checker/1.0'})
    for attempt in range(4):
        try:
            with urlopen(req, timeout=60) as r:
                return url, json.loads(r.read())
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))


def slim(study, canada=False):
    p = study['protocolSection']
    ident, status, design = p['identificationModule'], p['statusModule'], p.get('designModule', {})
    elig = p.get('eligibilityModule', {})
    sites = []
    for s in p.get('contactsLocationsModule', {}).get('locations', []) or []:
        g = s.get('geoPoint')
        if s.get('status') != 'RECRUITING' or not g:
            continue
        if s.get('country') != 'Canada' or not canada and km(CENTRE, (g['lat'], g['lon'])) > RADIUS_KM:
            continue
        sites.append({k: s[k] for k in ('facility', 'city', 'state', 'country') if k in s} | {'at': [g['lat'], g['lon']]})
    browse = study.get('derivedSection', {}).get('conditionBrowseModule', {})
    return {
        'nctId': ident['nctId'],
        'briefTitle': ident.get('briefTitle'),
        'officialTitle': ident.get('officialTitle'),
        'overallStatus': status.get('overallStatus'),
        'lastUpdate': status.get('lastUpdatePostDateStruct', {}).get('date'),
        'studyType': design.get('studyType'),
        'phases': design.get('phases', []),
        'allocation': design.get('designInfo', {}).get('allocation'),
        'masking': design.get('designInfo', {}).get('maskingInfo', {}).get('masking'),
        'enrollment': design.get('enrollmentInfo', {}).get('count'),
        'armTypes': sorted({a.get('type') for a in p.get('armsInterventionsModule', {}).get('armGroups', []) if a.get('type')}),
        'interventions': [i.get('name') for i in p.get('armsInterventionsModule', {}).get('interventions', [])],
        'interventionTypes': sorted({i.get('type') for i in p.get('armsInterventionsModule', {}).get('interventions', []) if i.get('type')}),
        'briefSummary': p.get('descriptionModule', {}).get('briefSummary'),
        'conditions': p.get('conditionsModule', {}).get('conditions', []),
        'keywords': p.get('conditionsModule', {}).get('keywords', []),
        'mesh': [m['term'] for m in browse.get('meshes', [])],
        'meshAncestors': [m['term'] for m in browse.get('ancestors', [])],
        'branches': [b['name'] for b in browse.get('browseBranches', [])],
        'eligibility': {k: elig.get(k) for k in ('eligibilityCriteria', 'healthyVolunteers', 'sex', 'minimumAge', 'maximumAge', 'stdAges')},
        'sites': sites,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--output', required=True)
    ap.add_argument('--canada', action='store_true', help='every recruiting Canadian site, not just near Vancouver')
    args = ap.parse_args()
    keep, dropped, requests, token = [], [], [], None
    while True:
        params = {'format': 'json', 'filter.overallStatus': 'RECRUITING', 'pageSize': 100}
        if args.canada:
            params['query.locn'] = 'Canada'
        else:
            params['filter.geo'] = f'distance({CENTRE[0]},{CENTRE[1]},{RADIUS_KM}km)'

        if token:
            params['pageToken'] = token
        url, page = get(params)
        requests.append(url)
        for st in page.get('studies', []):
            s = slim(st, args.canada)
            (keep if s['sites'] else dropped).append(s['nctId'] if not s['sites'] else s)
        token = page.get('nextPageToken')
        if not token:
            break
    out = {'retrieved_at': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'source': ENDPOINT,
           'request': requests[0],
           'note': ('Recruiting studies with at least one recruiting site in Canada.' if args.canada else
                    f'Recruiting studies with a recruiting Canadian site within {RADIUS_KM} km of downtown Vancouver.') + ' Contacts omitted.',
           'dropped_no_recruiting_site_nearby': dropped, 'studies': keep}
    json.dump(out, open(args.output, 'w'), indent=1, ensure_ascii=False)
    print(f'kept {len(keep)}, dropped {len(dropped)}')


if __name__ == '__main__':
    main()
