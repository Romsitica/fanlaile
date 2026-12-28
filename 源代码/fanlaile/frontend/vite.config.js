import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

const page = (name) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

// 四端独立页面（MPA）：四个入口分别部署到 /fanlaile-user/、/fanlaile-merchant/、
// /fanlaile-rider/、/fanlaile-admin/ 四个子区；资源使用相对路径 + 各页面 <base href>。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/fanlaile/api': 'http://127.0.0.1:8002',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        user: page('user'),
        merchant: page('merchant'),
        rider: page('rider'),
        admin: page('admin'),
      },
    },
  },
});
