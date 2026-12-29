"""Fetch hourly historical weather from Open-Meteo ERA5 archive for NYC (Midtown + JFK)."""
from __future__ import annotations

import time

import pandas as pd
import requests

from config import WEATHER_DIR, WEATHER_POINTS


def fetch_chunk(name: str, lat: float, lon: float, start_date: str, end_date: str) -> pd.DataFrame:
    url = "https://archive-api.open-meteo.com/v1/archive"
    params = {
        "latitude": lat,
        "longitude": lon,
        "start_date": start_date,
        "end_date": end_date,
        "hourly": ",".join([
            "temperature_2m",
            "apparent_temperature",
            "relative_humidity_2m",
            "precipitation",
            "rain",
            "snowfall",
            "snow_depth",
            "weather_code",
            "wind_speed_10m",
            "wind_gusts_10m",
            "cloud_cover",
        ]),
        "temperature_unit": "fahrenheit",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "America/New_York",
    }
    last_err = None
    for attempt in range(4):
        try:
            resp = requests.get(url, params=params, timeout=60)
            resp.raise_for_status()
            hourly = resp.json()["hourly"]
            df = pd.DataFrame(hourly)
            df["point"] = name
            df["dt"] = pd.to_datetime(df["time"])
            return df.drop(columns=["time"])
        except Exception as e:
            last_err = e
            print(f"  retry {attempt+1}/4 for {name} {start_date}..{end_date}: {e}")
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"Failed Open-Meteo {name} {start_date}..{end_date}: {last_err}")


def fetch_point(name: str, lat: float, lon: float, start_date: str, end_date: str) -> pd.DataFrame:
    # Split into smaller yearly chunks to avoid Open-Meteo gateway timeouts
    chunks = [
        ("2023-10-31", "2024-04-30"),
        ("2024-05-01", "2024-10-31"),
        ("2024-11-01", "2025-04-30"),
        ("2025-05-01", "2025-10-31"),
        ("2025-11-01", "2026-04-30"),
        ("2026-05-01", "2026-11-01"),
    ]
    dfs = []
    for cs, ce in chunks:
        s = max(cs, start_date)
        e = min(ce, end_date)
        if s <= e:
            print(f"  chunk {name} {s}..{e}")
            dfs.append(fetch_chunk(name, lat, lon, s, e))
    return pd.concat(dfs, ignore_index=True).drop_duplicates(subset=["dt"])


def classify_weather(row: pd.Series) -> str:
    snow = float(row["snowfall"] or 0.0)
    rain = float(row["rain"] or 0.0)
    precip = float(row["precipitation"] or 0.0)
    wcode = int(row["weather_code"] or 0)
    temp_f = float(row["temperature_2m"] if pd.notna(row["temperature_2m"]) else 60.0)
    gust = float(row["wind_gusts_10m"] or 0.0)

    if snow >= 0.35 or wcode in (73, 75, 77, 85, 86):
        return "heavy_snow"
    if snow >= 0.03 or wcode in (71, 66, 67):
        return "snow"
    if wcode in (95, 96, 99):
        return "storm"
    if rain >= 0.12 or precip >= 0.12 or wcode in (65, 82):
        return "heavy_rain"
    if rain >= 0.015 or precip >= 0.015 or wcode in (51, 53, 55, 61, 63, 80, 81):
        return "rain"
    if wcode in (45, 48):
        return "fog"
    if temp_f <= 25:
        return "freezing"
    if temp_f >= 90:
        return "heatwave"
    if gust >= 32:
        return "windy"
    if wcode in (0, 1):
        return "clear"
    return "cloudy"


def main(start_date: str = "2023-10-31", end_date: str = "2026-11-01") -> None:
    frames = []
    for name, lat, lon in WEATHER_POINTS:
        print(f"Fetching Open-Meteo archive for {name} ({lat}, {lon}) {start_date}..{end_date}")
        frames.append(fetch_point(name, lat, lon, start_date, end_date))

    raw = pd.concat(frames, ignore_index=True)
    raw.to_parquet(WEATHER_DIR / "weather_points_hourly.parquet", index=False)

    # Primary series = midtown, enriched with JFK precip/snow/wind max for airport alerts
    mid = raw[raw["point"] == "midtown"].copy()
    jfk = raw[raw["point"] == "jfk"][["dt", "precipitation", "snowfall", "weather_code", "wind_gusts_10m"]].rename(
        columns={
            "precipitation": "jfk_precip",
            "snowfall": "jfk_snowfall",
            "weather_code": "jfk_wcode",
            "wind_gusts_10m": "jfk_wind_gusts",
        }
    )
    merged = mid.merge(jfk, on="dt", how="left")
    merged["weather_type"] = merged.apply(classify_weather, axis=1)
    merged["date"] = merged["dt"].dt.strftime("%Y-%m-%d")
    merged["hour"] = merged["dt"].dt.hour
    merged["temp_c"] = ((merged["temperature_2m"] - 32.0) * 5.0 / 9.0).round(1)
    merged["feels_c"] = ((merged["apparent_temperature"] - 32.0) * 5.0 / 9.0).round(1)
    merged["precip_mm"] = (merged["precipitation"] * 25.4).round(2)
    merged["snow_cm"] = (merged["snowfall"] * 2.54).round(2)

    out_path = WEATHER_DIR / "weather_hourly.parquet"
    merged.to_parquet(out_path, index=False)
    print(f"Saved {len(merged)} hourly rows -> {out_path}")
    print(merged["weather_type"].value_counts().to_dict())


if __name__ == "__main__":
    main()
