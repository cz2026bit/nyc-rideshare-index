"""Generate a daily NYC Uber/Lyft morning dispatch & zone-waiting plan.

Combines:
1. Live hourly weather forecast for Midtown & JFK (Open-Meteo, America/New_York)
2. Holiday / cultural / major event calendar (supports 2026, 2027, 2028+)
3. Top-K similar historical days matched against our 3-year 734M-trip dataset
4. Exact zone-level recommendations (overall score + big-fare $/trip + backhaul + OD routes)
Outputs Markdown to stdout and saves /Users/bob/taxianalysis/reports/YYYY-MM-DD.md.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import requests

WEB_DATA_DIR = Path("/Users/bob/taxianalysis/web/public/data")
REPORTS_DIR = Path("/Users/bob/taxianalysis/reports")
REPORTS_DIR.mkdir(parents=True, exist_ok=True)

DOW_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
SHIFT_META = [
    ("morning", "早班", "07:00–12:00", [7, 8, 9, 10, 11]),
    ("afternoon", "午班", "12:00–18:00", [12, 13, 14, 15, 16, 17]),
    ("evening", "晚班", "18:00–次日 05:00", [18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4]),
]


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> dt.date:
    d = dt.date(year, month, 1)
    offset = (weekday - d.weekday()) % 7
    return d + dt.timedelta(days=offset + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> dt.date:
    d = dt.date(year + 1, 1, 1) - dt.timedelta(days=1) if month == 12 else dt.date(year, month + 1, 1) - dt.timedelta(days=1)
    offset = (d.weekday() - weekday) % 7
    return d - dt.timedelta(days=offset)


def get_day_calendar_info(target: dt.date) -> Dict[str, Any]:
    y = target.year
    ds = target.isoformat()
    holidays = {
        f"{y}-01-01": "元旦 New Year's Day",
        _nth_weekday(y, 1, 0, 3).isoformat(): "马丁路德金日 MLK Day",
        _nth_weekday(y, 2, 0, 3).isoformat(): "总统日 Presidents' Day",
        _last_weekday(y, 5, 0).isoformat(): "阵亡将士纪念日 Memorial Day",
        f"{y}-06-19": "六月节 Juneteenth",
        f"{y}-07-04": "独立日 July 4th",
        _nth_weekday(y, 9, 0, 1).isoformat(): "劳工节 Labor Day",
        _nth_weekday(y, 10, 0, 2).isoformat(): "哥伦布日 Columbus Day",
        f"{y}-11-11": "退伍军人节 Veterans Day",
        _nth_weekday(y, 11, 3, 4).isoformat(): "感恩节 Thanksgiving",
        (_nth_weekday(y, 11, 3, 4) - dt.timedelta(days=1)).isoformat(): "感恩节前夜 Blackout Wed",
        (_nth_weekday(y, 11, 3, 4) + dt.timedelta(days=1)).isoformat(): "黑五 Black Friday",
        f"{y}-12-24": "平安夜 Christmas Eve",
        f"{y}-12-25": "圣诞节 Christmas",
        f"{y}-12-31": "跨年夜 NYE",
    }
    tags: List[str] = []
    if ds in holidays:
        tags.append(holidays[ds])
    # Iconic recurring NYC windows
    if target.month == 12 and 26 <= target.day <= 30:
        tags.append("圣诞节后~跨年前淡季周")
    if (target.month == 8 and target.day >= 25) or (target.month == 9 and target.day <= 8):
        tags.append("美网 US Open 窗口期(法拉盛/皇后区暴单)")
    if target.month == 9 and 20 <= target.day <= 26:
        tags.append("联合国大会 UNGA 窗口期(曼哈顿东区拥堵但高价)")
    if target.month == 11 and target == _nth_weekday(y, 11, 6, 1):
        tags.append("NYC 纽约马拉松")
    if target.month == 10 and target.day == 31:
        tags.append("万圣节之夜 Halloween")
    if target.month == 3 and target.day == 17:
        tags.append("圣帕特里克节")
    if target.month == 6 and target == _last_weekday(y, 6, 6):
        tags.append("骄傲月大游行 Pride")
    if target.month == 6 and target == _nth_weekday(y, 6, 6, 2):
        tags.append("波多黎各日游行")

    is_holiday = ds in holidays and not holidays[ds].startswith(("感恩节前夜", "黑五"))
    is_hol_week = target.month == 12 and 26 <= target.day <= 30
    has_event = any(k in "".join(tags) for k in ("US Open", "UNGA", "马拉松", "Pride", "游行", "万圣节"))
    return {
        "dow": target.weekday(),
        "month": target.month,
        "tags": tags,
        "is_holiday": is_holiday,
        "is_hol_week": is_hol_week,
        "has_event": has_event,
        "is_nye": target.month == 12 and target.day == 31,
    }


def classify_hour(wcode: int, precip: float, snow: float, temp_c: float, gust_mph: float) -> str:
    if snow >= 0.8 or wcode in (73, 75, 77, 85, 86):
        return "heavy_snow"
    if snow >= 0.1 or wcode in (71, 66, 67):
        return "snow"
    if wcode in (95, 96, 99):
        return "storm"
    if precip >= 3.0 or wcode in (65, 82):
        return "heavy_rain"
    if precip >= 0.3 or wcode in (51, 53, 55, 61, 63, 80, 81):
        return "rain"
    if temp_c <= -4:
        return "freezing"
    if temp_c >= 32:
        return "heatwave"
    if gust_mph >= 34:
        return "windy"
    if wcode in (0, 1):
        return "clear"
    return "cloudy"


def fetch_today_weather(target: dt.date) -> Tuple[Dict[str, Any] | None, str]:
    """Fetch hourly Midtown & JFK forecast covering business day target 05:00 -> next day 04:59."""
    end_d = target + dt.timedelta(days=1)
    url = "https://api.open-meteo.com/v1/forecast"
    try:
        res_mid = requests.get(
            url,
            params={
                "latitude": 40.758,
                "longitude": -73.9855,
                "hourly": "temperature_2m,apparent_temperature,precipitation,rain,snowfall,weather_code,wind_gusts_10m",
                "timezone": "America/New_York",
                "start_date": target.isoformat(),
                "end_date": end_d.isoformat(),
                "wind_speed_unit": "mph",
            },
            timeout=15,
        )
        res_mid.raise_for_status()
        mh = res_mid.json()["hourly"]

        res_jfk = requests.get(
            url,
            params={
                "latitude": 40.6413,
                "longitude": -73.7781,
                "hourly": "precipitation,snowfall,weather_code,wind_gusts_10m",
                "timezone": "America/New_York",
                "start_date": target.isoformat(),
                "end_date": end_d.isoformat(),
                "wind_speed_unit": "mph",
            },
            timeout=15,
        )
        res_jfk.raise_for_status()
        jh = res_jfk.json()["hourly"]

        hours_data = []
        for i, tstr in enumerate(mh["time"]):
            d_part, h_part = tstr.split("T")
            hr = int(h_part.split(":")[0])
            in_window = (d_part == target.isoformat() and hr >= 5) or (d_part == end_d.isoformat() and hr < 5)
            if not in_window:
                continue
            temp_c = float(mh["temperature_2m"][i] or 0)
            precip = float(mh["precipitation"][i] or 0)
            snow = float(mh["snowfall"][i] or 0)  # cm
            wcode = int(mh["weather_code"][i] or 0)
            gust = float(mh["wind_gusts_10m"][i] or 0)
            j_prec = float(jh["precipitation"][i] or 0)
            j_snow = float(jh["snowfall"][i] or 0)
            j_gust = float(jh["wind_gusts_10m"][i] or 0)
            j_wc = int(jh["weather_code"][i] or 0)
            jfk_bad = j_prec >= 2.0 or j_snow >= 0.3 or j_gust >= 35 or j_wc in (45, 48, 65, 73, 75, 82, 85, 86, 95, 96, 99)
            hours_data.append({
                "time": tstr,
                "hour": hr,
                "temp_c": temp_c,
                "feels_c": float(mh["apparent_temperature"][i] or temp_c),
                "precip": precip,
                "snow": snow,
                "gust": gust,
                "wcode": wcode,
                "type": classify_hour(wcode, precip, snow, temp_c, gust),
                "jfk_bad": jfk_bad,
            })

        tot_prec = sum(h["precip"] for h in hours_data)
        tot_snow = sum(h["snow"] for h in hours_data)
        tmin = min(h["temp_c"] for h in hours_data)
        tmax = max(h["temp_c"] for h in hours_data)
        tavg = float(np.mean([h["temp_c"] for h in hours_data]))
        wind_max = max(h["gust"] for h in hours_data)
        rain_hrs = [h["hour"] for h in hours_data if h["type"] in ("rain", "heavy_rain", "storm")]
        snow_hrs = [h["hour"] for h in hours_data if h["type"] in ("snow", "heavy_snow")]
        jfk_bad_hrs = [h["hour"] for h in hours_data if h["jfk_bad"]]

        if tot_snow >= 6.0 or any(h["type"] == "heavy_snow" for h in hours_data):
            wtype = "heavy_snow"
        elif len(snow_hrs) >= 2 or tot_snow >= 0.8:
            wtype = "snow"
        elif any(h["type"] == "storm" for h in hours_data):
            wtype = "storm"
        elif tot_prec >= 16.0 or sum(1 for h in hours_data if h["type"] == "heavy_rain") >= 2:
            wtype = "heavy_rain"
        elif len(rain_hrs) >= 2 or tot_prec >= 2.0:
            wtype = "rain"
        elif tmax >= 32.2:
            wtype = "heatwave"
        elif tmin <= -4.0 or tavg <= -1.0:
            wtype = "freezing"
        elif wind_max >= 36:
            wtype = "windy"
        elif sum(1 for h in hours_data if h["type"] == "clear") >= 10:
            wtype = "clear"
        else:
            wtype = "cloudy"

        return {
            "type": wtype,
            "tmin": round(tmin, 1),
            "tmax": round(tmax, 1),
            "tavg": round(tavg, 1),
            "precip": round(tot_prec, 1),
            "snow": round(tot_snow, 1),
            "wind_max": round(wind_max, 1),
            "rain_hrs": rain_hrs,
            "snow_hrs": snow_hrs,
            "jfk_bad_hrs": jfk_bad_hrs,
            "hours": hours_data,
        }, "Open-Meteo 实时预报"
    except Exception as e:
        return None, f"无法获取实时天气（{e}），已按同季节历史常态估算"


def grade_of(score: float) -> str:
    if score >= 80:
        return "S"
    if score >= 66:
        return "A"
    if score >= 50:
        return "B"
    if score >= 36:
        return "C"
    return "D"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", help="YYYY-MM-DD (defaults to today in America/New_York)")
    args = parser.parse_args()

    if args.date:
        target = dt.date.fromisoformat(args.date)
    else:
        try:
            from zoneinfo import ZoneInfo
            target = dt.datetime.now(ZoneInfo("America/New_York")).date()
        except Exception:
            target = dt.date.today()

    meta = json.loads((WEB_DATA_DIR / "meta.json").read_text(encoding="utf-8"))
    ov = json.loads((WEB_DATA_DIR / "overview.json").read_text(encoding="utf-8"))
    zmap = {z["id"]: z for z in meta["zones"]}
    rmap = {r["id"]: r for r in meta["regions"]}
    wmeta = meta["weather_meta"]

    cal = get_day_calendar_info(target)
    wx, wx_status = fetch_today_weather(target)

    # Match top-6 most similar historical days (special priority for NYE / Dec 26-30 holiday week!)
    candidates = []
    for d in ov["days"]:
        if d["partial"] == 1:
            continue
        dd = dt.date.fromisoformat(d["d"])
        dist = 0.0
        if cal["is_nye"]:
            if not (dd.month == 12 and dd.day == 31):
                continue
        elif cal["is_hol_week"]:
            # Strongly prefer Dec 26-30 historical days!
            if not (dd.month == 12 and 26 <= dd.day <= 30):
                dist += 12.0
        if d["dow"] != cal["dow"]:
            dist += 1.6 if (d["dow"] >= 5) == (cal["dow"] >= 5) else 4.2
        mdiff = min(abs(dd.month - cal["month"]), 12 - abs(dd.month - cal["month"]))
        dist += mdiff * 0.65
        if bool(d["hol"]) != cal["is_holiday"]:
            dist += 4.5
        if bool(d["evt"]) != cal["has_event"]:
            dist += 2.0
        if wx is not None:
            if d["w"]["type"] != wx["type"]:
                rain_s = {"rain", "heavy_rain", "storm"}
                snow_s = {"snow", "heavy_snow"}
                if d["w"]["type"] in rain_s and wx["type"] in rain_s:
                    dist += 1.0
                elif d["w"]["type"] in snow_s and wx["type"] in snow_s:
                    dist += 1.0
                else:
                    dist += 3.0
            dist += min(abs(d["w"]["precip"] - wx["precip"]) * 0.12, 2.5)
            dist += min(abs(d["w"]["snow"] - wx["snow"]) * 0.35, 3.0)
            dist += min(abs(d["w"]["tavg"] - wx["tavg"]) * 0.08, 2.0)

        candidates.append((dist, d))

    candidates.sort(key=lambda x: x[0])
    top_days = candidates[:6]
    w_sum = sum(1.0 / (dist + 0.5) for dist, _ in top_days)

    pred_idx = sum(d["v"]["all"]["idx"] * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
    pred_phn = sum(d["v"]["all"]["ph"] * 1.1232 * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
    pred_trips = sum(d["v"]["all"]["n"] * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
    pred_shifts = {}
    for sh_id, _, _, _ in SHIFT_META:
        s_val = sum(d["v"]["all"]["sh"][sh_id]["idx"] * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
        s_ph = sum(d["v"]["all"]["sh"][sh_id]["ph"] * 1.1232 * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
        s_tr = sum(d["v"]["all"]["sh"][sh_id]["n"] * (1.0 / (dist + 0.5)) for dist, d in top_days) / w_sum
        pred_shifts[sh_id] = (s_val, s_ph, s_tr)

    # Load zone shards for the matched historical days and aggregate real zone performance
    zone_cache: Dict[str, Any] = {}
    for _, d in top_days:
        ym = d["ym"]
        if ym not in zone_cache:
            zone_cache[ym] = json.loads((WEB_DATA_DIR / "zones" / f"{ym}.json").read_text(encoding="utf-8"))

    # Aggregate zone metrics per shift (weighted by similarity, excluding EWR tiny-sample zone #1)
    shift_recs: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    od_agg: Dict[str, Dict[int, Dict[int, List[float]]]] = {}
    for sh_id, _, _, _ in SHIFT_META:
        z_acc: Dict[int, Dict[str, float]] = {}
        od_acc: Dict[int, Dict[int, List[float]]] = {}
        for dist, d in top_days:
            wt = 1.0 / (dist + 0.5)
            zdata = zone_cache[d["ym"]]["z"].get(d["d"], {}).get(sh_id, {}).get("all", [])
            od_data = zone_cache[d["ym"]]["od"].get(d["d"], {}).get(sh_id, {})
            for row in zdata:
                pu_id, trips, phr, phn, pmr, pmn, avg_earn, tip_r, wait_s, spd, _bhr, bh, _tk, air_s, long_s, _do_t = row
                if pu_id in (1, 264, 265):  # exclude EWR NJ licensing outlier
                    continue
                slot = z_acc.setdefault(pu_id, {"w": 0.0, "trips": 0.0, "phr": 0.0, "pmr": 0.0, "earn": 0.0, "tip": 0.0, "bh": 0.0, "long": 0.0, "spd": 0.0, "wt": 0.0})
                slot["w"] += wt
                slot["trips"] += wt * trips
                slot["phr"] += wt * phr
                slot["pmr"] += wt * pmr
                slot["earn"] += wt * avg_earn
                slot["tip"] += wt * tip_r
                slot["bh"] += wt * bh
                slot["long"] += wt * long_s
                slot["spd"] += wt * spd
                slot["wt"] += wt * wait_s
            for pu_s, od_list in od_data.items():
                pu_i = int(pu_s)
                if pu_i in (1, 264, 265):
                    continue
                for do_id, tr_c, ae in od_list:
                    slot = od_acc.setdefault(pu_i, {}).setdefault(do_id, [0.0, 0.0])
                    slot[0] += wt * tr_c
                    slot[1] += wt * tr_c * ae

        items = []
        for pu_id, a in z_acc.items():
            if a["w"] <= 0:
                continue
            avg_t = a["trips"] / a["w"]
            if avg_t < 220:  # ignore tiny illiquid zones
                continue
            phr_26 = (a["phr"] / a["w"]) * 1.1232
            earn_26 = (a["earn"] / a["w"]) * 1.07
            bh = a["bh"] / a["w"]
            tip = a["tip"] / a["w"]
            long_s = a["long"] / a["w"]
            spd = a["spd"] / a["w"]
            pmr_26 = (a["pmr"] / a["w"]) * 1.1232
            # Balanced driver waiting score
            dem_bonus = min(math.log1p(avg_t) / 8.8, 1.0) * 28.0
            ph_score = max(0.0, min(100.0, (phr_26 - 50.0) / 42.0 * 100.0)) * 0.36
            bh_score = bh * 0.22
            tip_score = min(tip / 0.14, 1.0) * 14.0
            tot_score = dem_bonus + ph_score + bh_score + tip_score
            items.append({
                "id": pu_id,
                "name": zmap.get(pu_id, {}).get("name", f"Zone {pu_id}"),
                "region": rmap.get(zmap.get(pu_id, {}).get("region", ""), {}).get("name", ""),
                "trips": avg_t,
                "ph": phr_26,
                "pm": pmr_26,
                "earn": earn_26,
                "tip": tip,
                "bh": bh,
                "long": long_s,
                "spd": spd,
                "score": tot_score,
            })

        best_overall = sorted(items, key=lambda x: x["score"], reverse=True)[:5]
        best_big = sorted([x for x in items if x["trips"] >= 300], key=lambda x: x["earn"], reverse=True)[:5]
        avoid_zones = sorted([x for x in items if x["trips"] >= 300], key=lambda x: x["bh"])[:3]
        shift_recs[sh_id] = {"overall": best_overall, "big": best_big, "avoid": avoid_zones}
        od_agg[sh_id] = od_acc

    # Build clean concise Markdown morning report
    lines: List[str] = []
    lines.append(f"# 纽约网约车今日出车计划 · {target.isoformat()}（{DOW_CN[cal['dow']]}）")
    lines.append("")
    if wx:
        wm = wmeta.get(wx["type"], {"label": wx["type"], "icon": "🌤"})
        lines.append(f"**今日天气**：{wm['icon']} **{wm['label']}** · 气温 **{wx['tmin']}°C ~ {wx['tmax']}°C** · 降水 **{wx['precip']} mm** · 降雪 **{wx['snow']} cm** · 最大阵风 **{wx['wind_max']} mph**（{wx_status}）")
        if wx["rain_hrs"] or wx["snow_hrs"]:
            hrs_s = sorted(set(wx["rain_hrs"] + wx["snow_hrs"]))
            lines.append(f"**降水溢价提醒**：预计 **`{hrs_s[0]:02d}:00`** 前后出现降水（共 {len(hrs_s)} 小时），建议提前 30 分钟切入曼哈顿中城 / 酒店区 / 机场等单。")
        if wx["jfk_bad_hrs"]:
            lines.append(f"**机场航班延误预警**：JFK 周边预计有 **{len(wx['jfk_bad_hrs'])} 小时**恶劣气象，晚间航班可能积压，留意机场放量。")
    else:
        lines.append(f"**天气提示**：{wx_status}")

    if cal["tags"]:
        lines.append(f"**日历/活动标签**：{' · '.join(cal['tags'])}")

    lines.append("")
    lines.append("## 一、 今日生意预估（基于三年最相似 6 天）")
    lines.append("")
    lines.append(f"- **综合赚钱指数**：**{pred_idx:.1f} / 100（{grade_of(pred_idx)} 级）**")
    lines.append(f"- **预计全城单量**：约 **{int(round(pred_trips)):,}** 单 · **在途时薪估算**：**${pred_phn:.2f}/h** *(不含空等/机场排队)*")
    lines.append(
        "- **早 / 午 / 晚三班预估**："
        + f"早班 **{pred_shifts['morning'][0]:.0f}** (${pred_shifts['morning'][1]:.0f}/h) ｜ "
        + f"午班 **{pred_shifts['afternoon'][0]:.0f}** (${pred_shifts['afternoon'][1]:.0f}/h) ｜ "
        + f"晚班 **{pred_shifts['evening'][0]:.0f}** (${pred_shifts['evening'][1]:.0f}/h)"
    )
    lines.append(
        "- **参考相似历史日**："
        + "、".join(f"`{d['d']}`({DOW_CN[d['dow']]} {d['w']['icon']}{d['v']['all']['idx']:.0f})" for _, d in top_days[:4])
    )
    lines.append("")
    lines.append("## 二、 分时段去哪等单（综合优选 vs 蹲大单）")
    lines.append("")

    for sh_id, sh_lbl, sh_range, _ in SHIFT_META:
        s_idx, s_ph, s_tr = pred_shifts[sh_id]
        lines.append(f"### {sh_lbl}（`{sh_range}` · 预估指数 **{s_idx:.0f}** / 约 **${s_ph:.1f}/h**）")
        lines.append("")
        lines.append("**1) 综合最稳（单密 + 回程不易空驶）**：")
        for i, z in enumerate(shift_recs[sh_id]["overall"][:4], 1):
            lines.append(
                f"{i}. **{z['name']}**（{z['region']}）— 约 **${z['ph']:.0f}/h** · 单均 ${z['earn']:.1f} · 小费 {z['tip']*100:.1f}% · 回程率 {z['bh']:.0f} · {int(round(z['trips']))} 单/班"
            )
        lines.append("")
        lines.append("**2) 专门蹲大单（单均最高 / 长单最多）**：")
        for i, z in enumerate(shift_recs[sh_id]["big"][:3], 1):
            od_c = od_agg[sh_id].get(z["id"], {})
            top_od_str = ""
            if od_c:
                best_do = max(od_c.items(), key=lambda kv: kv[1][1] / max(kv[1][0], 1e-6))
                do_name = zmap.get(best_do[0], {}).get("name", f"Zone {best_do[0]}")
                do_earn = (best_do[1][1] / max(best_do[1][0], 1e-6)) * 1.07
                top_od_str = f" · 肥单方向→{do_name}(~${do_earn:.0f})"
            lines.append(
                f"{i}. **{z['name']}** — 单均 **${z['earn']:.1f}** · 长单率 **{z['long']*100:.0f}%** · **${z['ph']:.0f}/h**{top_od_str}"
            )
        lines.append("")
        avoid = shift_recs[sh_id]["avoid"]
        if avoid:
            lines.append(
                "> ⚠ **易空车/低效避坑**："
                + "、".join(f"**{z['name']}**（回程 {z['bh']:.0f} / 单均 ${z['earn']:.0f}）" for z in avoid[:2])
            )
            lines.append("")

    # Next-day tactical reminder
    tomorrow = target + dt.timedelta(days=1)
    t_cal = get_day_calendar_info(tomorrow)
    if t_cal["is_nye"]:
        lines.append("---")
        lines.append("🔥 **明日重磅预告**：明天是 **12 月 31 日跨年夜（NYE）**！过去 3 年跨年夜单量高达 **83–97 万单**（指数 **80–85**），今天控制体力早点收车，明天晚班才是全年最大金矿！")
    elif cal["is_nye"]:
        lines.append("---")
        lines.append("🎆 **跨年夜特别提醒**：今日是全年单量与溢价天花板！晚间曼哈顿中城封路严重，注意绕开 Times Sq 核心封控区，优先接周边酒店/外围高溢价单与散场波，留意 `00:30–03:30` 全城高峰。")

    lines.append("")
    lines.append("---")
    lines.append("*说明：数据来自 NYC TLC 过去三年 7.34 亿单成交记录 + Open-Meteo 实时预报。机场账面在途时薪高，请结合现场排队时长决定是否入场；接 NJ/长岛/Westchester 外围大单前请计入空车返程与过桥费。*")
    lines.append("*本地交互看板：http://localhost:5173/*")

    md = "\n".join(lines) + "\n"
    out_path = REPORTS_DIR / f"{target.isoformat()}.md"
    out_path.write_text(md, encoding="utf-8")
    print(md)
    print(f"\n[SAVED] {out_path}")


if __name__ == "__main__":
    main()
