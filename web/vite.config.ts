import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.SPYRO_SERVER_PORT || process.env.PORT || "8791";
const webPort = Number(process.env.SPYRO_WEB_PORT || 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    // The dev supervisor chooses an available port and passes the same value
    // to Vite and its HMR client. Never silently drift away from the proxy's
    // coordinated API/web ports.
    port: webPort,
    strictPort: true,
    hmr: {
      host: "localhost",
      clientPort: webPort,
    },
    // Use native inotify by default. Polling every second on a repo with a
    // large node_modules keeps a core pegged at ~60% even while idle, which
    // makes the whole machine (and every project we run) feel slow.
    // Set SPYRO_WATCH_POLLING=1 only on machines that have exhausted inotify
    // watches (ENOSPC).
    watch: {
      usePolling: process.env.SPYRO_WATCH_POLLING === "1",
      interval: 1000,
      ignored: [
        "**/node_modules/**",
        "**/.git/**",
        "**/dist/**",
        "**/dist-*/**",
        "**/.spyro/**",
        "**/coverage/**",
      ],
    },
    proxy: {
      "/ws": {
        target: `ws://localhost:${apiPort}`,
        ws: true,
      },
      "/api": {
        target: `http://localhost:${apiPort}`,
      },
      "/preview": {
        target: `http://localhost:${apiPort}`,
      },
    },
  },
  build: {
    outDir: "dist",
  },
});
