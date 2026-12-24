import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        sky: {
          50: '#eef2ef',
          100: '#dce5dd',
          200: '#c4d2c6',
          300: '#aebfae',
          400: '#9baa9d',
          500: '#7f9484',
          600: '#6d7f76',
          700: '#596a62',
          800: '#46564f',
          900: '#303d36',
          950: '#202923',
        },
        cyan: {
          50: '#eef2ef',
          100: '#dce5dd',
          200: '#c4d2c6',
          300: '#aebfae',
          400: '#9baa9d',
          500: '#7f9484',
          600: '#6d7f76',
          700: '#596a62',
          800: '#46564f',
          900: '#303d36',
          950: '#202923',
        },
        purple: {
          50: '#f1efeb',
          100: '#e5e0d8',
          200: '#d0c6b8',
          300: '#b7a998',
          400: '#9f8f7d',
          500: '#897a68',
          600: '#756655',
          700: '#625445',
          800: '#4b4035',
          900: '#332c25',
          950: '#211c18',
        },
        indigo: {
          50: '#eef2ef',
          100: '#dce5dd',
          200: '#c4d2c6',
          300: '#aebfae',
          400: '#9baa9d',
          500: '#7f9484',
          600: '#6d7f76',
          700: '#596a62',
          800: '#46564f',
          900: '#303d36',
          950: '#202923',
        },
        // Primary ramp: Bytex green (emerald, the site green). Name kept; values remapped from blue.
        blue: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
          800: '#065f46',
          900: '#064e3b',
          950: '#022c22',
        },
        // Complete Interface Kit Orange / Deal Ramp
        orange: {
          50: '#FFF4EC',
          100: '#FFE4D1',
          200: '#FEC6A1',
          300: '#FC9F66',
          400: '#F97A33',
          500: '#EE5F12',
          600: '#D94E0B',
          700: '#B8400A',
          800: '#93340D',
          900: '#772D0F',
          950: '#4A1A06',
        },
        // Complete Interface Kit Grey Ramp
        grey: {
          0: '#FFFFFF',
          50: '#F3F5F8',
          100: '#E9EDF2',
          200: '#DCE1E8',
          300: '#C3CAD5',
          400: '#959FAF',
          500: '#687284',
          600: '#4B5465',
          700: '#353D4C',
          800: '#222833',
          900: '#161A23',
        },
        // Semantic kit tokens (dynamic with theme)
        kit: {
          bg: 'var(--bg)',
          surface: 'var(--surface)',
          'surface-2': 'var(--surface-2)',
          'surface-img': 'var(--surface-img)',
          'surface-inverse': 'var(--surface-inverse)',
          border: 'var(--border)',
          'border-strong': 'var(--border-strong)',
          text: 'var(--text)',
          'text-muted': 'var(--text-muted)',
          'text-subtle': 'var(--text-subtle)',
          'text-inverse': 'var(--text-inverse)',
          'text-disabled': 'var(--text-disabled)',
          primary: 'var(--primary)',
          'primary-hover': 'var(--primary-hover)',
          'primary-active': 'var(--primary-active)',
          'primary-soft': 'var(--primary-soft)',
          'primary-on': 'var(--primary-on)',
          link: 'var(--link)',
          accent: 'var(--accent)',
          'accent-hover': 'var(--accent-hover)',
          'accent-soft': 'var(--accent-soft)',
          'accent-on': 'var(--accent-on)',
          sticker: 'var(--sticker)',
          danger: 'var(--danger)',
        },
        // Brand = Bytex green primary (emerald). Name kept; values remapped from blue.
        brand: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
          800: '#065f46',
          900: '#064e3b',
          950: '#022c22',
          DEFAULT: '#059669',
        },
        // Dark surfaces: neutral green-grey. Name kept (site-wide dark: usage);
        // values remapped from navy blue.
        navy: {
          800: '#2a3530',
          850: '#222b26',
          900: '#222b26',
          950: '#171e1a',
        },
        accent: {
          blue: '#059669', // remapped: green primary, name kept
          purple: '#756655', // remapped: warm neutral, name kept
          amber: '#d97706',
          orange: '#ea580c',
          rose: '#e11d48',
          emerald: '#059669',
        }
      },
      fontFamily: {
        ui: ["Lato", "sans-serif", "system-ui"],
        bn: ["Lato", "sans-serif", "system-ui"],
        sans: ["Lato", "sans-serif", "system-ui"],
        mono: ["ui-monospace", "Menlo", "monospace"],
        // Price numbers: Lato (site font, 900 weight + tabular-nums at
        // call sites); ৳ (U+09F3, not in the latin subset) falls back to
        // Noto Sans Bengali / system fonts. No extra build-time font fetch.
        price: ["var(--font-lato)", "Lato", "Noto Sans Bengali", "sans-serif"],
      },
      borderRadius: {
        badge: "var(--r-badge, 4px)",
        control: "var(--r-control, 8px)",
        card: "var(--r-card, 12px)",
        sheet: "var(--r-sheet, 16px)",
        pill: "var(--r-pill, 999px)",
      },
      boxShadow: {
        lift: "var(--lift)",
        overlay: "var(--overlay)",
        modal: "var(--modal)",
      },
      transitionDuration: {
        fast: "var(--dur-fast, 150ms)",
        base: "var(--dur-base, 200ms)",
        slow: "var(--dur-slow, 250ms)",
      },
      transitionTimingFunction: {
        kit: "var(--ease, cubic-bezier(.2,0,0,1))",
      }
    },
  },
  plugins: [],
};

export default config;
