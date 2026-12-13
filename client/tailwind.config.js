/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Source Sans 3"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
      colors: {
        navy: { 900: '#0B1F38', 800: '#0F2A4A', 700: '#16375F', 600: '#1E4674' },
        brand: { 50: '#EEF4FD', 100: '#D9E6FA', 200: '#B3CCF4', 500: '#2F6FDC', 600: '#1D5FD1', 700: '#174DAB', 800: '#123D87' },
        surface: '#F3F6FA',
        ok: { 50: '#ECF8F0', 100: '#D3EFDD', 600: '#15803D', 700: '#116932' },
        bad: { 50: '#FDEEEE', 100: '#F9D6D6', 600: '#C62828', 700: '#A21F1F' },
        warn: { 50: '#FEF5E7', 100: '#FCE6C2', 600: '#D97706', 700: '#B45F06' },
      },
      boxShadow: { card: '0 1px 2px rgba(15,39,68,.06), 0 1px 1px rgba(15,39,68,.04)' },
    },
  },
  plugins: [],
};
