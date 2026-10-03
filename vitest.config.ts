import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 30000,
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'electron/__tests__/**/*.{test,spec}.{cjs,js,ts}'],
    exclude: ['node_modules', 'dist', 'release'],
  },
});
