import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    css: false,
    pool: 'forks',
    testTimeout: 15_000,
  },
});
