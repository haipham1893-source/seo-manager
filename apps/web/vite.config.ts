import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev: `pnpm dev:backend` (port 3000, SEO_COOKIE_SECURE=0) + `pnpm dev:web`; /api is proxied so it stays same-origin.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:3000" } },
  build: { outDir: "dist", target: "es2022" },
});
