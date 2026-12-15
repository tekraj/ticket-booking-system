import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

const envDir = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, "");

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@web": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      port: Number(process.env.WEB_PORT ?? env.WEB_PORT ?? 5173),
      proxy: {
        "/trpc": "http://localhost:4000",
      },
    },
  };
});
