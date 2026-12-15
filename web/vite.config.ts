import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// El navegador habla con Vite (5173) y Vite reenvía /api al backend local (4317).
// Así la UI y la API comparten origen y no hace falta CORS.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:4317", changeOrigin: false },
    },
  },
});
