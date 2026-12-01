import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In dev the API runs on:3000; Vite proxies REST + Socket.io so the browser sees one origin (same as production).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // (manualChunks): stable, separately cached vendor chunks. React + router load on every page;
        // MapLibre and socket.io only with the pages that need them (never on /login).
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ },
            // JS only: maplibre-gl.css must stay in LiveMap's CSS chunk, before map.css (whose overrides depend on order).
            { name: "maplibre", test: /node_modules[\\/]maplibre-gl[\\/].*\.[cm]?js$/ },
            {
              name: "socketio",
              test: /node_modules[\\/](socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser|@socket\.io|debug|ms|xmlhttprequest-ssl)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/socket.io": { target: "http://localhost:3000", ws: true },
    },
  },
});
