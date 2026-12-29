import React, { useMemo, useState } from 'react';
import { CloudRain, Trophy, Landmark, Activity, Layers, ArrowRight } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from './EChartBox';
import type { LabData, MetaData, ShiftId } from '../types';
import {
  DOW_LABELS,
  SHIFT_LABELS,
  fmtMoney,
  fmtNum,
  fmtPct,
  gradeBgClass,
  scoreColor,
} from '../utils/indexCalc';

interface LabTabProps {
  meta: MetaData;
  lab: LabData;
  darkMode: boolean;
  onSelectDate: (d: string) => void;
}

export const LabTab: React.FC<LabTabProps> = ({ meta, lab, darkMode, onSelectDate }) => {
  const [rankTab, setRankTab] = useState<'top' | 'bottom'>('top');
  const [regShift, setRegShift] = useState<ShiftId>('evening');

  const mutedColor = darkMode ? '#64748b' : '#94a3b8';
  const gridLine = darkMode ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.08)';

  // 1. Weather impact bar chart
  const weatherOpt = useMemo<EChartsOption>(() => {
    const rows = [...lab.weather_impact].sort((a, b) => a.idx - b.idx);
    return {
      grid: { left: 96, right: 48, top: 18, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(9,14,28,0.96)',
        borderColor: 'rgba(148,163,184,0.28)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: (params: any) => {
          const r = rows[params[0]?.dataIndex ?? 0];
          if (!r) return '';
          return `<div><strong>${r.icon} ${r.label}</strong> (${r.days}天)
            <div style="font-family:JetBrains Mono,monospace;font-size:11px;margin-top:4px">
              平均指数: <strong>${r.idx}</strong> (较晴天 ${r.delta >= 0 ? '+' : ''}${r.delta})<br/>
              日均单量: ${fmtNum(r.trips)}<br/>
              在途时薪: ${fmtMoney(r.ph)}/h · 车速: ${r.sp} mph<br/>
              平均等车: ${(r.wt / 60).toFixed(1)} 分 · 小费率: ${fmtPct(r.tr)}
            </div></div>`;
        },
      },
      xAxis: { type: 'value', min: 30, max: 90, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { lineStyle: { color: gridLine } } },
      yAxis: {
        type: 'category',
        data: rows.map((r) => `${r.icon} ${r.label} (${r.days})`),
        axisLabel: { color: darkMode ? '#e2e8f0' : '#0f172a', fontSize: 11 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: rows.map((r) => ({ value: r.idx, itemStyle: { color: r.color, borderRadius: [0, 6, 6, 0] } })),
          label: {
            show: true,
            position: 'right',
            fontSize: 10,
            color: darkMode ? '#cbd5e1' : '#334155',
            formatter: (p: any) => {
              const r = rows[p.dataIndex];
              return `${r.idx} (${r.delta >= 0 ? '+' : ''}${r.delta})`;
            },
          },
        },
      ],
    };
  }, [lab.weather_impact, darkMode, mutedColor, gridLine]);

  // 2. Precipitation & Temp curves
  const rainOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 44, right: 44, top: 32, bottom: 32 },
    tooltip: { trigger: 'axis', backgroundColor: 'rgba(9,14,28,0.96)', textStyle: { color: '#f1f5f9', fontSize: 12 } },
    legend: { top: 0, textStyle: { color: mutedColor, fontSize: 11 } },
    xAxis: { type: 'category', data: lab.rain_curve.map((r) => r.bucket), axisLabel: { color: mutedColor, fontSize: 10 } },
    yAxis: [
      { type: 'value', name: '指数', min: 40, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { lineStyle: { color: gridLine } } },
      { type: 'value', name: 'mph', nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { show: false } },
    ],
    series: [
      { name: '赚钱指数', type: 'bar', data: lab.rain_curve.map((r) => r.idx), barMaxWidth: 32, itemStyle: { color: '#3b82f6', borderRadius: [5, 5, 0, 0] } },
      { name: '平均车速', type: 'line', yAxisIndex: 1, data: lab.rain_curve.map((r) => r.sp), smooth: true, lineStyle: { color: '#f59e0b', width: 2.5 } },
    ],
  }), [lab.rain_curve, mutedColor, gridLine]);

  const tempOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 44, right: 44, top: 32, bottom: 32 },
    tooltip: { trigger: 'axis', backgroundColor: 'rgba(9,14,28,0.96)', textStyle: { color: '#f1f5f9', fontSize: 12 } },
    legend: { top: 0, textStyle: { color: mutedColor, fontSize: 11 } },
    xAxis: { type: 'category', data: lab.temp_curve.map((r) => r.bucket), axisLabel: { color: mutedColor, fontSize: 10 } },
    yAxis: [
      { type: 'value', name: '指数', min: 40, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { lineStyle: { color: gridLine } } },
      { type: 'value', name: '$/hr', nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { show: false } },
    ],
    series: [
      { name: '赚钱指数', type: 'line', smooth: true, data: lab.temp_curve.map((r) => r.idx), areaStyle: { color: 'rgba(245,158,11,0.12)' }, lineStyle: { color: '#f59e0b', width: 2.5 } },
      { name: '在途时薪', type: 'line', yAxisIndex: 1, smooth: true, data: lab.temp_curve.map((r) => r.ph), lineStyle: { color: '#10b981', width: 2 } },
    ],
  }), [lab.temp_curve, mutedColor, gridLine]);

  // 3. DOW × Shift Heatmap
  const dowShiftOpt = useMemo<EChartsOption>(() => {
    const shifts: ShiftId[] = ['morning', 'afternoon', 'evening'];
    const data: Array<[number, number, number]> = [];
    for (const r of lab.dow_shift_matrix) {
      data.push([r.dow, shifts.indexOf(r.shift), r.idx]);
    }
    return {
      grid: { left: 56, right: 20, top: 16, bottom: 32 },
      tooltip: {
        backgroundColor: 'rgba(9,14,28,0.96)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: (p: any) => {
          const [di, si] = p.value;
          const row = lab.dow_shift_matrix.find((x) => x.dow === di && x.shift === shifts[si]);
          if (!row) return '';
          return `<strong>${DOW_LABELS[di]} · ${SHIFT_LABELS[row.shift]}</strong>
            <div style="font-family:JetBrains Mono,monospace;font-size:11px;margin-top:4px">
              指数: ${row.idx} · 时薪: ${fmtMoney(row.ph)}/h<br/>
              每英里: ${fmtMoney(row.pm)} · 单量: ${fmtNum(row.trips)}<br/>
              车速: ${row.sp} mph · 小费: ${fmtPct(row.tr)} · 回程: ${row.bh}
            </div>`;
        },
      },
      xAxis: { type: 'category', data: DOW_LABELS, axisLabel: { color: mutedColor, fontSize: 11 } },
      yAxis: { type: 'category', data: ['早班', '午班', '晚班'], axisLabel: { color: mutedColor, fontSize: 11 } },
      visualMap: {
        show: false,
        min: 30,
        max: 80,
        inRange: { color: ['#3b4d71', '#0ea5e9', '#f59e0b', '#10b981'] },
      },
      series: [
        {
          type: 'heatmap',
          data,
          label: { show: true, color: '#020617', fontWeight: 700, fontFamily: 'JetBrains Mono', formatter: (p: any) => `${p.value[2].toFixed(1)}` },
          itemStyle: { borderColor: darkMode ? '#0c1222' : '#fff', borderWidth: 3, borderRadius: 6 },
        },
      ],
    };
  }, [lab.dow_shift_matrix, darkMode, mutedColor]);

  // 4. Feature importance tornado chart
  const featOpt = useMemo<EChartsOption>(() => {
    const rows = lab.feature_importance.slice(0, 16).reverse();
    return {
      grid: { left: 108, right: 42, top: 14, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(9,14,28,0.96)',
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex ?? 0];
          return `<strong>${r.label}</strong> (样本 ${r.freq} 天)<br/>
            线性边际影响: <strong style="color:${r.coef >= 0 ? '#34d399' : '#fb7185'}">${r.coef >= 0 ? '+' : ''}${r.coef} 分</strong><br/>
            GBT 置换重要度: ${r.perm_importance}`;
        },
      },
      xAxis: { type: 'value', axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { lineStyle: { color: gridLine } } },
      yAxis: { type: 'category', data: rows.map((r) => r.label), axisLabel: { color: darkMode ? '#e2e8f0' : '#0f172a', fontSize: 11 } },
      series: [
        {
          type: 'bar',
          barMaxWidth: 16,
          data: rows.map((r) => ({
            value: r.coef,
            itemStyle: { color: r.coef >= 0 ? '#10b981' : '#f43f5e', borderRadius: r.coef >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] },
          })),
          label: {
            show: true,
            position: 'outside',
            fontSize: 10,
            color: mutedColor,
            formatter: (p: any) => `${p.value >= 0 ? '+' : ''}${p.value}`,
          },
        },
      ],
    };
  }, [lab.feature_importance, darkMode, mutedColor, gridLine]);

  // 5. Policy & Nominal vs Real Pay Trend
  const policyOpt = useMemo<EChartsOption>(() => {
    const ms = lab.monthly_series;
    const x = ms.map((m) => m.ym);
    return {
      grid: { left: 50, right: 50, top: 38, bottom: 32 },
      tooltip: { trigger: 'axis', backgroundColor: 'rgba(9,14,28,0.96)', textStyle: { color: '#f1f5f9', fontSize: 12 } },
      legend: { top: 0, textStyle: { color: mutedColor, fontSize: 11 } },
      xAxis: { type: 'category', data: x, axisLabel: { color: mutedColor, fontSize: 10 } },
      yAxis: [
        { type: 'value', name: '$/hr', min: 25, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10, formatter: '${value}' }, splitLine: { lineStyle: { color: gridLine } } },
        { type: 'value', name: '抽成%', nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10, formatter: '{value}%' }, splitLine: { show: false } },
      ],
      series: [
        {
          name: '实际账面 $/hr',
          type: 'line',
          data: ms.map((m) => m.ph_nom),
          smooth: true,
          lineStyle: { color: '#f59e0b', width: 2.5 },
          markLine: {
            symbol: 'none',
            label: { fontSize: 9, color: '#f8fafc', backgroundColor: 'rgba(15,23,42,0.85)', padding: [2, 4], borderRadius: 4 },
            data: meta.policies.map((p) => ({
              xAxis: p.date.slice(0, 7),
              name: p.label,
              lineStyle: { color: p.color, type: 'dashed', width: 1.4 },
            })),
          },
        },
        { name: '剔除调薪 $/hr', type: 'line', data: ms.map((m) => m.ph_real), smooth: true, lineStyle: { color: '#10b981', width: 2.2 } },
        { name: '平台抽成率%', type: 'line', yAxisIndex: 1, data: ms.map((m) => Math.round(m.take_rate * 1000) / 10), smooth: true, lineStyle: { color: '#f43f5e', width: 1.8, type: 'dotted' } },
      ],
    };
  }, [lab.monthly_series, meta.policies, mutedColor, gridLine]);

  // 6. Uber vs Lyft Monthly Comparison
  const uvslOpt = useMemo<EChartsOption>(() => {
    const ms = lab.monthly_series;
    return {
      grid: { left: 48, right: 48, top: 38, bottom: 30 },
      tooltip: { trigger: 'axis', backgroundColor: 'rgba(9,14,28,0.96)', textStyle: { color: '#f1f5f9', fontSize: 12 } },
      legend: { top: 0, textStyle: { color: mutedColor, fontSize: 11 } },
      xAxis: { type: 'category', data: ms.map((m) => m.ym), axisLabel: { color: mutedColor, fontSize: 10 } },
      yAxis: [
        { type: 'value', name: '$/hr', min: 25, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10, formatter: '${value}' }, splitLine: { lineStyle: { color: gridLine } } },
        { type: 'value', name: 'Uber份额%', min: 55, max: 85, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10, formatter: '{value}%' }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Uber $/hr', type: 'line', data: ms.map((m) => m.uber_ph), smooth: true, lineStyle: { color: '#38bdf8', width: 2.2 } },
        { name: 'Lyft $/hr', type: 'line', data: ms.map((m) => m.lyft_ph), smooth: true, lineStyle: { color: '#f472b6', width: 2.2 } },
        { name: 'Uber 市场份额%', type: 'bar', yAxisIndex: 1, data: ms.map((m) => Math.round(m.uber_share * 1000) / 10), itemStyle: { color: 'rgba(56,189,248,0.18)' } },
      ],
    };
  }, [lab.monthly_series, mutedColor, gridLine]);

  // 7. Seasonality chart
  const seasonOpt = useMemo<EChartsOption>(() => ({
    grid: { left: 44, right: 44, top: 34, bottom: 28 },
    tooltip: { trigger: 'axis', backgroundColor: 'rgba(9,14,28,0.96)', textStyle: { color: '#f1f5f9', fontSize: 12 } },
    legend: { top: 0, textStyle: { color: mutedColor, fontSize: 11 } },
    xAxis: { type: 'category', data: lab.seasonality.map((s) => `${s.month}月`), axisLabel: { color: mutedColor, fontSize: 10 } },
    yAxis: [
      { type: 'value', name: '指数', min: 40, nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { lineStyle: { color: gridLine } } },
      { type: 'value', name: '雨雪天', nameTextStyle: { color: mutedColor, fontSize: 10 }, axisLabel: { color: mutedColor, fontSize: 10 }, splitLine: { show: false } },
    ],
    series: [
      { name: '月均指数', type: 'bar', data: lab.seasonality.map((s) => s.idx), barMaxWidth: 26, itemStyle: { color: '#10b981', borderRadius: [5, 5, 0, 0] } },
      { name: '年均降雨天数', type: 'line', yAxisIndex: 1, data: lab.seasonality.map((s) => s.rain_days), smooth: true, lineStyle: { color: '#60a5fa', width: 2 } },
    ],
  }), [lab.seasonality, mutedColor, gridLine]);

  const rankList = rankTab === 'top' ? lab.top_days : lab.bottom_days;
  const regRows = useMemo(
    () => lab.region_leaderboard.filter((r) => r.shift === regShift).sort((a, b) => b.ph - a.ph),
    [lab.region_leaderboard, regShift]
  );

  return (
    <div className="space-y-5">
      {/* Row 1: Weather + Factor Model */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="panel-card p-5">
          <h3 className="text-sm font-bold flex items-center gap-1.5 mb-1">
            <CloudRain className="w-4 h-4 text-sky-400" />
            不同天气对赚钱指数的真实影响（三年均值）
          </h3>
          <p className="text-xs text-slate-400 mb-2">括号内为样本天数与相对晴天的涨跌分值；雨雪天气显著推高需求与溢价，但也拖慢车速</p>
          <EChartBox option={weatherOpt} height={310} />
        </div>

        <div className="panel-card p-5">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-emerald-400" />
              全因子边际影响系数（Ridge 归因模型）
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              5折CV: R²={lab.model_metrics.ridge_r2} / MAE={lab.model_metrics.ridge_mae} (GBT R²={lab.model_metrics.gbt_r2})
            </span>
          </div>
          <p className="text-xs text-slate-400 mb-2">控制其他条件不变后，每个因素单独让当天赚钱指数增减多少分（相对于正常晴朗周一）</p>
          <EChartBox option={featOpt} height={310} />
        </div>
      </div>

      {/* Row 2: Rain / Temp / DOW×Shift */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="panel-card p-5">
          <h3 className="text-sm font-bold mb-1">降水量 vs 指数与车速</h3>
          <p className="text-xs text-slate-400 mb-2">雨越大越爆单，但车速同步下降</p>
          <EChartBox option={rainOpt} height={240} />
        </div>
        <div className="panel-card p-5">
          <h3 className="text-sm font-bold mb-1">日均气温 vs 指数与时薪</h3>
          <p className="text-xs text-slate-400 mb-2">冬季严寒与盛夏酷暑两头需求更高</p>
          <EChartBox option={tempOpt} height={240} />
        </div>
        <div className="panel-card p-5">
          <h3 className="text-sm font-bold mb-1">星期 × 早/午/晚班 黄金热力矩阵</h3>
          <p className="text-xs text-slate-400 mb-2">哪天哪个班次最适合出车</p>
          <EChartBox option={dowShiftOpt} height={240} />
        </div>
      </div>

      {/* Row 3: Policy Milestones + CBD Congestion Pricing Before/After */}
      <div className="panel-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Landmark className="w-4 h-4 text-amber-400" />
              三年政策拐点分析：曼哈顿拥堵费 & TLC 调薪 & 平台抽成
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">对比 2024 / 2025 / 2026 年同期（2–10 月同季节）消除季节性干扰</p>
          </div>
        </div>

        {/* Same-season CBD comparison cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {['2024', '2025', '2026'].map((yr) => {
            const c = lab.cbd_compare[yr];
            if (!c?.cbd_trips_avg) return null;
            const badge =
              yr === '2024' ? '拥堵费前基线' : yr === '2025' ? '拥堵费首年 + 8月调薪5%' : '拥堵费第2年 + 3月调薪3.36%';
            return (
              <div key={yr} className="rounded-xl bg-slate-900/60 p-4 border border-slate-800/70">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-mono font-bold text-base">{yr} 年 (2–10月)</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">{badge}</span>
                </div>
                <div className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs font-mono">
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">月均 CBD 单量</div>
                    <div className="font-bold text-sky-300">{fmtNum(c.cbd_trips_avg)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">CBD 平均车速</div>
                    <div className="font-bold text-amber-300">{c.cbd_speed} mph</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">CBD 名义时薪</div>
                    <div className="font-bold text-emerald-400">{fmtMoney(c.cbd_ph_nom ?? 0)}/h</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">平台抽成率</div>
                    <div className="font-bold text-rose-300">{fmtPct(c.take_rate ?? 0)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <EChartBox option={policyOpt} height={280} />
          <EChartBox option={uvslOpt} height={280} />
        </div>
      </div>

      {/* Row 4: Seasonality + Holiday & Event Ranking */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="panel-card p-5">
          <h3 className="text-sm font-bold flex items-center gap-1.5 mb-1">
            <Layers className="w-4 h-4 text-emerald-400" />
            1–12 月季节性规律
          </h3>
          <p className="text-xs text-slate-400 mb-2">哪几个月份全年最旺，哪几个月份是传统淡季（1–2 月 / 暑期）</p>
          <EChartBox option={seasonOpt} height={280} />
        </div>

        <div className="panel-card p-5">
          <h3 className="text-sm font-bold flex items-center gap-1.5 mb-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            节假日与重大活动赚钱指数排行
          </h3>
          <div className="overflow-auto max-h-[290px]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-900/95 text-slate-400 text-[11px]">
                <tr>
                  <th className="text-left py-1.5 px-2">节日 / 重大事件</th>
                  <th className="text-right py-1.5 px-2">天数</th>
                  <th className="text-right py-1.5 px-2">平均指数</th>
                  <th className="text-right py-1.5 px-2">较同星期</th>
                  <th className="text-right py-1.5 px-2">时薪</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {lab.holiday_ranking.map((h) => (
                  <tr key={h.name} className="hover:bg-slate-800/40">
                    <td className="py-1.5 px-2 font-medium">{h.name}</td>
                    <td className="py-1.5 px-2 text-right font-mono text-slate-400">{h.days}</td>
                    <td className="py-1.5 px-2 text-right font-mono font-bold" style={{ color: scoreColor(h.idx) }}>
                      {h.idx.toFixed(1)}
                    </td>
                    <td className={`py-1.5 px-2 text-right font-mono ${h.rel >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {h.rel >= 0 ? '+' : ''}
                      {h.rel.toFixed(1)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-slate-200">{fmtMoney(h.ph)}/h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Row 5: Top/Bottom 25 Days + 19 Region Leaderboard */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="panel-card p-5 xl:col-span-7">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold">三年极值日榜单（点击直接复盘当日地图）</h3>
            <div className="flex gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-700/50 text-xs">
              <button
                onClick={() => setRankTab('top')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${rankTab === 'top' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400'}`}
              >
                最赚 Top 25
              </button>
              <button
                onClick={() => setRankTab('bottom')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${rankTab === 'bottom' ? 'bg-rose-500 text-white font-semibold' : 'text-slate-400'}`}
              >
                最淡 Bottom 25
              </button>
            </div>
          </div>
          <div className="overflow-auto max-h-[380px]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-900/95 text-slate-400 text-[10px]">
                <tr>
                  <th className="text-left py-1.5 px-2">#</th>
                  <th className="text-left py-1.5 px-2">日期</th>
                  <th className="text-left py-1.5 px-2">天气 / 事件标签</th>
                  <th className="text-right py-1.5 px-2">指数</th>
                  <th className="text-right py-1.5 px-2">时薪</th>
                  <th className="text-right py-1.5 px-2">单量</th>
                  <th className="py-1.5 px-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {rankList.map((r, i) => (
                  <tr
                    key={r.d}
                    onClick={() => onSelectDate(r.d)}
                    className="hover:bg-slate-800/60 cursor-pointer transition"
                  >
                    <td className="py-1.5 px-2 font-mono text-slate-500">{i + 1}</td>
                    <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                      {r.d} <span className="text-slate-400 font-sans">{DOW_LABELS[r.dow]}</span>
                    </td>
                    <td className="py-1.5 px-2">
                      <span>{r.w_icon} {r.w_label}</span>
                      {r.tags.length > 0 && (
                        <span className="ml-1.5 text-[10px] text-amber-300">{r.tags.slice(0, 2).join(' / ')}</span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border mr-1 ${gradeBgClass(r.grade)}`}>{r.grade}</span>
                      <span className="font-bold" style={{ color: scoreColor(r.idx) }}>{r.idx.toFixed(1)}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-emerald-400">{fmtMoney(r.ph)}/h</td>
                    <td className="py-1.5 px-2 text-right font-mono text-slate-300">{fmtNum(r.n)}</td>
                    <td className="py-1.5 px-2 text-right text-slate-500"><ArrowRight className="w-3 h-3 inline" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card p-5 xl:col-span-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold">19 片区历史战力榜</h3>
            <div className="flex gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-700/50 text-xs">
              {(['morning', 'afternoon', 'evening'] as ShiftId[]).map((s) => (
                <button
                  key={s}
                  onClick={() => setRegShift(s)}
                  className={`px-2 py-1 rounded-md cursor-pointer ${regShift === s ? 'bg-amber-400 text-slate-950 font-semibold' : 'text-slate-400'}`}
                >
                  {SHIFT_LABELS[s]}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-auto max-h-[380px]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-900/95 text-slate-400 text-[10px]">
                <tr>
                  <th className="text-left py-1.5 px-2">片区</th>
                  <th className="text-right py-1.5 px-1.5">$/hr</th>
                  <th className="text-right py-1.5 px-1.5">$/mi</th>
                  <th className="text-right py-1.5 px-1.5">回程</th>
                  <th className="text-right py-1.5 px-1.5">小费</th>
                  <th className="text-right py-1.5 px-1.5">均单/班</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {regRows.map((r) => (
                  <tr key={r.region} className="hover:bg-slate-800/40">
                    <td className="py-1.5 px-2">
                      <div className="font-medium leading-tight">{r.name}</div>
                      <div className="text-[9px] text-slate-500">{r.en}</div>
                    </td>
                    <td className="py-1.5 px-1.5 text-right font-mono font-bold text-emerald-400">{fmtMoney(r.ph, 1)}</td>
                    <td className="py-1.5 px-1.5 text-right font-mono text-slate-200">{fmtMoney(r.pm, 2)}</td>
                    <td className="py-1.5 px-1.5 text-right font-mono text-violet-300">{r.bh.toFixed(0)}</td>
                    <td className="py-1.5 px-1.5 text-right font-mono text-amber-300">{(r.tr * 100).toFixed(1)}%</td>
                    <td className="py-1.5 px-1.5 text-right font-mono text-slate-400">{fmtNum(r.avg_trips)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
