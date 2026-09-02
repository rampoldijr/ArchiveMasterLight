import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'electron/__tests__/**/*.{test,spec}.{cjs,js,ts}'],
    exclude: ['node_modules', 'dist', 'release'],
  },
});
