/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import svgr from 'vite-plugin-svgr'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    svgr({
      svgrOptions: {
        icon: true,
      },
    }),
  ],
  resolve: {
    // @stnd/crm-core (workspace, nằm ngoài thư mục Admin) import react/react-query: bắt buộc dùng đúng MỘT bản của Admin
    // để tránh "Invalid hook call" / QueryClient khác bản (rủi ro R1/R4 của M9).
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
    alias: {
      // [Prototype] Module CRM alias
      '@crm': fileURLToPath(new URL('./src/modules/crm', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Spec Playwright (e2e/) chạy bằng `npm run e2e`, không phải vitest.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    pool: 'forks',
    // Màn hình nặng (ManageWp...) render chậm khi chạy song song cả suite; 5s mặc định gây flaky.
    testTimeout: 15_000,
  },
})
