/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eefbf8',
          100: '#d5f5ee',
          200: '#afeade',
          300: '#7ad9c7',
          400: '#3dbfaa',
          500: '#1aa390',
          600: '#0f766e',
          700: '#105f5a',
          800: '#114d49',
          900: '#12403d',
          950: '#052624',
        },
        surface: {
          dark: '#091014',
          panel: '#0f181d',
          card: '#142027',
          hover: '#1b2a33',
          line: '#1f313b',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Plus Jakarta Sans', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        soft: '0 8px 30px -12px rgba(5, 38, 36, 0.16)',
        glow: '0 0 0 1px rgba(26, 163, 144, 0.25), 0 12px 32px -12px rgba(26, 163, 144, 0.35)',
      },
    },
  },
  plugins: [],
};
