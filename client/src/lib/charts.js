import { ArcElement, BarElement, CategoryScale, Chart, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';

Chart.register(ArcElement, BarElement, CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend, Filler);
Chart.defaults.font.family = '"Source Sans 3", system-ui, sans-serif';
Chart.defaults.font.size = 13;
Chart.defaults.color = '#475569';
Chart.defaults.plugins.legend.labels.boxWidth = 12;
Chart.defaults.plugins.legend.labels.boxHeight = 12;
Chart.defaults.maintainAspectRatio = false;

export const C = { brand: '#1D5FD1', brandLight: '#9DBCF0', navy: '#0F2A4A', ok: '#15803D', bad: '#C62828', warn: '#D97706', muted: '#94A3B8', grid: '#EEF2F7' };

export const axes = (money) => ({
  x: { grid: { display: false } },
  y: { beginAtZero: true, grid: { color: C.grid }, ticks: { precision: 0, callback: money ? (v) => (v >= 1000 ? `${v / 1000}k` : v) : undefined } },
});
