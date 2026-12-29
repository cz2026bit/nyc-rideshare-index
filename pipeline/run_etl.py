"""Orchestrate downloading and DuckDB ETL across all 36 months (with bounded concurrency)."""
from __future__ import annotations

import argparse
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from config import ALL_MONTHS, MONTHLY_DIR
from etl_month import process_month


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--months", nargs="*", help="Explicit YYYY-MM list")
    parser.add_argument("--recent", type=int, default=0, help="Process only the N most recent months")
    parser.add_argument("--workers", type=int, default=2, help="Parallel month workers (download+aggregate)")
    parser.add_argument("--keep-raw", action="store_true")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    if args.months:
        target = args.months
    elif args.recent > 0:
        target = ALL_MONTHS[-args.recent:]
    else:
        target = ALL_MONTHS

    pending = [m for m in target if args.force or not (MONTHLY_DIR / f"{m}.done").exists()]
    print(f"Target months: {len(target)} | Pending: {len(pending)} | Workers: {args.workers}")
    if not pending:
        print("All target months already done.")
        return

    t0 = time.time()
    errors = []
    # Run with small concurrency so DuckDB + CloudFront fly without hogging RAM
    if args.workers <= 1:
        for i, ym in enumerate(pending, 1):
            print(f"\n=== [{i}/{len(pending)}] {ym} ===")
            try:
                process_month(ym, keep_raw=args.keep_raw, force=args.force)
            except Exception as e:
                print(f"ERROR on {ym}: {e}", file=sys.stderr)
                errors.append((ym, str(e)))
    else:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(process_month, ym, args.keep_raw, args.force): ym for ym in pending}
            done_cnt = 0
            for fut in as_completed(futs):
                ym = futs[fut]
                done_cnt += 1
                try:
                    fut.result()
                    elapsed = time.time() - t0
                    avg = elapsed / done_cnt
                    eta = avg * (len(pending) - done_cnt)
                    print(f"PROGRESS: {done_cnt}/{len(pending)} done ({ym}) | elapsed {elapsed/60:.1f}m | ETA {eta/60:.1f}m", flush=True)
                except Exception as e:
                    print(f"ERROR on {ym}: {e}", file=sys.stderr, flush=True)
                    errors.append((ym, str(e)))

    print(f"\nFinished in {(time.time() - t0) / 60:.1f} min. Errors: {len(errors)}")
    if errors:
        for ym, msg in errors:
            print(f"  - {ym}: {msg}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
