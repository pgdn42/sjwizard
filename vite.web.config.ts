import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const repo = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The panel as a web page. Its own root, so that neither the extension's files
// in public/ nor its .env.local with the Firebase keys can end up in it.
export default defineConfig({
  root: repo("./web"),
  // Relative, because GitHub Pages serves it from a folder.
  base: "./",
  publicDir: false,
  plugins: [react()],
  // The page's script lies outside its root.
  resolve: { alias: { "/src": repo("./src") } },
  server: { fs: { allow: [repo(".")] } },
  build: { outDir: repo("./dist-web"), emptyOutDir: true },
});
