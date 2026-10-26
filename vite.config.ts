import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  // Rust derleme klasoru izlenirse kilitli dll yuzunden watcher coker.
  server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2022", outDir: "dist" },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
} as never);
