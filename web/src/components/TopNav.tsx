import React from 'react';
import { CalendarDays, Map, FlaskConical, Compass, SlidersHorizontal, Sun, Moon } from 'lucide-react';
import type { MetaData, PayMode, PresetKey, TabId, Vendor } from '../types';
import { fmtNum } from '../utils/indexCalc';

interface TopNavProps {
  meta: MetaData;
  activeTab: TabId;
  setActiveTab: (t: TabId) => void;
  vendor: Vendor;
  setVendor: (v: Vendor) => void;
  payMode: PayMode;
  setPayMode: (p: PayMode) => void;
  preset: PresetKey;
  onOpenWeights: () => void;
  darkMode: boolean;
  toggleDark: () => void;
  selectedDate: string;
}

const TABS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: '三年总览', icon: <CalendarDays className="w-4 h-4" /> },
  { id: 'daily', label: '单日详情', icon: <Map className="w-4 h-4" /> },
  { id: 'lab', label: '规律实验室', icon: <FlaskConical className="w-4 h-4" /> },
  { id: 'planner', label: '出车预测', icon: <Compass className="w-4 h-4" /> },
];

export const TopNav: React.FC<TopNavProps> = ({
  meta,
  activeTab,
  setActiveTab,
  vendor,
  setVendor,
  payMode,
  setPayMode,
  preset,
  onOpenWeights,
  darkMode,
  toggleDark,
  selectedDate,
}) => {
  const presetLabel = preset === 'custom' ? '自定义权重' : meta.presets[preset]?.label ?? '均衡综合';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-700/30 bg-slate-950/85 light:bg-white/90 backdrop-blur-xl">
      <div className="max-w-[1600px] mx-auto px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 via-emerald-400 to-sky-500 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <span className="text-slate-950 font-black text-sm tracking-tight">NY</span>
          </div>
          <div className="hidden sm:block">
            <h1 className="text-sm font-bold leading-tight tracking-tight flex items-center gap-2">
              纽约网约车赚钱指数
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                {fmtNum(meta.range.total_trips)} 单
              </span>
            </h1>
            <p className="text-[11px] text-slate-400 font-mono">
              {meta.range.start} ~ {meta.range.end} · Uber & Lyft
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/80 light:bg-slate-100 border border-slate-700/40">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-r from-amber-500/20 to-emerald-500/20 text-amber-300 light:text-amber-700 border border-amber-400/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-100 light:hover:text-slate-900 border border-transparent'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.id === 'daily' && selectedDate && (
                  <span className="hidden xl:inline font-mono text-[10px] opacity-75">{selectedDate.slice(5)}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Global Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Vendor Toggle */}
          <div className="hidden md:flex items-center p-0.5 rounded-lg bg-slate-900/80 border border-slate-700/40 text-xs">
            {(
              [
                ['all', '综合', 'text-amber-300'],
                ['uber', 'Uber', 'text-sky-300'],
                ['lyft', 'Lyft', 'text-pink-300'],
              ] as Array<[Vendor, string, string]>
            ).map(([v, label, activeColor]) => (
              <button
                key={v}
                onClick={() => setVendor(v)}
                className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                  vendor === v ? `bg-slate-800 ${activeColor} shadow` : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Real vs Nominal toggle */}
          <button
            onClick={() => setPayMode(payMode === 'real' ? 'nominal' : 'real')}
            title="真实景气：剔除 2024/2025/2026 TLC 法定调薪后的真实生意热度；实际美元：账面原始美元金额"
            className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/40 bg-slate-900/70 hover:bg-slate-800 text-xs text-slate-300 transition cursor-pointer"
          >
            <span className={`w-2 h-2 rounded-full ${payMode === 'real' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span>{payMode === 'real' ? '剔除调薪' : '实际美元'}</span>
          </button>

          {/* Weight preset button */}
          <button
            onClick={onOpenWeights}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/40 bg-slate-900/70 hover:bg-slate-800 text-xs text-slate-200 transition cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">{presetLabel}</span>
          </button>

          {/* Theme toggle */}
          <button
            onClick={toggleDark}
            aria-label="切换主题"
            className="p-2 rounded-lg border border-slate-700/40 bg-slate-900/70 hover:bg-slate-800 text-slate-300 transition cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </header>
  );
};
