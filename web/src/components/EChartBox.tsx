import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

interface EChartBoxProps {
  option: EChartsOption;
  height?: number | string;
  className?: string;
  onChartClick?: (params: any) => void;
}

export const EChartBox: React.FC<EChartBoxProps> = ({ option, height = 300, className = '', onChartClick }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const instRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onChartClick);
  clickRef.current = onChartClick;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instRef.current = chart;

    chart.on('click', (params) => {
      if (clickRef.current) clickRef.current(params);
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (instRef.current) {
      instRef.current.setOption(option, { notMerge: true, lazyUpdate: false });
    }
  }, [option]);

  return <div ref={ref} className={className} style={{ width: '100%', height }} />;
};
