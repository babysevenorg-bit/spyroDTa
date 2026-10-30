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
    // Keep Vite usable on Linux machines that have exhausted inotify watches.
    watch: {
      usePolling: true,
      interval: 1000,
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
