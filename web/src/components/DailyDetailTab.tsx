import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  Navigation,
  Search,
  MapPin,
  Clock,
  Sparkles,
  AlertTriangle,
  ArrowUpDown,
} from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from './EChartBox';
import { NycZoneMap, type MapMetricKey } from './NycZoneMap';
import { loadHourShard, loadZoneShard } from '../data/loader';
import type {
  ComputedZoneMetric,
  DayRecord,
  HourShard,
  MetaData,
  OverviewData,
  PayMode,
  ShiftId,
  Vendor,
  Weights,
  ZoneMeta,
  ZoneShard,
} from '../types';
import {
  DOW_LABELS,
  SHIFT_LABELS,
  aggHourTuples,
  computeZoneMetrics,
  fmtMin,
  fmtMoney,
  fmtNum,
  fmtPct,
  gradeBgClass,
  scoreColor,
  scoreToGrade,
  weightedScore,
} from '../utils/indexCalc';

interface DailyDetailTabProps {
  meta: MetaData;
  overview: OverviewData;
  geoJson: GeoJSON.FeatureCollection | null;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  vendor: Vendor;
  payMode: PayMode;
  weights: Weights;
  darkMode: boolean;
}

const SHIFT_ORDER: ShiftId[] = ['morning', 'afternoon', 'evening'];
const COMP_LABELS = ['需求热度', '在途时薪', '每英里收益', '回程接单', '小费表现', '路况效率'];

export const DailyDetailTab: React.FC<DailyDetailTabProps> = ({
  meta,
  overview,
  geoJson,
  selectedDate,
  setSelectedDate,
  vendor,
  payMode,
  weights,
  darkMode,
}) => {
  const [shift, setShift] = useState<ShiftId>('evening');
  const [playing, setPlaying] = useState(false);
  const [mapMetric, setMapMetric] = useState<MapMetricKey>('score');
  const [regionFilter, setRegionFilter] = useState<string>('all');
  const [curveRegion, setCurveRegion] = useState<string>('city');
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(161); // Midtown Center default
  const [tableView, setTableView] = useState<'region_matrix' | 'zone_rank'>('region_matrix');
  const [zoneSearch, setZoneSearch] = useState('');
  const [zoneSort, setZoneSort] = useState<'score' | 'trips' | 'pay_hr' | 'pay_mile' | 'backhaul' | 'tip_rate'>('score');
  const [zoneShard, setZoneShard] = useState<ZoneShard | null>(null);
  const [hourShard, setHourShard] = useState<HourShard | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const dayIdx = useMemo(
    () => overview.days.findIndex((d) => d.d === selectedDate),
    [overview.days, selectedDate]
  );
  const dayRec: DayRecord | undefined = overview.days[dayIdx] ?? overview.days[overview.days.length - 1];

  const zoneMap = useMemo(() => {
    const m = new Map<number, ZoneMeta>();
    for (const z of meta.zones) m.set(z.id, z);
    return m;
  }, [meta.zones]);

  const regionMap = useMemo(() => {
    const m = new Map<string, { name: string; en: string; color: string }>();
    for (const r of meta.regions) m.set(r.id, r);
    return m;
  }, [meta.regions]);

  // Lazy-load monthly shards when selected month changes
  useEffect(() => {
    if (!dayRec) return;
    let alive = true;
    setLoading(true);
    setLoadError(null);
    Promise.all([loadZoneShard(dayRec.ym), loadHourShard(dayRec.ym)])
      .then(([zs, hs]) => {
        if (!alive) return;
        setZoneShard(zs);
        setHourShard(hs);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(String(err));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [dayRec?.ym]);

  // Auto-play morning -> afternoon -> evening
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setShift((prev) => {
        const i = SHIFT_ORDER.indexOf(prev);
        return SHIFT_ORDER[(i + 1) % SHIFT_ORDER.length];
      });
    }, 2200);
    return () => clearInterval(t);
  }, [playing]);

  const vs = dayRec?.v[vendor] ?? dayRec?.v.all;
  const dayScore = vs ? weightedScore(payMode === 'real' ? vs.comps : vs.comps_nom, weights) : 0;
  const dayGrade = scoreToGrade(dayScore);
  const dowBase = dayRec ? overview.dow_baseline[String(dayRec.dow)] : undefined;
  const dayRel = dowBase ? dayScore - dowBase.idx : 0;

  // Compute zone metrics for active shift & all 3 shifts (for region × shift matrix!)
  const metricsByShift = useMemo(() => {
    const out: Record<ShiftId, ComputedZoneMetric[]> = { morning: [], afternoon: [], evening: [] };
    if (!zoneShard || !dayRec) return out;
    const dObj = zoneShard.z[dayRec.d];
    if (!dObj) return out;
    for (const s of SHIFT_ORDER) {
      const tuples = dObj[s]?.[vendor] ?? dObj[s]?.all;
      out[s] = computeZoneMetrics(tuples, zoneMap, meta, s, weights, payMode);
    }
    return out;
  }, [zoneShard, dayRec, vendor, zoneMap, meta, weights, payMode]);

  const activeMetrics = metricsByShift[shift];

  const lockedZone = useMemo(
    () => activeMetrics.find((m) => m.id === selectedZoneId) ?? activeMetrics[0] ?? null,
    [activeMetrics, selectedZoneId]
  );

  const lockedZoneOd = useMemo(() => {
    if (!zoneShard || !dayRec || !lockedZone) return [];
    return zoneShard.od[dayRec.d]?.[shift]?.[String(lockedZone.id)] ?? [];
  }, [zoneShard, dayRec, shift, lockedZone]);

  // Aggregate 19 macro regions × 3 shifts matrix
  const regionMatrix = useMemo(() => {
    const rows = meta.regions.map((r) => {
      const perShift: Partial<Record<ShiftId, { trips: number; score: number; payHr: number; payMile: number; bh: number; tipRate: number }>> = {};
      for (const s of SHIFT_ORDER) {
        const sub = metricsByShift[s].filter((m) => m.region === r.id);
        const tot = sub.reduce((a, x) => a + x.trips, 0);
        if (tot > 0) {
          perShift[s] = {
            trips: tot,
            score: Math.round((sub.reduce((a, x) => a + x.score * x.trips, 0) / tot) * 10) / 10,
            payHr: sub.reduce((a, x) => a + x.pay_hr * x.trips, 0) / tot,
            payMile: sub.reduce((a, x) => a + x.pay_mile * x.trips, 0) / tot,
            bh: sub.reduce((a, x) => a + x.backhaul * x.trips, 0) / tot,
            tipRate: sub.reduce((a, x) => a + x.tip_rate * x.trips, 0) / tot,
          };
        }
      }
      const activeScore = perShift[shift]?.score ?? 0;
      return { region: r, perShift, activeScore };
    });
    return rows.sort((a, b) => b.activeScore - a.activeScore);
  }, [meta.regions, metricsByShift, shift]);

  // Best route plan suggestion for the day
  const routePlan = useMemo(() => {
    return SHIFT_ORDER.map((s) => {
      const rScores = meta.regions
        .map((r) => {
          const sub = metricsByShift[s].filter((m) => m.region === r.id);
          const tot = sub.reduce((a, x) => a + x.trips, 0);
          if (tot < 20) return null;
          const sc = sub.reduce((a, x) => a + x.score * x.trips, 0) / tot;
          const ph = sub.reduce((a, x) => a + x.pay_hr * x.trips, 0) / tot;
          return { name: r.name, en: r.en, score: sc, ph, trips: tot };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, 2) as Array<{ name: string; en: string; score: number; ph: number; trips: number }>;
      return { shift: s, top: rScores };
    });
  }, [meta.regions, metricsByShift]);

  // Filter & sort 263 zone table
  const filteredZones = useMemo(() => {
    const q = zoneSearch.trim().toLowerCase();
    return activeMetrics
      .filter((m) => {
        if (regionFilter !== 'all' && m.region !== regionFilter) return false;
        if (q && !m.name.toLowerCase().includes(q) && !m.borough.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (b[zoneSort] as number) - (a[zoneSort] as number));
  }, [activeMetrics, regionFilter, zoneSearch, zoneSort]);

  // Quick landmark dates for easy jumping
  const quickDates = useMemo(() => {
    const clean = overview.days.filter((d) => d.partial === 0);
    const best = [...clean].sort((a, b) => b.v.all.idx - a.v.all.idx)[0]?.d;
    const rain = [...clean].filter((d) => d.w.type === 'heavy_rain').slice(-1)[0]?.d;
    const nye = clean.find((d) => d.d === '2025-12-31' || d.d === '2024-12-31')?.d;
    const snow = [...clean].filter((d) => d.w.type === 'heavy_snow').slice(-1)[0]?.d;
    const usopen = [...clean].filter((d) => d.tags.some((t) => t.includes('US Open')) && d.dow >= 5).slice(-1)[0]?.d;
    return [
      best ? { label: '🔥 历史最高', d: best } : null,
      rain ? { label: '⛈ 最近暴雨', d: rain } : null,
      snow ? { label: '❄️ 强降雪日', d: snow } : null,
      nye ? { label: '🎆 跨年夜', d: nye } : null,
      usopen ? { label: '🎾 美网周末', d: usopen } : null,
    ].filter(Boolean) as Array<{ label: string; d: string }>;
  }, [overview.days]);

  const mutedColor = darkMode ? '#64748b' : '#94a3b8';

  // Factor Attribution Waterfall Chart
  const attrOption = useMemo<EChartsOption>(() => {
    if (!dayRec || !dayRec.attr?.length) return {};
    const items = dayRec.attr;
    const labels = items.map((x) => x.k);
    const baseData: Array<number | string> = [];
    const posData: Array<number | string> = [];
    const negData: Array<number | string> = [];
    let running = 0;

    items.forEach((it, idx) => {
      if (idx === 0) {
        baseData.push(0);
        posData.push(it.v);
        negData.push('-');
        running = it.v;
      } else if (it.v >= 0) {
        baseData.push(Math.round(running * 10) / 10);
        posData.push(it.v);
        negData.push('-');
        running += it.v;
      } else {
        running += it.v;
        baseData.push(Math.round(Math.max(0, running) * 10) / 10);
        posData.push('-');
        negData.push(Math.abs(it.v));
      }
    });

    return {
      grid: { left: 40, right: 16, top: 20, bottom: 52 },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(9,14,28,0.96)',
        borderColor: 'rgba(148,163,184,0.28)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: (params: any) => {
          const idx = params[0]?.dataIndex ?? 0;
          const it = items[idx];
          if (!it) return '';
          return `<div><strong>${it.k}</strong>: <span style="font-family:JetBrains Mono,monospace;color:${idx === 0 ? '#38bdf8' : it.v >= 0 ? '#34d399' : '#fb7185'}">${idx === 0 ? '' : it.v >= 0 ? '+' : ''}${it.v.toFixed(1)} 分</span></div>`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: mutedColor, fontSize: 10, interval: 0, rotate: labels.length > 5 ? 20 : 0 },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: mutedColor, fontSize: 10 },
        splitLine: { lineStyle: { color: darkMode ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.08)' } },
      },
      series: [
        { name: 'base', type: 'bar', stack: 'wf', itemStyle: { color: 'transparent' }, data: baseData },
        {
          name: '正向',
          type: 'bar',
          stack: 'wf',
          data: posData.map((val, idx) => ({
            value: val,
            itemStyle: { color: idx === 0 ? '#38bdf8' : '#10b981', borderRadius: [4, 4, 0, 0] },
          })),
          barMaxWidth: 34,
          label: {
            show: true,
            position: 'top',
            fontSize: 10,
            color: darkMode ? '#e2e8f0' : '#0f172a',
            formatter: (p: any) => (p.dataIndex === 0 ? `${p.value}` : `+${p.value}`),
          },
        },
        {
          name: '负向',
          type: 'bar',
          stack: 'wf',
          itemStyle: { color: '#f43f5e', borderRadius: [0, 0, 4, 4] },
          data: negData,
          barMaxWidth: 34,
          label: {
            show: true,
            position: 'bottom',
            fontSize: 10,
            color: '#fb7185',
            formatter: (p: any) => `-${p.value}`,
          },
        },
      ],
    };
  }, [dayRec, darkMode, mutedColor]);

  // 24h Curve Chart (business day order: 05:00..23:00..次日04:00)
  const curveOption = useMemo<EChartsOption>(() => {
    if (!hourShard || !dayRec) return {};
    const hObj = hourShard[dayRec.d];
    if (!hObj) return {};
    const labels = meta.biz_hours.map((h) => (h < 5 ? `${String(h).padStart(2, '0')}:00+` : `${String(h).padStart(2, '0')}:00`));
    const allArr = hObj.all?.[curveRegion] ?? [];
    const uberArr = hObj.uber?.[curveRegion] ?? [];
    const lyftArr = hObj.lyft?.[curveRegion] ?? [];

    const phAll = allArr.map((_, i) => Math.round(aggHourTuples(allArr, [i], dayRec.defl, payMode).pay_hr * 100) / 100);
    const tripsAll = allArr.map((t) => t?.[0] ?? 0);
    const phUber = uberArr.map((_, i) => Math.round(aggHourTuples(uberArr, [i], dayRec.defl, payMode).pay_hr * 100) / 100);
    const phLyft = lyftArr.map((_, i) => Math.round(aggHourTuples(lyftArr, [i], dayRec.defl, payMode).pay_hr * 100) / 100);

    const baseLine =
      curveRegion === 'city'
        ? (overview.hourly_dow_baseline[vendor]?.[String(dayRec.dow)] ?? []).map((p) =>
            Math.round((payMode === 'real' ? p.ph : p.ph * dayRec.defl) * 100) / 100
          )
        : [];

    return {
      grid: { left: 50, right: 50, top: 36, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(9,14,28,0.96)',
        borderColor: 'rgba(148,163,184,0.28)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 6,
        textStyle: { color: mutedColor, fontSize: 11 },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: mutedColor, fontSize: 10 },
      },
      yAxis: [
        {
          type: 'value',
          name: '单量',
          nameTextStyle: { color: mutedColor, fontSize: 10 },
          axisLabel: { color: mutedColor, fontSize: 10 },
          splitLine: { lineStyle: { color: darkMode ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.08)' } },
        },
        {
          type: 'value',
          name: '$/hr',
          nameTextStyle: { color: mutedColor, fontSize: 10 },
          axisLabel: { color: mutedColor, fontSize: 10, formatter: '${value}' },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '总单量',
          type: 'bar',
          data: tripsAll,
          itemStyle: { color: 'rgba(56,189,248,0.3)', borderRadius: [3, 3, 0, 0] },
          markArea: {
            silent: true,
            itemStyle: { color: 'rgba(245,158,11,0.05)' },
            data:
              shift === 'morning'
                ? [[{ xAxis: '05:00' }, { xAxis: '11:00' }]]
                : shift === 'afternoon'
                  ? [[{ xAxis: '12:00' }, { xAxis: '17:00' }]]
                  : [[{ xAxis: '18:00' }, { xAxis: '04:00+' }]],
          },
        },
        { name: '综合时薪', type: 'line', yAxisIndex: 1, data: phAll, smooth: true, lineStyle: { color: '#fbbf24', width: 2.5 }, symbolSize: 5 },
        { name: 'Uber 时薪', type: 'line', yAxisIndex: 1, data: phUber, smooth: true, showSymbol: false, lineStyle: { color: '#38bdf8', width: 1.5 } },
        { name: 'Lyft 时薪', type: 'line', yAxisIndex: 1, data: phLyft, smooth: true, showSymbol: false, lineStyle: { color: '#f472b6', width: 1.5 } },
        ...(baseLine.length
          ? [
              {
                name: '同星期均值',
                type: 'line' as const,
                yAxisIndex: 1,
                data: baseLine,
                smooth: true,
                showSymbol: false,
                lineStyle: { color: '#94a3b8', width: 1.5, type: 'dashed' as const },
              },
            ]
          : []),
      ],
    };
  }, [hourShard, dayRec, curveRegion, meta.biz_hours, payMode, overview.hourly_dow_baseline, vendor, shift, darkMode, mutedColor]);

  // 6 fine slots summary for selected region/city
  const slotCards = useMemo(() => {
    if (!hourShard || !dayRec) return [];
    const arr = hourShard[dayRec.d]?.[vendor]?.[curveRegion] ?? hourShard[dayRec.d]?.all?.[curveRegion] ?? [];
    if (!arr.length) return [];
    return meta.slots.map((sl) => {
      const idxs = sl.hours.map((h) => meta.biz_hours.indexOf(h)).filter((i) => i >= 0);
      const agg = aggHourTuples(arr, idxs, dayRec.defl, payMode);
      return { ...sl, ...agg };
    });
  }, [hourShard, dayRec, vendor, curveRegion, meta.slots, meta.biz_hours, payMode]);

  if (!dayRec || !vs) return null;

  return (
    <div className="space-y-4">
      {/* Date Picker & Quick Jumps */}
      <div className="panel-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            disabled={dayIdx <= 0}
            onClick={() => dayIdx > 0 && setSelectedDate(overview.days[dayIdx - 1].d)}
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/50 disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={dayRec.d}
            min={meta.range.start}
            max={meta.range.end}
            onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            className="bg-slate-900 border border-slate-700/60 rounded-lg px-3 py-1.5 text-sm font-mono font-bold text-amber-300 cursor-pointer"
          />
          <span className="text-sm font-semibold text-slate-300">{DOW_LABELS[dayRec.dow]}</span>
          <button
            disabled={dayIdx >= overview.days.length - 1}
            onClick={() => dayIdx < overview.days.length - 1 && setSelectedDate(overview.days[dayIdx + 1].d)}
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/50 disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {dayRec.partial === 1 && (
            <span className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <AlertTriangle className="w-3 h-3" />
              次日凌晨 00-05 数据待发布
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {quickDates.map((q) => (
            <button
              key={q.label}
              onClick={() => setSelectedDate(q.d)}
              className={`px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer ${
                dayRec.d === q.d
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-slate-700/50 bg-slate-900/60 hover:bg-slate-800 text-slate-300'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Hero Summary + Attribution + 3 Shifts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Main Day Score Card */}
        <div className="panel-card p-5 xl:col-span-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-3xl">{dayRec.w.icon}</span>
                <div>
                  <div className="text-sm font-bold flex items-center gap-1.5">
                    <span>{dayRec.w.label}</span>
                    <span className="font-mono text-xs text-slate-400">
                      {dayRec.w.tmin}° ~ {dayRec.w.tmax}°C
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    降水 {dayRec.w.precip}mm · 降雪 {dayRec.w.snow}cm · 阵风 {dayRec.w.wind}mph
                    {dayRec.w.jfk_bad > 0 ? ` · ✈ JFK恶劣 ${dayRec.w.jfk_bad}h` : ''}
                  </div>
                </div>
              </div>
              {dayRec.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  {dayRec.tags.map((t) => (
                    <span key={t} className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      ★ {t}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="text-right shrink-0">
              <div className="flex items-center justify-end gap-2">
                <span className={`text-xs font-black px-2 py-0.5 rounded border ${gradeBgClass(dayGrade)}`}>{dayGrade} 级</span>
                <span className="text-4xl font-black font-mono tabular" style={{ color: scoreColor(dayScore) }}>
                  {dayScore.toFixed(1)}
                </span>
              </div>
              <div className={`text-xs font-mono mt-0.5 ${dayRel >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {dayRel >= 0 ? '▲' : '▼'} 较正常{DOW_LABELS[dayRec.dow]} {dayRel >= 0 ? '+' : ''}
                {dayRel.toFixed(1)} 分
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-3 border-t border-slate-700/40 text-center">
            {[
              ['总单量', fmtNum(vs.n), 'text-sky-300'],
              ['在途时薪', `${fmtMoney(payMode === 'real' ? vs.ph : vs.phn)}`, 'text-emerald-400'],
              ['每英里', fmtMoney(payMode === 'real' ? vs.pm : vs.pmn), 'text-slate-100'],
              ['小费率', fmtPct(vs.tr), 'text-amber-300'],
              ['平均等车', fmtMin(vs.wt), 'text-violet-300'],
              ['平均车速', `${vs.sp.toFixed(1)}mph`, 'text-cyan-300'],
            ].map(([label, val, cls]) => (
              <div key={label} className="rounded-lg bg-slate-900/60 p-2 border border-slate-800/60">
                <div className="text-[10px] text-slate-400">{label}</div>
                <div className={`font-mono text-xs font-bold mt-0.5 tabular ${cls}`}>{val}</div>
              </div>
            ))}
          </div>

          {/* Shift Switcher Cards */}
          <div className="grid grid-cols-3 gap-2">
            {SHIFT_ORDER.map((s) => {
              const sm = vs.sh[s];
              const sComps = sm ? (payMode === 'real' ? sm.comps : sm.comps_nom) : null;
              const sScore = sComps ? weightedScore(sComps, weights) : 0;
              const active = shift === s;
              return (
                <button
                  key={s}
                  onClick={() => setShift(s)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    active
                      ? 'border-amber-400/70 bg-amber-500/15 shadow-lg shadow-amber-500/10'
                      : 'border-slate-800 bg-slate-900/50 hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{SHIFT_LABELS[s]}</span>
                    <span className="font-mono text-sm font-black" style={{ color: scoreColor(sScore) }}>
                      {sScore.toFixed(0)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                    {s === 'morning' ? '05-12' : s === 'afternoon' ? '12-18' : '18-05+'}
                  </div>
                  {sm && (
                    <div className="text-[10px] text-slate-300 font-mono mt-1 flex justify-between">
                      <span>{fmtNum(sm.n)}单</span>
                      <span className="text-emerald-400">{fmtMoney(payMode === 'real' ? sm.ph : sm.phn)}/h</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Attribution Waterfall */}
        <div className="panel-card p-5 xl:col-span-7 flex flex-col">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              当日赚钱指数归因拆解（为什么今天是 {dayRec.v.all.idx.toFixed(1)} 分？）
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              Ridge 模型解释度 R²={meta.model_metrics.ridge_r2} · GBT R²={meta.model_metrics.gbt_r2}
            </span>
          </div>
          <p className="text-xs text-slate-400 mb-2">
            基于过去三年 {meta.range.total_days} 天数据，拆解天气、星期、假日、活动、季节与政策对综合景气指数的加减分贡献
          </p>
          <div className="flex-1 min-h-[210px]">
            <EChartBox option={attrOption} height={220} />
          </div>
        </div>
      </div>

      {/* Auto Route Strategy Strip */}
      {!loading && routePlan.some((r) => r.top.length > 0) && (
        <div className="panel-card p-3.5 flex flex-wrap items-center gap-3 border-l-4 border-l-emerald-400">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 shrink-0">
            <Navigation className="w-4 h-4" />
            <span>当日出车路线建议</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
            {routePlan.map((rp) => (
              <div key={rp.shift} className="flex items-center gap-1.5">
                <button
                  onClick={() => setShift(rp.shift)}
                  className={`font-semibold px-1.5 py-0.5 rounded cursor-pointer ${
                    shift === rp.shift ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {SHIFT_LABELS[rp.shift]}
                </button>
                <span className="text-slate-300">
                  {rp.top.map((t, i) => (
                    <span key={t.name}>
                      {i > 0 && <span className="text-slate-500 mx-1">/</span>}
                      <strong>{t.name}</strong>
                      <span className="text-emerald-400 font-mono text-[11px] ml-0.5">({t.score.toFixed(0)})</span>
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split: 263-Zone Map (Left) + Zone Details / Matrix (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="panel-card p-4 xl:col-span-7 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <span>纽约 263 区交互赚钱地图</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {SHIFT_LABELS[shift]} · {shift === 'morning' ? '05:00–12:00' : shift === 'afternoon' ? '12:00–18:00' : '18:00–次日05:00'}
                </span>
              </h3>
              <p className="text-[11px] text-slate-400">悬停查看完整指标，点击任意街区锁定右侧详情与热门目的地</p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={regionFilter}
                onChange={(e) => setRegionFilter(e.target.value)}
                className="bg-slate-900 border border-slate-700/60 rounded-lg px-2 py-1 text-xs text-slate-200 cursor-pointer"
              >
                <option value="all">高亮全部片区</option>
                {meta.regions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              <button
                onClick={() => setPlaying((p) => !p)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 cursor-pointer border border-slate-700/50"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{playing ? '暂停' : '轮播班次'}</span>
              </button>
            </div>
          </div>

          <div className="h-[520px] relative">
            {loading && (
              <div className="absolute inset-0 z-[500] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm rounded-xl text-sm text-amber-300">
                正在加载 {dayRec.ym} 街区明细分片…
              </div>
            )}
            {loadError && (
              <div className="absolute inset-0 z-[500] flex items-center justify-center bg-slate-950/80 rounded-xl text-xs text-rose-400 p-4">
                加载失败：{loadError}
              </div>
            )}
            <NycZoneMap
              geoJson={geoJson}
              metrics={activeMetrics}
              selectedZoneId={selectedZoneId}
              onSelectZone={setSelectedZoneId}
              metricKey={mapMetric}
              setMetricKey={setMapMetric}
              darkMode={darkMode}
              regionFilter={regionFilter}
            />
          </div>
        </div>

        {/* Right Panel: Locked Zone + Switchable Matrix/Ranking */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* Locked Zone Card */}
          {lockedZone && (
            <div className="panel-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <MapPin className="w-3.5 h-3.5 text-amber-400" />
                    <span>{lockedZone.borough}</span>
                    {regionMap.get(lockedZone.region) && (
                      <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 text-[10px]">
                        {regionMap.get(lockedZone.region)?.name}
                      </span>
                    )}
                    {lockedZone.is_cbd && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 text-[10px]">CBD</span>
                    )}
                  </div>
                  <h4 className="text-base font-bold mt-0.5">{lockedZone.name}</h4>
                </div>
                <div className="text-right shrink-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${gradeBgClass(lockedZone.grade)}`}>
                      {lockedZone.grade}
                    </span>
                    <span className="text-2xl font-black font-mono" style={{ color: scoreColor(lockedZone.score) }}>
                      {lockedZone.score.toFixed(1)}
                    </span>
                  </div>
                  {lockedZone.vs_base_trips !== null && (
                    <div className={`text-[10px] font-mono ${lockedZone.vs_base_trips >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      单量较常态 {lockedZone.vs_base_trips >= 0 ? '+' : ''}
                      {lockedZone.vs_base_trips.toFixed(0)}%
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5 mt-3 text-center">
                {[
                  ['出发单量', fmtNum(lockedZone.trips), 'text-sky-300'],
                  ['在途时薪', `${fmtMoney(lockedZone.pay_hr)}/h`, 'text-emerald-400'],
                  ['每英里', fmtMoney(lockedZone.pay_mile), 'text-slate-100'],
                  ['单均收入', fmtMoney(lockedZone.avg_earn), 'text-amber-300'],
                  ['小费率', fmtPct(lockedZone.tip_rate), 'text-pink-300'],
                  ['回程接单', `${lockedZone.backhaul.toFixed(0)}分`, 'text-violet-300'],
                  ['平均等车', fmtMin(lockedZone.wait_sec), 'text-cyan-300'],
                  ['平均车速', `${lockedZone.speed_mph.toFixed(1)}mph`, 'text-slate-200'],
                ].map(([lbl, val, cls]) => (
                  <div key={lbl} className="rounded-lg bg-slate-900/60 p-1.5 border border-slate-800/60">
                    <div className="text-[10px] text-slate-500">{lbl}</div>
                    <div className={`font-mono text-[11px] font-bold ${cls}`}>{val}</div>
                  </div>
                ))}
              </div>

              {/* 6-component mini bars */}
              <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 mt-3">
                {COMP_LABELS.map((lbl, i) => (
                  <div key={lbl}>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{lbl}</span>
                      <span className="font-mono text-slate-200">{lockedZone.comps[i].toFixed(0)}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden mt-0.5">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${lockedZone.comps[i]}%`,
                          backgroundColor: scoreColor(lockedZone.comps[i]),
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Top 3 Destinations */}
              {lockedZoneOd.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-slate-700/40">
                  <div className="text-[11px] text-slate-400 mb-1.5">
                    {SHIFT_LABELS[shift]}最常见目的地 Top 3（平均实收）：
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    {lockedZoneOd.slice(0, 3).map(([doId, tr, earn]) => (
                      <div key={doId} className="rounded-lg bg-slate-900/70 px-2 py-1.5 border border-slate-800/70">
                        <div className="text-[11px] font-medium truncate">
                          → {zoneMap.get(doId)?.name ?? `Zone ${doId}`}
                        </div>
                        <div className="flex justify-between font-mono text-[10px] text-slate-400 mt-0.5">
                          <span>{fmtNum(tr)}单</span>
                          <span className="text-emerald-400">{fmtMoney(earn, 1)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Region × Shift Matrix OR 263 Zone Rank Table */}
          <div className="panel-card p-4 flex-1 flex flex-col min-h-[280px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-700/50 text-xs">
                <button
                  onClick={() => setTableView('region_matrix')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    tableView === 'region_matrix' ? 'bg-amber-400 text-slate-950 font-semibold' : 'text-slate-400'
                  }`}
                >
                  片区 × 班次矩阵
                </button>
                <button
                  onClick={() => setTableView('zone_rank')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    tableView === 'zone_rank' ? 'bg-amber-400 text-slate-950 font-semibold' : 'text-slate-400'
                  }`}
                >
                  263 街区榜
                </button>
              </div>
              {tableView === 'zone_rank' && (
                <div className="relative flex-1 max-w-[160px]">
                  <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    value={zoneSearch}
                    onChange={(e) => setZoneSearch(e.target.value)}
                    placeholder="搜街区名…"
                    className="w-full bg-slate-900 border border-slate-700/60 rounded-lg pl-6 pr-2 py-1 text-xs"
                  />
                </div>
              )}
            </div>

            <div className="overflow-auto max-h-[300px] flex-1">
              {tableView === 'region_matrix' ? (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-900/95 text-slate-400 text-[11px]">
                    <tr>
                      <th className="text-left py-1.5 px-2 font-medium">片区（点击筛选地图）</th>
                      <th className="text-center py-1.5 px-1.5 font-medium">早班</th>
                      <th className="text-center py-1.5 px-1.5 font-medium">午班</th>
                      <th className="text-center py-1.5 px-1.5 font-medium">晚班</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {regionMatrix.map(({ region, perShift }) => (
                      <tr
                        key={region.id}
                        onClick={() => setRegionFilter(regionFilter === region.id ? 'all' : region.id)}
                        className={`cursor-pointer hover:bg-slate-800/60 transition ${
                          regionFilter === region.id ? 'bg-amber-500/10' : ''
                        }`}
                      >
                        <td className="py-1.5 px-2">
                          <div className="font-medium leading-tight">{region.name}</div>
                          <div className="text-[10px] text-slate-500">{region.en}</div>
                        </td>
                        {SHIFT_ORDER.map((s) => {
                          const cell = perShift[s];
                          if (!cell) return <td key={s} className="text-center text-slate-600">-</td>;
                          return (
                            <td
                              key={s}
                              onClick={(e) => {
                                e.stopPropagation();
                                setShift(s);
                                setCurveRegion(region.id);
                              }}
                              className="p-1 text-center"
                            >
                              <div
                                className={`rounded-md py-1 px-1.5 font-mono text-[11px] font-bold border ${
                                  s === shift ? 'border-white/50' : 'border-transparent'
                                }`}
                                style={{
                                  backgroundColor: `${scoreColor(cell.score)}28`,
                                  color: scoreColor(cell.score),
                                }}
                              >
                                {cell.score.toFixed(0)}
                                <div className="text-[9px] text-slate-300 font-normal">
                                  ${cell.payHr.toFixed(0)}/h
                                </div>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-900/95 text-slate-400 text-[10px]">
                    <tr>
                      <th className="text-left py-1.5 px-1.5 font-medium">街区</th>
                      {(
                        [
                          ['score', '指数'],
                          ['trips', '单量'],
                          ['pay_hr', '$/h'],
                          ['backhaul', '回程'],
                          ['tip_rate', '小费'],
                        ] as Array<[typeof zoneSort, string]>
                      ).map(([k, lbl]) => (
                        <th
                          key={k}
                          onClick={() => setZoneSort(k)}
                          className={`text-right py-1.5 px-1.5 font-medium cursor-pointer hover:text-amber-300 ${
                            zoneSort === k ? 'text-amber-300' : ''
                          }`}
                        >
                          <span className="inline-flex items-center gap-0.5">
                            {lbl}
                            <ArrowUpDown className="w-2.5 h-2.5" />
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {filteredZones.slice(0, 80).map((m) => (
                      <tr
                        key={m.id}
                        onClick={() => setSelectedZoneId(m.id)}
                        className={`cursor-pointer hover:bg-slate-800/60 transition ${
                          selectedZoneId === m.id ? 'bg-amber-500/15' : ''
                        }`}
                      >
                        <td className="py-1.5 px-1.5 max-w-[140px]">
                          <div className="truncate font-medium">{m.name}</div>
                          <div className="text-[9px] text-slate-500">{m.borough}</div>
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono font-bold" style={{ color: scoreColor(m.score) }}>
                          {m.score.toFixed(1)}
                        </td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-slate-300">{fmtNum(m.trips)}</td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-emerald-400">${m.pay_hr.toFixed(0)}</td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-violet-300">{m.backhaul.toFixed(0)}</td>
                        <td className="py-1.5 px-1.5 text-right font-mono text-amber-300">{(m.tip_rate * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 24-Hour Curve & 6 Fine Time Slots */}
      <div className="panel-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-sky-400" />
              当日 24 小时节奏曲线（业务日 05:00 → 次日 04:00+）
            </h3>
            <p className="text-xs text-slate-400">
              黄色高亮背景为当前选中班次 · 可切换查看全市或任意片区，同步对比 Uber / Lyft 与同星期历史均值
            </p>
          </div>
          <select
            value={curveRegion}
            onChange={(e) => setCurveRegion(e.target.value)}
            className="bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <option value="city">全纽约市（含同星期基线）</option>
            {meta.regions.map((r) => (
              <option key={r.id} value={r.id}>{r.name} · {r.en}</option>
            ))}
          </select>
        </div>

        <EChartBox option={curveOption} height={270} />

        {/* 6 Fine Slots */}
        {slotCards.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-800/70">
            {slotCards.map((sl) => (
              <div key={sl.id} className="rounded-xl bg-slate-900/60 p-3 border border-slate-800/70">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">{sl.label}</span>
                  <span className="text-[10px] font-mono text-slate-500">{sl.range.slice(0, 5)}</span>
                </div>
                <div className="text-base font-extrabold font-mono text-emerald-400 mt-1">
                  {fmtMoney(sl.pay_hr)}
                  <span className="text-[10px] text-slate-400 font-normal">/h</span>
                </div>
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
                  <span>{fmtNum(sl.trips)}单</span>
                  <span>{sl.speed_mph.toFixed(1)}mph</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
