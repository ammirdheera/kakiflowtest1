import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0f172a', soft: '#334155', faint: '#64748b' },
        paper: { DEFAULT: '#f7f8fb', card: '#ffffff', line: '#e4e7ee' },
        wa: { DEFAULT: '#25d366', dark: '#128c7e', ink: '#075e54' },
        urgent: '#dc2626',
        warn: '#d97706',
        calm: '#0369a1',
        mint: '#059669',
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(15,23,42,.06), 0 1px 3px rgba(15,23,42,.04)',
        fab: '0 8px 24px rgba(15,23,42,.18)',
      },
      borderRadius: { xl2: '1.125rem' },
    },
  },
  plugins: [],
};
export default config;
