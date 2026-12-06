import { configDefaults, defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

import { E2E_TEST_GLOB, UNIT_TEST_GLOBS } from './project.config.ts';

export default defineConfig({
  plugins: [
    WxtVitest({ configFile: 'config/wxt.config.ts' }),
  ],
  resolve: { tsconfigPaths: true },
  test: {
    coverage: {
      exclude: [
        '.output/**',
        '.wxt/**',
        'entrypoints/**',
        ...UNIT_TEST_GLOBS,
      ],
      reporter: ['text', 'json'],
      thresholds: {
        branches: 70,
        functions: 75,
        lines: 75,
        statements: 75,
      },
    },
    environment: 'jsdom',
    include: UNIT_TEST_GLOBS,
    exclude: [...configDefaults.exclude, E2E_TEST_GLOB],
  },
});
