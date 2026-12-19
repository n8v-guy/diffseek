import { defineConfig } from '@playwright/test';

import { E2E_TEST_GLOB } from './project.config.ts';

export default defineConfig({
  testDir: '../src',
  testMatch: E2E_TEST_GLOB,
  timeout: 30_000,
  use: {
    trace: 'retain-on-failure',
  },
  workers: 1,
});
