import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // chạy máy chủ với YTM_DEV=1 để cho phép Origin của trang dev
      '/api': { target: 'http://127.0.0.1:5177', changeOrigin: true },
      '/auth': { target: 'http://127.0.0.1:5177', changeOrigin: true },
      '/oauth': { target: 'http://127.0.0.1:5177', changeOrigin: true }
    }
  }
});
