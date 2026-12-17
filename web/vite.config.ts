import { defineConfig } from 'vite';

// ARK-9 预览站（纯前端单机，无后端、无 /api 代理）：
//   开发 `npm run dev` → http://127.0.0.1:5173/
//   构建 `npm run build` → dist/；预览 `npm run preview` → http://127.0.0.1:4173/
// dist/ 也可由任意静态文件服务器托管（不需要任何服务端接口）。
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    target: 'es2022',
  },
});