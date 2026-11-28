#!/usr/bin/env python3
"""Independent check of site/data/dashboard.json against the Excel workbook.

Uses openpyxl (a different library from the browser parser) and reads cells by
their known positions in THIS month's workbook, so it is an independent cross-check.

Usage: python3 tools/verify_data.py <decrypted.xlsx> <dashboard.json>
(decrypt first with: msoffcrypto-tool in.xlsx out.xlsx -p PASSWORD)
"""
import json, sys, datetime as dt, collections
import openpyxl

xlsx, js = sys.argv[1], sys.argv[2]
data = json.load(open(js))
wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)
A = {a['eid']: a for a in data['agents']}
checks = collections.Counter(); bad = []

def close(a, b, tol=1e-4):
    if a is None or b is None: return a is None and b is None
    return abs(float(a) - float(b)) <= tol

def chk(name, ok, detail=''):
    checks[name + (' OK' if ok else ' MISMATCH')] += 1
    if not ok: bad.append(f'{name}: {detail}')

def num(v):
    if isinstance(v, (int, float)): return float(v)
    try: return float(str(v).strip())
    except Exception: return None

def secs(v):
    return round(v.total_seconds()) if isinstance(v, dt.timedelta) else None

# ---- KPI sheet (cached Excel values) ----
ws = wb['KPI']; rows = list(ws.iter_rows(values_only=True))
def col(letter):
    return openpyxl.utils.column_index_from_string(letter) - 1
blocks = {'regular': (8, 25), 'ojt': (38, 47)}
colmap = {'ce': ('I', 'J'), 'empathy': ('L', 'M'), 'fcr': ('O', 'P'), 'escalation': ('R', 'S'), 'sd': ('U', 'V'), 'adherence': ('X', 'Y'),
          'lhc': ('AC', 'AD'), 'aht': ('AF', 'AG'), 'csat': ('AI', 'AJ'), 'break': ('AK', 'AM'), 'dkb': ('AN', 'AO'), 'quiz': ('AP', 'AQ')}
n_agents = 0
for typ, (r0, r1) in blocks.items():
    for r in range(r0, r1 + 1):
        row = rows[r - 1]
        if row[0] is None: continue
        n_agents += 1
        a = A.get(str(int(row[0])))
        chk('agent present', a is not None, row[0])
        if not a: continue
        chk('type', a['type'] == typ, f"{a['name']} {a['type']} vs {typ}")
        chk('name', a['name'] == str(row[1]).strip(), a['name'])
        chk('eligibility', a['eligibility'] == row[3], f"{a['name']}: {a['eligibility']} vs {row[3]}")
        fin = 'AT'; tot = 'AS'; grd = 'AU'
        chk('final score', close(a['final'], num(row[col(fin)])), f"{a['name']}: {a['final']} vs {row[col(fin)]}")
        chk('total score', close(a['total'], num(row[col(tot)])), f"{a['name']}: {a['total']} vs {row[col(tot)]}")
        chk('grade', a['grade'] == row[col(grd)], f"{a['name']}: {a['grade']} vs {row[col(grd)]}")
        for k, (ca, cs) in colmap.items():
            kk = a['kpi'].get(k)
            va, vs = row[col(ca)], row[col(cs)]
            if kk is None: chk('kpi ' + k, va is None and vs is None, a['name']); continue
            if num(va) is not None: chk('kpi actual', close(kk['actual'], num(va)), f"{a['name']} {k}: {kk['actual']} vs {va}")
            else: chk('kpi actual(text)', kk['actual'] is None, f"{a['name']} {k}: {kk['actual']} vs {va}")
            chk('kpi score', close(kk['score'], num(vs)) if num(vs) is not None else kk['score'] is None, f"{a['name']} {k}: {kk['score']} vs {vs}")
chk('agent count', n_agents == len(data['agents']), f"{n_agents} vs {len(data['agents'])}")

# ---- Attendance raw: adherence = sum(LoginLogout Status) / roster days must equal KPI Adherence ----
att = collections.defaultdict(list)
wa = wb['Attendance']
hdr = None
for row in wa.iter_rows(values_only=True):
    if hdr is None: hdr = {h: i for i, h in enumerate(row) if h}; continue
    eid = row[hdr['ID']]
    if eid is None or str(int(eid)) not in A: continue
    att[str(int(eid))].append(row)
for eid, a in A.items():
    rs = att.get(eid, [])
    chk('attendance rows', len(rs) == len(a['att']), f"{a['name']}: {len(rs)} vs {len(a['att'])}")
    roster = [r for r in rs if (num(r[hdr['Roster Count']]) or 0) > 0]
    s = sum((num(r[hdr['LoginLogout Status']]) or 0) for r in roster)
    if roster and a['kpi'].get('adherence') and a['kpi']['adherence']['actual'] is not None:
        chk('adherence = sum(status)/roster (vs KPI sheet)', close(s / len(roster), a['kpi']['adherence']['actual']), f"{a['name']}: {s}/{len(roster)} vs {a['kpi']['adherence']['actual']}")
    # monthly AHT = sum handling / sum calls (vs ORT / KPI AHT)
    calls = sum((num(r[hdr['ACD Calls']]) or 0) for r in rs); handle = sum((num(r[hdr['Handling Time']]) or 0) for r in rs)
    if calls and a['kpi'].get('aht') and a['kpi']['aht']['actual'] is not None:
        chk('AHT = sum handle / sum calls (vs KPI sheet)', close(handle / calls, a['kpi']['aht']['actual'], 1e-3), f"{a['name']}: {handle/calls} vs {a['kpi']['aht']['actual']}")
    # target ready hours (vs KPI Target Hour)
    tr = sum(secs(r[hdr['Target Ready']]) or 0 for r in rs)
    if a['kpi'].get('lhc') and a['kpi']['lhc'].get('targetSec'):
        chk('target hours = sum Target Ready (vs KPI sheet)', abs(tr - a['kpi']['lhc']['targetSec']) <= 2, f"{a['name']}: {tr} vs {a['kpi']['lhc']['targetSec']}")
    pr = sum(secs(r[hdr['Ready Time']]) or 0 for r in rs)
    if a['kpi'].get('lhc') and a['kpi']['lhc'].get('readySec'):
        chk('ready hours = sum Ready Time (vs KPI sheet)', abs(pr - a['kpi']['lhc']['readySec']) <= 2 and a['attSummary']['readySec'] == pr, f"{a['name']}: {pr} vs {a['kpi']['lhc']['readySec']}")

# ---- Day Wise CFS: weekly sums == daily sums, monthly == tracker ----
wc = wb['Day Wise CFS Tracker']; crow = list(wc.iter_rows(values_only=True))
for row in crow[3:]:
    if row[0] is None: continue
    a = A.get(str(int(row[0])))
    if not a or 'cfs' not in a: continue
    chk('cfs monthly csat', a['cfs']['csat'] == row[4], a['name']); chk('cfs monthly dsat', a['cfs']['dsat'] == row[5], a['name'])
    daily_c = sum(x['csat'] for x in a['cfs']['daily']); daily_d = sum(x['dsat'] for x in a['cfs']['daily'])
    chk('cfs daily sum == monthly', daily_c == row[4] and daily_d == row[5], f"{a['name']}: {daily_c}/{daily_d} vs {row[4]}/{row[5]}")
    chk('cfs weekly sum == daily sum', sum(w['csat'] for w in a['weekly']) == daily_c and sum(w['dsat'] for w in a['weekly']) == daily_d, a['name'])
    for i, x in enumerate(a['cfs']['daily']):
        c0 = 7 + i * 3
        chk('cfs day cell', x['csat'] == (row[c0] or 0) and x['dsat'] == (row[c0 + 1] or 0), f"{a['name']} {x['d']}")

# ---- Day Wise AHT: daily AHT == handle/calls from attendance ----
wh = wb['Day Wise AHT Tracker']; hrow = list(wh.iter_rows(values_only=True))
for row in hrow[2:]:
    if row[0] is None: continue
    a = A.get(str(int(row[0])))
    if not a or 'aht' not in a: continue
    for i, x in enumerate(a['aht']['daily']):
        v = row[6 + i * 3 + 2]
        chk('aht day cell', close(x['aht'], num(v), 1e-3) if num(v) is not None else x['aht'] is None, f"{a['name']} {x['d']}: {x['aht']} vs {v}")

# ---- side reports ----
wq = wb['Escalation Accuracy']
for row in list(wq.iter_rows(values_only=True))[2:]:
    if not row[0] or str(row[0]).strip() == 'Grand Total': continue
    a = next((x for x in data['agents'] if x['name'].strip().lower() == str(row[0]).strip().lower()), None)
    chk('escalation agent matched', a is not None, row[0])
    if a: chk('escalation counts', a['escalation']['invalid'] == (row[1] or 0) and a['escalation']['valid'] == (row[2] or 0), a['name'])

print('Checks:')
for k, v in sorted(checks.items()): print(f'  {v:5d}  {k}')
mism = [b for b in bad if not b.startswith('INFO')]
print(f'\nMISMATCHES: {len(mism)}')
for b in bad[:40]: print('  ', b)
sys.exit(1 if mism else 0)
