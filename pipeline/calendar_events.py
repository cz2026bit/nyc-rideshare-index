"""NYC holiday, cultural event, school break, major event, and DST calendar (2023-2026)."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Dict, List, Set


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    """weekday: Mon=0 .. Sun=6, n: 1-based"""
    d = date(year, month, 1)
    offset = (weekday - d.weekday()) % 7
    return d + timedelta(days=offset + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> date:
    if month == 12:
        d = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        d = date(year, month + 1, 1) - timedelta(days=1)
    offset = (d.weekday() - weekday) % 7
    return d - timedelta(days=offset)


def _date_range(start_s: str, end_s: str) -> List[str]:
    s = date.fromisoformat(start_s)
    e = date.fromisoformat(end_s)
    out = []
    cur = s
    while cur <= e:
        out.append(cur.isoformat())
        cur += timedelta(days=1)
    return out


# Hand-curated major NYC events impacting rideshare demand (2023-11 to 2026-10)
CULTURAL_AND_MAJOR_EVENTS: Dict[str, List[Dict[str, str]]] = {
    # Cultural / Religious holidays (varying dates)
    "2023-11-12": [{"type": "cultural", "name": "排灯节 Diwali", "zone_hint": "qn_central"}],
    "2024-02-10": [{"type": "cultural", "name": "农历新年", "zone_hint": "mn_soho_ev"}],
    "2024-10-03": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2024-10-04": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2024-10-12": [{"type": "cultural", "name": "赎罪日 Yom Kippur", "zone_hint": "bk_central"}],
    "2024-11-01": [{"type": "cultural", "name": "排灯节 Diwali", "zone_hint": "qn_central"}],
    "2025-01-29": [{"type": "cultural", "name": "农历新年", "zone_hint": "mn_soho_ev"}],
    "2025-09-23": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2025-09-24": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2025-10-02": [{"type": "cultural", "name": "赎罪日 Yom Kippur", "zone_hint": "bk_central"}],
    "2025-10-20": [{"type": "cultural", "name": "排灯节 Diwali", "zone_hint": "qn_central"}],
    "2026-02-17": [{"type": "cultural", "name": "农历新年", "zone_hint": "mn_soho_ev"}],
    "2026-09-12": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2026-09-13": [{"type": "cultural", "name": "犹太新年 Rosh Hashanah", "zone_hint": "bk_central"}],
    "2026-09-21": [{"type": "cultural", "name": "赎罪日 Yom Kippur", "zone_hint": "bk_central"}],
    # NYC Marathon (1st Sunday of Nov)
    "2023-11-05": [{"type": "event", "name": "NYC 纽约马拉松", "zone_hint": "mn_uws"}],
    "2024-11-03": [{"type": "event", "name": "NYC 纽约马拉松", "zone_hint": "mn_uws"}],
    "2025-11-02": [{"type": "event", "name": "NYC 纽约马拉松", "zone_hint": "mn_uws"}],
    # 2026 FIFA World Cup Final / NY-NJ MetLife area highlight
    "2026-07-19": [{"type": "event", "name": "世界杯决赛(NY/NJ)", "zone_hint": "mn_midtown"}],
}

# Multi-day iconic NYC events
def _add_span(target: Dict[str, List[Dict[str, str]]], start_s: str, end_s: str, etype: str, name: str, hint: str) -> None:
    for ds in _date_range(start_s, end_s):
        target.setdefault(ds, []).append({"type": etype, "name": name, "zone_hint": hint})


for year, us_open_span, unga_span, nyfw_spans, comic_con_span, auto_show_span in [
    (2024, ("2024-08-26", "2024-09-08"), ("2024-09-22", "2024-09-27"), [("2024-02-09", "2024-02-14"), ("2024-09-06", "2024-09-11")], ("2024-10-17", "2024-10-20"), ("2024-03-29", "2024-04-07")),
    (2025, ("2025-08-24", "2025-09-07"), ("2025-09-21", "2025-09-26"), [("2025-02-06", "2025-02-11"), ("2025-09-11", "2025-09-16")], ("2025-10-09", "2025-10-12"), ("2025-04-18", "2025-04-27")),
    (2026, ("2026-08-30", "2026-09-13"), ("2026-09-20", "2026-09-25"), [("2026-02-12", "2026-02-17"), ("2026-09-10", "2026-09-15")], ("2026-10-08", "2026-10-11"), ("2026-04-03", "2026-04-12")),
]:
    _add_span(CULTURAL_AND_MAJOR_EVENTS, us_open_span[0], us_open_span[1], "event", "美网 US Open", "qn_central")
    _add_span(CULTURAL_AND_MAJOR_EVENTS, unga_span[0], unga_span[1], "event", "联合国大会 UNGA", "mn_midtown")
    for s, e in nyfw_spans:
        _add_span(CULTURAL_AND_MAJOR_EVENTS, s, e, "event", "纽约时装周 NYFW", "mn_wv_chelsea")
    _add_span(CULTURAL_AND_MAJOR_EVENTS, comic_con_span[0], comic_con_span[1], "event", "纽约漫展 NYCC", "mn_wv_chelsea")
    _add_span(CULTURAL_AND_MAJOR_EVENTS, auto_show_span[0], auto_show_span[1], "event", "纽约国际车展", "mn_wv_chelsea")

# Pride March (last Sunday of June)
for y in (2024, 2025, 2026):
    pm = _last_weekday(y, 6, 6).isoformat()
    CULTURAL_AND_MAJOR_EVENTS.setdefault(pm, []).append({"type": "event", "name": "骄傲月大游行 Pride", "zone_hint": "mn_wv_chelsea"})
    # St. Patrick's Day
    CULTURAL_AND_MAJOR_EVENTS.setdefault(f"{y}-03-17", []).append({"type": "cultural", "name": "圣帕特里克节", "zone_hint": "mn_midtown"})
    # Halloween
    CULTURAL_AND_MAJOR_EVENTS.setdefault(f"{y}-10-31", []).append({"type": "cultural", "name": "万圣节之夜 Halloween", "zone_hint": "mn_wv_chelsea"})
    # Puerto Rican Day Parade (2nd Sunday of June)
    pr = _nth_weekday(y, 6, 6, 2).isoformat()
    CULTURAL_AND_MAJOR_EVENTS.setdefault(pr, []).append({"type": "event", "name": "波多黎各日游行", "zone_hint": "mn_midtown"})

# NYC 2026 World Cup select NY/NJ match days (Jun-Jul 2026)
for wc_d in ("2026-06-13", "2026-06-16", "2026-06-22", "2026-06-25", "2026-06-27", "2026-06-30", "2026-07-05"):
    CULTURAL_AND_MAJOR_EVENTS.setdefault(wc_d, []).append({"type": "event", "name": "世界杯 NY/NJ 赛事", "zone_hint": "mn_midtown"})

# NYC public school winter / spring / summer breaks (approximate standard calendar)
SCHOOL_BREAK_RANGES = [
    ("2023-12-23", "2024-01-01"),
    ("2024-02-19", "2024-02-23"),
    ("2024-04-22", "2024-04-30"),
    ("2024-06-27", "2024-09-04"),
    ("2024-12-23", "2025-01-01"),
    ("2025-02-17", "2025-02-21"),
    ("2025-04-14", "2025-04-18"),
    ("2025-06-27", "2025-09-03"),
    ("2025-12-24", "2026-01-02"),
    ("2026-02-16", "2026-02-20"),
    ("2026-04-02", "2026-04-10"),
    ("2026-06-27", "2026-09-09"),
]
SCHOOL_BREAK_DATES: Set[str] = set()
for s, e in SCHOOL_BREAK_RANGES:
    SCHOOL_BREAK_DATES.update(_date_range(s, e))


def get_us_holidays_for_year(year: int) -> Dict[str, str]:
    holidays: Dict[str, str] = {}
    holidays[f"{year}-01-01"] = "元旦 New Year's Day"
    holidays[_nth_weekday(year, 1, 0, 3).isoformat()] = "马丁路德金日 MLK Day"
    holidays[_nth_weekday(year, 2, 0, 3).isoformat()] = "总统日 Presidents' Day"
    holidays[_last_weekday(year, 5, 0).isoformat()] = "阵亡将士纪念日 Memorial Day"
    holidays[f"{year}-06-19"] = "六月节 Juneteenth"
    holidays[f"{year}-07-04"] = "独立日 July 4th"
    holidays[_nth_weekday(year, 9, 0, 1).isoformat()] = "劳工节 Labor Day"
    holidays[_nth_weekday(year, 10, 0, 2).isoformat()] = "哥伦布日 Columbus Day"
    holidays[f"{year}-11-11"] = "退伍军人节 Veterans Day"
    tg = _nth_weekday(year, 11, 3, 4)
    holidays[tg.isoformat()] = "感恩节 Thanksgiving"
    holidays[(tg - timedelta(days=1)).isoformat()] = "感恩节前夜 Blackout Wed"
    holidays[(tg + timedelta(days=1)).isoformat()] = "黑五 Black Friday"
    holidays[f"{year}-12-24"] = "平安夜 Christmas Eve"
    holidays[f"{year}-12-25"] = "圣诞节 Christmas"
    holidays[f"{year}-12-31"] = "跨年夜 NYE"
    return holidays


def get_dst_dates(year: int) -> Dict[str, str]:
    return {
        _nth_weekday(year, 3, 6, 2).isoformat(): "夏令时开始(少1小时)",
        _nth_weekday(year, 11, 6, 1).isoformat(): "冬令时切换(多1小时)",
    }


def build_calendar_features(start_s: str = "2023-10-31", end_s: str = "2026-11-01") -> Dict[str, Dict[str, Any]]:
    holiday_map: Dict[str, str] = {}
    dst_map: Dict[str, str] = {}
    for y in (2023, 2024, 2025, 2026):
        holiday_map.update(get_us_holidays_for_year(y))
        dst_map.update(get_dst_dates(y))

    cal: Dict[str, Dict[str, Any]] = {}
    for ds in _date_range(start_s, end_s):
        d = date.fromisoformat(ds)
        dow = d.weekday()  # Mon=0 .. Sun=6
        hol_name = holiday_map.get(ds)
        events = list(CULTURAL_AND_MAJOR_EVENTS.get(ds, []))
        dst_note = dst_map.get(ds)

        # Major federal / iconic holidays
        is_major_holiday = hol_name is not None and not hol_name.startswith("感恩节前夜") and not hol_name.startswith("黑五")
        # Holiday eve / travel peak
        prev_is_hol = (d + timedelta(days=1)).isoformat() in holiday_map
        next_is_hol = (d - timedelta(days=1)).isoformat() in holiday_map
        is_long_weekend = (
            (dow in (4, 5, 6) and ((d + timedelta(days=1)).isoformat() in holiday_map or (d + timedelta(days=2)).isoformat() in holiday_map))
            or (dow == 0 and is_major_holiday)
        )
        # Payday proxy: 1st/15th/last day of month or Friday near 1st/15th
        is_payday = d.day in (1, 15, 28, 29, 30, 31) and dow == 4 or d.day in (1, 15)
        is_school_break = ds in SCHOOL_BREAK_DATES
        # Holiday shopping season (Black Friday -> Dec 24)
        tg = _nth_weekday(d.year, 11, 3, 4)
        is_holiday_season = (tg <= d <= date(d.year, 12, 24)) or (d.month == 12 and d.day >= 26)

        tags: List[str] = []
        if hol_name:
            tags.append(hol_name)
        for ev in events:
            tags.append(ev["name"])
        if dst_note:
            tags.append(dst_note)

        cal[ds] = {
            "date": ds,
            "dow": dow,
            "is_weekend": dow >= 5,
            "is_friday": dow == 4,
            "month": d.month,
            "day": d.day,
            "year": d.year,
            "holiday": hol_name,
            "is_holiday": is_major_holiday,
            "is_holiday_eve": prev_is_hol or hol_name in ("跨年夜 NYE", "平安夜 Christmas Eve", "感恩节前夜 Blackout Wed"),
            "is_after_holiday": next_is_hol,
            "is_long_weekend": is_long_weekend,
            "is_payday": is_payday,
            "is_school_break": is_school_break,
            "is_holiday_season": is_holiday_season,
            "has_major_event": any(e["type"] == "event" for e in events),
            "has_cultural": any(e["type"] == "cultural" for e in events),
            "events": events,
            "dst_note": dst_note,
            "tags": tags,
        }
    return cal


if __name__ == "__main__":
    c = build_calendar_features("2023-11-01", "2026-10-31")
    print(f"Calendar rows: {len(c)}")
    for sample in ("2024-09-02", "2024-11-03", "2024-12-31", "2025-09-23", "2026-07-19"):
        print(sample, c[sample]["tags"])
