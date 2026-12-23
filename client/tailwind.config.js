import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [path.resolve(__dirname, 'index.html'), path.resolve(__dirname, 'src/**/*.{ts,tsx}')],
  theme: {
    extend: {
      colors: {
        void: 'var(--bg-void)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        signal: {
          primary: 'var(--signal-primary)',
          secondary: 'var(--signal-secondary)',
          teal: 'var(--signal-teal)',
          violet: 'var(--signal-violet)',
          warn: 'var(--signal-warn)',
          danger: 'var(--signal-danger)'
        },
        ink: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)'
        }
      },
      fontFamily: {
        display: ['Orbitron', 'sans-serif'],
        sans: ['Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace']
      },
      borderRadius: {
        none: '0px',
        sm: '0px',
        md: '0px'
      }
    }
  },
  plugins: []
};
