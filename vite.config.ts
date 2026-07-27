import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // Define multiple entry points
      input: {
        main: "index.html",
        history: "history.html",
        content: "src/content/index.ts",
        cxone: "src/content/cxone.ts",
        cxoneTest: "cxone-test.html",
      },
      output: {
        // This is crucial for Chrome extensions
        entryFileNames: `assets/[name].js`,
        chunkFileNames: `assets/[name].js`,
        assetFileNames: `assets/[name].[ext]`,
      },
    },
  },
});
