import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: path.resolve("client"),
  plugins: [react()],
  build: {
    outDir: path.resolve("client/dist"),
    emptyOutDir: true,
  },
});
