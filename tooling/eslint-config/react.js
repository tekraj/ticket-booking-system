import eslintReact from "@eslint-react/eslint-plugin";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import nodeConfig from "./node.js";

export default defineConfig(
  ...nodeConfig,
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    extends: [eslintReact.configs["recommended-typescript"]],
  },
  {
    files: ["apps/web/src/router.tsx"],
    rules: {
      "@typescript-eslint/consistent-type-definitions": "off",
    },
  },
);
