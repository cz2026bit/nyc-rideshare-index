import React, { useMemo, useState } from 'react';
import { CloudSun, Sparkles, ArrowRight, RefreshCw } from 'lucide-react';
import type { DayRecord, MetaData, OverviewData, PayMode, ShiftId, Vendor, Weights } from '../types';
import {
  DOW_LABELS,
  SHIFT_LABELS,
  fmtMoney,
  fmtNum,
  gradeBgClass,
  scoreColor,
  scoreToGrade,
  weightedScore,
} from '../utils/indexCalc';

interface PlannerTabProps {
  meta: MetaData;
  overview: OverviewData;
  vendor: Vendor;
  payMode: PayMode;
  weights: Weights;
  onSelectDate: (d: string) => void;
}

interface ForecastDay {
  date: string;
  dow: number;
  month: number;
  tmax: number;
  tmin: number;
  precip: number;
  snow: number;
  wcode: number;
  weatherType: string;
  windMax: number;
}

function wcodeToType(code: number, precip: number, snow: number, tmax: number, tmin: number): string {
  if (snow >= 5 || [73, 75, 77, 85, 86].includes(code)) return 'heavy_snow';
  if (snow >= 0.8 || [71, 66, 67].includes(code)) return 'snow';
  if ([95, 96, 99].includes(code)) return 'storm';
  if (precip >= 15 || [65, 82].includes(code)) return 'heavy_rain';
  if (precip >= 1.5 || [51, 53, 55, 61, 63, 80, 81].includes(code)) return 'rain';
  if (tmax >= 32) return 'heatwave';
  if (tmin <= -3) return 'freezing';
  if ([0, 1].includes(code)) return 'clear';
  return 'cloudy';
}

function findSimilarDays(
  days: DayRecord[],
  vendor: Vendor,
  payMode: PayMode,
  weights: Weights,
  scenario: { dow: number; month: number; weatherType: string; precip: number; snow: number; tempAvg: number; isHoliday: boolean; hasEvent: boolean }
) {
  const scored = days
    .filter((d) => d.partial === 0)
    .map((d) => {
      let dist = 0;
      // Same DOW heavily weighted; same weekend/weekday type
      if (d.dow !== scenario.dow) {
        dist += d.dow >= 5 === scenario.dow >= 5 ? 2.2 : 5.0;
      }
      // Circular month distance
      const mdiff = Math.min(Math.abs(Number(d.d.slice(5, 7)) - scenario.month), 12 - Math.abs(Number(d.d.slice(5, 7)) - scenario.month));
      dist += mdiff * 0.55;
      // Weather match
      if (d.w.type !== scenario.weatherType) {
        const rainSet = new Set(['rain', 'heavy_rain', 'storm']);
        const snowSet = new Set(['snow', 'heavy_snow']);
        if (rainSet.has(d.w.type) && rainSet.has(scenario.weatherType)) dist += 1.2;
        else if (snowSet.has(d.w.type) && snowSet.has(scenario.weatherType)) dist += 1.2;
        else dist += 3.5;
      }
      dist += Math.min(Math.abs(d.w.precip - scenario.precip) * 0.12, 3.0);
      dist += Math.min(Math.abs(d.w.snow - scenario.snow) * 0.35, 3.0);
      dist += Math.min(Math.abs(d.w.tavg - scenario.tempAvg) * 0.08, 2.5);
      if (Boolean(d.hol) !== scenario.isHoliday) dist += 4.0;
      if (Boolean(d.evt) !== scenario.hasEvent) dist += 2.0;

      const vs = d.v[vendor] ?? d.v.all;
      const score = weightedScore(payMode === 'real' ? vs.comps : vs.comps_nom, weights);
      const shiftScores: Record<ShiftId, number> = {
        morning: vs.sh.morning ? weightedScore(payMode === 'real' ? vs.sh.morning.comps : vs.sh.morning.comps_nom, weights) : 0,
        afternoon: vs.sh.afternoon ? weightedScore(payMode === 'real' ? vs.sh.afternoon.comps : vs.sh.afternoon.comps_nom, weights) : 0,
        evening: vs.sh.evening ? weightedScore(payMode === 'real' ? vs.sh.evening.comps : vs.sh.evening.comps_nom, weights) : 0,
      };
      return { day: d, dist, score, payHr: payMode === 'real' ? vs.ph : vs.phn, trips: vs.n, shiftScores };
    });

  scored.sort((a, b) => a.dist - b.dist);
  const top = scored.slice(0, 8);
  const wSum = top.reduce((a, x) => a + 1 / (x.dist + 0.5), 0);
  const predScore = top.reduce((a, x) => a + x.score * (1 / (x.dist + 0.5)), 0) / wSum;
  const predPh = top.reduce((a, x) => a + x.payHr * (1 / (x.dist + 0.5)), 0) / wSum;
  const predTrips = top.reduce((a, x) => a + x.trips * (1 / (x.dist + 0.5)), 0) / wSum;
  const predShifts: Record<ShiftId, number> = {
    morning: top.reduce((a, x) => a + x.shiftScores.morning * (1 / (x.dist + 0.5)), 0) / wSum,
    afternoon: top.reduce((a, x) => a + x.shiftScores.afternoon * (1 / (x.dist + 0.5)), 0) / wSum,
    evening: top.reduce((a, x) => a + x.shiftScores.evening * (1 / (x.dist + 0.5)), 0) / wSum,
  };
  return { matches: top, predScore, predPh, predTrips, predShifts };
}

export const PlannerTab: React.FC<PlannerTabProps> = ({
  meta,
  overview,
  vendor,
  payMode,
  weights,
  onSelectDate,
}) => {
  const [dow, setDow] = useState(4); // Friday default
  const [month, setMonth] = useState(12);
  const [weatherType, setWeatherType] = useState('rain');
  const [precip, setPrecip] = useState(12);
  const [snow, setSnow] = useState(0);
  const [tempAvg, setTempAvg] = useState(6);
  const [isHoliday, setIsHoliday] = useState(false);
  const [hasEvent, setHasEvent] = useState(false);

  const [forecast, setForecast] = useState<ForecastDay[] | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState<string | null>(null);

  const sim = useMemo(
    () =>
      findSimilarDays(overview.days, vendor, payMode, weights, {
        dow,
        month,
        weatherType,
        precip,
        snow,
        tempAvg,
        isHoliday,
        hasEvent,
      }),
    [overview.days, vendor, payMode, weights, dow, month, weatherType, precip, snow, tempAvg, isHoliday, hasEvent]
  );

  const loadLiveForecast = async () => {
    setFetching(true);
    setFetchErr(null);
    try {
      const url =
        'https://api.open-meteo.com/v1/forecast?latitude=40.758&longitude=-73.9855&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_gusts_10m_max&timezone=America%2FNew_York&forecast_days=7';
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const d = json.daily;
      const rows: ForecastDay[] = d.time.map((dtStr: string, i: number) => {
        const dt = new Date(`${dtStr}T12:00:00`);
        const jsDow = dt.getDay(); // 0=Sun..6=Sat -> Mon=0..Sun=6
        const mDow = (jsDow + 6) % 7;
        const p = Number(d.precipitation_sum[i] ?? 0);
        const s = Number(d.snowfall_sum[i] ?? 0);
        const tmax = Number(d.temperature_2m_max[i] ?? 10);
        const tmin = Number(d.temperature_2m_min[i] ?? 2);
        const wcode = Number(d.weather_code[i] ?? 0);
        return {
          date: dtStr,
          dow: mDow,
          month: dt.getMonth() + 1,
          tmax: Math.round(tmax * 10) / 10,
          tmin: Math.round(tmin * 10) / 10,
          precip: Math.round(p * 10) / 10,
          snow: Math.round(s * 10) / 10,
          wcode,
          weatherType: wcodeToType(wcode, p, s, tmax, tmin),
          windMax: Math.round(Number(d.wind_gusts_10m_max[i] ?? 10) * 0.621371),
        };
      });
      setForecast(rows);
    } catch (e: any) {
      setFetchErr(`暂无法连接 Open-Meteo 实时预报（${e?.message ?? e}），您仍可使用下方场景模拟器`);
    } finally {
      setFetching(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live 7-day Forecast Banner */}
      <div className="panel-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <CloudSun className="w-5 h-5 text-amber-400" />
              未来 7 天纽约出车预测（实时天气 × 三年相似历史日匹配）
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              调用 Open-Meteo 实时 7 日预报，并从过去三年 1,095 天真实订单中寻找最接近的 8 个历史日加权估算赚钱指数
            </p>
          </div>
          <button
            onClick={loadLiveForecast}
            disabled={fetching}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${fetching ? 'animate-spin' : ''}`} />
            <span>{forecast ? '刷新未来 7 天预报' : '拉取实时 7 天天气并预测'}</span>
          </button>
        </div>

        {fetchErr && <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">{fetchErr}</div>}

        {forecast && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 mt-3">
            {forecast.map((fd) => {
              const p = findSimilarDays(overview.days, vendor, payMode, weights, {
                dow: fd.dow,
                month: fd.month,
                weatherType: fd.weatherType,
                precip: fd.precip,
                snow: fd.snow,
                tempAvg: (fd.tmax + fd.tmin) / 2,
                isHoliday: fd.date.endsWith('-12-31') || fd.date.endsWith('-01-01'),
                hasEvent: false,
              });
              const wm = meta.weather_meta[fd.weatherType] ?? meta.weather_meta.cloudy;
              const g = scoreToGrade(p.predScore);
              return (
                <button
                  key={fd.date}
                  onClick={() => {
                    setDow(fd.dow);
                    setMonth(fd.month);
                    setWeatherType(fd.weatherType);
                    setPrecip(fd.precip);
                    setSnow(fd.snow);
                    setTempAvg(Math.round((fd.tmax + fd.tmin) / 2));
                  }}
                  className="p-3 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="font-bold">{fd.date.slice(5)}</span>
                    <span className="text-slate-400 font-sans">{DOW_LABELS[fd.dow]}</span>
                  </div>
                  <div className="mt-1.5 text-sm">
                    {wm.icon} <span className="text-xs text-slate-300">{wm.label}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {fd.tmin}°~{fd.tmax}°C {fd.precip > 0 ? `· ${fd.precip}mm` : ''}
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-800 flex items-center justify-between">
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${gradeBgClass(g)}`}>{g}</span>
                    <span className="font-mono text-xl font-black" style={{ color: scoreColor(p.predScore) }}>
                      {p.predScore.toFixed(0)}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-1 flex justify-between">
                    <span>早 {p.predShifts.morning.toFixed(0)}</span>
                    <span>午 {p.predShifts.afternoon.toFixed(0)}</span>
                    <span>晚 {p.predShifts.evening.toFixed(0)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Scenario Simulator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="panel-card p-5 xl:col-span-4 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            自定义出车场景模拟器
          </h3>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">星期几</span>
              <select value={dow} onChange={(e) => setDow(Number(e.target.value))} className="w-full bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-2">
                {DOW_LABELS.map((l, i) => <option key={l} value={i}>{l}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">月份</span>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="w-full bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-2">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m} 月</option>)}
              </select>
            </label>
          </div>

          <label className="space-y-1 block text-xs">
            <span className="text-slate-400">天气状况</span>
            <select value={weatherType} onChange={(e) => setWeatherType(e.target.value)} className="w-full bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-2">
              {Object.entries(meta.weather_meta).map(([k, v]) => (
                <option key={k} value={k}>{v.icon} {v.label}</option>
              ))}
            </select>
          </label>

          <div className="space-y-2.5 text-xs">
            <div>
              <div className="flex justify-between mb-1"><span className="text-slate-400">降水量</span><span className="font-mono">{precip} mm</span></div>
              <input type="range" min={0} max={50} value={precip} onChange={(e) => setPrecip(Number(e.target.value))} className="w-full accent-sky-400" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="text-slate-400">降雪量</span><span className="font-mono">{snow} cm</span></div>
              <input type="range" min={0} max={25} step={0.5} value={snow} onChange={(e) => setSnow(Number(e.target.value))} className="w-full accent-cyan-200" />
            </div>
            <div>
              <div className="flex justify-between mb-1"><span className="text-slate-400">日均气温</span><span className="font-mono">{tempAvg} °C</span></div>
              <input type="range" min={-10} max={35} value={tempAvg} onChange={(e) => setTempAvg(Number(e.target.value))} className="w-full accent-amber-400" />
            </div>
          </div>

          <div className="flex gap-4 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isHoliday} onChange={(e) => setIsHoliday(e.target.checked)} className="accent-amber-400" />
              <span>节假日</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={hasEvent} onChange={(e) => setHasEvent(e.target.checked)} className="accent-amber-400" />
              <span>城市重大活动</span>
            </label>
          </div>
        </div>

        {/* Prediction Results & Similar Historical Days */}
        <div className="panel-card p-5 xl:col-span-8 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-slate-900/70 p-4 border border-slate-800">
              <div className="text-xs text-slate-400">预计赚钱指数</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-3xl font-black font-mono" style={{ color: scoreColor(sim.predScore) }}>
                  {sim.predScore.toFixed(1)}
                </span>
                <span className={`text-xs font-bold px-2 py-0.5 rounded border ${gradeBgClass(scoreToGrade(sim.predScore))}`}>
                  {scoreToGrade(sim.predScore)} 级
                </span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-900/70 p-4 border border-slate-800">
              <div className="text-xs text-slate-400">预计在途时薪</div>
              <div className="mt-1 text-2xl font-black font-mono text-emerald-400">{fmtMoney(sim.predPh)}<span className="text-xs font-normal text-slate-400">/h</span></div>
            </div>
            <div className="rounded-xl bg-slate-900/70 p-4 border border-slate-800">
              <div className="text-xs text-slate-400">预计全城单量</div>
              <div className="mt-1 text-2xl font-black font-mono text-sky-300">{fmtNum(sim.predTrips)}</div>
            </div>
            <div className="rounded-xl bg-slate-900/70 p-4 border border-slate-800">
              <div className="text-xs text-slate-400">早 / 午 / 晚 预估</div>
              <div className="mt-2 flex items-center justify-between font-mono text-sm font-bold">
                <span style={{ color: scoreColor(sim.predShifts.morning) }}>{sim.predShifts.morning.toFixed(0)}</span>
                <span className="text-slate-600">/</span>
                <span style={{ color: scoreColor(sim.predShifts.afternoon) }}>{sim.predShifts.afternoon.toFixed(0)}</span>
                <span className="text-slate-600">/</span>
                <span style={{ color: scoreColor(sim.predShifts.evening) }}>{sim.predShifts.evening.toFixed(0)}</span>
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold text-slate-300 mb-2">过去三年最相似的 8 个历史日（点击任意一天查看当时的真实 263 区地图）</h4>
            <div className="overflow-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-900/90 text-slate-400 text-[10px]">
                  <tr>
                    <th className="text-left py-2 px-2">历史日期</th>
                    <th className="text-left py-2 px-2">当时天气 / 标签</th>
                    <th className="text-right py-2 px-2">综合指数</th>
                    <th className="text-right py-2 px-2">早/午/晚</th>
                    <th className="text-right py-2 px-2">时薪</th>
                    <th className="text-right py-2 px-2">单量</th>
                    <th className="py-2 px-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {sim.matches.map((m) => (
                    <tr
                      key={m.day.d}
                      onClick={() => onSelectDate(m.day.d)}
                      className="hover:bg-slate-800/60 cursor-pointer transition"
                    >
                      <td className="py-2 px-2 font-mono whitespace-nowrap">
                        {m.day.d} <span className="text-slate-400 font-sans">{DOW_LABELS[m.day.dow]}</span>
                      </td>
                      <td className="py-2 px-2">
                        {m.day.w.icon} {m.day.w.label} {m.day.w.tavg}°C
                        {m.day.w.precip > 0 ? ` · ${m.day.w.precip}mm` : ''}
                        {m.day.tags.length > 0 && <span className="ml-1 text-[10px] text-amber-300">{m.day.tags[0]}</span>}
                      </td>
                      <td className="py-2 px-2 text-right font-mono font-bold" style={{ color: scoreColor(m.score) }}>
                        {m.score.toFixed(1)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-300">
                        {m.shiftScores.morning.toFixed(0)} / {m.shiftScores.afternoon.toFixed(0)} / {m.shiftScores.evening.toFixed(0)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-emerald-400">{fmtMoney(m.payHr)}/h</td>
                      <td className="py-2 px-2 text-right font-mono text-slate-300">{fmtNum(m.trips)}</td>
                      <td className="py-2 px-2 text-right text-slate-500"><ArrowRight className="w-3 h-3 inline" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-800/70">
            * 注：点击任意相似历史日，即可直接参考该日 {SHIFT_LABELS.morning}/{SHIFT_LABELS.afternoon}/{SHIFT_LABELS.evening} 各区域热力分布规划实际出车路线。
          </div>
        </div>
      </div>
    </div>
  );
};
