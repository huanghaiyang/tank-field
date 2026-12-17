import { defineConfig } from 'vite';

// ARK-9 预览站：开发时 Vite 代理 /api 到 Rust 服务（127.0.0.1:8787）；生产构建输出到 dist/，由 Rust 服务静态托管。
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    target: 'es2022',
  },
});