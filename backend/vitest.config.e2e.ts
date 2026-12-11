import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    passWithNoTests: true,
    include: ['**/*.e2e-spec.ts'],
  },
});
