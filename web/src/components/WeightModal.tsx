import React from 'react';
import { X, RotateCcw } from 'lucide-react';
import type { MetaData, PresetKey, Weights } from '../types';

interface WeightModalProps {
  open: boolean;
  onClose: () => void;
  meta: MetaData;
  preset: PresetKey;
  setPreset: (p: PresetKey) => void;
  weights: Weights;
  setWeights: (w: Weights) => void;
}

const SLIDERS: Array<{ key: keyof Weights; label: string; desc: string; color: string }> = [
  { key: 'demand', label: '需求热度（单量）', desc: '接单密集度，减少空等', color: 'accent-amber-400' },
  { key: 'pay_hr', label: '在途时薪（$/hr）', desc: '接单行驶期间每小时净收入+小费', color: 'accent-emerald-400' },
  { key: 'pay_mile', label: '每英里收益（$/mi）', desc: '衡量油电成本与车辆损耗效率', color: 'accent-sky-400' },
  { key: 'backhaul', label: '回程接单率（Backhaul）', desc: '落点区域后续发单热度与供需比，防空车返程', color: 'accent-violet-400' },
  { key: 'tip', label: '小费表现（Tips）', desc: '乘客给小费比例及金额', color: 'accent-pink-400' },
  { key: 'efficiency', label: '路况与响应效率', desc: '车速顺畅度 + 供需紧缺甜点区间', color: 'accent-cyan-400' },
];

export const WeightModal: React.FC<WeightModalProps> = ({
  open,
  onClose,
  meta,
  preset,
  setPreset,
  weights,
  setWeights,
}) => {
  if (!open) return null;
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl panel-card p-6 shadow-2xl border border-slate-700/60"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold">赚钱指数 · 权重偏好设置</h2>
            <p className="text-xs text-slate-400 mt-0.5">调整后全局日历、单日详情、263 区地图与排行榜实时重算</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Presets */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-5">
          {(Object.keys(meta.presets) as Array<Exclude<PresetKey, 'custom'>>).map((k) => {
            const p = meta.presets[k];
            const active = preset === k;
            return (
              <button
                key={k}
                onClick={() => {
                  setPreset(k);
                  setWeights({ ...p.weights });
                }}
                className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700/50 bg-slate-900/50 hover:bg-slate-800/70 text-slate-300'
                }`}
              >
                <div className="text-xs font-semibold">{p.label}</div>
                <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2 leading-tight">{p.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Sliders */}
        <div className="space-y-3.5">
          {SLIDERS.map((s) => {
            const pct = Math.round((weights[s.key] / total) * 100);
            return (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <div>
                    <span className="font-medium text-slate-200">{s.label}</span>
                    <span className="text-[11px] text-slate-500 ml-2 hidden sm:inline">{s.desc}</span>
                  </div>
                  <span className="font-mono font-semibold text-amber-300 tabular">{pct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={1}
                  value={Math.round(weights[s.key] * 100)}
                  onChange={(e) => {
                    setPreset('custom');
                    setWeights({ ...weights, [s.key]: Number(e.target.value) / 100 });
                  }}
                  className={`w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer ${s.color}`}
                />
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-700/40">
          <button
            onClick={() => {
              setPreset('balanced');
              setWeights({ ...meta.presets.balanced.weights });
            }}
            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认
          </button>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer transition"
          >
            应用并关闭
          </button>
        </div>
      </div>
    </div>
  );
};
