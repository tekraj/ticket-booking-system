import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/trpc": "http://localhost:4000",
      // Same paths as the nginx service: /notification/* goes to Centrifugo without the prefix.
      "/notification": {
        target: "http://localhost:8000",
        ws: true,
        rewrite: (path) => path.replace(/^\/notification/, ""),
      },
    },
  },
});
