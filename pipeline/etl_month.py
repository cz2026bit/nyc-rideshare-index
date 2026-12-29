"""Process a single monthly NYC TLC HVFHV parquet file using DuckDB.

Downloads the file if missing, aggregates into tiny parquet summaries,
computes exact zone-level backhaul scores & top-3 OD destinations,
and optionally deletes the raw parquet to save disk space.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

import duckdb

from config import (
    MANHATTAN_CBD_IDS,
    MONTHLY_DIR,
    RAW_DIR,
    get_zone_lookup,
)

TLC_URL_TMPL = "https://d37ci6vzurychx.cloudfront.net/trip-data/fhvhv_tripdata_{ym}.parquet"


def download_month(ym: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 50_000_000:
        print(f"[{ym}] Raw parquet already exists ({dest.stat().st_size / 1e6:.1f} MB), reusing.")
        return
    url = TLC_URL_TMPL.format(ym=ym)
    tmp = dest.with_suffix(".parquet.part")
    print(f"[{ym}] Downloading {url} ...")
    t0 = time.time()
    # Use curl for fast HTTP/2 CloudFront throughput and clean resume/retry
    cmd = ["curl", "-fSL", "--retry", "3", "--retry-delay", "3", "-o", str(tmp), url]
    subprocess.run(cmd, check=True)
    tmp.replace(dest)
    dt = time.time() - t0
    sz_mb = dest.stat().st_size / 1e6
    print(f"[{ym}] Downloaded {sz_mb:.1f} MB in {dt:.1f}s ({sz_mb / max(dt, 0.1):.1f} MB/s)")


def process_month(ym: str, keep_raw: bool = False, force: bool = False) -> None:
    zs_out = MONTHLY_DIR / f"{ym}_zone_shift.parquet"
    hr_out = MONTHLY_DIR / f"{ym}_hour_region.parquet"
    ch_out = MONTHLY_DIR / f"{ym}_city_hour_cbd.parquet"
    od_out = MONTHLY_DIR / f"{ym}_zone_top_od.parquet"
    done_flag = MONTHLY_DIR / f"{ym}.done"

    if done_flag.exists() and not force:
        print(f"[{ym}] Already processed, skipping.")
        return

    raw_path = RAW_DIR / f"fhvhv_tripdata_{ym}.parquet"
    download_month(ym, raw_path)

    t0 = time.time()
    con = duckdb.connect()
    con.execute("PRAGMA threads=4")
    con.execute("PRAGMA memory_limit='6GB'")

    # Register zone -> region + cbd lookup table inside DuckDB
    zones = get_zone_lookup()
    cbd_list = sorted(MANHATTAN_CBD_IDS)
    cbd_sql = ",".join(str(x) for x in cbd_list)

    con.execute("CREATE TEMP TABLE zmap (loc_id INTEGER, region VARCHAR, is_cbd INTEGER, is_airport INTEGER)")
    con.executemany(
        "INSERT INTO zmap VALUES (?, ?, ?, ?)",
        [(z["id"], z["region"], 1 if z["is_cbd"] else 0, 1 if z["is_airport"] else 0) for z in zones],
    )

    # Check if cbd_congestion_fee exists in this month's schema (added Jan 2025)
    cols = {r[0] for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{raw_path}')").fetchall()}
    cbd_fee_expr = "COALESCE(cbd_congestion_fee, 0.0)" if "cbd_congestion_fee" in cols else "0.0"
    airport_fee_expr = "COALESCE(airport_fee, 0.0)" if "airport_fee" in cols else "0.0"
    cong_expr = "COALESCE(congestion_surcharge, 0.0)" if "congestion_surcharge" in cols else "0.0"
    shared_req_expr = "CASE WHEN shared_request_flag = 'Y' THEN 1 ELSE 0 END" if "shared_request_flag" in cols else "0"
    shared_mat_expr = "CASE WHEN shared_match_flag = 'Y' THEN 1 ELSE 0 END" if "shared_match_flag" in cols else "0"
    wav_req_expr = "CASE WHEN wav_request_flag = 'Y' THEN 1 ELSE 0 END" if "wav_request_flag" in cols else "0"

    # Build cleaned trips temp table (only Uber HV0003 & Lyft HV0005, valid values)
    con.execute(f"""
        CREATE TEMP VIEW trips AS
        SELECT
            CASE WHEN hvfhs_license_num = 'HV0003' THEN 'uber' ELSE 'lyft' END AS vendor,
            CAST(pickup_datetime AS DATE) AS cdate,
            CAST(EXTRACT(HOUR FROM pickup_datetime) AS INTEGER) AS hour,
            CASE
                WHEN EXTRACT(HOUR FROM pickup_datetime) < 5
                    THEN CAST(pickup_datetime AS DATE) - INTERVAL 1 DAY
                ELSE CAST(pickup_datetime AS DATE)
            END::DATE AS bdate,
            CASE
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 5 AND 11 THEN 'morning'
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 12 AND 17 THEN 'afternoon'
                ELSE 'evening'
            END AS shift,
            CASE
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 5 AND 6 THEN 'early'
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 7 AND 9 THEN 'am_rush'
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 10 AND 14 THEN 'midday'
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 15 AND 18 THEN 'pm_rush'
                WHEN EXTRACT(HOUR FROM pickup_datetime) BETWEEN 19 AND 22 THEN 'night'
                ELSE 'late_night'
            END AS slot,
            PULocationID AS pu_id,
            DOLocationID AS do_id,
            trip_miles,
            trip_time,
            COALESCE(driver_pay, 0.0) AS driver_pay,
            COALESCE(tips, 0.0) AS tips,
            COALESCE(base_passenger_fare, 0.0) AS base_fare,
            COALESCE(tolls, 0.0) AS tolls,
            {airport_fee_expr} AS airport_fee,
            {cong_expr} AS cong_fee,
            {cbd_fee_expr} AS cbd_fee,
            epoch(pickup_datetime - request_datetime) AS wait_sec,
            {shared_req_expr} AS is_shared_req,
            {shared_mat_expr} AS is_shared_mat,
            {wav_req_expr} AS is_wav_req,
            CASE WHEN PULocationID IN ({cbd_sql}) THEN 1 ELSE 0 END AS pu_cbd,
            CASE WHEN DOLocationID IN ({cbd_sql}) THEN 1 ELSE 0 END AS do_cbd,
            CASE WHEN PULocationID IN (1, 132, 138) OR DOLocationID IN (1, 132, 138) THEN 1 ELSE 0 END AS is_airport_trip
        FROM read_parquet('{raw_path}')
        WHERE hvfhs_license_num IN ('HV0003', 'HV0005')
          AND PULocationID BETWEEN 1 AND 263
          AND DOLocationID BETWEEN 1 AND 265
          AND trip_time BETWEEN 60 AND 14400
          AND trip_miles BETWEEN 0.1 AND 200
          AND driver_pay BETWEEN 0 AND 800
    """)

    # Materialize compact OD counts once so we can compute exact backhaul & top destinations fast
    con.execute("""
        CREATE TEMP TABLE od_counts AS
        SELECT bdate, shift, vendor, pu_id, do_id,
               COUNT(*)::INTEGER AS trips,
               SUM(driver_pay + tips) AS sum_earnings
        FROM trips
        GROUP BY bdate, shift, vendor, pu_id, do_id
    """)

    # Zone pickup/dropoff volume balance (across both vendors for realistic street demand)
    # Note: DOLocationID = 265 ("Outside of NYC" e.g. NJ/LI/Westchester) naturally gets low backhaul (pu_trips=0)!
    con.execute("""
        CREATE TEMP TABLE zone_bal AS
        WITH pu_v AS (
            SELECT bdate, shift, pu_id AS zone_id, SUM(trips) AS pu_trips
            FROM od_counts GROUP BY 1, 2, 3
        ),
        do_v AS (
            SELECT bdate, shift, do_id AS zone_id, SUM(trips) AS do_trips
            FROM od_counts GROUP BY 1, 2, 3
        )
        SELECT
            COALESCE(p.bdate, d.bdate) AS bdate,
            COALESCE(p.shift, d.shift) AS shift,
            COALESCE(p.zone_id, d.zone_id) AS zone_id,
            COALESCE(p.pu_trips, 0) AS pu_trips,
            COALESCE(d.do_trips, 0) AS do_trips,
            CASE
                WHEN COALESCE(p.zone_id, d.zone_id) IN (264, 265) THEN 0.1
                ELSE LEAST(COALESCE(p.pu_trips, 0)::DOUBLE / GREATEST(COALESCE(d.do_trips, 1), 1), 3.0)
            END AS pu_do_ratio
        FROM pu_v p
        FULL OUTER JOIN do_v d
          ON p.bdate = d.bdate AND p.shift = d.shift AND p.zone_id = d.zone_id
    """)

    # Compute exact trip-weighted Backhaul score per (bdate, shift, vendor, pu_id)
    con.execute("""
        CREATE TEMP TABLE backhaul AS
        SELECT
            o.bdate, o.shift, o.vendor, o.pu_id,
            SUM(o.trips * COALESCE(b.pu_trips, 0))::DOUBLE / GREATEST(SUM(o.trips), 1) AS dest_pu_demand,
            SUM(o.trips * COALESCE(b.pu_do_ratio, 0.5))::DOUBLE / GREATEST(SUM(o.trips), 1) AS dest_pu_do_ratio
        FROM od_counts o
        LEFT JOIN zone_bal b
          ON o.bdate = b.bdate AND o.shift = b.shift AND o.do_id = b.zone_id
        GROUP BY 1, 2, 3, 4
    """)

    # Do inflow per (bdate, shift, vendor, zone_id)
    con.execute("""
        CREATE TEMP TABLE do_inflow AS
        SELECT bdate, shift, vendor, do_id AS pu_id, SUM(trips)::INTEGER AS do_trips
        FROM od_counts
        GROUP BY 1, 2, 3, 4
    """)

    # 1. Zone × Shift × Vendor table
    con.execute(f"""
        COPY (
            WITH base AS (
                SELECT
                    bdate, shift, vendor, pu_id,
                    COUNT(*)::INTEGER AS trips,
                    SUM(driver_pay) AS sum_pay,
                    SUM(tips) AS sum_tips,
                    COUNT(*) FILTER (WHERE tips > 0.01)::INTEGER AS tip_trips,
                    SUM(CASE WHEN base_fare > 0 THEN base_fare ELSE 0 END) AS sum_fare,
                    SUM(CASE WHEN base_fare > 0 THEN driver_pay ELSE 0 END) AS sum_pay_for_take,
                    SUM(tolls) AS sum_tolls,
                    SUM(airport_fee) AS sum_airport_fee,
                    SUM(cong_fee) AS sum_cong_fee,
                    SUM(cbd_fee) AS sum_cbd_fee,
                    SUM(trip_miles) AS sum_miles,
                    SUM(trip_time) AS sum_time,
                    SUM(CASE WHEN wait_sec BETWEEN 0 AND 3600 THEN wait_sec ELSE 0 END) AS sum_wait_sec,
                    COUNT(*) FILTER (WHERE wait_sec BETWEEN 0 AND 3600)::INTEGER AS wait_trips,
                    SUM(is_shared_req)::INTEGER AS shared_req,
                    SUM(is_shared_mat)::INTEGER AS shared_mat,
                    SUM(is_wav_req)::INTEGER AS wav_req,
                    SUM(is_airport_trip)::INTEGER AS airport_trips,
                    COUNT(*) FILTER (WHERE trip_miles >= 10)::INTEGER AS long_trips,
                    COUNT(*) FILTER (WHERE pu_cbd = 1 OR do_cbd = 1)::INTEGER AS cbd_trips
                FROM trips
                GROUP BY 1, 2, 3, 4
            )
            SELECT
                base.*,
                COALESCE(di.do_trips, 0) AS do_trips,
                COALESCE(bh.dest_pu_demand, 0.0) AS dest_pu_demand,
                COALESCE(bh.dest_pu_do_ratio, 1.0) AS dest_pu_do_ratio
            FROM base
            LEFT JOIN do_inflow di
              ON base.bdate = di.bdate AND base.shift = di.shift AND base.vendor = di.vendor AND base.pu_id = di.pu_id
            LEFT JOIN backhaul bh
              ON base.bdate = bh.bdate AND base.shift = bh.shift AND base.vendor = bh.vendor AND base.pu_id = bh.pu_id
        ) TO '{zs_out}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)

    # Filter top-3 OD destinations to valid mapped zones + 265 (Outside NYC)
    con.execute(f"""
        COPY (
            WITH agg AS (
                SELECT bdate, shift, pu_id, do_id,
                       SUM(trips)::INTEGER AS trips,
                       SUM(sum_earnings) / GREATEST(SUM(trips), 1) AS avg_earn
                FROM od_counts
                WHERE do_id != 264
                GROUP BY 1, 2, 3, 4
            )
            SELECT bdate, shift, pu_id, do_id, trips, ROUND(avg_earn, 2) AS avg_earn
            FROM agg
            QUALIFY ROW_NUMBER() OVER (PARTITION BY bdate, shift, pu_id ORDER BY trips DESC) <= 3
        ) TO '{od_out}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)

    # 3. Hour × Macro Region × Vendor table (retains both bdate and cdate!)
    con.execute(f"""
        COPY (
            SELECT
                t.bdate,
                t.cdate,
                t.hour,
                t.shift,
                t.slot,
                t.vendor,
                z.region,
                COUNT(*)::INTEGER AS trips,
                SUM(t.driver_pay) AS sum_pay,
                SUM(t.tips) AS sum_tips,
                COUNT(*) FILTER (WHERE t.tips > 0.01)::INTEGER AS tip_trips,
                SUM(CASE WHEN t.base_fare > 0 THEN t.base_fare ELSE 0 END) AS sum_fare,
                SUM(CASE WHEN t.base_fare > 0 THEN t.driver_pay ELSE 0 END) AS sum_pay_for_take,
                SUM(t.trip_miles) AS sum_miles,
                SUM(t.trip_time) AS sum_time,
                SUM(CASE WHEN t.wait_sec BETWEEN 0 AND 3600 THEN t.wait_sec ELSE 0 END) AS sum_wait_sec,
                COUNT(*) FILTER (WHERE t.wait_sec BETWEEN 0 AND 3600)::INTEGER AS wait_trips,
                SUM(t.cbd_fee) AS sum_cbd_fee,
                SUM(t.is_airport_trip)::INTEGER AS airport_trips,
                COUNT(*) FILTER (WHERE t.trip_miles >= 10)::INTEGER AS long_trips
            FROM trips t
            JOIN zmap z ON t.pu_id = z.loc_id
            GROUP BY 1, 2, 3, 4, 5, 6, 7
        ) TO '{hr_out}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)

    # 4. Citywide Hourly CBD/Airport breakdown (for Congestion Pricing & policy lab!)
    con.execute(f"""
        COPY (
            SELECT
                bdate,
                cdate,
                hour,
                shift,
                vendor,
                pu_cbd,
                do_cbd,
                is_airport_trip,
                COUNT(*)::INTEGER AS trips,
                SUM(driver_pay) AS sum_pay,
                SUM(tips) AS sum_tips,
                SUM(CASE WHEN base_fare > 0 THEN base_fare ELSE 0 END) AS sum_fare,
                SUM(CASE WHEN base_fare > 0 THEN driver_pay ELSE 0 END) AS sum_pay_for_take,
                SUM(cbd_fee) AS sum_cbd_fee,
                SUM(cong_fee) AS sum_cong_fee,
                SUM(tolls) AS sum_tolls,
                SUM(airport_fee) AS sum_airport_fee,
                SUM(trip_miles) AS sum_miles,
                SUM(trip_time) AS sum_time,
                SUM(CASE WHEN wait_sec BETWEEN 0 AND 3600 THEN wait_sec ELSE 0 END) AS sum_wait_sec,
                COUNT(*) FILTER (WHERE wait_sec BETWEEN 0 AND 3600)::INTEGER AS wait_trips
            FROM trips
            GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
        ) TO '{ch_out}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)

    row_cnt = con.execute("SELECT COUNT(*) FROM trips").fetchone()[0]
    con.close()

    done_flag.write_text(f"{row_cnt}\n", encoding="utf-8")
    out_kb = sum(p.stat().st_size for p in (zs_out, hr_out, ch_out, od_out)) / 1024
    print(f"[{ym}] Aggregated {row_cnt:,} trips in {time.time() - t0:.1f}s -> {out_kb / 1024:.2f} MB")

    if not keep_raw and raw_path.exists():
        raw_path.unlink()
        print(f"[{ym}] Removed raw parquet to save disk.")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("month", help="YYYY-MM")
    parser.add_argument("--keep-raw", action="store_true")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    process_month(args.month, keep_raw=args.keep_raw, force=args.force)


if __name__ == "__main__":
    main()
