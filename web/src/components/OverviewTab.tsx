import React, { useMemo, useState } from 'react';
import { TrendingUp, Flame, CloudRain, DollarSign, Award, ArrowRight, Filter } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from './EChartBox';
import type { DayRecord, MetaData, OverviewData, PayMode, Vendor, Weights } from '../types';
import {
  DOW_LABELS,
  fmtMoney,
  fmtNum,
  gradeBgClass,
  scoreToGrade,
  weightedScore,
} from '../utils/indexCalc';

interface OverviewTabProps {
  meta: MetaData;
  overview: OverviewData;
  vendor: Vendor;
  payMode: PayMode;
  weights: Weights;
  darkMode: boolean;
  onSelectDate: (d: string) => void;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  meta,
  overview,
  vendor,
  payMode,
  weights,
  darkMode,
  onSelectDate,
}) => {
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [weatherFilter, setWeatherFilter] = useState<string>('all');
  const [calFilter, setCalFilter] = useState<string>('all');

  const computedDays = useMemo(() => {
    return overview.days.map((day) => {
      const vs = day.v[vendor] ?? day.v.all;
      const comps = payMode === 'real' ? vs.comps : vs.comps_nom;
      const score = weightedScore(comps, weights);
      const grade = scoreToGrade(score);
      return {
        day,
        vs,
        score,
        grade,
        payHr: payMode === 'real' ? vs.ph : vs.phn,
        payMile: payMode === 'real' ? vs.pm : vs.pmn,
      };
    });
  }, [overview.days, vendor, payMode, weights]);

  const filtered = useMemo(() => {
    return computedDays.filter(({ day }) => {
      if (yearFilter !== 'all' && !day.d.startsWith(yearFilter)) return false;
      if (weatherFilter === 'rain_any' && !['rain', 'heavy_rain', 'storm'].includes(day.w.type)) return false;
      if (weatherFilter === 'snow_any' && !['snow', 'heavy_snow'].includes(day.w.type)) return false;
      if (weatherFilter === 'clear' && day.w.type !== 'clear') return false;
      if (weatherFilter === 'extreme' && !['heavy_rain', 'storm', 'heavy_snow', 'freezing', 'heatwave'].includes(day.w.type)) return false;
      if (calFilter === 'weekday' && day.dow >= 5) return false;
      if (calFilter === 'weekend' && day.dow < 5) return false;
      if (calFilter === 'holiday' && !day.hol && !day.eve) return false;
      if (calFilter === 'event' && !day.evt) return false;
      return true;
    });
  }, [computedDays, yearFilter, weatherFilter, calFilter]);

  const summary = useMemo(() => {
    if (filtered.length === 0) return null;
    const avgScore = filtered.reduce((a, x) => a + x.score, 0) / filtered.length;
    const avgPh = filtered.reduce((a, x) => a + x.payHr, 0) / filtered.length;
    const avgTrips = filtered.reduce((a, x) => a + x.vs.n, 0) / filtered.length;
    const sCount = filtered.filter((x) => x.score >= 80).length;
    const aCount = filtered.filter((x) => x.score >= 66 && x.score < 80).length;
    const clean = filtered.filter((x) => x.day.partial === 0);
    const best = [...clean].sort((a, b) => b.score - a.score)[0] ?? filtered[0];
    const worst = [...clean].sort((a, b) => a.score - b.score)[0] ?? filtered[0];
    return { avgScore, avgPh, avgTrips, sCount, aCount, best, worst };
  }, [filtered]);

  const years = useMemo(() => {
    const s = new Set(overview.days.map((d) => d.d.slice(0, 4)));
    return Array.from(s).sort();
  }, [overview.days]);

  const matchedSet = useMemo(() => new Set(filtered.map((x) => x.day.d)), [filtered]);
  const textColor = darkMode ? '#cbd5e1' : '#334155';
  const mutedColor = darkMode ? '#64748b' : '#94a3b8';

  const makeYearCalendarOption = (year: string): EChartsOption => {
    const dataRows = computedDays
      .filter(({ day }) => day.d.startsWith(year))
      .map(({ day, vs, score, grade, payHr }) => {
        const isDimmed = !matchedSet.has(day.d);
        return {
          value: [day.d, isDimmed ? -1 : score],
          rawScore: score,
          grade,
          payHr,
          trips: vs.n,
          wIcon: day.w.icon,
          wLabel: day.w.label,
          tmin: day.w.tmin,
          tmax: day.w.tmax,
          tags: day.tags,
          dow: day.dow,
          sh: vs.sh,
          itemStyle: isDimmed ? { color: darkMode ? '#1e293b' : '#e2e8f0', opacity: 0.35 } : undefined,
        };
      });

    return {
      tooltip: {
        backgroundColor: 'rgba(9,14,28,0.96)',
        borderColor: 'rgba(148,163,184,0.28)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: (params: any) => {
          const d = params.data;
          if (!d) return '';
          const tagsHtml = d.tags?.length
            ? `<div style="margin-top:4px;color:#fbbf24;font-size:11px">★ ${d.tags.join(' / ')}</div>`
            : '';
          const sm = (shiftKey: 'morning' | 'afternoon' | 'evening') => {
            const x = d.sh?.[shiftKey];
            if (!x) return '-';
            return weightedScore(payMode === 'real' ? x.comps : x.comps_nom, weights).toFixed(0);
          };
          const m = sm('morning');
          const a = sm('afternoon');
          const e = sm('evening');
          return `<div style="min-width:190px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:4px">
              <strong>${d.value[0]} ${DOW_LABELS[d.dow]}</strong>
              <span style="font-weight:800;color:${d.rawScore >= 80 ? '#34d399' : d.rawScore >= 66 ? '#fbbf24' : '#38bdf8'}">${d.grade} · ${d.rawScore.toFixed(1)}</span>
            </div>
            <div style="color:#cbd5e1;font-size:11px">${d.wIcon} ${d.wLabel} · ${d.tmin}°~${d.tmax}°C</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;margin-top:5px;font-family:JetBrains Mono,monospace;font-size:11px">
              <span style="color:#94a3b8">单量</span><span style="text-align:right">${fmtNum(d.trips)}</span>
              <span style="color:#94a3b8">在途时薪</span><span style="text-align:right;color:#34d399">${fmtMoney(d.payHr)}/h</span>
              <span style="color:#94a3b8">早/午/晚</span><span style="text-align:right">${m} / ${a} / ${e}</span>
            </div>
            ${tagsHtml}
            <div style="margin-top:5px;font-size:10px;color:#64748b">点击查看当日区域 × 时段详情 →</div>
          </div>`;
        },
      },
      visualMap: {
        show: false,
        type: 'piecewise',
        pieces: [
          { min: 80, color: '#10b981' },
          { min: 66, max: 79.99, color: '#f59e0b' },
          { min: 50, max: 65.99, color: '#38bdf8' },
          { min: 36, max: 49.99, color: '#475569' },
          { min: 0, max: 35.99, color: '#e11d48' },
          { max: -0.1, color: darkMode ? '#1e293b' : '#e2e8f0' },
        ],
      },
      calendar: {
        top: 26,
        left: 36,
        right: 16,
        bottom: 10,
        cellSize: ['auto', 15],
        range: year,
        itemStyle: {
          borderWidth: 2,
          borderColor: darkMode ? '#0c1222' : '#ffffff',
          color: darkMode ? '#0f172a' : '#f1f5f9',
        },
        splitLine: { show: true, lineStyle: { color: darkMode ? '#1e293b' : '#cbd5e1', width: 1 } },
        yearLabel: { show: true, color: textColor, fontWeight: 700, fontSize: 13, margin: 18 },
        monthLabel: { color: mutedColor, fontSize: 10, nameMap: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] },
        dayLabel: { color: mutedColor, fontSize: 9, firstDay: 1, nameMap: ['日', '一', '二', '三', '四', '五', '六'] },
      },
      series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: dataRows }],
    };
  };

  // Rolling 14-day trend chart with policy milestone markLines
  const trendOption = useMemo<EChartsOption>(() => {
    const dates = computedDays.map((x) => x.day.d);
    const scores = computedDays.map((x) => x.score);
    const rolling = scores.map((_, i) => {
      const s = Math.max(0, i - 13);
      const sub = scores.slice(s, i + 1);
      return Math.round((sub.reduce((a, b) => a + b, 0) / sub.length) * 10) / 10;
    });
    const payHrArr = computedDays.map((x) => Math.round(x.payHr * 100) / 100);

    return {
      grid: { left: 48, right: 54, top: 38, bottom: 38 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(9,14,28,0.96)',
        borderColor: 'rgba(148,163,184,0.28)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
      },
      legend: {
        top: 2,
        right: 8,
        textStyle: { color: mutedColor, fontSize: 11 },
        data: ['每日赚钱指数', '14日均线', '在途时薪 $/hr'],
      },
      dataZoom: [
        { type: 'inside' },
        { type: 'slider', height: 18, bottom: 6, borderColor: 'transparent', fillerColor: 'rgba(245,158,11,0.18)' },
      ],
      xAxis: {
        type: 'category',
        data: dates,
        axisLabel: { color: mutedColor, fontSize: 10 },
        axisLine: { lineStyle: { color: darkMode ? '#1e293b' : '#cbd5e1' } },
      },
      yAxis: [
        {
          type: 'value',
          name: '指数',
          min: 0,
          max: 100,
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
          name: '每日赚钱指数',
          type: 'bar',
          data: scores,
          barMaxWidth: 3,
          itemStyle: { color: 'rgba(56,189,248,0.28)' },
        },
        {
          name: '14日均线',
          type: 'line',
          data: rolling,
          smooth: true,
          showSymbol: false,
          lineStyle: { color: '#f59e0b', width: 2.5 },
          markLine: {
            symbol: ['none', 'none'],
            label: {
              formatter: (p: any) => p.name,
              position: 'insideEndTop',
              fontSize: 9,
              color: '#f8fafc',
              backgroundColor: 'rgba(15,23,42,0.8)',
              padding: [2, 4],
              borderRadius: 4,
            },
            data: meta.policies
              .filter((p) => dates.includes(p.date))
              .map((p) => ({
                xAxis: p.date,
                name: p.label,
                lineStyle: { color: p.color, type: 'dashed', width: 1.4 },
              })),
          },
        },
        {
          name: '在途时薪 $/hr',
          type: 'line',
          yAxisIndex: 1,
          data: payHrArr,
          smooth: true,
          showSymbol: false,
          lineStyle: { color: '#10b981', width: 1.4, opacity: 0.7 },
        },
      ],
    };
  }, [computedDays, meta.policies, darkMode, mutedColor]);

  const topFive = useMemo(() => {
    return [...filtered]
      .filter((x) => x.day.partial === 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }, [filtered]);

  return (
    <div className="space-y-5">
      {/* KPI Hero Row */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
          <div className="panel-card p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <TrendingUp className="w-3.5 h-3.5 text-amber-400" />
              <span>平均赚钱指数</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold font-mono tabular text-amber-300">
                {summary.avgScore.toFixed(1)}
              </span>
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${gradeBgClass(scoreToGrade(summary.avgScore))}`}>
                {scoreToGrade(summary.avgScore)} 级
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">匹配 {filtered.length} 天</div>
          </div>

          <div className="panel-card p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>日均在途时薪</span>
            </div>
            <div className="mt-1.5 text-2xl font-extrabold font-mono tabular text-emerald-400">
              {fmtMoney(summary.avgPh)}
              <span className="text-xs font-normal text-slate-400">/h</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {payMode === 'real' ? '已剔除 TLC 法定调薪' : '实际账面美元（含小费）'}
            </div>
          </div>

          <div className="panel-card p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Flame className="w-3.5 h-3.5 text-sky-400" />
              <span>日均成交单量</span>
            </div>
            <div className="mt-1.5 text-2xl font-extrabold font-mono tabular text-sky-300">
              {fmtNum(summary.avgTrips)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Uber {vendor === 'lyft' ? '未计入' : `占比 ${(meta.range.uber_trips / Math.max(meta.range.total_trips, 1) * 100).toFixed(0)}%`}
            </div>
          </div>

          <div className="panel-card p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Award className="w-3.5 h-3.5 text-emerald-400" />
              <span>S / A 黄金出车日</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold font-mono tabular">{summary.sCount + summary.aCount}</span>
              <span className="text-xs text-emerald-400 font-mono">S:{summary.sCount}</span>
              <span className="text-xs text-amber-400 font-mono">A:{summary.aCount}</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              占筛选天数的 {(((summary.sCount + summary.aCount) / Math.max(filtered.length, 1)) * 100).toFixed(1)}%
            </div>
          </div>

          <button
            onClick={() => onSelectDate(summary.best.day.d)}
            className="panel-card p-4 text-left hover:border-emerald-500/50 transition cursor-pointer group"
          >
            <div className="flex items-center justify-between text-xs text-emerald-400">
              <span>最佳赚钱日</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="mt-1.5 text-lg font-extrabold font-mono tabular">{summary.best.day.d}</div>
            <div className="text-[11px] text-slate-400 mt-0.5 truncate">
              {summary.best.day.w.icon} {summary.best.score.toFixed(1)} · {summary.best.day.tags[0] ?? summary.best.day.w.label}
            </div>
          </button>

          <button
            onClick={() => onSelectDate(summary.worst.day.d)}
            className="panel-card p-4 text-left hover:border-rose-500/50 transition cursor-pointer group"
          >
            <div className="flex items-center justify-between text-xs text-rose-400">
              <span>最冷清日</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition" />
            </div>
            <div className="mt-1.5 text-lg font-extrabold font-mono tabular">{summary.worst.day.d}</div>
            <div className="text-[11px] text-slate-400 mt-0.5 truncate">
              {summary.worst.day.w.icon} {summary.worst.score.toFixed(1)} · {summary.worst.day.tags[0] ?? summary.worst.day.w.label}
            </div>
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="panel-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-1.5 text-slate-200 cursor-pointer"
          >
            <option value="all">全部年份</option>
            {years.map((y) => (
              <option key={y} value={y}>{y} 年</option>
            ))}
          </select>

          <select
            value={weatherFilter}
            onChange={(e) => setWeatherFilter(e.target.value)}
            className="bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-1.5 text-slate-200 cursor-pointer"
          >
            <option value="all">全部天气</option>
            <option value="rain_any">🌧 降雨/暴雨/雷暴</option>
            <option value="snow_any">❄️ 降雪/强降雪</option>
            <option value="extreme">⚡ 极端天气（暴雨/雪/严寒/酷热）</option>
            <option value="clear">☀️ 晴朗</option>
          </select>

          <select
            value={calFilter}
            onChange={(e) => setCalFilter(e.target.value)}
            className="bg-slate-900 border border-slate-700/60 rounded-lg px-2.5 py-1.5 text-slate-200 cursor-pointer"
          >
            <option value="all">全部日期类型</option>
            <option value="weekday">仅工作日</option>
            <option value="weekend">仅周末</option>
            <option value="holiday">节假日 & 前夜</option>
            <option value="event">城市大活动（美网/UNGA/马拉松等）</option>
          </select>
        </div>

        {/* Grade legend */}
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <span>等级：</span>
          {[
            ['S ≥80', 'bg-emerald-500'],
            ['A 66+', 'bg-amber-500'],
            ['B 50+', 'bg-sky-400'],
            ['C 36+', 'bg-slate-500'],
            ['D <36', 'bg-rose-600'],
          ].map(([lbl, cls]) => (
            <span key={lbl} className="flex items-center gap-1">
              <span className={`w-2.5 h-2.5 rounded-sm ${cls}`} />
              <span className="font-mono">{lbl}</span>
            </span>
          ))}
        </div>
      </div>

      {/* 3-Year Calendar Heatmap */}
      <div className="panel-card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-bold">三年每日赚钱指数日历热力图</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              点击任意方块直接进入当日「263 区域 × 早/午/晚班 × 24 小时」赚钱看板
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            业务日口径：早 05-12 · 午 12-18 · 晚 18-次日05
          </span>
        </div>

        <div className="space-y-3">
          {[...years]
            .reverse()
            .filter((y) => yearFilter === 'all' || y === yearFilter)
            .map((year) => (
              <div key={year} className="rounded-xl bg-slate-900/40 light:bg-slate-50 p-2 border border-slate-800/50 light:border-slate-200">
                <EChartBox
                  option={makeYearCalendarOption(year)}
                  height={165}
                  onChartClick={(params) => {
                    const d = params?.data?.value?.[0];
                    if (typeof d === 'string') onSelectDate(d);
                  }}
                />
              </div>
            ))}
        </div>
      </div>

      {/* Trend Line + Top 6 Highlight */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="panel-card p-5 xl:col-span-2">
          <h3 className="text-sm font-bold mb-1">三年趋势与政策拐点（可拖拽缩放）</h3>
          <p className="text-xs text-slate-400 mb-2">
            虚线标注：2024-03 TLC 年调 +3.49%、2025-01 曼哈顿拥堵费上线、2025-08 调薪 +5% 与反锁号、2026-03 调薪 +3.36%
          </p>
          <EChartBox option={trendOption} height={300} />
        </div>

        <div className="panel-card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <CloudRain className="w-4 h-4 text-amber-400" />
              当前筛选 · 最赚 Top 6
            </h3>
            <span className="text-[11px] text-slate-500">点击下钻</span>
          </div>
          <div className="space-y-2 flex-1">
            {topFive.map((item, i) => (
              <button
                key={item.day.d}
                onClick={() => onSelectDate(item.day.d)}
                className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/60 hover:bg-slate-800/80 border border-slate-800/70 transition cursor-pointer text-left"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-xs text-slate-500 w-4">#{i + 1}</span>
                  <span className="text-base">{item.day.w.icon}</span>
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold flex items-center gap-1.5">
                      <span>{item.day.d}</span>
                      <span className="text-slate-400 font-sans font-normal">{DOW_LABELS[item.day.dow]}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {item.day.tags[0] ?? `${item.day.w.label} ${item.day.w.precip > 0 ? `${item.day.w.precip}mm` : ''}`}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-sm font-bold text-emerald-400">{item.score.toFixed(1)}</div>
                  <div className="font-mono text-[10px] text-slate-400">{fmtMoney(item.payHr)}/h</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
