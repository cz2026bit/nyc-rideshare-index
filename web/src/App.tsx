import React, { useEffect, useState } from 'react';
import { TopNav } from './components/TopNav';
import { WeightModal } from './components/WeightModal';
import { OverviewTab } from './components/OverviewTab';
import { DailyDetailTab } from './components/DailyDetailTab';
import { LabTab } from './components/LabTab';
import { PlannerTab } from './components/PlannerTab';
import { loadGeoJson, loadLab, loadMeta, loadOverview } from './data/loader';
import type { LabData, MetaData, OverviewData, PayMode, PresetKey, TabId, Vendor, Weights } from './types';

export function App() {
  const [meta, setMeta] = useState<MetaData | null>(null);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [lab, setLab] = useState<LabData | null>(null);
  const [geoJson, setGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [bootErr, setBootErr] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [vendor, setVendor] = useState<Vendor>('all');
  const [payMode, setPayMode] = useState<PayMode>('real');
  const [preset, setPreset] = useState<PresetKey>('balanced');
  const [weights, setWeights] = useState<Weights>({
    demand: 0.3,
    pay_hr: 0.25,
    pay_mile: 0.15,
    backhaul: 0.1,
    tip: 0.1,
    efficiency: 0.1,
  });
  const [weightModalOpen, setWeightModalOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [selectedDate, setSelectedDate] = useState('');

  useEffect(() => {
    const html = document.documentElement;
    if (darkMode) {
      html.classList.add('dark');
      html.classList.remove('light');
    } else {
      html.classList.remove('dark');
      html.classList.add('light');
    }
  }, [darkMode]);

  useEffect(() => {
    Promise.all([loadMeta(), loadOverview(), loadLab(), loadGeoJson()])
      .then(([m, o, l, g]) => {
        setMeta(m);
        setOverview(o);
        setLab(l);
        setGeoJson(g);
        if (m.presets?.balanced) {
          setWeights({ ...m.presets.balanced.weights });
        }
        // Default selected date = latest complete non-partial day (or last day)
        const clean = o.days.filter((d) => d.partial === 0);
        const last = clean[clean.length - 1] ?? o.days[o.days.length - 1];
        if (last) setSelectedDate(last.d);
      })
      .catch((e) => setBootErr(String(e)));
  }, []);

  const jumpToDate = (d: string) => {
    setSelectedDate(d);
    setActiveTab('daily');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (bootErr) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="panel-card p-6 max-w-md text-center space-y-2">
          <h2 className="text-lg font-bold text-rose-400">数据加载失败</h2>
          <p className="text-xs text-slate-400 font-mono">{bootErr}</p>
          <p className="text-xs text-slate-500">请确认已完成数据处理并生成 public/data/ JSON 文件。</p>
        </div>
      </div>
    );
  }

  if (!meta || !overview || !lab) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 via-emerald-400 to-sky-500 animate-pulse flex items-center justify-center text-slate-950 font-black">
          NY
        </div>
        <div className="text-sm font-medium text-slate-300">正在加载纽约网约车三年历史数据…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <TopNav
        meta={meta}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        vendor={vendor}
        setVendor={setVendor}
        payMode={payMode}
        setPayMode={setPayMode}
        preset={preset}
        onOpenWeights={() => setWeightModalOpen(true)}
        darkMode={darkMode}
        toggleDark={() => setDarkMode((d) => !d)}
        selectedDate={selectedDate}
      />

      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 lg:px-6 py-5">
        {activeTab === 'overview' && (
          <OverviewTab
            meta={meta}
            overview={overview}
            vendor={vendor}
            payMode={payMode}
            weights={weights}
            darkMode={darkMode}
            onSelectDate={jumpToDate}
          />
        )}
        {activeTab === 'daily' && (
          <DailyDetailTab
            meta={meta}
            overview={overview}
            geoJson={geoJson}
            selectedDate={selectedDate}
            setSelectedDate={setSelectedDate}
            vendor={vendor}
            payMode={payMode}
            weights={weights}
            darkMode={darkMode}
          />
        )}
        {activeTab === 'lab' && (
          <LabTab meta={meta} lab={lab} darkMode={darkMode} onSelectDate={jumpToDate} />
        )}
        {activeTab === 'planner' && (
          <PlannerTab
            meta={meta}
            overview={overview}
            vendor={vendor}
            payMode={payMode}
            weights={weights}
            onSelectDate={jumpToDate}
          />
        )}
      </main>

      <footer className="border-t border-slate-800/60 py-4 px-6 text-[11px] text-slate-500 max-w-[1600px] w-full mx-auto flex flex-wrap justify-between gap-2">
        <span>
          数据来源：NYC TLC High-Volume FHV Trip Records（仅含成交单，不含司机在线空驶时间）· Open-Meteo ERA5 历史气象
        </span>
        <span className="font-mono">
          Uber {(meta.range.uber_trips / 1e6).toFixed(1)}M · Lyft {(meta.range.lyft_trips / 1e6).toFixed(1)}M · {meta.range.total_days} 天
        </span>
      </footer>

      <WeightModal
        open={weightModalOpen}
        onClose={() => setWeightModalOpen(false)}
        meta={meta}
        preset={preset}
        setPreset={setPreset}
        weights={weights}
        setWeights={setWeights}
      />
    </div>
  );
}

export default App;
