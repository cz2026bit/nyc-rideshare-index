import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import type { ComputedZoneMetric } from '../types';
import { fmtMoney, fmtNum, fmtPct, scoreColor } from '../utils/indexCalc';

export type MapMetricKey = 'score' | 'trips' | 'pay_hr' | 'pay_mile' | 'backhaul' | 'tip_rate' | 'speed_mph';

interface NycZoneMapProps {
  geoJson: GeoJSON.FeatureCollection | null;
  metrics: ComputedZoneMetric[];
  selectedZoneId: number | null;
  onSelectZone: (zoneId: number) => void;
  metricKey: MapMetricKey;
  setMetricKey: (k: MapMetricKey) => void;
  darkMode: boolean;
  regionFilter: string;
}

const METRIC_OPTIONS: Array<{ key: MapMetricKey; label: string }> = [
  { key: 'score', label: '赚钱指数' },
  { key: 'trips', label: '单量热度' },
  { key: 'pay_hr', label: '在途时薪' },
  { key: 'pay_mile', label: '每英里' },
  { key: 'backhaul', label: '回程率' },
  { key: 'tip_rate', label: '小费率' },
  { key: 'speed_mph', label: '车速' },
];

function lerpColor(t: number): string {
  const c = Math.max(0, Math.min(1, t));
  // Palette: deep slate -> rose -> sky -> amber -> emerald
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [100, 38, 66]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 198]],
    [0.75, [245, 174, 46]],
    [1.0, [16, 200, 132]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i];
    const [p1, c1] = stops[i + 1];
    if (c >= p0 && c <= p1) {
      const f = (c - p0) / (p1 - p0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f);
      return `rgb(${r},${g},${b})`;
    }
  }
  return 'rgb(16,200,132)';
}

export const NycZoneMap: React.FC<NycZoneMapProps> = ({
  geoJson,
  metrics,
  selectedZoneId,
  onSelectZone,
  metricKey,
  setMetricKey,
  darkMode,
  regionFilter,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const [hoverInfo, setHoverInfo] = useState<string>('');

  const metricMap = useMemo(() => {
    const m = new Map<number, ComputedZoneMetric>();
    for (const row of metrics) m.set(row.id, row);
    return m;
  }, [metrics]);

  const valueRange = useMemo((): [number, number] => {
    if (metricKey === 'score') return [20, 88];
    if (metricKey === 'backhaul') return [15, 92];
    const vals = metrics
      .filter((m) => m.trips >= 10)
      .map((m) => m[metricKey] as number)
      .sort((a, b) => a - b);
    if (vals.length === 0) return [0, 1];
    const p5 = vals[Math.floor(vals.length * 0.05)] ?? vals[0];
    const p95 = vals[Math.floor(vals.length * 0.95)] ?? vals[vals.length - 1];
    return [p5, Math.max(p95, p5 + 0.01)];
  }, [metrics, metricKey]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [40.728, -73.95],
      zoom: 11,
      minZoom: 10,
      maxZoom: 15,
      zoomControl: true,
      preferCanvas: true,
    });
    mapRef.current = map;

    // Add airport markers (always crisp & clickable)
    const airports: Array<{ id: number; label: string; lat: number; lng: number }> = [
      { id: 132, label: 'JFK', lat: 40.645, lng: -73.782 },
      { id: 138, label: 'LGA', lat: 40.774, lng: -73.872 },
      { id: 1, label: 'EWR', lat: 40.692, lng: -74.178 },
    ];
    for (const ap of airports) {
      L.marker([ap.lat, ap.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div style="background:rgba(245,158,11,0.92);color:#020617;font-size:10px;font-weight:800;padding:1px 5px;border-radius:6px;border:1px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);white-space:nowrap;">✈ ${ap.label}</div>`,
          iconSize: [42, 18],
          iconAnchor: [21, 9],
        }),
        interactive: false,
      }).addTo(map);
    }

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      geoLayerRef.current = null;
    };
  }, []);

  // Update basemap tile layer when theme changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const url = darkMode
      ? 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png'
      : 'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png';
    tileRef.current = L.tileLayer(url, {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
      opacity: darkMode ? 0.55 : 0.72,
    }).addTo(map);
  }, [darkMode]);

  // Render / refresh GeoJSON choropleth layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !geoJson) return;
    if (geoLayerRef.current) {
      map.removeLayer(geoLayerRef.current);
    }

    const [lo, hi] = valueRange;
    const layer = L.geoJSON(geoJson as any, {
      style: (feat: any) => {
        const lid: number = feat?.properties?.id;
        const m = metricMap.get(lid);
        const isSelected = lid === selectedZoneId;
        const inRegion = regionFilter === 'all' || feat?.properties?.region === regionFilter;

        let fillColor = darkMode ? '#1e293b' : '#cbd5e1';
        let fillOpacity = 0.25;
        if (m && m.trips >= 3) {
          const val = m[metricKey] as number;
          const t = (val - lo) / (hi - lo);
          fillColor = metricKey === 'score' ? lerpColor(t) : lerpColor(t);
          fillOpacity = inRegion ? 0.8 : 0.14;
        } else {
          fillOpacity = inRegion ? 0.2 : 0.06;
        }

        return {
          fillColor,
          fillOpacity,
          color: isSelected ? '#ffffff' : darkMode ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.7)',
          weight: isSelected ? 2.5 : 0.65,
          opacity: isSelected ? 1 : 0.85,
        };
      },
      onEachFeature: (feat: any, lyr: L.Layer) => {
        const props = feat.properties;
        const lid: number = props.id;
        const m = metricMap.get(lid);

        const tooltipHtml = m
          ? `<div style="min-width:170px">
               <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px">
                 <strong style="font-size:12px">${props.name}</strong>
                 <span style="background:${scoreColor(m.score)};color:#020617;font-weight:800;font-size:10px;padding:1px 5px;border-radius:4px">${m.grade} · ${m.score.toFixed(0)}</span>
               </div>
               <div style="color:#94a3b8;font-size:10px;margin-bottom:5px">${props.borough}${props.is_cbd ? ' · CBD拥堵区' : ''}${props.is_airport ? ' · 机场' : ''}</div>
               <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 10px;font-family:JetBrains Mono,monospace;font-size:11px">
                 <span style="color:#94a3b8">单量</span><span style="text-align:right">${fmtNum(m.trips)}</span>
                 <span style="color:#94a3b8">时薪</span><span style="text-align:right;color:#34d399">${fmtMoney(m.pay_hr)}/h</span>
                 <span style="color:#94a3b8">每英里</span><span style="text-align:right">${fmtMoney(m.pay_mile)}</span>
                 <span style="color:#94a3b8">小费率</span><span style="text-align:right;color:#fbbf24">${fmtPct(m.tip_rate)}</span>
                 <span style="color:#94a3b8">回程率</span><span style="text-align:right;color:#c084fc">${m.backhaul.toFixed(0)}</span>
                 <span style="color:#94a3b8">车速</span><span style="text-align:right">${m.speed_mph.toFixed(1)} mph</span>
               </div>
             </div>`
          : `<div><strong>${props.name}</strong><div style="color:#94a3b8;font-size:11px">${props.borough} · 暂无有效订单</div></div>`;

        lyr.bindTooltip(tooltipHtml, {
          sticky: true,
          className: 'nyc-zone-tooltip',
          direction: 'top',
          offset: [0, -8],
        });

        lyr.on({
          click: () => onSelectZone(lid),
          mouseover: (e: any) => {
            if (lid !== selectedZoneId) {
              e.target.setStyle({ weight: 2, color: '#fbbf24' });
            }
            setHoverInfo(m ? `${props.name} · 指数 ${m.score.toFixed(1)} (${m.grade})` : props.name);
          },
          mouseout: (e: any) => {
            if (lid !== selectedZoneId) {
              layer.resetStyle(e.target);
            }
            setHoverInfo('');
          },
        });
      },
    });

    layer.addTo(map);
    geoLayerRef.current = layer;
  }, [geoJson, metricMap, selectedZoneId, metricKey, valueRange, darkMode, regionFilter, onSelectZone]);

  return (
    <div className="relative w-full h-full rounded-xl overflow-hidden border border-slate-700/40">
      <div ref={containerRef} className="w-full h-full min-h-[420px]" />

      {/* Metric switcher overlay */}
      <div className="absolute top-3 left-3 z-[450] flex flex-wrap gap-1 max-w-[82%] p-1 rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/50">
        {METRIC_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            onClick={() => setMetricKey(opt.key)}
            className={`px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
              metricKey === opt.key
                ? 'bg-amber-400 text-slate-950 font-semibold'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Hover status bar */}
      {hoverInfo && (
        <div className="absolute top-3 right-3 z-[450] px-2.5 py-1 rounded-lg bg-slate-950/85 backdrop-blur-md border border-slate-700/50 text-[11px] font-mono text-amber-300 hidden md:block">
          {hoverInfo}
        </div>
      )}

      {/* Legend */}
      <div className="absolute bottom-3 left-3 z-[450] px-3 py-2 rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/50">
        <div className="text-[10px] text-slate-400 mb-1 flex justify-between gap-6">
          <span>冷清 / 低效</span>
          <span className="font-mono text-slate-200">{METRIC_OPTIONS.find((x) => x.key === metricKey)?.label}</span>
          <span>火热 / 爆单</span>
        </div>
        <div
          className="h-2 w-48 rounded-full"
          style={{
            background: 'linear-gradient(90deg, rgb(100,38,66) 0%, rgb(59,82,139) 25%, rgb(33,145,198) 50%, rgb(245,174,46) 75%, rgb(16,200,132) 100%)',
          }}
        />
        <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-0.5">
          <span>
            {metricKey === 'tip_rate'
              ? fmtPct(valueRange[0])
              : metricKey === 'trips'
                ? fmtNum(valueRange[0])
                : metricKey === 'pay_hr' || metricKey === 'pay_mile'
                  ? fmtMoney(valueRange[0], 1)
                  : valueRange[0].toFixed(0)}
          </span>
          <span>
            {metricKey === 'tip_rate'
              ? fmtPct(valueRange[1])
              : metricKey === 'trips'
                ? fmtNum(valueRange[1])
                : metricKey === 'pay_hr' || metricKey === 'pay_mile'
                  ? fmtMoney(valueRange[1], 1)
                  : valueRange[1].toFixed(0)}
          </span>
        </div>
      </div>
    </div>
  );
};
