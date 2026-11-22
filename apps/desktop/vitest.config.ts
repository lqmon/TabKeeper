// Kept apart from vite.config.ts: vitest bundles its own vite types, which clash with the app's.
export default {
  define: { __WEB_MODE__: "true" },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], setupFiles: ["src/test-setup.ts"] },
};
