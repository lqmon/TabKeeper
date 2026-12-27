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
        well: v("well"),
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
        sans: ['"Archivo Variable"', "system-ui", "sans-serif"],
        // Only for things typed exactly: codes, commands, paths.
        mono: ["ui-monospace", '"SF Mono"', "Menlo", "Consolas", "monospace"],
      },
      borderRadius: { folder: "10px" },
      boxShadow: { sheet: "0 18px 48px -16px rgb(0 0 0 / 0.45)" },
      keyframes: {
        pulse1: { "0%": { transform: "scale(1)", opacity: "0.7" }, "100%": { transform: "scale(2.6)", opacity: "0" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        ping1: "pulse1 900ms cubic-bezier(0.2,0.6,0.3,1)",
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [],
};
