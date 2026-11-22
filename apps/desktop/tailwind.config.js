/** @type {import('tailwindcss').Config} */
// Colors come from CSS variables (src/styles/tokens.css) holding RGB channels, so both themes are
// designed in one place and Tailwind's opacity modifiers still work (bg-accent/20).
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: v("bg"),
        elev: v("elev"),
        panel: v("panel"),
        line: v("line"),
        fg: v("fg"),
        muted: v("muted"),
        faint: v("faint"),
        accent: v("accent"),
        "accent-strong": v("accent-strong"),
        "accent-fg": v("accent-fg"),
        missing: v("missing"),
        suspect: v("suspect"),
        restored: v("restored"),
      },
      fontFamily: {
        sans: ['"Inter Variable"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
      borderRadius: { card: "14px", panel: "16px" },
      boxShadow: {
        glass: "inset 0 1px 0 0 rgb(var(--highlight) / 0.10), 0 1px 2px rgb(0 0 0 / 0.20), 0 12px 32px -12px rgb(0 0 0 / 0.45)",
        card: "inset 0 1px 0 0 rgb(var(--highlight) / 0.06), 0 1px 2px rgb(0 0 0 / 0.18)",
        lift: "inset 0 1px 0 0 rgb(var(--highlight) / 0.10), 0 10px 30px -10px rgb(0 0 0 / 0.55)",
      },
      keyframes: {
        drift: { "0%,100%": { transform: "translate3d(0,0,0) scale(1)" }, "50%": { transform: "translate3d(4%,-3%,0) scale(1.08)" } },
        pulse1: { "0%": { transform: "scale(1)", opacity: "0.7" }, "100%": { transform: "scale(2.6)", opacity: "0" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        drift: "drift 38s ease-in-out infinite",
        "drift-slow": "drift 54s ease-in-out infinite reverse",
        ping1: "pulse1 900ms cubic-bezier(0.2,0.6,0.3,1)",
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [],
};
