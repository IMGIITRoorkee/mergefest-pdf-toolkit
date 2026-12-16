import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The library build has to work in Omniport, which is on React 16.8 (no
// react/jsx-runtime yet) and webpack 4 (no syntax newer than ES2019, and
// Babel doesn't touch node_modules). pdfjs-dist is bundled so Vite transpiles
// it to ES2019; minify is disabled because webpack 4.29 mis-scopes minified
// default imports in large modules.
export default defineConfig({
  plugins: [react({ jsxRuntime: "classic" })],
  define: {
    // pdfjs-dist references import.meta.url in its Node.js canvas fallback.
    "import.meta": "{}",
  },
  build: {
    target: "es2019",
    minify: false,
    cssMinify: "lightningcss",
    lib: {
      entry: "src/index.js",
      formats: ["es", "cjs"],
      fileName: (format) => `pdf-toolkit-viewer.${format === "es" ? "js" : "cjs"}`,
      cssFileName: "pdf-toolkit-viewer",
    },
    rolldownOptions: {
      external: ["react", "react-dom"],
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["test/setup.js"],
  },
});
