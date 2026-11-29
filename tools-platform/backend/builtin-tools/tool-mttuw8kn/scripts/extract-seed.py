#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Extract Admin Battle Map seed from Excel into assets/seed-data.js"""
import json, re, sys
from datetime import date
from pathlib import Path

import openpyxl

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else
           '/home/ubuntu/.cursor/projects/workspace/uploads/__________2026___2027___dca4.xlsx')
OUT = Path(__file__).resolve().parents[1] / 'assets' / 'seed-data.js'

MONTHS = list(range(1, 13))
SECTION_CHARS = set('〇●■▪') | {chr(c) for c in range(0x2580, 0x2590)}
CN_MONTH = re.compile(r'^(\d{1,2})\s*月')
EN_MONTHS = 'January February March April May June July August September October November December'.split()

CATERING_CATEGORIES = [
    {'key': 'grand', 'label': '隆重节日', 'color': '#FCE4E4'},
    {'key': 'secondary', 'label': '次隆重节日', 'color': '#FFE9D2'},
    {'key': 'monthly', 'label': '月度美食节', 'color': '#DCE8FA'},
    {'key': 'hometown', 'label': '家乡美食节', 'color': '#D5F0EB'},
    {'key': 'care', 'label': '关怀节日', 'color': '#FCE4EF'},
    {'key': 'egypt', 'label': '埃及本地节日', 'color': '#F6E3D5'},
    {'key': 'solar', 'label': '节气供餐', 'color': '#EAF2DA'},
    {'key': 'support', 'label': '保障/联动', 'color': '#E4EAEE'},
    {'key': 'ops', 'label': '运营/专项节点', 'color': '#EEF1F6'},
    {'key': 'friday', 'label': '周五特色', 'color': '#FFF3DC'},
]

PROGRESS_COLS = [
    ('grand', 4, 5),       # D/E
    ('secondary', 6, 7),   # F/G
    ('solar', 8, 9),       # H/I
    ('monthly', 10, 11),   # J/K
    ('hometown', 12, 13),  # L/M
    ('care', 14, 15),      # N/O
    ('egypt_support', 16, 17),  # P/Q
    ('ops', 18, 19),       # R/S
]


def cell(ws, r, c):
    v = ws.cell(r, c).value
    return '' if v is None else v


def s(v):
    if v is None:
        return ''
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        if float(v).is_integer():
            return str(int(v))
        return str(v)
    return str(v).strip()


def is_section(t):
    return bool(t) and t[0] in SECTION_CHARS


def classify_catering_title(title):
    t = title or ''
    if '家乡' in t:
        return 'hometown'
    if '周五特色' in t or t.startswith('周五:') or '周五:' in t or '周五·' in t:
        return 'friday'
    if any(x in t for x in ('除夕', '元宵', '端午', '中秋')) and '美食节' not in t:
        return 'grand'
    if any(x in t for x in ('元旦', '春节', '开斋', '古尔邦', '宰牲', '圣诞')) and '美食节' not in t and '方案' not in t:
        return 'secondary'
    if '美食节' in t:
        return 'monthly'
    if any(x in t for x in (
        '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
        '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
        '小寒', '大寒', '节气'
    )):
        return 'solar'
    if any(x in t for x in ('妇女节', '劳动节', '母亲节', '儿童节', '国庆节', '女神')):
        return 'care'
    if any(x in t for x in ('科普特', '闻风', '伊斯兰新年', '先知诞辰', '埃及国庆', '7·23')):
        return 'egypt'
    if any(x in t for x in ('斋月', '送餐', '冲刺', '宵夜', '地球日', '环境日', '粮食日', '站点关怀', '节能', '光盘')):
        return 'support'
    if any(x in t for x in (
        '内控', '微信通稿', '方案确认', '菜单焕新', '满意度', '食安', '健康证', '十佳',
        '夜宵能量包', '第三方'
    )):
        return 'ops'
    return 'ops'


def parse_task_module(wb, sheet_name, key, name):
    ws = wb[sheet_name]
    metrics = [{'value': s(cell(ws, 5, col)), 'label': s(cell(ws, 6, col))}
               for col in (2, 6, 10, 14, 18)
               if s(cell(ws, 5, col)) or s(cell(ws, 6, col))]
    header_row = next((r for r in range(1, 20) if s(cell(ws, r, 2)) == '序号'), None)
    tasks, last_cat = [], ''
    if header_row:
        for r in range(header_row + 1, ws.max_row + 1):
            no = s(cell(ws, r, 2))
            if no in ('●', '✓') or no.startswith('注'):
                break
            if not re.match(r'^\d+$', no or ''):
                if '●' in no or '计划' in s(cell(ws, r, 3)):
                    break
                continue
            cat = s(cell(ws, r, 3)) or last_cat
            if s(cell(ws, r, 3)):
                last_cat = s(cell(ws, r, 3))
            tasks.append({
                'id': f'{key}-t{no}', 'no': no, 'category': cat, 'item': s(cell(ws, r, 4)),
                'content': s(cell(ws, r, 5)), 'freq': s(cell(ws, r, 6)),
                'audience': s(cell(ws, r, 7)), 'owner': s(cell(ws, r, 8)),
                'months': {str(m): s(cell(ws, r, 8 + m)) for m in MONTHS}
            })
    sub = s(cell(ws, 2, 2))
    m = re.search(r'责任人[：:]([^｜|]+)', sub)
    return {
        'id': key, 'sheet': sheet_name, 'name': name, 'type': 'tasks',
        'title': s(cell(ws, 1, 2)), 'subtitle': sub, 'strategy': s(cell(ws, 3, 4)),
        'owner': m.group(1).strip() if m else '', 'metrics': metrics,
        'tasks': tasks, 'events': [], 'themes': [], 'extras': [],
        'progress': None, 'system': [], 'initiatives': []
    }


def parse_theme_module(wb, sheet_name, key, name):
    ws = wb[sheet_name]
    metrics = [{'value': s(cell(ws, 5, col)), 'label': s(cell(ws, 6, col))}
               for col in (2, 6, 10, 14) if s(cell(ws, 5, col)) or s(cell(ws, 6, col))]
    themes = []
    for r in range(10, 22):
        mon = s(cell(ws, r, 2))
        if not mon:
            continue
        mm = re.match(r'(\d+)', mon)
        themes.append({
            'id': f'{key}-m{r}', 'month': mon,
            'monthNum': int(mm.group(1)) if mm else r - 9,
            'sv': s(cell(ws, r, 4)), 'cfc': s(cell(ws, r, 8)),
            'odin': s(cell(ws, r, 12)), 'anpu': s(cell(ws, r, 16)), 'status': ''
        })
    norms = [[s(cell(ws, r, 2)), s(cell(ws, r, 5)), s(cell(ws, r, 14))]
             for r in range(25, 30) if s(cell(ws, r, 2))]
    sub = s(cell(ws, 2, 2))
    m = re.search(r'责任人[：:]([^｜|]+)', sub)
    return {
        'id': key, 'sheet': sheet_name, 'name': name, 'type': 'themes',
        'title': s(cell(ws, 1, 2)), 'subtitle': sub, 'strategy': s(cell(ws, 3, 4)),
        'owner': m.group(1).strip() if m else '', 'metrics': metrics,
        'tasks': [], 'events': [], 'themes': themes,
        'extras': [{'title': '环境点亮执行规范', 'columns': ['环节', '标准', '时间'], 'rows': norms}],
        'progress': None, 'system': [], 'initiatives': []
    }


def parse_calendar_generic(wb, sheet_name, key, name):
    ws = wb[sheet_name]
    metrics = [{'value': s(cell(ws, 5, col)), 'label': s(cell(ws, 6, col))}
               for col in (2, 6, 10, 14) if s(cell(ws, 5, col)) or s(cell(ws, 6, col))]
    sub = s(cell(ws, 2, 2))
    m = re.search(r'责任人[：:]([^｜|]+)', sub)
    owner = m.group(1).strip() if m else ''

    month_blocks = []
    for r in range(1, ws.max_row + 1):
        left, right = s(cell(ws, r, 2)), s(cell(ws, r, 10))
        lm = CN_MONTH.match(left)
        rm = CN_MONTH.match(right) if right else None
        if lm and any(en in left for en in EN_MONTHS):
            month_blocks.append({
                'row': r, 'left': int(lm.group(1)),
                'right': int(rm.group(1)) if rm else None
            })

    events, eid = [], 1
    for bi, block in enumerate(month_blocks):
        start = block['row']
        end = month_blocks[bi + 1]['row'] if bi + 1 < len(month_blocks) else min(start + 22, ws.max_row + 1)
        for rr in range(start + 2, end):
            tt = s(cell(ws, rr, 2))
            if is_section(tt) and '日历' not in tt:
                end = rr
                break
        r = start + 2
        while r < end:
            day_vals_left = [(c, cell(ws, r, c)) for c in range(2, 9)]
            day_vals_right = [(c, cell(ws, r, c)) for c in range(10, 17)]
            has_day = any(
                isinstance(v, (int, float)) or (isinstance(v, str) and v.strip().isdigit())
                for _, v in day_vals_left + day_vals_right
            )
            if not has_day:
                r += 1
                continue
            note_row = r + 1
            for month, cols in ((block['left'], day_vals_left), (block['right'], day_vals_right)):
                if not month:
                    continue
                for c, dv in cols:
                    day = None
                    if isinstance(dv, (int, float)):
                        day = int(dv)
                    elif isinstance(dv, str) and dv.strip().isdigit():
                        day = int(dv.strip())
                    if not day or day < 1 or day > 31:
                        continue
                    note = s(cell(ws, note_row, c)) if note_row <= ws.max_row else ''
                    if not note:
                        continue
                    for part in [p.strip() for p in note.replace('\\n', '\n').split('\n') if p.strip()]:
                        is_star = '★' in part
                        tags = [t for t, f in [
                            ('star', is_star), ('holiday', '◆' in part),
                            ('solar', '☘' in part),
                            ('ramadan', '🌙' in part or '斋月' in part)
                        ] if f]
                        try:
                            d = date(2027, month, day).isoformat()
                        except ValueError:
                            continue
                        events.append({
                            'id': f'{key}-e{eid}', 'date': d, 'month': month, 'day': day,
                            'title': part, 'status': '●' if is_star else '',
                            'tags': tags, 'owner': owner, 'category': ''
                        })
                        eid += 1
            r += 2

    extras = []
    for r in range(1, ws.max_row + 1):
        t = s(cell(ws, r, 2))
        if not is_section(t) or '日历' in t:
            continue
        title = re.sub(r'^[^\w\u4e00-\u9fff]+', '', t).strip()
        hr = r + 1
        header_cells = [(c, s(cell(ws, hr, c))) for c in range(2, 16) if s(cell(ws, hr, c))]
        if not header_cells:
            continue
        headers = [h for _, h in header_cells]
        rows = []
        for rr in range(hr + 1, ws.max_row + 1):
            vv = s(cell(ws, rr, 2))
            if is_section(vv) or vv.startswith('注') or vv.startswith('🟡') or vv.startswith('🔴') or vv.startswith('●'):
                break
            row = [s(cell(ws, rr, c)) for c, _ in header_cells]
            if any(row):
                rows.append(row)
        if rows:
            extras.append({'title': title, 'columns': headers, 'rows': rows})

    return {
        'id': key, 'sheet': sheet_name, 'name': name, 'type': 'calendar',
        'title': s(cell(ws, 1, 2)), 'subtitle': sub, 'strategy': s(cell(ws, 3, 4)),
        'owner': owner, 'metrics': metrics, 'tasks': [], 'events': events,
        'themes': [], 'extras': extras, 'progress': None, 'system': [], 'initiatives': []
    }


def _parse_day_token(token):
    """Parse '1  周五特色' or '1' from calendar day cell."""
    tok = s(token)
    if isinstance(token, (int, float)):
        return int(token), ''
    m = re.match(r'^(\d{1,2})\b(.*)$', tok)
    if not m:
        return None, ''
    return int(m.group(1)), m.group(2).strip()


def parse_catering(wb):
    sheet_name = '② 餐饮地图'
    ws = wb[sheet_name]
    key, name = 'catering', '餐饮地图'
    metrics = [{'value': s(cell(ws, 5, col)), 'label': s(cell(ws, 6, col))}
               for col in (2, 6, 10, 14, 18)
               if s(cell(ws, 5, col)) or s(cell(ws, 6, col))]
    sub = s(cell(ws, 2, 2))
    m = re.search(r'责任人[：:]([^｜|]+)', sub)
    owner = m.group(1).strip() if m else '兰小梅'

    # New layout: left month B-H, right month L-R; day header + note rows
    # Month headers at rows like 14, 29, 44...
    month_blocks = []
    for r in range(1, 110):
        left = s(cell(ws, r, 2))
        right = s(cell(ws, r, 12))
        lm = CN_MONTH.match(left)
        rm = CN_MONTH.match(right) if right else None
        if lm and any(en in left for en in EN_MONTHS):
            month_blocks.append({
                'row': r,
                'left': int(lm.group(1)),
                'right': int(rm.group(1)) if rm else None,
                'leftNotes': s(cell(ws, r + 1, 9)),  # I column 本月节点 sometimes on header+1
            })

    events, eid = [], 1
    for bi, block in enumerate(month_blocks):
        start = block['row']
        end = month_blocks[bi + 1]['row'] if bi + 1 < len(month_blocks) else min(start + 16, 104)
        # day header is start+1
        r = start + 2
        while r < end:
            # left days B-H (2-8), right L-R (12-18)
            left_days = [(c, cell(ws, r, c)) for c in range(2, 9)]
            right_days = [(c, cell(ws, r, c)) for c in range(12, 19)]
            has_day = False
            parsed_left, parsed_right = [], []
            for c, dv in left_days:
                day, extra = _parse_day_token(dv)
                if day:
                    has_day = True
                parsed_left.append((c, day, extra))
            for c, dv in right_days:
                day, extra = _parse_day_token(dv)
                if day:
                    has_day = True
                parsed_right.append((c, day, extra))
            if not has_day:
                r += 1
                continue
            note_row = r + 1
            for month, parsed in ((block['left'], parsed_left), (block['right'], parsed_right)):
                if not month:
                    continue
                for c, day, day_extra in parsed:
                    if not day:
                        continue
                    note = s(cell(ws, note_row, c)) if note_row < end else ''
                    parts = []
                    if day_extra:
                        # e.g. "周五特色" on day cell
                        parts.append(day_extra if '周五' in day_extra else day_extra)
                    if note:
                        parts.extend(p.strip() for p in note.replace('\\n', '\n').split('\n') if p.strip())
                    if not parts:
                        continue
                    for part in parts:
                        # skip pure "周五特色" marker if also have friday content? keep as friday tag
                        cat = classify_catering_title(part)
                        if part in ('周五特色',) or part.startswith('周五特色'):
                            cat = 'friday'
                            if part == '周五特色':
                                part = '周五特色'
                        is_star = cat in ('grand', 'secondary', 'monthly', 'hometown', 'care', 'egypt') or '★' in part
                        try:
                            d = date(2027, month, day).isoformat()
                        except ValueError:
                            continue
                        weekday = date(2027, month, day).weekday()  # Mon=0 ... Sun=6
                        # Egypt: Fri=4
                        is_friday = weekday == 4
                        tags = []
                        if is_star:
                            tags.append('star')
                        if is_friday or cat == 'friday':
                            tags.append('friday')
                        if cat == 'solar':
                            tags.append('solar')
                        events.append({
                            'id': f'{key}-e{eid}',
                            'date': d, 'month': month, 'day': day,
                            'title': part,
                            'status': '●' if (is_star or cat in ('ops', 'support', 'friday', 'solar', 'hometown', 'monthly')) else '',
                            'tags': tags,
                            'owner': owner,
                            'category': cat
                        })
                        eid += 1
            r += 2

    # Also parse 本月节点 from column I under each left month (I15, I30, ...)
    for bi, block in enumerate(month_blocks):
        # notes often at start+1 col I (9) for left, and maybe not for right
        note_cell = s(cell(ws, block['row'] + 1, 9))
        if not note_cell:
            continue
        month = block['left']
        for line in note_cell.replace('\\n', '\n').split('\n'):
            line = line.strip()
            if not line:
                continue
            mm = re.match(r'^(\d{1,2})日\s*(.+)$', line)
            if not mm:
                continue
            day = int(mm.group(1))
            title = mm.group(2).strip()
            # avoid duplicating if already have same date+similar title
            try:
                d = date(2027, month, day).isoformat()
            except ValueError:
                continue
            exists = any(e['date'] == d and (title in e['title'] or e['title'] in title) for e in events)
            if exists:
                continue
            cat = classify_catering_title(title)
            events.append({
                'id': f'{key}-e{eid}', 'date': d, 'month': month, 'day': day,
                'title': title, 'status': '●', 'tags': ['star'] if cat != 'ops' else ['ops'],
                'owner': owner, 'category': cat
            })
            eid += 1

    # Progress tracker
    progress_months = []
    current = None
    current_quarter = ''
    for r in range(120, 168):
        q = s(cell(ws, r, 2))
        mon = s(cell(ws, r, 3))
        if q:
            current_quarter = q
        if mon and re.match(r'^\d{1,2}月$', mon):
            if current:
                progress_months.append(current)
            month_num = int(re.match(r'^(\d+)', mon).group(1))
            current = {
                'quarter': current_quarter,
                'month': month_num,
                'fridaySummary': s(cell(ws, r, 20)),  # T
                'fridayDone': s(cell(ws, r, 21)) or '0',  # U
                'items': []
            }
        if not current:
            continue
        for cat_key, node_c, prog_c in PROGRESS_COLS:
            node = s(cell(ws, r, node_c))
            prog = s(cell(ws, r, prog_c)) or '☐'
            if not node:
                continue
            # skip header-like
            if node == '节点':
                continue
            current['items'].append({
                'id': f'prog-{current["month"]}-{cat_key}-{len(current["items"])+1}',
                'category': cat_key,
                'node': node,
                'status': prog if prog in ('☐', '☑', '☒') else '☐'
            })
    if current:
        progress_months.append(current)

    # Activity system
    system = []
    for r in range(106, 116):
        cat = s(cell(ws, r, 2))
        if not cat:
            continue
        system.append({
            'category': cat,
            'desc': s(cell(ws, r, 5)),
            'count': s(cell(ws, r, 18))
        })

    # Initiatives
    initiatives = []
    for r in range(179, 189):
        if not s(cell(ws, r, 2)) and not s(cell(ws, r, 5)):
            continue
        initiatives.append({
            'dimension': s(cell(ws, r, 2)),
            'action': s(cell(ws, r, 5)),
            'content': s(cell(ws, r, 9)),
            'timing': s(cell(ws, r, 17))
        })

    legend = s(cell(ws, 117, 2))
    rules = [
        {'symbol': '🟡', 'desc': s(cell(ws, 174, 3)) or '未完成 1 次（标黄）'},
        {'symbol': '🔴', 'desc': s(cell(ws, 175, 3)) or '未完成 2 次及以上（标红）'},
    ]

    return {
        'id': key, 'sheet': sheet_name, 'name': name, 'type': 'catering',
        'title': s(cell(ws, 1, 2)), 'subtitle': sub, 'strategy': s(cell(ws, 3, 4)),
        'owner': owner, 'metrics': metrics, 'tasks': [], 'events': events,
        'themes': [], 'extras': [],
        'categories': CATERING_CATEGORIES,
        'progress': {
            'title': legend,
            'rules': rules,
            'months': progress_months
        },
        'system': system,
        'initiatives': initiatives
    }


def main():
    wb = openpyxl.load_workbook(SRC, data_only=True)

    ws = wb['封面']
    cover = {
        'orgEn': s(cell(ws, 5, 2)), 'orgCn': s(cell(ws, 6, 2)),
        'title': s(cell(ws, 7, 2)), 'subtitle': s(cell(ws, 8, 2)),
        'slogan': s(cell(ws, 10, 2)),
        'dept': s(cell(ws, 13, 2)),
        'owner': '兰小梅',  # forced per user
        'sites': s(cell(ws, 13, 6)), 'version': s(cell(ws, 13, 9)),
        'usage': [{'label': s(cell(ws, r, 2)), 'text': s(cell(ws, r, 3))} for r in range(18, 23)],
        'maturity': [{
            'experience': s(cell(ws, 26, 2)), 'responsibility': s(cell(ws, 26, 4)),
            'complexity': s(cell(ws, 26, 6)), 'importance': s(cell(ws, 26, 8)),
            'note': s(cell(ws, 26, 10))
        }]
    }

    ws = wb['A1 2026年度总结']
    a1_sub = s(cell(ws, 2, 2)).replace('统筹：范晓龙', '统筹：兰小梅')
    a1 = {
        'title': s(cell(ws, 1, 2)), 'subtitle': a1_sub, 'strategy': s(cell(ws, 3, 4)),
        'metrics': [
            {'value': s(cell(ws, 5, 2)), 'label': s(cell(ws, 6, 2))},
            {'value': s(cell(ws, 5, 6)), 'label': s(cell(ws, 6, 6))},
            {'value': s(cell(ws, 5, 10)), 'label': s(cell(ws, 6, 10))},
        ],
        'modules': [{'name': s(cell(ws, r, 2)), 'achievements': s(cell(ws, r, 4)),
                     'highlight': s(cell(ws, r, 12))}
                    for r in range(10, 25) if s(cell(ws, r, 2))],
        'note': s(cell(ws, 26, 2))
    }

    ws = wb['A2 2026实绩看板']
    a2 = {
        'title': s(cell(ws, 1, 2)), 'subtitle': s(cell(ws, 2, 2)), 'rows': [],
        'legend': [
            {'symbol': '✓', 'desc': s(cell(ws, 24, 3))},
            {'symbol': '!', 'desc': s(cell(ws, 25, 3))},
            {'symbol': '✗', 'desc': s(cell(ws, 26, 3))},
            {'symbol': '', 'desc': s(cell(ws, 27, 3)) or '空白：待更新'},
        ],
        'rule': s(cell(ws, 28, 2))
    }
    for r in range(8, 23):
        a2['rows'].append({
            'no': s(cell(ws, r, 2)), 'module': s(cell(ws, r, 3)), 'owner': s(cell(ws, r, 4)),
            'planned': s(cell(ws, r, 5)),
            'months': {str(m): s(cell(ws, r, 5 + m)) for m in MONTHS}, 'note': ''
        })

    ws = wb['A3 2026专项成果']
    a3 = {
        'title': s(cell(ws, 1, 2)), 'subtitle': s(cell(ws, 2, 2)), 'strategy': s(cell(ws, 3, 4)),
        'metrics': [
            {'value': s(cell(ws, 5, 2)), 'label': s(cell(ws, 6, 2))},
            {'value': s(cell(ws, 5, 6)), 'label': s(cell(ws, 6, 6))},
            {'value': s(cell(ws, 5, 10)), 'label': s(cell(ws, 6, 10))},
        ],
        'specials': [{'name': s(cell(ws, r, 2)), 'mode': s(cell(ws, r, 7))} for r in range(10, 16)],
        'vip': [{'category': s(cell(ws, r, 2)), 'result': s(cell(ws, r, 6)), 'content': s(cell(ws, r, 9))}
                for r in range(19, 23)],
        'catering': [{'dimension': s(cell(ws, r, 2)), 'action': s(cell(ws, r, 5)), 'content': s(cell(ws, r, 9))}
                     for r in range(26, 36) if s(cell(ws, r, 2)) or s(cell(ws, r, 5))],
        'health': [{'item': s(cell(ws, r, 2)), 'content': s(cell(ws, r, 5))}
                   for r in range(39, 46) if s(cell(ws, r, 2))],
        'cases': [{'time': s(cell(ws, r, 2)), 'target': s(cell(ws, r, 4)), 'event': s(cell(ws, r, 7))}
                  for r in range(50, 53)],
        'anpu': [{'time': s(cell(ws, r, 2)), 'type': s(cell(ws, r, 4)), 'item': s(cell(ws, r, 7))}
                 for r in range(57, 66)],
        'honors': [{'name': s(cell(ws, r, 2)), 'content': s(cell(ws, r, 6))}
                   for r in range(69, 75) if s(cell(ws, r, 2))],
    }

    ws = wb['B0 2027待办看板']
    b0 = {
        'title': s(cell(ws, 1, 2)), 'subtitle': s(cell(ws, 2, 2)), 'rows': [],
        'rule': s(cell(ws, 28, 2)), 'note': s(cell(ws, 30, 2))
    }
    for r in range(8, 23):
        note = s(cell(ws, r, 19))  # S
        b0['rows'].append({
            'no': s(cell(ws, r, 2)), 'module': s(cell(ws, r, 3)), 'owner': s(cell(ws, r, 4)),
            'planned': s(cell(ws, r, 5)),
            'months': {str(m): s(cell(ws, r, 5 + m)) for m in MONTHS},
            'note': note, 'auto': True
        })

    ws = wb['附 埃及节假日2027']
    holidays = {
        'title': s(cell(ws, 1, 2)), 'subtitle': s(cell(ws, 2, 2)), 'note': s(cell(ws, 32, 2)),
        'items': []
    }
    for r in range(5, 31):
        d = s(cell(ws, r, 2))
        if not d:
            continue
        holidays['items'].append({
            'date': d, 'weekday': s(cell(ws, r, 3)), 'name': s(cell(ws, r, 4)),
            'category': s(cell(ws, r, 5)), 'off': s(cell(ws, r, 6)), 'impact': s(cell(ws, r, 7))
        })

    meta_list = [
        ('① 品宣日历', 'brand', 'calendar', '品宣日历'),
        ('② 餐饮地图', 'catering', 'catering', '餐饮地图'),
        ('③ 健康地图', 'health', 'tasks', '健康地图'),
        ('④ 住宿日历', 'housing', 'tasks', '住宿日历'),
        ('⑤ 签证日历', 'visa', 'tasks', '签证日历'),
        ('⑥ 车辆日历', 'fleet', 'tasks', '车辆日历'),
        ('⑦ IFM日历', 'ifm', 'tasks', 'IFM日历'),
        ('⑧ 文体活动日历', 'sports', 'calendar', '文体活动日历'),
        ('⑨ 费用日历', 'finance', 'tasks', '费用日历'),
        ('⑩ 安全工作日历', 'security', 'tasks', '安全工作日历'),
        ('⑪ 采购CEG日历', 'procurement', 'tasks', '采购CEG日历'),
        ('⑫ 风控内控日历', 'risk', 'tasks', '风控内控日历'),
        ('⑬ 走出去地图', 'external', 'tasks', '走出去地图'),
        ('⑭ 环境点亮地图', 'environment', 'themes', '环境点亮地图'),
        ('⑮ VIP接待保障', 'vip', 'tasks', 'VIP接待保障'),
    ]

    modules = []
    for sheet, key, typ, name in meta_list:
        if typ == 'catering':
            mod = parse_catering(wb)
        elif typ == 'calendar':
            mod = parse_calendar_generic(wb, sheet, key, name)
        elif typ == 'themes':
            mod = parse_theme_module(wb, sheet, key, name)
        else:
            mod = parse_task_module(wb, sheet, key, name)
        modules.append(mod)
        print(f"{name}: type={mod['type']} events={len(mod['events'])} tasks={len(mod['tasks'])} "
              f"progress_months={len((mod.get('progress') or {}).get('months') or [])} "
              f"system={len(mod.get('system') or [])}")

    seed = {
        'version': 2,
        'meta': {
            'toolName': '行政作战地图',
            'toolNameEn': 'Admin Battle Map',
            'year': 2027, 'reviewYear': 2026,
            'exportedFrom': SRC.name,
            'updatedAt': '2026-11-29'
        },
        'cover': cover, 'a1': a1, 'a2': a2, 'a3': a3, 'b0': b0,
        'modules': modules, 'holidays': holidays
    }

    OUT.write_text(
        '/* Seed data from Excel — runtime editable */\n'
        'window.ADMIN_BATTLE_SEED = ' + json.dumps(seed, ensure_ascii=False, indent=2) + ';\n',
        encoding='utf-8'
    )
    print('Wrote', OUT, 'bytes', OUT.stat().st_size)
    cat = next(m for m in modules if m['id'] == 'catering')
    from collections import Counter
    print('catering categories', Counter(e['category'] for e in cat['events']))
    print('cover owner', cover['owner'])
    print('progress items sample month1', len(cat['progress']['months'][0]['items']) if cat['progress']['months'] else 0)


if __name__ == '__main__':
    main()
