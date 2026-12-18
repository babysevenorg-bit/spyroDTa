import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = Number(process.env.SPYRO_TRAINING_PORT || 8792);

export default defineConfig({
  root: "training-lab",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.SPYRO_TRAINING_WEB_PORT || 5174),
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
    },
  },
});
