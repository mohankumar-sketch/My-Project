import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    fs: {
      allow: [".."],
    },
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-leaflet": ["leaflet", "leaflet.markercluster"],
          "vendor-turf": [
            "@turf/bbox",
            "@turf/boolean-intersects",
            "@turf/buffer",
            "@turf/convex",
            "@turf/difference",
            "@turf/helpers",
            "@turf/intersect",
          ],
        },
      },
    },
  },
});
