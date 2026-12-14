import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./apps/api/test/global-setup.ts'],
    setupFiles: ['./apps/api/test/setup-file.ts'],
    fileParallelism: false,
  },
});
