import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

echarts.use([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

/** Horizontal bar chart; colours come from theme CSS variables. */
export function BarsChart({ labels, values, format, axisFormat, height = 220 }: { labels: string[]; values: number[]; format: (v: number) => string; axisFormat?: (v: number) => string; height?: number }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const css = getComputedStyle(ref.current);
    const accent = css.getPropertyValue('--color-accent').trim() || 'currentColor';
    const text = css.getPropertyValue('--color-text-secondary').trim() || 'gray';
    const chart = echarts.init(ref.current, undefined, { renderer: 'svg' });
    chart.setOption({
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => format(Number(v)) },
      xAxis: { type: 'value', splitNumber: 3, axisLabel: { color: text, formatter: (v: number) => (axisFormat ?? format)(v) }, splitLine: { lineStyle: { opacity: 0.25 } } },
      yAxis: { type: 'category', data: labels, axisLabel: { color: text } },
      series: [{ type: 'bar', data: values, itemStyle: { color: accent, borderRadius: [0, 4, 4, 0] }, barMaxWidth: 22 }],
    });
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); chart.dispose(); };
  }, [labels.join('|'), values.join('|'), format]);
  return <figure ref={ref} className="chart" style={{ height }} />;
}
