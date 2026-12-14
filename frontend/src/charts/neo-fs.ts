import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  type ChartType,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import type { Theme } from '../app/theme';
import type { NeoFSChartData } from '../app/types';

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
);

const getCssVar = (name: string, fallback: string) => {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value) {
    return fallback;
  }

  return value;
};

const withAlpha = (rgbValue: string, alpha: number) => `rgba(${rgbValue}, ${alpha})`;

const getContext = (id: string) => {
  const canvas = document.getElementById(id) as HTMLCanvasElement | null;
  if (!canvas) {
    return null;
  }

  return canvas.getContext('2d');
};

const createChart = <TType extends ChartType>(
  ctx: CanvasRenderingContext2D,
  config: ChartConfiguration<TType>,
) => {
  const existing = Chart.getChart(ctx.canvas);
  if (existing) {
    existing.destroy();
  }

  return new Chart(ctx, config);
};

export const initNeoFSCharts = (data: NeoFSChartData, theme: Theme = 'light') => {
  if (!data) {
    return;
  }

  const chartInk = getCssVar('--ink', theme === 'dark' ? '#f3f6fb' : '#0a1f14');
  const chartBorder = getCssVar(
    '--chart-border',
    theme === 'dark' ? 'rgba(148, 163, 184, 0.18)' : 'rgba(10, 31, 20, 0.12)',
  );
  const chartCard = getCssVar('--card', theme === 'dark' ? '#111827' : '#ffffff');
  const tooltipBackground = getCssVar(
    '--tooltip-bg',
    theme === 'dark' ? 'rgba(2, 6, 23, 0.94)' : 'rgba(10, 31, 20, 0.92)',
  );
  const tooltipInk = getCssVar('--tooltip-ink', theme === 'dark' ? '#f3f6fb' : '#ffffff');
  const accent = getCssVar('--accent', '#16a34a');
  const accentRgb = getCssVar('--accent-rgb', '22, 163, 74');

  Chart.defaults.font.family = '"IBM Plex Sans", "Segoe UI", sans-serif';
  Chart.defaults.color = chartInk;
  Chart.defaults.borderColor = chartBorder;
  Chart.defaults.elements.point.radius = 3;
  Chart.defaults.elements.point.hoverRadius = 6;
  Chart.defaults.elements.point.hitRadius = 12;
  Chart.defaults.elements.point.borderWidth = 2;
  Chart.defaults.elements.point.backgroundColor = chartCard;
  Chart.defaults.plugins.legend.labels.color = chartInk;
  Chart.defaults.plugins.tooltip.backgroundColor = tooltipBackground;
  Chart.defaults.plugins.tooltip.titleColor = tooltipInk;
  Chart.defaults.plugins.tooltip.bodyColor = tooltipInk;
  Chart.defaults.plugins.tooltip.borderColor = chartBorder;
  Chart.defaults.plugins.tooltip.borderWidth = 1;

  const { labels, series } = data;
  const objectsCtx = getContext('chart-neofs-objects');
  if (objectsCtx) {
    createChart(objectsCtx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'MainNet objects',
            data: series.objectCount,
            borderColor: accent,
            backgroundColor: withAlpha(accentRgb, 0.18),
            fill: true,
            tension: 0.25,
            borderWidth: 2,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: { display: false },
        },
        scales: {
          y: { beginAtZero: false },
        },
      },
    });
  }

  const changeCtx = getContext('chart-neofs-change');
  if (changeCtx) {
    const changeColors = series.objectCountChange.map((value) => {
      if (value === null || value >= 0) {
        return withAlpha(accentRgb, 0.72);
      }

      return 'rgba(239, 68, 68, 0.72)';
    });

    createChart(changeCtx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Daily net change',
            data: series.objectCountChange,
            backgroundColor: changeColors,
            borderRadius: 4,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: { display: false },
        },
        scales: {
          y: { beginAtZero: true },
        },
      },
    });
  }
};
