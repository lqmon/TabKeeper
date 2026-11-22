import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `--mode web` (pnpm dev:web) swaps the Tauri backend for the in-memory mock in src/backend/mock.ts.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  clearScreen: false,
  define: { __WEB_MODE__: JSON.stringify(mode === "web") },
  server: { port: 5173, strictPort: true, host: "localhost" },
  // A desktop app loads from disk, so one ~400 kB chunk is fine.
  build: { target: "es2022", outDir: "dist", chunkSizeWarningLimit: 800 },
}));
