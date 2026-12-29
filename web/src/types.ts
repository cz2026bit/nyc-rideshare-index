export type Vendor = 'all' | 'uber' | 'lyft';
export type ShiftId = 'morning' | 'afternoon' | 'evening';
export type TabId = 'overview' | 'daily' | 'lab' | 'planner';
export type PayMode = 'real' | 'nominal';
export type PresetKey = 'balanced' | 'volume' | 'high_fare' | 'smooth' | 'custom';
export type Grade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface Weights {
  demand: number;
  pay_hr: number;
  pay_mile: number;
  backhaul: number;
  tip: number;
  efficiency: number;
}

export interface WeightPreset {
  label: string;
  desc: string;
  weights: Weights;
}

export interface ShiftDef {
  id: ShiftId;
  label: string;
  en: string;
  range: string;
  hours: number[];
}

export interface SlotDef {
  id: string;
  label: string;
  range: string;
  hours: number[];
}

export interface MacroRegion {
  id: string;
  name: string;
  en: string;
  borough: string;
  color: string;
}

export interface ZoneMeta {
  id: number;
  name: string;
  borough: string;
  region: string;
  is_cbd: boolean;
  is_airport: boolean;
  lat: number;
  lng: number;
}

export interface PolicyMilestone {
  date: string;
  id: string;
  label: string;
  desc: string;
  color: string;
  mult: number;
}

export interface WeatherMetaEntry {
  label: string;
  icon: string;
  color: string;
}

export interface MetaData {
  range: {
    start: string;
    end: string;
    months: string[];
    total_days: number;
    total_trips: number;
    uber_trips: number;
    lyft_trips: number;
  };
  biz_hours: number[];
  shifts: ShiftDef[];
  slots: SlotDef[];
  regions: MacroRegion[];
  zones: ZoneMeta[];
  policies: PolicyMilestone[];
  presets: Record<Exclude<PresetKey, 'custom'>, WeightPreset>;
  weather_meta: Record<string, WeatherMetaEntry>;
  zone_bounds: Record<string, [number, number]>;
  zone_baselines: Record<string, { n: number; phr: number; pmr: number }>;
  hour_bounds: Record<string, [number, number]>;
  day_bounds: Record<Vendor, Record<string, [number, number]>>;
  model_metrics: {
    ridge_r2: number;
    ridge_mae: number;
    gbt_r2: number;
    gbt_mae: number;
    base_intercept: number;
  };
}

export interface ShiftMini {
  n: number;
  ph: number;
  phn: number;
  pm: number;
  pmn: number;
  tr: number;
  wt: number;
  sp: number;
  bh: number;
  tk: number;
  ar: number;
  idx: number;
  idx_nom: number;
  grade: Grade;
  comps: [number, number, number, number, number, number];
  comps_nom: [number, number, number, number, number, number];
}

export interface DayVendorStats {
  n: number;
  pay: number;
  tips: number;
  ph: number;
  phn: number;
  pm: number;
  pmn: number;
  ap: number;
  tr: number;
  tf: number;
  tk: number;
  wt: number;
  sp: number;
  bh: number;
  ar: number;
  lr: number;
  cbd_fee: number;
  idx: number;
  idx_nom: number;
  idx_rel: number;
  grade: Grade;
  comps: [number, number, number, number, number, number];
  comps_nom: [number, number, number, number, number, number];
  sh: Partial<Record<ShiftId, ShiftMini>>;
}

export interface DayWeather {
  type: string;
  label: string;
  icon: string;
  tmin: number;
  tmax: number;
  tavg: number;
  fmin: number;
  fmax: number;
  precip: number;
  snow: number;
  wind: number;
  rain_hrs: number;
  snow_hrs: number;
  jfk_bad: number;
}

export interface DayRecord {
  d: string;
  ym: string;
  dow: number;
  w: DayWeather;
  tags: string[];
  hol: number;
  eve: number;
  evt: number;
  brk: number;
  lw: number;
  pd: number;
  partial: number;
  defl: number;
  attr: Array<{ k: string; v: number }>;
  v: Record<Vendor, DayVendorStats>;
}

export interface DowBaseline {
  idx: number;
  n: number;
  ph: number;
  pm: number;
  wt: number;
  sp: number;
  tr: number;
}

export interface HourlyBaselinePoint {
  h: number;
  n: number;
  ph: number;
  pm: number;
  sp: number;
  wt: number;
  tr: number;
  idx: number;
}

export interface OverviewData {
  days: DayRecord[];
  dow_baseline: Record<string, DowBaseline>;
  hourly_dow_baseline: Record<Vendor, Record<string, HourlyBaselinePoint[]>>;
}

// Tuple from zones/YYYY-MM.json:
// [pu_id, trips, pay_hr_real, pay_hr_nom, pay_mile_real, pay_mile_nom,
//  avg_earn, tip_rate, wait_sec, speed_mph, bh_raw, backhaul,
//  take_rate, airport_share, long_share, do_trips]
export type ZoneTuple = [
  number, number, number, number, number, number,
  number, number, number, number, number, number,
  number, number, number, number,
];

export interface ZoneShard {
  z: Record<string, Record<ShiftId, Record<Vendor, ZoneTuple[]>>>;
  od: Record<string, Record<ShiftId, Record<string, Array<[number, number, number]>>>>;
}

// Tuple from hours/YYYY-MM.json (24 biz-hour slots):
// [trips, sum_pay, sum_tips, sum_miles, sum_time_sec, sum_wait_sec, wait_trips, sum_fare, sum_pay_for_take, long_trips, airport_trips]
export type HourTuple = [number, number, number, number, number, number, number, number, number, number, number];
export type HourShard = Record<string, Record<Vendor, Record<string, HourTuple[]>>>;

export interface ComputedZoneMetric {
  id: number;
  name: string;
  borough: string;
  region: string;
  is_cbd: boolean;
  is_airport: boolean;
  trips: number;
  do_trips: number;
  pay_hr: number;
  pay_mile: number;
  avg_earn: number;
  tip_rate: number;
  wait_sec: number;
  speed_mph: number;
  backhaul: number;
  take_rate: number;
  airport_share: number;
  long_share: number;
  vs_base_trips: number | null; // % vs zone's own median for this shift
  score: number;
  grade: Grade;
  comps: [number, number, number, number, number, number];
}

export interface LabData {
  weather_impact: Array<{
    type: string;
    label: string;
    icon: string;
    color: string;
    days: number;
    idx: number;
    delta: number;
    trips: number;
    ph: number;
    pm: number;
    sp: number;
    wt: number;
    tr: number;
  }>;
  temp_curve: Array<{ bucket: string; days: number; idx: number; trips: number; ph: number; sp: number }>;
  rain_curve: Array<{ bucket: string; days: number; idx: number; trips: number; ph: number; wt: number; sp: number }>;
  dow_shift_matrix: Array<{
    dow: number;
    shift: ShiftId;
    idx: number;
    trips: number;
    ph: number;
    pm: number;
    sp: number;
    wt: number;
    tr: number;
    bh: number;
  }>;
  top_days: Array<RankDay>;
  bottom_days: Array<RankDay>;
  holiday_ranking: Array<{ name: string; days: number; idx: number; rel: number; trips: number; ph: number }>;
  monthly_series: Array<{
    ym: string;
    trips: number;
    ph_nom: number;
    ph_real: number;
    pm_nom: number;
    pm_real: number;
    tip_rate: number;
    take_rate: number;
    wait_sec: number;
    speed_mph: number;
    cbd_trips: number;
    cbd_speed: number;
    cbd_ph_nom: number;
    cbd_fee_avg: number;
    non_cbd_trips: number;
    non_cbd_speed: number;
    airport_trips: number;
    uber_share: number;
    uber_ph: number;
    lyft_ph: number;
    uber_take: number;
    lyft_take: number;
    uber_wait: number;
    lyft_wait: number;
    uber_tip: number;
    lyft_tip: number;
  }>;
  cbd_compare: Record<string, {
    cbd_trips_avg?: number;
    non_cbd_trips_avg?: number;
    cbd_speed?: number;
    non_cbd_speed?: number;
    cbd_ph_nom?: number;
    ph_real?: number;
    take_rate?: number;
    cbd_fee_avg?: number;
  }>;
  seasonality: Array<{
    month: number;
    idx: number;
    trips: number;
    ph: number;
    tr: number;
    rain_days: number;
    snow_days: number;
  }>;
  region_leaderboard: Array<{
    region: string;
    name: string;
    en: string;
    borough: string;
    shift: ShiftId;
    avg_trips: number;
    ph: number;
    pm: number;
    tr: number;
    wt: number;
    sp: number;
    bh: number;
  }>;
  feature_importance: Array<{
    key: string;
    label: string;
    coef: number;
    perm_importance: number;
    freq: number;
  }>;
  model_metrics: MetaData['model_metrics'];
}

export interface RankDay {
  d: string;
  dow: number;
  idx: number;
  idx_nom: number;
  rel: number;
  grade: Grade;
  n: number;
  ph: number;
  phn: number;
  pm: number;
  tr: number;
  w_icon: string;
  w_label: string;
  precip: number;
  snow: number;
  tags: string[];
}
