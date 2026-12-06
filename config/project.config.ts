export const TYPESCRIPT_SOURCE_ROOTS = [
  'config',
  'entrypoints',
  'scripts',
  'src',
] as const;

const UNIT_TEST_SUFFIXES = [
  '.unit.ts',
  '.spec.ts',
  '.test.ts',
] as const;

export const E2E_TEST_SUFFIX = '.e2e.playwright.ts';
export const TEST_SUFFIXES = [...UNIT_TEST_SUFFIXES, E2E_TEST_SUFFIX];
export const UNIT_TEST_GLOBS = UNIT_TEST_SUFFIXES.map((suffix) => `**/*${suffix}`);
export const E2E_TEST_GLOB = `**/*${E2E_TEST_SUFFIX}`;
