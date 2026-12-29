import type {
  ComputedZoneMetric,
  Grade,
  HourTuple,
  MetaData,
  PayMode,
  ShiftId,
  Weights,
  ZoneMeta,
  ZoneTuple,
} from '../types';

export const DOW_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const DOW_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const SHIFT_LABELS: Record<ShiftId, string> = {
  morning: '早班',
  afternoon: '午班',
  evening: '晚班',
};

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

export function pnorm(val: number, lo: number, hi: number): number {
  if (hi <= lo) return 50;
  return clamp(((val - lo) / (hi - lo)) * 100, 0, 100);
}

export function weightedScore(comps: [number, number, number, number, number, number], w: Weights): number {
  const sumW = w.demand + w.pay_hr + w.pay_mile + w.backhaul + w.tip + w.efficiency;
  if (sumW <= 0) return 50;
  const raw =
    (comps[0] * w.demand +
      comps[1] * w.pay_hr +
      comps[2] * w.pay_mile +
      comps[3] * w.backhaul +
      comps[4] * w.tip +
      comps[5] * w.efficiency) /
    sumW;
  return Math.round(clamp(raw, 0, 100) * 10) / 10;
}

export function scoreToGrade(score: number): Grade {
  if (score >= 80) return 'S';
  if (score >= 66) return 'A';
  if (score >= 50) return 'B';
  if (score >= 36) return 'C';
  return 'D';
}

export function scoreColor(score: number): string {
  if (score >= 80) return '#10b981'; // emerald-500 (S)
  if (score >= 66) return '#f59e0b'; // amber-500 (A)
  if (score >= 50) return '#38bdf8'; // sky-400 (B)
  if (score >= 36) return '#64748b'; // slate-500 (C)
  return '#f43f5e'; // rose-500 (D)
}

export function gradeBgClass(grade: Grade): string {
  switch (grade) {
    case 'S':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'A':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    case 'B':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    case 'C':
      return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
    case 'D':
      return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  }
}

export function computeZoneMetrics(
  tuples: ZoneTuple[] | undefined,
  zoneMap: Map<number, ZoneMeta>,
  meta: MetaData,
  shift: ShiftId,
  weights: Weights,
  payMode: PayMode
): ComputedZoneMetric[] {
  if (!tuples || tuples.length === 0) return [];
  const b = meta.zone_bounds;
  const maxTripsInShift = Math.max(...tuples.map((t) => t[1]), 1);
  const logHi = Math.max(Math.log1p(maxTripsInShift), b.log_trips[1] * 0.85);
  const logLo = b.log_trips[0];

  return tuples.map((t) => {
    const [
      pu_id,
      trips,
      pay_hr_real,
      pay_hr_nom,
      pay_mile_real,
      pay_mile_nom,
      avg_earn,
      tip_rate,
      wait_sec,
      speed_mph,
      _bh_raw,
      backhaul,
      take_rate,
      airport_share,
      long_share,
      do_trips,
    ] = t;

    const zm = zoneMap.get(pu_id);
    const phr = payMode === 'real' ? pay_hr_real : pay_hr_nom;
    const pmr = payMode === 'real' ? pay_mile_real : pay_mile_nom;
    const hrB = payMode === 'real' ? b.pay_hr_real : b.pay_hr_nom;
    const miB = payMode === 'real' ? b.pay_mile_real : b.pay_mile_nom;

    const cDem = pnorm(Math.log1p(trips), logLo, logHi);
    const cPh = pnorm(phr, hrB[0], hrB[1]);
    const cPm = pnorm(pmr, miB[0], miB[1]);
    const cBh = clamp(backhaul, 0, 100);
    const cTip = pnorm(tip_rate, b.tip_rate[0], b.tip_rate[1]);
    const cSpd = pnorm(speed_mph, b.speed_mph[0], b.speed_mph[1]);
    const cWait = pnorm(wait_sec, b.wait_sec[0], b.wait_sec[1]);
    const cEff = clamp(cSpd * 0.65 + clamp(100 - Math.abs(cWait - 55) * 1.4, 0, 100) * 0.35, 0, 100);

    const comps: [number, number, number, number, number, number] = [
      Math.round(cDem * 10) / 10,
      Math.round(cPh * 10) / 10,
      Math.round(cPm * 10) / 10,
      Math.round(cBh * 10) / 10,
      Math.round(cTip * 10) / 10,
      Math.round(cEff * 10) / 10,
    ];
    const score = weightedScore(comps, weights);
    const base = meta.zone_baselines[`${pu_id}_${shift}`];
    const vsBase = base && base.n > 5 ? ((trips - base.n) / base.n) * 100 : null;

    return {
      id: pu_id,
      name: zm?.name ?? `Zone ${pu_id}`,
      borough: zm?.borough ?? '',
      region: zm?.region ?? 'other',
      is_cbd: zm?.is_cbd ?? false,
      is_airport: zm?.is_airport ?? false,
      trips,
      do_trips,
      pay_hr: phr,
      pay_mile: pmr,
      avg_earn,
      tip_rate,
      wait_sec,
      speed_mph,
      backhaul: cBh,
      take_rate,
      airport_share,
      long_share,
      vs_base_trips: vsBase !== null ? Math.round(vsBase * 10) / 10 : null,
      score,
      grade: scoreToGrade(score),
      comps,
    };
  });
}

export function aggHourTuples(tuples: HourTuple[], indices: number[], defl: number, payMode: PayMode) {
  let trips = 0;
  let pay = 0;
  let tips = 0;
  let miles = 0;
  let timeSec = 0;
  let waitSum = 0;
  let waitN = 0;
  let fareSum = 0;
  let takePaySum = 0;
  let longT = 0;
  let airT = 0;

  for (const idx of indices) {
    const h = tuples[idx];
    if (!h) continue;
    trips += h[0];
    pay += h[1];
    tips += h[2];
    miles += h[3];
    timeSec += h[4];
    waitSum += h[5];
    waitN += h[6];
    fareSum += h[7];
    takePaySum += h[8];
    longT += h[9];
    airT += h[10];
  }

  const d = payMode === 'real' ? defl : 1.0;
  const earn = (pay + tips) / d;
  const hrs = Math.max(timeSec / 3600, 0.01);
  return {
    trips,
    pay_hr: trips > 0 ? earn / hrs : 0,
    pay_mile: trips > 0 ? earn / Math.max(miles, 0.1) : 0,
    avg_earn: trips > 0 ? earn / trips : 0,
    tip_rate: pay > 0 ? tips / pay : 0,
    wait_sec: waitN > 0 ? waitSum / waitN : 0,
    speed_mph: trips > 0 ? miles / hrs : 0,
    take_rate: fareSum > 0 ? (fareSum - takePaySum) / fareSum : 0,
    long_share: trips > 0 ? longT / trips : 0,
    airport_share: trips > 0 ? airT / trips : 0,
  };
}

export function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.round(n).toLocaleString('en-US');
}

export function fmtMoney(n: number, digits = 2): string {
  return `$${n.toFixed(digits)}`;
}

export function fmtPct(r: number, digits = 1): string {
  return `${(r * 100).toFixed(digits)}%`;
}

export function fmtMin(sec: number): string {
  const m = sec / 60;
  return `${m.toFixed(1)}分`;
}
