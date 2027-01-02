import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { chromium, test as base, type Page } from '@playwright/test';

import { installLiveWaits } from './live-wait.support';
import { installReviewTrace } from './redraw-trace.support';

export const attributesBody = [
  'src/** group=Code',
  'docs/** group=Docs',
  '*.ts linguist-language=TypeScript',
  'src/generated.ts linguist-generated',
].join('\n');
export const searchRoute = (url: URL): boolean =>
  url.hostname === 'github.com' && url.pathname === '/search';
const filterDefaultsKey = 'diffseek:filter-defaults';

export function searchResponse(paths: string[]): { contentType: string; body: string } {
  const results = paths.map((path, index) => ({ path, blob_sha: `blob${index}` }));
  return {
    contentType: 'application/json',
    body: JSON.stringify({
      payload: {
        blackbirdSearchRoute: {
          results,
          result_count: results.length,
          page_count: 1,
          page: 1,
          errors: [],
          logged_in: true,
        },
      },
    }),
  };
}

type StoredDefaults = { hidden: string[]; viewed: string[] };

type StorageLocal = {
  clear: () => Promise<void>;
  remove: (name: string) => Promise<void>;
  get: (name: string) => Promise<unknown>;
  set: (items: Record<string, unknown>) => Promise<void>;
};

async function launchExtension() {
  const source = await readFile(
    'src/adapters/github/review-page/fixtures/github-pr.html',
    'utf8',
  );
  const extension = resolve('.output/chrome-mv3-e2e');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await installLiveWaits(context);
  await context.route('https://github.com/octo/repo/pull/*/commits', async (route) => {
    await route.fulfill({
      contentType: 'text/html',
      body: `{"oid":"${'c'.repeat(40)}"}`,
    });
  });
  await context.route(searchRoute, async (route) => {
    await route.fulfill(searchResponse(['.gitattributes', 'CODEOWNERS']));
  });
  await context.route('https://github.com/octo/repo/raw/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (/\/raw\/[^/]+\/\.gitattributes$/.test(url)) {
      await route.fulfill({
        contentType: 'text/plain',
        body: attributesBody,
      });
    } else if (url.endsWith('/CODEOWNERS') && !url.includes('/.github/')) {
      await route.fulfill({ contentType: 'text/plain', body: 'src/** @source' });
    } else {
      await route.fulfill({ status: 404, body: '' });
    }
  });

  return {
    context,
    source,
    openPull,
    clearExtensionStorage,
    writeFilterDefaults,
    readStoredFilterDefaults,
  };

  async function openPull(
    pull: number,
    { nativeFilter = false, trace = false } = {},
  ): Promise<Page> {
    const page = await context.newPage();
    if (trace) await page.addInitScript(installReviewTrace);
    await page.route(
      `https://github.com/octo/repo/pull/${pull}/changes`,
      async (route) => {
        await route.fulfill({
          contentType: 'text/html',
          body: nativeFilter
            ? source.replace(
                '</body>',
                '<ul role="menu" aria-label="Filter options">' +
                  '<li role="none"><button type="button">Clear filters</button></li>' +
                  '</ul></body>',
              )
            : source,
        });
      },
    );
    await page.goto(`https://github.com/octo/repo/pull/${pull}/changes`);
    return page;
  }

  async function storageLocal() {
    const worker =
      context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    return worker.evaluateHandle(
      () =>
        (
          globalThis as unknown as {
            chrome: { storage: { local: StorageLocal } };
          }
        ).chrome.storage.local,
    );
  }

  async function clearExtensionStorage(): Promise<void> {
    const local = await storageLocal();
    await local.evaluate((storage) => storage.clear());
    await local.dispose();
  }

  async function removeExtensionStorage(): Promise<void> {
    const local = await storageLocal();
    await local.evaluate((storage, key) => storage.remove(key), filterDefaultsKey);
    await local.dispose();
  }

  async function setExtensionStorage(value: StoredDefaults): Promise<void> {
    const local = await storageLocal();
    await local.evaluate((storage, items) => storage.set(items), {
      [filterDefaultsKey]: value,
    });
    await local.dispose();
  }

  async function readStoredFilterDefaults(): Promise<unknown> {
    const local = await storageLocal();
    const stored = await local.evaluate(
      (storage, key) => storage.get(key),
      filterDefaultsKey,
    );
    await local.dispose();
    return stored;
  }

  async function writeFilterDefaults(defaults: StoredDefaults | null): Promise<void> {
    if (defaults == null) await removeExtensionStorage();
    else await setExtensionStorage(defaults);
  }
}

type Extension = Awaited<ReturnType<typeof launchExtension>>;

export const test = base.extend<{ extension: Extension }, { fixtureBrowser: Extension }>({
  fixtureBrowser: [
    async ({ browserName: _browserName }, use) => {
      const extension = await launchExtension();
      try {
        await use(extension);
      } finally {
        await extension.context.close();
      }
    },
    { scope: 'worker' },
  ],
  extension: async ({ fixtureBrowser }, use) => {
    await fixtureBrowser.clearExtensionStorage();
    await fixtureBrowser.writeFilterDefaults({ hidden: [], viewed: [] });
    try {
      await use(fixtureBrowser);
    } finally {
      await Promise.all(fixtureBrowser.context.pages().map((page) => page.close()));
    }
  },
});
