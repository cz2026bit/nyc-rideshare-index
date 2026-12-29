"""Build Earnings Index, Backhaul normalization, Factor Attribution model, and compact web JSON shards."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any, Dict, List

import duckdb
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import KFold
from sklearn.preprocessing import StandardScaler

from config import (
    MACRO_REGIONS,
    MONTHLY_DIR,
    POLICY_MILESTONES,
    PROCESSED_DIR,
    SHIFT_DEFS,
    SLOT_DEFS,
    WEATHER_DIR,
    WEB_PUBLIC_DATA_DIR,
    WEIGHT_PRESETS,
    get_zone_lookup,
    pay_deflator,
)
from calendar_events import build_calendar_features

WEATHER_META: Dict[str, Dict[str, str]] = {
    "clear": {"label": "晴朗", "icon": "☀️", "color": "#fbbf24"},
    "cloudy": {"label": "多云/阴", "icon": "☁️", "color": "#94a3b8"},
    "fog": {"label": "大雾", "icon": "🌫️", "color": "#cbd5e1"},
    "windy": {"label": "大风", "icon": "💨", "color": "#38bdf8"},
    "rain": {"label": "降雨", "icon": "🌧️", "color": "#60a5fa"},
    "heavy_rain": {"label": "暴雨", "icon": "⛈️", "color": "#2563eb"},
    "storm": {"label": "雷暴", "icon": "🌩️", "color": "#7c3aed"},
    "snow": {"label": "降雪", "icon": "🌨️", "color": "#e2e8f0"},
    "heavy_snow": {"label": "强降雪", "icon": "❄️", "color": "#bae6fd"},
    "freezing": {"label": "严寒", "icon": "🥶", "color": "#67e8f9"},
    "heatwave": {"label": "酷热", "icon": "🔥", "color": "#f97316"},
}

WEATHER_SEVERITY_RANK = {
    "heavy_snow": 10,
    "storm": 9,
    "heavy_rain": 8,
    "snow": 7,
    "rain": 6,
    "fog": 5,
    "heatwave": 4,
    "freezing": 3,
    "windy": 2,
    "cloudy": 1,
    "clear": 0,
}

BIZ_HOURS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4]


def pnorm(series: pd.Series, lo: float, hi: float) -> pd.Series:
    if hi <= lo:
        return pd.Series(50.0, index=series.index)
    return ((series - lo) / (hi - lo)).clip(0.0, 1.0) * 100.0


def rz_norm(series: pd.Series, med: float, iqr_std: float, center: float = 54.0, scale: float = 17.5) -> pd.Series:
    """Robust z-score mapping immune to extreme outliers (NYE / blizzards).

    Centers normal median days around `center` (B grade) while keeping true extreme
    days clearly distinguished at S (80-99) and D (5-35).
    """
    denom = max(iqr_std, 1e-6)
    return (center + scale * (series - med) / denom).clip(4.0, 99.0)


def score_to_grade(score: float) -> str:
    if score >= 80:
        return "S"
    if score >= 66:
        return "A"
    if score >= 50:
        return "B"
    if score >= 36:
        return "C"
    return "D"


def r2(v: Any, nd: int = 2) -> float:
    if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return 0.0
    return round(float(v), nd)


def compute_weighted(comps: Dict[str, pd.Series], weights: Dict[str, float]) -> pd.Series:
    total_w = sum(weights.values())
    acc = 0.0
    for k, w in weights.items():
        acc = acc + comps[k] * (w / total_w)
    return acc.clip(0.0, 100.0)


def summarize_daily_weather(weather_df: pd.DataFrame) -> pd.DataFrame:
    """Aggregate hourly Open-Meteo data onto business days (05:00..next day 04:59)."""
    w = weather_df.copy()
    w["bdate"] = np.where(
        w["hour"] < 5,
        (w["dt"] - pd.Timedelta(days=1)).dt.strftime("%Y-%m-%d"),
        w["dt"].dt.strftime("%Y-%m-%d"),
    )
    w["sev"] = w["weather_type"].map(WEATHER_SEVERITY_RANK).fillna(0)
    w["is_rain"] = w["weather_type"].isin(["rain", "heavy_rain", "storm"]).astype(int)
    w["is_snow"] = w["weather_type"].isin(["snow", "heavy_snow"]).astype(int)
    w["is_jfk_bad"] = (
        (w["jfk_precip"].fillna(0) >= 0.08)
        | (w["jfk_snowfall"].fillna(0) >= 0.05)
        | (w["jfk_wind_gusts"].fillna(0) >= 35)
        | (w["jfk_wcode"].fillna(0).isin([45, 48, 65, 73, 75, 82, 85, 86, 95, 96, 99]))
    ).astype(int)

    def pick_type(grp: pd.DataFrame) -> str:
        rain_h = grp["is_rain"].sum()
        snow_h = grp["is_snow"].sum()
        if (grp["weather_type"] == "heavy_snow").sum() >= 1 or grp["snow_cm"].sum() >= 6.0:
            return "heavy_snow"
        if snow_h >= 2 or grp["snow_cm"].sum() >= 0.8:
            return "snow"
        if (grp["weather_type"] == "storm").sum() >= 1:
            return "storm"
        if (grp["weather_type"] == "heavy_rain").sum() >= 2 or grp["precip_mm"].sum() >= 16.0:
            return "heavy_rain"
        if rain_h >= 2 or grp["precip_mm"].sum() >= 2.0:
            return "rain"
        if (grp["weather_type"] == "fog").sum() >= 3:
            return "fog"
        if grp["temp_c"].max() >= 32.2:
            return "heatwave"
        if grp["temp_c"].min() <= -4.0 or grp["temp_c"].mean() <= -1.0:
            return "freezing"
        if grp["wind_gusts_10m"].max() >= 36.0:
            return "windy"
        if grp["cloud_cover"].mean() < 35.0:
            return "clear"
        return "cloudy"

    rows = []
    for bd, g in w.groupby("bdate"):
        wt = pick_type(g)
        rows.append({
            "bdate": bd,
            "weather_type": wt,
            "temp_c_min": r2(g["temp_c"].min(), 1),
            "temp_c_max": r2(g["temp_c"].max(), 1),
            "temp_c_avg": r2(g["temp_c"].mean(), 1),
            "feels_c_min": r2(g["feels_c"].min(), 1),
            "feels_c_max": r2(g["feels_c"].max(), 1),
            "precip_mm": r2(g["precip_mm"].sum(), 1),
            "snow_cm": r2(g["snow_cm"].sum(), 1),
            "wind_max_mph": r2(g["wind_gusts_10m"].max(), 1),
            "rain_hrs": int(g["is_rain"].sum()),
            "snow_hrs": int(g["is_snow"].sum()),
            "jfk_bad_hrs": int(g["is_jfk_bad"].sum()),
            "cloud_avg": r2(g["cloud_cover"].mean(), 0),
        })
    return pd.DataFrame(rows)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-shards", action="store_true", help="Skip rewriting zones/ and hours/ shards")
    args = parser.parse_args()
    done_files = sorted(MONTHLY_DIR.glob("*.done"))
    months = [p.stem for p in done_files]
    if not months:
        raise RuntimeError("No processed monthly files found in data/monthly/")
    print(f"Found {len(months)} processed months: {months[0]} .. {months[-1]}")

    con = duckdb.connect()
    zs_glob = str(MONTHLY_DIR / "*_zone_shift.parquet")
    hr_glob = str(MONTHLY_DIR / "*_hour_region.parquet")
    ch_glob = str(MONTHLY_DIR / "*_city_hour_cbd.parquet")
    od_glob = str(MONTHLY_DIR / "*_zone_top_od.parquet")

    # Determine clean date span (exclude spillover day before first month)
    min_ym = months[0]
    max_ym = months[-1]
    min_date = f"{min_ym}-01"
    import calendar
    ey, em = map(int, max_ym.split("-"))
    last_day = calendar.monthrange(ey, em)[1]
    max_date = f"{max_ym}-{last_day:02d}"
    print(f"Business date span: {min_date} .. {max_date}")

    # Load daily weather & calendar
    weather_hourly = pd.read_parquet(WEATHER_DIR / "weather_hourly.parquet")
    weather_daily = summarize_daily_weather(weather_hourly)
    cal_map = build_calendar_features(min_date, max_date)

    # Load & merge month-boundary spillover rows (00:00-04:59 of month M+1 belongs to bdate at end of month M!)
    print("Loading zone_shift parquets...")
    zs_raw = con.execute(f"""
        SELECT
            CAST(bdate AS VARCHAR) AS bdate,
            shift, vendor, pu_id,
            trips, sum_pay, sum_tips, tip_trips, sum_fare, sum_pay_for_take,
            sum_tolls, sum_airport_fee, sum_cong_fee, sum_cbd_fee,
            sum_miles, sum_time, sum_wait_sec, wait_trips,
            shared_req, shared_mat, wav_req, airport_trips, long_trips, cbd_trips,
            do_trips, dest_pu_demand, dest_pu_do_ratio
        FROM read_parquet('{zs_glob}')
        WHERE CAST(bdate AS VARCHAR) BETWEEN '{min_date}' AND '{max_date}'
    """).df()

    sum_cols = [
        "trips", "sum_pay", "sum_tips", "tip_trips", "sum_fare", "sum_pay_for_take",
        "sum_tolls", "sum_airport_fee", "sum_cong_fee", "sum_cbd_fee",
        "sum_miles", "sum_time", "sum_wait_sec", "wait_trips",
        "shared_req", "shared_mat", "wav_req", "airport_trips", "long_trips", "cbd_trips", "do_trips",
    ]
    zs_raw["_w_dpd"] = zs_raw["dest_pu_demand"] * zs_raw["trips"]
    zs_raw["_w_pdr"] = zs_raw["dest_pu_do_ratio"] * zs_raw["trips"]

    # Deduplicate/merge across monthly files for each vendor first!
    zs_v = zs_raw.groupby(["bdate", "shift", "vendor", "pu_id"], as_index=False)[sum_cols + ["_w_dpd", "_w_pdr"]].sum()
    zs_v["dest_pu_demand"] = zs_v["_w_dpd"] / zs_v["trips"].clip(lower=1)
    zs_v["dest_pu_do_ratio"] = zs_v["_w_pdr"] / zs_v["trips"].clip(lower=1)
    zs_v = zs_v.drop(columns=["_w_dpd", "_w_pdr"])

    # Combine uber + lyft into 'all'
    zs_all = zs_raw.groupby(["bdate", "shift", "pu_id"], as_index=False)[sum_cols + ["_w_dpd", "_w_pdr"]].sum()
    zs_all["vendor"] = "all"
    zs_all["dest_pu_demand"] = zs_all["_w_dpd"] / zs_all["trips"].clip(lower=1)
    zs_all["dest_pu_do_ratio"] = zs_all["_w_pdr"] / zs_all["trips"].clip(lower=1)
    zs_all = zs_all.drop(columns=["_w_dpd", "_w_pdr"])
    zs = pd.concat([zs_all, zs_v], ignore_index=True)

    # Compute derived metrics on zone_shift
    zs["defl"] = zs["bdate"].map(pay_deflator)
    zs["earn"] = zs["sum_pay"] + zs["sum_tips"]
    zs["pay_hr_nom"] = zs["earn"] / (zs["sum_time"] / 3600.0).clip(lower=0.01)
    zs["pay_hr_real"] = zs["pay_hr_nom"] / zs["defl"]
    zs["pay_mile_nom"] = zs["earn"] / zs["sum_miles"].clip(lower=0.1)
    zs["pay_mile_real"] = zs["pay_mile_nom"] / zs["defl"]
    zs["avg_earn"] = zs["earn"] / zs["trips"].clip(lower=1)
    zs["tip_rate"] = zs["sum_tips"] / zs["sum_pay"].clip(lower=0.01)
    zs["tip_share"] = zs["tip_trips"] / zs["trips"].clip(lower=1)
    zs["take_rate"] = ((zs["sum_fare"] - zs["sum_pay_for_take"]) / zs["sum_fare"].clip(lower=1.0)).clip(-0.5, 0.8)
    zs["wait_sec"] = zs["sum_wait_sec"] / zs["wait_trips"].clip(lower=1)
    zs["speed_mph"] = zs["sum_miles"] / (zs["sum_time"] / 3600.0).clip(lower=0.01)
    zs["airport_share"] = zs["airport_trips"] / zs["trips"].clip(lower=1)
    zs["long_share"] = zs["long_trips"] / zs["trips"].clip(lower=1)

    # Zone × shift backhaul normalization (using log demand + destination pu/do balance)
    zs_all_only = zs[zs["vendor"] == "all"].copy()
    bh_raw_all = np.log1p(zs_all_only["dest_pu_demand"]) * 0.65 + zs_all_only["dest_pu_do_ratio"].clip(0, 2.5) * 1.4
    bh_lo, bh_hi = float(np.percentile(bh_raw_all, 3)), float(np.percentile(bh_raw_all, 97))
    zs["bh_raw"] = np.log1p(zs["dest_pu_demand"]) * 0.65 + zs["dest_pu_do_ratio"].clip(0, 2.5) * 1.4
    zs["backhaul"] = pnorm(zs["bh_raw"], bh_lo, bh_hi)

    # Zone × shift global scoring bounds (computed on vendor='all', trips>=15 for stability)
    z_ref = zs_all_only[zs_all_only["trips"] >= 15]
    # Also save zone-specific baseline trips per (pu_id, shift) for "demand vs self" view
    zone_base_df = zs_all_only.groupby(["pu_id", "shift"], as_index=False).agg(
        base_trips=("trips", "median"),
        base_pay_hr=("pay_hr_real", "median"),
        base_pay_mile=("pay_mile_real", "median"),
        base_wait=("wait_sec", "median"),
        base_speed=("speed_mph", "median"),
    )
    zone_baselines: Dict[str, Dict[str, float]] = {}
    for _, row in zone_base_df.iterrows():
        key = f"{int(row['pu_id'])}_{row['shift']}"
        zone_baselines[key] = {
            "n": r2(row["base_trips"], 1),
            "phr": r2(row["base_pay_hr"], 2),
            "pmr": r2(row["base_pay_mile"], 2),
        }

    # Global zone×shift normalization bounds (robust p3..p97)
    z_bounds = {
        "log_trips": [r2(np.percentile(np.log1p(z_ref["trips"]), 5), 3), r2(np.percentile(np.log1p(z_ref["trips"]), 98), 3)],
        "pay_hr_real": [r2(np.percentile(z_ref["pay_hr_real"], 3), 2), r2(np.percentile(z_ref["pay_hr_real"], 97), 2)],
        "pay_hr_nom": [r2(np.percentile(z_ref["pay_hr_nom"], 3), 2), r2(np.percentile(z_ref["pay_hr_nom"], 97), 2)],
        "pay_mile_real": [r2(np.percentile(z_ref["pay_mile_real"], 3), 2), r2(np.percentile(z_ref["pay_mile_real"], 97), 2)],
        "pay_mile_nom": [r2(np.percentile(z_ref["pay_mile_nom"], 3), 2), r2(np.percentile(z_ref["pay_mile_nom"], 97), 2)],
        "tip_rate": [r2(np.percentile(z_ref["tip_rate"], 3), 4), r2(np.percentile(z_ref["tip_rate"], 97), 4)],
        "speed_mph": [r2(np.percentile(z_ref["speed_mph"], 3), 2), r2(np.percentile(z_ref["speed_mph"], 97), 2)],
        "wait_sec": [r2(np.percentile(z_ref["wait_sec"], 3), 1), r2(np.percentile(z_ref["wait_sec"], 97), 1)],
        "bh_raw": [r2(bh_lo, 4), r2(bh_hi, 4)],
    }

    # ------------------------------------------------------------------
    # 2. Daily & Shift Citywide Aggregation
    # ------------------------------------------------------------------
    print("Building daily & shift citywide tables...")
    # Shift citywide
    shift_w = zs.copy()
    shift_w["_w_bh"] = shift_w["backhaul"] * shift_w["trips"]
    shift_city = shift_w.groupby(["bdate", "shift", "vendor"], as_index=False)[sum_cols + ["_w_bh"]].sum()
    shift_city["defl"] = shift_city["bdate"].map(pay_deflator)
    shift_city["earn"] = shift_city["sum_pay"] + shift_city["sum_tips"]
    shift_city["pay_hr_nom"] = shift_city["earn"] / (shift_city["sum_time"] / 3600.0).clip(lower=0.01)
    shift_city["pay_hr_real"] = shift_city["pay_hr_nom"] / shift_city["defl"]
    shift_city["pay_mile_nom"] = shift_city["earn"] / shift_city["sum_miles"].clip(lower=0.1)
    shift_city["pay_mile_real"] = shift_city["pay_mile_nom"] / shift_city["defl"]
    shift_city["avg_earn"] = shift_city["earn"] / shift_city["trips"].clip(lower=1)
    shift_city["tip_rate"] = shift_city["sum_tips"] / shift_city["sum_pay"].clip(lower=0.01)
    shift_city["tip_share"] = shift_city["tip_trips"] / shift_city["trips"].clip(lower=1)
    shift_city["take_rate"] = ((shift_city["sum_fare"] - shift_city["sum_pay_for_take"]) / shift_city["sum_fare"].clip(lower=1.0)).clip(-0.5, 0.8)
    shift_city["wait_sec"] = shift_city["sum_wait_sec"] / shift_city["wait_trips"].clip(lower=1)
    shift_city["speed_mph"] = shift_city["sum_miles"] / (shift_city["sum_time"] / 3600.0).clip(lower=0.01)
    shift_city["backhaul"] = shift_city["_w_bh"] / shift_city["trips"].clip(lower=1)
    shift_city["airport_share"] = shift_city["airport_trips"] / shift_city["trips"].clip(lower=1)
    shift_city["long_share"] = shift_city["long_trips"] / shift_city["trips"].clip(lower=1)

    def robust_stats(ser: pd.Series) -> List[float]:
        med = float(ser.median())
        iqr_std = float((np.percentile(ser, 75) - np.percentile(ser, 25)) / 1.349)
        if iqr_std < 1e-5:
            iqr_std = float(ser.std()) or 1.0
        return [med, iqr_std]

    # Normalize shift scores using robust z-score (center=54, scale=17.5)
    s_ref = shift_city[shift_city["vendor"] == "all"]
    s_bounds = {}
    for col in ("trips", "pay_hr_real", "pay_hr_nom", "pay_mile_real", "pay_mile_nom", "backhaul", "tip_rate", "speed_mph", "wait_sec"):
        s_bounds[col] = robust_stats(s_ref[col])

    # Daily citywide
    day_w = zs.copy()
    day_w["_w_bh"] = day_w["backhaul"] * day_w["trips"]
    daily = day_w.groupby(["bdate", "vendor"], as_index=False)[sum_cols + ["_w_bh"]].sum()
    daily["defl"] = daily["bdate"].map(pay_deflator)
    daily["earn"] = daily["sum_pay"] + daily["sum_tips"]
    daily["pay_hr_nom"] = daily["earn"] / (daily["sum_time"] / 3600.0).clip(lower=0.01)
    daily["pay_hr_real"] = daily["pay_hr_nom"] / daily["defl"]
    daily["pay_mile_nom"] = daily["earn"] / daily["sum_miles"].clip(lower=0.1)
    daily["pay_mile_real"] = daily["pay_mile_nom"] / daily["defl"]
    daily["avg_earn"] = daily["earn"] / daily["trips"].clip(lower=1)
    daily["tip_rate"] = daily["sum_tips"] / daily["sum_pay"].clip(lower=0.01)
    daily["tip_share"] = daily["tip_trips"] / daily["trips"].clip(lower=1)
    daily["take_rate"] = ((daily["sum_fare"] - daily["sum_pay_for_take"]) / daily["sum_fare"].clip(lower=1.0)).clip(-0.5, 0.8)
    daily["wait_sec"] = daily["sum_wait_sec"] / daily["wait_trips"].clip(lower=1)
    daily["speed_mph"] = daily["sum_miles"] / (daily["sum_time"] / 3600.0).clip(lower=0.01)
    daily["backhaul"] = daily["_w_bh"] / daily["trips"].clip(lower=1)
    daily["airport_share"] = daily["airport_trips"] / daily["trips"].clip(lower=1)
    daily["long_share"] = daily["long_trips"] / daily["trips"].clip(lower=1)
    daily["cbd_fee_total"] = daily["sum_cbd_fee"]

    # Score daily citywide using robust z-score on vendor='all' (trips uses each vendor's own scale)
    d_ref = daily[daily["vendor"] == "all"].copy()
    d_bounds_vendor = {}
    for v in ("all", "uber", "lyft"):
        sub = daily[daily["vendor"] == v]
        d_bounds_vendor[v] = {
            "trips": robust_stats(sub["trips"]),
            "pay_hr_real": robust_stats(d_ref["pay_hr_real"]),
            "pay_hr_nom": robust_stats(d_ref["pay_hr_nom"]),
            "pay_mile_real": robust_stats(d_ref["pay_mile_real"]),
            "pay_mile_nom": robust_stats(d_ref["pay_mile_nom"]),
            "backhaul": robust_stats(d_ref["backhaul"]),
            "tip_rate": robust_stats(d_ref["tip_rate"]),
            "speed_mph": robust_stats(d_ref["speed_mph"]),
            "wait_sec": robust_stats(d_ref["wait_sec"]),
        }

    def attach_scores(df: pd.DataFrame, bounds_map: Dict[str, Dict[str, List[float]]]) -> pd.DataFrame:
        out_parts = []
        bal_w = WEIGHT_PRESETS["balanced"]["weights"]
        for v, g in df.groupby("vendor"):
            g = g.copy()
            b = bounds_map[v]
            c_dem = rz_norm(g["trips"], *b["trips"], center=55.0, scale=28.0)
            c_phr = rz_norm(g["pay_hr_real"], *b["pay_hr_real"], center=55.0, scale=28.0)
            c_phn = rz_norm(g["pay_hr_nom"], *b["pay_hr_nom"], center=55.0, scale=28.0)
            c_pmr = rz_norm(g["pay_mile_real"], *b["pay_mile_real"], center=55.0, scale=25.0)
            c_pmn = rz_norm(g["pay_mile_nom"], *b["pay_mile_nom"], center=55.0, scale=25.0)
            c_bh = rz_norm(g["backhaul"], *b["backhaul"], center=55.0, scale=22.0)
            c_tip = rz_norm(g["tip_rate"], *b["tip_rate"], center=55.0, scale=22.0)
            # Efficiency balances traffic speed (65%) and healthy demand tightness/wait time sweet-spot (35%)
            c_spd = rz_norm(g["speed_mph"], *b["speed_mph"], center=55.0, scale=22.0)
            c_wait = rz_norm(g["wait_sec"], *b["wait_sec"], center=55.0, scale=22.0)
            c_eff = (c_spd * 0.65 + (100.0 - (c_wait - 58.0).abs() * 0.9).clip(10, 99) * 0.35).clip(4, 99)

            g["c_demand"] = c_dem
            g["c_pay_hr"] = c_phr
            g["c_pay_hr_nom"] = c_phn
            g["c_pay_mile"] = c_pmr
            g["c_pay_mile_nom"] = c_pmn
            g["c_backhaul"] = c_bh
            g["c_tip"] = c_tip
            g["c_efficiency"] = c_eff
            g["idx"] = compute_weighted(
                {"demand": c_dem, "pay_hr": c_phr, "pay_mile": c_pmr, "backhaul": c_bh, "tip": c_tip, "efficiency": c_eff},
                bal_w,
            )
            g["idx_nom"] = compute_weighted(
                {"demand": c_dem, "pay_hr": c_phn, "pay_mile": c_pmn, "backhaul": c_bh, "tip": c_tip, "efficiency": c_eff},
                bal_w,
            )
            out_parts.append(g)
        return pd.concat(out_parts, ignore_index=True)

    daily = attach_scores(daily, d_bounds_vendor)

    s_bounds_vendor = {}
    for v in ("all", "uber", "lyft"):
        sub = shift_city[shift_city["vendor"] == v]
        s_bounds_vendor[v] = {**s_bounds, "trips": robust_stats(sub["trips"])}
    shift_city = attach_scores(shift_city, s_bounds_vendor)

    # Merge calendar & weather onto daily
    daily_all = daily[daily["vendor"] == "all"].merge(weather_daily, on="bdate", how="left")
    cal_df = pd.DataFrame(list(cal_map.values())).rename(columns={"date": "bdate"})
    daily_all = daily_all.merge(cal_df, on="bdate", how="left").sort_values("bdate").reset_index(drop=True)

    # Compute DOW non-holiday baselines
    normal_mask = (~daily_all["is_holiday"].fillna(False)) & (~daily_all["has_major_event"].fillna(False))
    dow_base_df = daily_all[normal_mask].groupby("dow", as_index=False).agg(
        base_idx=("idx", "mean"),
        base_n=("trips", "mean"),
        base_ph=("pay_hr_real", "mean"),
        base_pm=("pay_mile_real", "mean"),
        base_wt=("wait_sec", "mean"),
        base_sp=("speed_mph", "mean"),
        base_tr=("tip_rate", "mean"),
    )
    dow_base_map = {int(r["dow"]): r for _, r in dow_base_df.iterrows()}

    # ------------------------------------------------------------------
    # 3. Factor Attribution Model (Ridge + HistGradientBoosting)
    # ------------------------------------------------------------------
    print("Training attribution models (Ridge + HistGradientBoosting)...")
    feat_df = daily_all.copy()
    feat_df["is_rain_light"] = ((feat_df["precip_mm"] >= 1.5) & (feat_df["precip_mm"] < 12.0) & (feat_df["snow_cm"] < 1.0)).astype(float)
    feat_df["is_rain_heavy"] = ((feat_df["precip_mm"] >= 12.0) & (feat_df["snow_cm"] < 1.0)).astype(float)
    feat_df["is_snow"] = (feat_df["snow_cm"] >= 1.0).astype(float)
    feat_df["is_cold"] = (feat_df["temp_c_avg"] <= 2.0).astype(float)
    feat_df["is_hot"] = (feat_df["temp_c_max"] >= 30.0).astype(float)
    feat_df["is_windy"] = (feat_df["wind_max_mph"] >= 34.0).astype(float)
    feat_df["is_tue"] = (feat_df["dow"] == 1).astype(float)
    feat_df["is_wed"] = (feat_df["dow"] == 2).astype(float)
    feat_df["is_thu"] = (feat_df["dow"] == 3).astype(float)
    feat_df["is_fri"] = (feat_df["dow"] == 4).astype(float)
    feat_df["is_sat"] = (feat_df["dow"] == 5).astype(float)
    feat_df["is_sun"] = (feat_df["dow"] == 6).astype(float)
    feat_df["is_post_cbd"] = (feat_df["bdate"] >= "2025-01-05").astype(float)
    feat_df["is_post_2025_pay"] = (feat_df["bdate"] >= "2025-08-01").astype(float)
    feat_df["is_winter_season"] = feat_df["month"].isin([1, 2]).astype(float)
    feat_df["is_summer"] = feat_df["month"].isin([7, 8]).astype(float)
    feat_df["is_holiday_f"] = feat_df["is_holiday"].fillna(False).astype(float)
    feat_df["is_hol_eve_f"] = feat_df["is_holiday_eve"].fillna(False).astype(float)
    feat_df["has_event_f"] = feat_df["has_major_event"].fillna(False).astype(float)
    feat_df["school_brk_f"] = feat_df["is_school_break"].fillna(False).astype(float)
    feat_df["hol_season_f"] = feat_df["is_holiday_season"].fillna(False).astype(float)
    feat_df["payday_f"] = feat_df["is_payday"].fillna(False).astype(float)
    feat_df["is_ny_eve"] = (feat_df["holiday"] == "跨年夜 NYE").astype(float)
    feat_df["is_thanksgiving"] = (feat_df["holiday"] == "感恩节 Thanksgiving").astype(float)
    feat_df["is_christmas"] = (feat_df["holiday"] == "圣诞节 Christmas").astype(float)
    feat_df["is_us_open"] = feat_df["tags"].apply(lambda t: 1.0 if any("US Open" in x for x in (t or [])) else 0.0)
    feat_df["is_unga"] = feat_df["tags"].apply(lambda t: 1.0 if any("UNGA" in x for x in (t or [])) else 0.0)

    # Model target = idx relative to mean (gives crisp, exact additive decomposition!)
    FEATURE_SPECS = [
        ("is_rain_light", "降雨"),
        ("is_rain_heavy", "暴雨"),
        ("is_snow", "降雪"),
        ("is_cold", "低温严寒"),
        ("is_hot", "高温酷热"),
        ("is_windy", "大风"),
        ("is_tue", "周二效应"),
        ("is_wed", "周三效应"),
        ("is_thu", "周四效应"),
        ("is_fri", "周五效应"),
        ("is_sat", "周六效应"),
        ("is_sun", "周日效应"),
        ("is_holiday_f", "联邦假日"),
        ("is_hol_eve_f", "节日前夜"),
        ("is_ny_eve", "跨年夜 NYE"),
        ("is_thanksgiving", "感恩节"),
        ("is_christmas", "圣诞节"),
        ("has_event_f", "城市大活动"),
        ("is_us_open", "美网 US Open"),
        ("is_unga", "联合国大会 UNGA"),
        ("school_brk_f", "学校假期"),
        ("hol_season_f", "年末消费季"),
        ("is_winter_season", "1-2月淡季"),
        ("is_summer", "7-8月暑期"),
        ("payday_f", "发薪日"),
        ("is_post_cbd", "拥堵费政策期"),
        ("is_post_2025_pay", "2025调薪周期"),
    ]
    feat_cols = [c for c, _ in FEATURE_SPECS]
    feat_labels = dict(FEATURE_SPECS)

    # Remove partial final day from training if needed
    train_mask = feat_df["bdate"] < max_date
    X = feat_df.loc[train_mask, feat_cols].values
    y = feat_df.loc[train_mask, "idx"].values
    X_all = feat_df[feat_cols].values

    # Cross-validate Ridge (for clean exact additive attribution) & HistGBT (for non-linear benchmark)
    kf = KFold(n_splits=5, shuffle=True, random_state=42)
    ridge_preds = np.zeros_like(y)
    gbt_preds = np.zeros_like(y)
    for tr_idx, va_idx in kf.split(X):
        rm = Ridge(alpha=5.0)
        rm.fit(X[tr_idx], y[tr_idx])
        ridge_preds[va_idx] = rm.predict(X[va_idx])
        gm = HistGradientBoostingRegressor(max_depth=4, learning_rate=0.06, max_iter=200, random_state=42)
        gm.fit(X[tr_idx], y[tr_idx])
        gbt_preds[va_idx] = gm.predict(X[va_idx])

    ridge_r2 = float(r2_score(y, ridge_preds))
    ridge_mae = float(mean_absolute_error(y, ridge_preds))
    gbt_r2 = float(r2_score(y, gbt_preds))
    gbt_mae = float(mean_absolute_error(y, gbt_preds))
    print(f"Attribution CV -> Ridge R2={ridge_r2:.3f}, MAE={ridge_mae:.2f} | GBT R2={gbt_r2:.3f}, MAE={gbt_mae:.2f}")

    ridge_full = Ridge(alpha=5.0).fit(X, y)
    base_intercept = float(ridge_full.intercept_)
    coefs = ridge_full.coef_

    gbt_full = HistGradientBoostingRegressor(max_depth=4, learning_rate=0.06, max_iter=200, random_state=42).fit(X, y)
    perm = permutation_importance(gbt_full, X, y, n_repeats=8, random_state=42)

    feature_importance = []
    for i, (col, label) in enumerate(FEATURE_SPECS):
        feature_importance.append({
            "key": col,
            "label": label,
            "coef": r2(coefs[i], 2),
            "perm_importance": r2(perm.importances_mean[i], 4),
            "freq": int(feat_df[col].sum()),
        })
    feature_importance.sort(key=lambda x: abs(x["coef"]), reverse=True)

    # Build per-day exact additive attribution array
    attr_by_date: Dict[str, List[Dict[str, Any]]] = {}
    for row_idx, bd in enumerate(feat_df["bdate"].values):
        actual = float(feat_df.iloc[row_idx]["idx"])
        items = [{"k": "周一基准线", "v": r2(base_intercept, 1)}]
        pred = base_intercept
        contribs = []
        for i, (col, label) in enumerate(FEATURE_SPECS):
            val = float(X_all[row_idx, i])
            if val != 0.0:
                delta = val * float(coefs[i])
                pred += delta
                if abs(delta) >= 0.4:
                    contribs.append((label, delta))
        contribs.sort(key=lambda x: abs(x[1]), reverse=True)
        for label, delta in contribs:
            items.append({"k": label, "v": r2(delta, 1)})
        resid = actual - pred
        if abs(resid) >= 0.3:
            items.append({"k": "拥堵/供需/其他", "v": r2(resid, 1)})
        attr_by_date[str(bd)] = items

    # ------------------------------------------------------------------
    # 4. Load hour_region parquets for 24h curves & DOW hourly baselines
    # ------------------------------------------------------------------
    print("Loading hour_region parquets...")
    hr_raw = con.execute(f"""
        SELECT
            CAST(bdate AS VARCHAR) AS bdate,
            hour, vendor, region,
            trips, sum_pay, sum_tips, sum_miles, sum_time,
            sum_wait_sec, wait_trips, sum_fare, sum_pay_for_take,
            long_trips, airport_trips
        FROM read_parquet('{hr_glob}')
        WHERE CAST(bdate AS VARCHAR) BETWEEN '{min_date}' AND '{max_date}'
    """).df()

    hr_cols = ["trips", "sum_pay", "sum_tips", "sum_miles", "sum_time", "sum_wait_sec", "wait_trips", "sum_fare", "sum_pay_for_take", "long_trips", "airport_trips"]
    hr_v = hr_raw.groupby(["bdate", "hour", "vendor", "region"], as_index=False)[hr_cols].sum()
    hr_all = hr_raw.groupby(["bdate", "hour", "region"], as_index=False)[hr_cols].sum()
    hr_all["vendor"] = "all"
    hr = pd.concat([hr_all, hr_v], ignore_index=True)

    # Add citywide aggregate row ('city')
    hr_city = hr.groupby(["bdate", "hour", "vendor"], as_index=False)[hr_cols].sum()
    hr_city["region"] = "city"
    hr = pd.concat([hr, hr_city], ignore_index=True)

    # Compute hourly DOW baseline for vendor in (all, uber, lyft)
    hr_city_only = hr[hr["region"] == "city"].copy()
    hr_city_only["defl"] = hr_city_only["bdate"].map(pay_deflator)
    hr_city_only["dow"] = pd.to_datetime(hr_city_only["bdate"]).dt.day_of_week
    hr_city_only["earn"] = hr_city_only["sum_pay"] + hr_city_only["sum_tips"]
    hr_city_only["ph"] = hr_city_only["earn"] / (hr_city_only["sum_time"] / 3600.0).clip(lower=0.01) / hr_city_only["defl"]
    hr_city_only["pm"] = hr_city_only["earn"] / hr_city_only["sum_miles"].clip(lower=0.1) / hr_city_only["defl"]
    hr_city_only["sp"] = hr_city_only["sum_miles"] / (hr_city_only["sum_time"] / 3600.0).clip(lower=0.01)
    hr_city_only["wt"] = hr_city_only["sum_wait_sec"] / hr_city_only["wait_trips"].clip(lower=1)
    hr_city_only["tr"] = hr_city_only["sum_tips"] / hr_city_only["sum_pay"].clip(lower=0.01)

    hourly_dow_baseline: Dict[str, Dict[str, List[Dict[str, float]]]] = {}
    h_bounds = {}
    h_all_ref = hr_city_only[hr_city_only["vendor"] == "all"]
    for col in ("trips", "ph", "pm", "sp", "wt", "tr"):
        h_bounds[col] = [r2(np.percentile(h_all_ref[col], 2), 3), r2(np.percentile(h_all_ref[col], 98), 3)]

    for v in ("all", "uber", "lyft"):
        sub = hr_city_only[hr_city_only["vendor"] == v]
        vt_lo, vt_hi = float(np.percentile(sub["trips"], 2)), float(np.percentile(sub["trips"], 98))
        hourly_dow_baseline[v] = {}
        for dow_i in range(7):
            dg = sub[sub["dow"] == dow_i].groupby("hour", as_index=False).agg(
                trips=("trips", "mean"),
                ph=("ph", "mean"),
                pm=("pm", "mean"),
                sp=("sp", "mean"),
                wt=("wt", "mean"),
                tr=("tr", "mean"),
            ).set_index("hour")
            arr = []
            for h in BIZ_HOURS:
                if h in dg.index:
                    r = dg.loc[h]
                    c_d = max(0, min(100, (r["trips"] - vt_lo) / max(vt_hi - vt_lo, 1) * 100))
                    c_ph = max(0, min(100, (r["ph"] - h_bounds["ph"][0]) / max(h_bounds["ph"][1] - h_bounds["ph"][0], 0.1) * 100))
                    c_pm = max(0, min(100, (r["pm"] - h_bounds["pm"][0]) / max(h_bounds["pm"][1] - h_bounds["pm"][0], 0.1) * 100))
                    c_tr = max(0, min(100, (r["tr"] - h_bounds["tr"][0]) / max(h_bounds["tr"][1] - h_bounds["tr"][0], 0.01) * 100))
                    c_sp = max(0, min(100, (r["sp"] - h_bounds["sp"][0]) / max(h_bounds["sp"][1] - h_bounds["sp"][0], 0.1) * 100))
                    approx_idx = c_d * 0.34 + c_ph * 0.28 + c_pm * 0.16 + c_tr * 0.11 + c_sp * 0.11
                    arr.append({
                        "h": h,
                        "n": int(round(r["trips"])),
                        "ph": r2(r["ph"], 2),
                        "pm": r2(r["pm"], 2),
                        "sp": r2(r["sp"], 1),
                        "wt": r2(r["wt"], 0),
                        "tr": r2(r["tr"], 4),
                        "idx": r2(approx_idx, 1),
                    })
                else:
                    arr.append({"h": h, "n": 0, "ph": 0, "pm": 0, "sp": 0, "wt": 0, "tr": 0, "idx": 0})
            hourly_dow_baseline[v][str(dow_i)] = arr

    # ------------------------------------------------------------------
    # 5. Export meta.json
    # ------------------------------------------------------------------
    print("Exporting meta.json...")
    zones_list = get_zone_lookup()
    # Compute centroid lat/lng from generated taxi_zones.geojson
    gj = json.loads((WEB_PUBLIC_DATA_DIR / "taxi_zones.geojson").read_text(encoding="utf-8"))
    geo_props = {f["properties"]["id"]: f["properties"] for f in gj["features"]}
    zones_meta = []
    for z in zones_list:
        gp = geo_props.get(z["id"], {})
        zones_meta.append({
            **z,
            "lat": gp.get("lat", 40.75),
            "lng": gp.get("lng", -73.98),
        })
    # Add 265 Outside NYC for OD labels
    zones_meta.append({
        "id": 265,
        "name": "Outside of NYC (NJ/LI/Westchester)",
        "borough": "Outside",
        "region": "outside",
        "is_cbd": False,
        "is_airport": False,
        "lat": 40.75,
        "lng": -74.15,
    })

    all_totals = daily[daily["vendor"] == "all"]["trips"].sum()
    uber_totals = daily[daily["vendor"] == "uber"]["trips"].sum()
    lyft_totals = daily[daily["vendor"] == "lyft"]["trips"].sum()

    meta_obj = {
        "range": {
            "start": min_date,
            "end": max_date,
            "months": months,
            "total_days": int(daily["bdate"].nunique()),
            "total_trips": int(all_totals),
            "uber_trips": int(uber_totals),
            "lyft_trips": int(lyft_totals),
        },
        "biz_hours": BIZ_HOURS,
        "shifts": SHIFT_DEFS,
        "slots": SLOT_DEFS,
        "regions": MACRO_REGIONS,
        "zones": zones_meta,
        "policies": POLICY_MILESTONES,
        "presets": WEIGHT_PRESETS,
        "weather_meta": WEATHER_META,
        "zone_bounds": z_bounds,
        "zone_baselines": zone_baselines,
        "hour_bounds": h_bounds,
        "day_bounds": {v: {k: [r2(a, 4), r2(b, 4)] for k, (a, b) in bm.items()} for v, bm in d_bounds_vendor.items()},
        "model_metrics": {
            "ridge_r2": r2(ridge_r2, 3),
            "ridge_mae": r2(ridge_mae, 2),
            "gbt_r2": r2(gbt_r2, 3),
            "gbt_mae": r2(gbt_mae, 2),
            "base_intercept": r2(base_intercept, 2),
        },
    }
    (WEB_PUBLIC_DATA_DIR / "meta.json").write_text(json.dumps(meta_obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # ------------------------------------------------------------------
    # 6. Export overview.json
    # ------------------------------------------------------------------
    print("Exporting overview.json...")
    # Pre-index shift_city by (bdate, vendor, shift)
    shift_lookup: Dict[tuple, Dict[str, Any]] = {}
    for _, r in shift_city.iterrows():
        shift_lookup[(r["bdate"], r["vendor"], r["shift"])] = {
            "n": int(r["trips"]),
            "ph": r2(r["pay_hr_real"], 2),
            "phn": r2(r["pay_hr_nom"], 2),
            "pm": r2(r["pay_mile_real"], 2),
            "pmn": r2(r["pay_mile_nom"], 2),
            "tr": r2(r["tip_rate"], 4),
            "wt": r2(r["wait_sec"], 0),
            "sp": r2(r["speed_mph"], 1),
            "bh": r2(r["backhaul"], 1),
            "tk": r2(r["take_rate"], 4),
            "ar": r2(r["airport_share"], 4),
            "idx": r2(r["idx"], 1),
            "idx_nom": r2(r["idx_nom"], 1),
            "grade": score_to_grade(float(r["idx"])),
            "comps": [r2(r["c_demand"], 1), r2(r["c_pay_hr"], 1), r2(r["c_pay_mile"], 1), r2(r["c_backhaul"], 1), r2(r["c_tip"], 1), r2(r["c_efficiency"], 1)],
            "comps_nom": [r2(r["c_demand"], 1), r2(r["c_pay_hr_nom"], 1), r2(r["c_pay_mile_nom"], 1), r2(r["c_backhaul"], 1), r2(r["c_tip"], 1), r2(r["c_efficiency"], 1)],
        }

    daily_by_dv = {(r["bdate"], r["vendor"]): r for _, r in daily.iterrows()}
    wd_map = {r["bdate"]: r for _, r in weather_daily.iterrows()}

    days_out = []
    for _, row_a in daily_all.iterrows():
        bd = str(row_a["bdate"])
        dow = int(row_a["dow"])
        base = dow_base_map[dow]
        wd = wd_map.get(bd)
        wt_code = str(wd["weather_type"]) if wd is not None else "cloudy"
        wm = WEATHER_META.get(wt_code, WEATHER_META["cloudy"])
        v_obj = {}
        for v in ("all", "uber", "lyft"):
            r = daily_by_dv.get((bd, v))
            if r is None:
                continue
            sh_map = {}
            for sh in ("morning", "afternoon", "evening"):
                if (bd, v, sh) in shift_lookup:
                    sh_map[sh] = shift_lookup[(bd, v, sh)]
            v_obj[v] = {
                "n": int(r["trips"]),
                "pay": r2(r["sum_pay"], 0),
                "tips": r2(r["sum_tips"], 0),
                "ph": r2(r["pay_hr_real"], 2),
                "phn": r2(r["pay_hr_nom"], 2),
                "pm": r2(r["pay_mile_real"], 2),
                "pmn": r2(r["pay_mile_nom"], 2),
                "ap": r2(r["avg_earn"], 2),
                "tr": r2(r["tip_rate"], 4),
                "tf": r2(r["tip_share"], 4),
                "tk": r2(r["take_rate"], 4),
                "wt": r2(r["wait_sec"], 0),
                "sp": r2(r["speed_mph"], 1),
                "bh": r2(r["backhaul"], 1),
                "ar": r2(r["airport_share"], 4),
                "lr": r2(r["long_share"], 4),
                "cbd_fee": r2(r["cbd_fee_total"], 0),
                "idx": r2(r["idx"], 1),
                "idx_nom": r2(r["idx_nom"], 1),
                "idx_rel": r2(float(r["idx"]) - float(base["base_idx"]), 1),
                "grade": score_to_grade(float(r["idx"])),
                "comps": [r2(r["c_demand"], 1), r2(r["c_pay_hr"], 1), r2(r["c_pay_mile"], 1), r2(r["c_backhaul"], 1), r2(r["c_tip"], 1), r2(r["c_efficiency"], 1)],
                "comps_nom": [r2(r["c_demand"], 1), r2(r["c_pay_hr_nom"], 1), r2(r["c_pay_mile_nom"], 1), r2(r["c_backhaul"], 1), r2(r["c_tip"], 1), r2(r["c_efficiency"], 1)],
                "sh": sh_map,
            }

        cm = cal_map[bd]
        days_out.append({
            "d": bd,
            "ym": bd[:7],
            "dow": dow,
            "w": {
                "type": wt_code,
                "label": wm["label"],
                "icon": wm["icon"],
                "tmin": wd["temp_c_min"] if wd is not None else 10,
                "tmax": wd["temp_c_max"] if wd is not None else 18,
                "tavg": wd["temp_c_avg"] if wd is not None else 14,
                "fmin": wd["feels_c_min"] if wd is not None else 10,
                "fmax": wd["feels_c_max"] if wd is not None else 18,
                "precip": wd["precip_mm"] if wd is not None else 0,
                "snow": wd["snow_cm"] if wd is not None else 0,
                "wind": wd["wind_max_mph"] if wd is not None else 10,
                "rain_hrs": int(wd["rain_hrs"]) if wd is not None else 0,
                "snow_hrs": int(wd["snow_hrs"]) if wd is not None else 0,
                "jfk_bad": int(wd["jfk_bad_hrs"]) if wd is not None else 0,
            },
            "tags": cm["tags"],
            "hol": 1 if cm["is_holiday"] else 0,
            "eve": 1 if cm["is_holiday_eve"] else 0,
            "evt": 1 if cm["has_major_event"] else 0,
            "brk": 1 if cm["is_school_break"] else 0,
            "lw": 1 if cm["is_long_weekend"] else 0,
            "pd": 1 if cm["is_payday"] else 0,
            "partial": 1 if bd == max_date else 0,
            "defl": r2(pay_deflator(bd), 4),
            "attr": attr_by_date.get(bd, []),
            "v": v_obj,
        })

    dow_baseline_out = {
        str(k): {
            "idx": r2(v["base_idx"], 1),
            "n": int(round(v["base_n"])),
            "ph": r2(v["base_ph"], 2),
            "pm": r2(v["base_pm"], 2),
            "wt": r2(v["base_wt"], 0),
            "sp": r2(v["base_sp"], 1),
            "tr": r2(v["base_tr"], 4),
        }
        for k, v in dow_base_map.items()
    }
    overview_obj = {
        "days": days_out,
        "dow_baseline": dow_baseline_out,
        "hourly_dow_baseline": hourly_dow_baseline,
    }
    ov_str = json.dumps(overview_obj, ensure_ascii=False, separators=(",", ":"))
    (WEB_PUBLIC_DATA_DIR / "overview.json").write_text(ov_str, encoding="utf-8")
    print(f"Wrote overview.json ({len(ov_str) / 1024:.1f} KB)")

    # ------------------------------------------------------------------
    # 7. Export monthly lazy shards: zones/YYYY-MM.json & hours/YYYY-MM.json
    # ------------------------------------------------------------------
    zones_dir = WEB_PUBLIC_DATA_DIR / "zones"
    hours_dir = WEB_PUBLIC_DATA_DIR / "hours"
    zones_dir.mkdir(parents=True, exist_ok=True)
    hours_dir.mkdir(parents=True, exist_ok=True)

    if not args.skip_shards:
        print("Loading top-3 OD destinations...")
        od_df = con.execute(f"""
            WITH merged AS (
                SELECT
                    CAST(bdate AS VARCHAR) AS bdate,
                    shift, pu_id, do_id,
                    SUM(trips)::INTEGER AS trips,
                    SUM(trips * avg_earn) / GREATEST(SUM(trips), 1) AS avg_earn
                FROM read_parquet('{od_glob}')
                WHERE CAST(bdate AS VARCHAR) BETWEEN '{min_date}' AND '{max_date}'
                GROUP BY 1, 2, 3, 4
            )
            SELECT bdate, shift, pu_id, do_id, trips, ROUND(avg_earn, 2) AS avg_earn
            FROM merged
            WHERE trips >= 3
            QUALIFY ROW_NUMBER() OVER (PARTITION BY bdate, shift, pu_id ORDER BY trips DESC) <= 3
            ORDER BY bdate, shift, pu_id, trips DESC
        """).df()

        zs["ym"] = zs["bdate"].str[:7]
        hr["ym"] = hr["bdate"].str[:7]
        od_df["ym"] = od_df["bdate"].str[:7]

        print(f"Exporting {len(months)} monthly shards (zones/ & hours/)...")
        total_z_mb = 0.0
        total_h_mb = 0.0
        for ym in months:
            # Zones shard
            zsub = zs[zs["ym"] == ym]
            odsub = od_df[od_df["ym"] == ym]
            z_out: Dict[str, Any] = {}
            for (bd, sh, v), grp in zsub.groupby(["bdate", "shift", "vendor"]):
                d_dict = z_out.setdefault(bd, {})
                s_dict = d_dict.setdefault(sh, {})
                rows_arr = []
                for r in grp.itertuples(index=False):
                    rows_arr.append([
                        int(r.pu_id),
                        int(r.trips),
                        round(float(r.pay_hr_real), 2),
                        round(float(r.pay_hr_nom), 2),
                        round(float(r.pay_mile_real), 2),
                        round(float(r.pay_mile_nom), 2),
                        round(float(r.avg_earn), 2),
                        round(float(r.tip_rate), 4),
                        round(float(r.wait_sec), 0),
                        round(float(r.speed_mph), 1),
                        round(float(r.bh_raw), 3),
                        round(float(r.backhaul), 1),
                        round(float(r.take_rate), 3),
                        round(float(r.airport_share), 3),
                        round(float(r.long_share), 3),
                        int(r.do_trips),
                    ])
                s_dict[v] = rows_arr

            od_out: Dict[str, Any] = {}
            for (bd, sh, pu), grp in odsub.groupby(["bdate", "shift", "pu_id"]):
                od_out.setdefault(bd, {}).setdefault(sh, {})[str(int(pu))] = [
                    [int(r.do_id), int(r.trips), round(float(r.avg_earn), 1)]
                    for r in grp.itertuples(index=False)
                ]

            z_str = json.dumps({"z": z_out, "od": od_out}, separators=(",", ":"))
            (zones_dir / f"{ym}.json").write_text(z_str, encoding="utf-8")
            total_z_mb += len(z_str) / 1e6

            # Hours shard (in BIZ_HOURS order 5..23, 0..4)
            hsub = hr[hr["ym"] == ym]
            h_idx_map = {h: idx for idx, h in enumerate(BIZ_HOURS)}
            h_out: Dict[str, Any] = {}
            for (bd, v, reg), grp in hsub.groupby(["bdate", "vendor", "region"]):
                arr = [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] for _ in range(24)]
                for r in grp.itertuples(index=False):
                    pos = h_idx_map[int(r.hour)]
                    arr[pos] = [
                        int(r.trips),
                        round(float(r.sum_pay), 1),
                        round(float(r.sum_tips), 1),
                        round(float(r.sum_miles), 1),
                        int(round(float(r.sum_time))),
                        int(round(float(r.sum_wait_sec))),
                        int(r.wait_trips),
                        round(float(r.sum_fare), 1),
                        round(float(r.sum_pay_for_take), 1),
                        int(r.long_trips),
                        int(r.airport_trips),
                    ]
                h_out.setdefault(bd, {}).setdefault(v, {})[reg] = arr
            h_str = json.dumps(h_out, separators=(",", ":"))
            (hours_dir / f"{ym}.json").write_text(h_str, encoding="utf-8")
            total_h_mb += len(h_str) / 1e6

        print(f"Monthly shards written: zones={total_z_mb:.1f} MB total, hours={total_h_mb:.1f} MB total")
    else:
        print("Skipping monthly shards (--skip-shards).")

    # ------------------------------------------------------------------
    # 8. Export lab.json (Weather, Holidays, Top/Bottom, Policy, Regions, Uber vs Lyft)
    # ------------------------------------------------------------------
    print("Building lab.json...")
    clear_base = daily_all[daily_all["weather_type"] == "clear"]["idx"].mean()

    # Weather impact by type
    weather_impact = []
    for wt, g in daily_all.groupby("weather_type"):
        wm = WEATHER_META.get(wt, WEATHER_META["cloudy"])
        weather_impact.append({
            "type": wt,
            "label": wm["label"],
            "icon": wm["icon"],
            "color": wm["color"],
            "days": int(len(g)),
            "idx": r2(g["idx"].mean(), 1),
            "delta": r2(g["idx"].mean() - clear_base, 1),
            "trips": int(round(g["trips"].mean())),
            "ph": r2(g["pay_hr_real"].mean(), 2),
            "pm": r2(g["pay_mile_real"].mean(), 2),
            "sp": r2(g["speed_mph"].mean(), 1),
            "wt": r2(g["wait_sec"].mean(), 0),
            "tr": r2(g["tip_rate"].mean(), 4),
        })
    weather_impact.sort(key=lambda x: x["idx"], reverse=True)

    # Temperature buckets
    temp_bins = [-99, 0, 5, 10, 15, 20, 25, 30, 99]
    temp_labels = ["<0°C", "0-5°C", "5-10°C", "10-15°C", "15-20°C", "20-25°C", "25-30°C", ">30°C"]
    daily_all["temp_bin"] = pd.cut(daily_all["temp_c_avg"], bins=temp_bins, labels=temp_labels)
    temp_curve = []
    for lbl, g in daily_all.groupby("temp_bin", observed=True):
        temp_curve.append({
            "bucket": str(lbl),
            "days": int(len(g)),
            "idx": r2(g["idx"].mean(), 1),
            "trips": int(round(g["trips"].mean())),
            "ph": r2(g["pay_hr_real"].mean(), 2),
            "sp": r2(g["speed_mph"].mean(), 1),
        })

    # Precipitation buckets
    rain_bins = [-0.01, 0.5, 3.0, 10.0, 22.0, 999.0]
    rain_labels = ["干燥(<0.5mm)", "小雨(0.5-3mm)", "中雨(3-10mm)", "大雨(10-22mm)", "暴雨(>22mm)"]
    daily_all["rain_bin"] = pd.cut(daily_all["precip_mm"], bins=rain_bins, labels=rain_labels)
    rain_curve = []
    for lbl, g in daily_all.groupby("rain_bin", observed=True):
        rain_curve.append({
            "bucket": str(lbl),
            "days": int(len(g)),
            "idx": r2(g["idx"].mean(), 1),
            "trips": int(round(g["trips"].mean())),
            "ph": r2(g["pay_hr_real"].mean(), 2),
            "wt": r2(g["wait_sec"].mean(), 0),
            "sp": r2(g["speed_mph"].mean(), 1),
        })

    # DOW × Shift matrix
    sc_all = shift_city[shift_city["vendor"] == "all"].copy()
    sc_all["dow"] = pd.to_datetime(sc_all["bdate"]).dt.day_of_week
    dow_shift_matrix = []
    for (dow_i, sh), g in sc_all.groupby(["dow", "shift"]):
        dow_shift_matrix.append({
            "dow": int(dow_i),
            "shift": sh,
            "idx": r2(g["idx"].mean(), 1),
            "trips": int(round(g["trips"].mean())),
            "ph": r2(g["pay_hr_real"].mean(), 2),
            "pm": r2(g["pay_mile_real"].mean(), 2),
            "sp": r2(g["speed_mph"].mean(), 1),
            "wt": r2(g["wait_sec"].mean(), 0),
            "tr": r2(g["tip_rate"].mean(), 4),
            "bh": r2(g["backhaul"].mean(), 1),
        })

    # Top 25 / Bottom 25 days (excluding partial last day)
    clean_days = daily_all[daily_all["bdate"] < max_date].copy()
    def fmt_rank(df_part: pd.DataFrame) -> List[Dict[str, Any]]:
        out = []
        for _, r in df_part.iterrows():
            wt_c = str(r["weather_type"])
            base = dow_base_map[int(r["dow"])]
            out.append({
                "d": str(r["bdate"]),
                "dow": int(r["dow"]),
                "idx": r2(r["idx"], 1),
                "idx_nom": r2(r["idx_nom"], 1),
                "rel": r2(r["idx"] - base["base_idx"], 1),
                "grade": score_to_grade(float(r["idx"])),
                "n": int(r["trips"]),
                "ph": r2(r["pay_hr_real"], 2),
                "phn": r2(r["pay_hr_nom"], 2),
                "pm": r2(r["pay_mile_real"], 2),
                "tr": r2(r["tip_rate"], 4),
                "w_icon": WEATHER_META.get(wt_c, WEATHER_META["cloudy"])["icon"],
                "w_label": WEATHER_META.get(wt_c, WEATHER_META["cloudy"])["label"],
                "precip": r2(r["precip_mm"], 1),
                "snow": r2(r["snow_cm"], 1),
                "tags": r["tags"] if isinstance(r["tags"], list) else [],
            })
        return out

    top_days = fmt_rank(clean_days.sort_values("idx", ascending=False).head(25))
    bottom_days = fmt_rank(clean_days.sort_values("idx", ascending=True).head(25))

    # Holiday & Major Event benchmark ranking
    tag_rows: Dict[str, List[float]] = {}
    tag_trips: Dict[str, List[float]] = {}
    tag_ph: Dict[str, List[float]] = {}
    tag_rel: Dict[str, List[float]] = {}
    for _, r in clean_days.iterrows():
        tags = r["tags"] if isinstance(r["tags"], list) else []
        base = dow_base_map[int(r["dow"])]
        for t in tags:
            tag_rows.setdefault(t, []).append(float(r["idx"]))
            tag_trips.setdefault(t, []).append(float(r["trips"]))
            tag_ph.setdefault(t, []).append(float(r["pay_hr_real"]))
            tag_rel.setdefault(t, []).append(float(r["idx"] - base["base_idx"]))
    holiday_ranking = [
        {
            "name": t,
            "days": len(vals),
            "idx": r2(np.mean(vals), 1),
            "rel": r2(np.mean(tag_rel[t]), 1),
            "trips": int(round(np.mean(tag_trips[t]))),
            "ph": r2(np.mean(tag_ph[t]), 2),
        }
        for t, vals in tag_rows.items()
    ]
    holiday_ranking.sort(key=lambda x: x["idx"], reverse=True)

    # Monthly policy & Uber vs Lyft trends from city_hour_cbd
    print("Building policy & CBD congestion pricing lab...")
    cbd_df = con.execute(f"""
        SELECT
            SUBSTR(CAST(bdate AS VARCHAR), 1, 7) AS ym,
            vendor,
            CASE WHEN pu_cbd = 1 OR do_cbd = 1 THEN 1 ELSE 0 END AS touches_cbd,
            is_airport_trip,
            SUM(trips) AS trips,
            SUM(sum_pay) AS sum_pay,
            SUM(sum_tips) AS sum_tips,
            SUM(sum_fare) AS sum_fare,
            SUM(sum_pay_for_take) AS sum_pay_for_take,
            SUM(sum_cbd_fee) AS sum_cbd_fee,
            SUM(sum_miles) AS sum_miles,
            SUM(sum_time) AS sum_time,
            SUM(sum_wait_sec) AS sum_wait_sec,
            SUM(wait_trips) AS wait_trips
        FROM read_parquet('{ch_glob}')
        WHERE CAST(bdate AS VARCHAR) BETWEEN '{min_date}' AND '{max_date}'
        GROUP BY 1, 2, 3, 4
    """).df()

    # Monthly summary across all / CBD / non-CBD / airport
    m_base = cbd_df.groupby("ym", as_index=False)[["trips", "sum_pay", "sum_tips", "sum_fare", "sum_pay_for_take", "sum_cbd_fee", "sum_miles", "sum_time", "sum_wait_sec", "wait_trips"]].sum()
    m_cbd = cbd_df[cbd_df["touches_cbd"] == 1].groupby("ym", as_index=False)[["trips", "sum_pay", "sum_tips", "sum_miles", "sum_time", "sum_cbd_fee"]].sum()
    m_non = cbd_df[cbd_df["touches_cbd"] == 0].groupby("ym", as_index=False)[["trips", "sum_pay", "sum_tips", "sum_miles", "sum_time"]].sum()
    m_air = cbd_df[cbd_df["is_airport_trip"] == 1].groupby("ym", as_index=False)[["trips", "sum_pay", "sum_tips", "sum_time"]].sum()
    m_v = cbd_df.groupby(["ym", "vendor"], as_index=False)[["trips", "sum_pay", "sum_tips", "sum_fare", "sum_pay_for_take", "sum_miles", "sum_time", "sum_wait_sec", "wait_trips"]].sum()

    monthly_series = []
    m_cbd_i = m_cbd.set_index("ym")
    m_non_i = m_non.set_index("ym")
    m_air_i = m_air.set_index("ym")
    m_v_i = m_v.set_index(["ym", "vendor"])
    for _, r in m_base.sort_values("ym").iterrows():
        ym = str(r["ym"])
        defl = pay_deflator(f"{ym}-15")
        earn = r["sum_pay"] + r["sum_tips"]
        phn = earn / (r["sum_time"] / 3600.0)
        cb = m_cbd_i.loc[ym] if ym in m_cbd_i.index else None
        nb = m_non_i.loc[ym] if ym in m_non_i.index else None
        ab = m_air_i.loc[ym] if ym in m_air_i.index else None
        ub = m_v_i.loc[(ym, "uber")] if (ym, "uber") in m_v_i.index else None
        ly = m_v_i.loc[(ym, "lyft")] if (ym, "lyft") in m_v_i.index else None
        monthly_series.append({
            "ym": ym,
            "trips": int(r["trips"]),
            "ph_nom": r2(phn, 2),
            "ph_real": r2(phn / defl, 2),
            "pm_nom": r2(earn / r["sum_miles"], 2),
            "pm_real": r2(earn / r["sum_miles"] / defl, 2),
            "tip_rate": r2(r["sum_tips"] / max(r["sum_pay"], 1), 4),
            "take_rate": r2((r["sum_fare"] - r["sum_pay_for_take"]) / max(r["sum_fare"], 1), 4),
            "wait_sec": r2(r["sum_wait_sec"] / max(r["wait_trips"], 1), 0),
            "speed_mph": r2(r["sum_miles"] / (r["sum_time"] / 3600.0), 2),
            "cbd_trips": int(cb["trips"]) if cb is not None else 0,
            "cbd_speed": r2(cb["sum_miles"] / (cb["sum_time"] / 3600.0), 2) if cb is not None else 0,
            "cbd_ph_nom": r2((cb["sum_pay"] + cb["sum_tips"]) / (cb["sum_time"] / 3600.0), 2) if cb is not None else 0,
            "cbd_fee_avg": r2(cb["sum_cbd_fee"] / max(cb["trips"], 1), 2) if cb is not None else 0,
            "non_cbd_trips": int(nb["trips"]) if nb is not None else 0,
            "non_cbd_speed": r2(nb["sum_miles"] / (nb["sum_time"] / 3600.0), 2) if nb is not None else 0,
            "airport_trips": int(ab["trips"]) if ab is not None else 0,
            "uber_share": r2(ub["trips"] / max(r["trips"], 1), 4) if ub is not None else 0,
            "uber_ph": r2((ub["sum_pay"] + ub["sum_tips"]) / (ub["sum_time"] / 3600.0), 2) if ub is not None else 0,
            "lyft_ph": r2((ly["sum_pay"] + ly["sum_tips"]) / (ly["sum_time"] / 3600.0), 2) if ly is not None else 0,
            "uber_take": r2((ub["sum_fare"] - ub["sum_pay_for_take"]) / max(ub["sum_fare"], 1), 4) if ub is not None else 0,
            "lyft_take": r2((ly["sum_fare"] - ly["sum_pay_for_take"]) / max(ly["sum_fare"], 1), 4) if ly is not None else 0,
            "uber_wait": r2(ub["sum_wait_sec"] / max(ub["wait_trips"], 1), 0) if ub is not None else 0,
            "lyft_wait": r2(ly["sum_wait_sec"] / max(ly["wait_trips"], 1), 0) if ly is not None else 0,
            "uber_tip": r2(ub["sum_tips"] / max(ub["sum_pay"], 1), 4) if ub is not None else 0,
            "lyft_tip": r2(ly["sum_tips"] / max(ly["sum_pay"], 1), 4) if ly is not None else 0,
        })

    # Seasonality by calendar month (1..12)
    seasonality = []
    for m_i in range(1, 13):
        g = daily_all[daily_all["month"] == m_i]
        seasonality.append({
            "month": m_i,
            "idx": r2(g["idx"].mean(), 1),
            "trips": int(round(g["trips"].mean())),
            "ph": r2(g["pay_hr_real"].mean(), 2),
            "tr": r2(g["tip_rate"].mean(), 4),
            "rain_days": r2(g["weather_type"].isin(["rain", "heavy_rain", "storm"]).sum() / max(g["year"].nunique(), 1), 1),
            "snow_days": r2(g["weather_type"].isin(["snow", "heavy_snow"]).sum() / max(g["year"].nunique(), 1), 1),
        })

    # Region leaderboard (19 macro regions × 3 shifts)
    z_reg = {z["id"]: z["region"] for z in zones_list}
    zs_reg = zs[zs["vendor"] == "all"].copy()
    zs_reg["region"] = zs_reg["pu_id"].map(z_reg)
    zs_reg["_w_bh"] = zs_reg["backhaul"] * zs_reg["trips"]
    reg_grp = zs_reg.groupby(["bdate", "shift", "region"], as_index=False)[["trips", "sum_pay", "sum_tips", "sum_miles", "sum_time", "sum_wait_sec", "wait_trips", "_w_bh"]].sum()
    reg_grp["defl"] = reg_grp["bdate"].map(pay_deflator)
    reg_grp["ph"] = (reg_grp["sum_pay"] + reg_grp["sum_tips"]) / (reg_grp["sum_time"] / 3600.0).clip(lower=0.01) / reg_grp["defl"]
    reg_grp["pm"] = (reg_grp["sum_pay"] + reg_grp["sum_tips"]) / reg_grp["sum_miles"].clip(lower=0.1) / reg_grp["defl"]
    reg_grp["tr"] = reg_grp["sum_tips"] / reg_grp["sum_pay"].clip(lower=0.01)
    reg_grp["wt"] = reg_grp["sum_wait_sec"] / reg_grp["wait_trips"].clip(lower=1)
    reg_grp["sp"] = reg_grp["sum_miles"] / (reg_grp["sum_time"] / 3600.0).clip(lower=0.01)
    reg_grp["bh"] = reg_grp["_w_bh"] / reg_grp["trips"].clip(lower=1)

    reg_meta = {r["id"]: r for r in MACRO_REGIONS}
    region_leaderboard = []
    for (reg_id, sh), g in reg_grp.groupby(["region", "shift"]):
        rm = reg_meta.get(reg_id, {"name": reg_id, "en": reg_id, "borough": ""})
        region_leaderboard.append({
            "region": reg_id,
            "name": rm["name"],
            "en": rm["en"],
            "borough": rm["borough"],
            "shift": sh,
            "avg_trips": int(round(g["trips"].mean())),
            "ph": r2(g["ph"].mean(), 2),
            "pm": r2(g["pm"].mean(), 2),
            "tr": r2(g["tr"].mean(), 4),
            "wt": r2(g["wt"].mean(), 0),
            "sp": r2(g["sp"].mean(), 1),
            "bh": r2(g["bh"].mean(), 1),
        })

    # Same-season CBD comparison: 2024 Feb-Oct vs 2025 Feb-Oct vs 2026 Feb-Oct
    def season_stat(ym_list: List[str]) -> Dict[str, Any]:
        sub = [m for m in monthly_series if m["ym"] in ym_list]
        if not sub:
            return {}
        return {
            "cbd_trips_avg": int(round(np.mean([x["cbd_trips"] for x in sub]))),
            "non_cbd_trips_avg": int(round(np.mean([x["non_cbd_trips"] for x in sub]))),
            "cbd_speed": r2(np.mean([x["cbd_speed"] for x in sub]), 2),
            "non_cbd_speed": r2(np.mean([x["non_cbd_speed"] for x in sub]), 2),
            "cbd_ph_nom": r2(np.mean([x["cbd_ph_nom"] for x in sub]), 2),
            "ph_real": r2(np.mean([x["ph_real"] for x in sub]), 2),
            "take_rate": r2(np.mean([x["take_rate"] for x in sub]), 4),
            "cbd_fee_avg": r2(np.mean([x["cbd_fee_avg"] for x in sub]), 2),
        }

    same_months = [f"{m:02d}" for m in range(2, 11)]
    cbd_compare = {
        "2024": season_stat([f"2024-{m}" for m in same_months]),
        "2025": season_stat([f"2025-{m}" for m in same_months]),
        "2026": season_stat([f"2026-{m}" for m in same_months]),
    }

    lab_obj = {
        "weather_impact": weather_impact,
        "temp_curve": temp_curve,
        "rain_curve": rain_curve,
        "dow_shift_matrix": dow_shift_matrix,
        "top_days": top_days,
        "bottom_days": bottom_days,
        "holiday_ranking": holiday_ranking,
        "monthly_series": monthly_series,
        "cbd_compare": cbd_compare,
        "seasonality": seasonality,
        "region_leaderboard": region_leaderboard,
        "feature_importance": feature_importance,
        "model_metrics": meta_obj["model_metrics"],
    }
    lab_str = json.dumps(lab_obj, ensure_ascii=False, separators=(",", ":"))
    (WEB_PUBLIC_DATA_DIR / "lab.json").write_text(lab_str, encoding="utf-8")
    print(f"Wrote lab.json ({len(lab_str) / 1024:.1f} KB)")
    con.close()
    print("DONE! All web data shards exported successfully.")


if __name__ == "__main__":
    main()
