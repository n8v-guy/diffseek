import { expect, type Page, type Route } from '@playwright/test';

import { untilDom } from './test-support/live-wait.support';
import { readRedraws } from './test-support/redraw-trace.support';
import {
  attributesBody,
  searchResponse,
  searchRoute,
  test,
} from './test-support/review-fixture.support';

test('removes filtered diff wrappers from the progressive list layout', async ({
  extension: { openPull, writeFilterDefaults },
}) => {
  await writeFilterDefaults({ hidden: ['generated'], viewed: [] });
  const page = await openPull(8);
  await expect(page.locator('#diff-generated')).toHaveAttribute(
    'data-diffseek-filtered-out',
    'true',
  );
  await page.evaluate(() => {
    const list = document.createElement('div');
    list.id = 'progressive-diffs-list';
    list.dataset.testid = 'progressive-diffs-list';
    list.style.cssText = 'display: flex; flex-direction: column; gap: 16px';
    const panels = [...document.querySelectorAll('[role="region"][id^="diff-"]')];
    const generated = document.getElementById('diff-generated');
    panels[0]?.before(list);
    for (const panel of [
      generated,
      ...panels.filter((item) => item.id !== generated?.id),
    ]) {
      if (!panel) continue;
      const wrapper = document.createElement('div');
      wrapper.append(panel);
      list.append(wrapper);
    }
  });
  await expect(page.locator('#progressive-diffs-list > :first-child')).toHaveCSS(
    'display',
    'none',
  );
  await page.getByLabel('Filter options').click();
  await page.locator('[data-filter-kind="generated"][data-filter-value="true"]').click();
  await expect(page.locator('#diff-generated')).not.toHaveAttribute(
    'data-diffseek-filtered-out',
    'true',
  );
  await expect(page.locator('#progressive-diffs-list > :first-child')).toHaveCSS(
    'display',
    'block',
  );
});

test('hides generated and viewed files and auto-views generated for a fresh install, and honors saved preferences', async ({
  extension: { openPull, writeFilterDefaults, readStoredFilterDefaults },
}) => {
  await writeFilterDefaults(null);
  const page = await openPull(9);
  await page.getByLabel('Filter options').click();

  const viewed = page.locator('[data-filter-kind="viewed"][data-filter-value="true"]');
  const generated = page.locator(
    '[data-filter-kind="generated"][data-filter-value="true"]',
  );
  const count = (facet: string) =>
    page.locator(
      `.diffseek-menu-row:has([data-filter-kind="${facet}"][data-filter-value="true"]) .diffseek-menu-count`,
    );

  await expect(viewed).toHaveAttribute('aria-checked', 'mixed');
  await expect(generated).toHaveAttribute('aria-checked', 'mixed');
  await expect(page.locator('[role="treeitem"][id="docs/readme.md"]')).toBeHidden();
  await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeHidden();
  await expect(page.locator('[role="treeitem"][id="src/app.ts"]')).toBeVisible();
  await expect(page.locator('[data-diffseek-always-read]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(count('viewed')).toHaveText('0/2');
  await expect(count('generated')).toHaveText('0/1');
  expect(await readStoredFilterDefaults()).toEqual({});

  await writeFilterDefaults({ hidden: ['viewed'], viewed: [] });
  // A reload restores this tab's selection; without one it reads the defaults.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByLabel('Filter options').click();
  await expect(viewed).toHaveAttribute('aria-checked', 'mixed');
  await expect(generated).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[role="treeitem"][id="docs/readme.md"]')).toBeHidden();
  await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeVisible();
  await expect(count('generated')).toHaveText('1/1');

  // The fresh hiding defaults with auto-view switched off.
  await writeFilterDefaults({ hidden: ['viewed', 'generated'], viewed: [] });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByLabel('Filter options').click();
  await expect(viewed).toHaveAttribute('aria-checked', 'mixed');
  await viewed.click();
  await expect(viewed).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[role="treeitem"][id="docs/readme.md"]')).toBeVisible();
  await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeHidden();

  await expect(page.locator('[data-diffseek-always-read]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await generated.click();
  await expect(generated).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeVisible();
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');
  expect(await readStoredFilterDefaults()).toEqual({
    'diffseek:filter-defaults': { hidden: [], viewed: [] },
  });
});

test('applies a late gitattributes fetch on a fresh store', async ({
  extension: { openPull, context, writeFilterDefaults, readStoredFilterDefaults },
}) => {
  await writeFilterDefaults(null);
  let releaseAttributes = () => {};
  const attributesReady = new Promise<void>((settle) => {
    releaseAttributes = settle;
  });
  const attributesRoute = 'https://github.com/octo/repo/raw/*/.gitattributes';
  await context.route(attributesRoute, async (route) => {
    await attributesReady;
    await route.fulfill({
      contentType: 'text/plain',
      body: attributesBody,
    });
  });
  try {
    const page = await openPull(10);
    await page.getByLabel('Filter options').click();
    const generated = page.locator(
      '[data-filter-kind="generated"][data-filter-value="true"]',
    );
    await expect(
      page.locator('[data-filter-kind="viewed"][data-filter-value="true"]'),
    ).toHaveAttribute('aria-checked', 'mixed');
    await expect(generated).toHaveCount(0);
    await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeVisible();

    releaseAttributes();
    await expect(generated).toHaveAttribute('aria-checked', 'mixed');
    await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeHidden();
    expect(await readStoredFilterDefaults()).toEqual({});
  } finally {
    releaseAttributes();
    await context.unroute(attributesRoute);
  }
});

test('hides nested generated files across streamed paths and cached revisits', async ({
  extension: { context, source, writeFilterDefaults },
}) => {
  await writeFilterDefaults({ hidden: ['generated'], viewed: [] });
  const directory = 'apps/contributor/shared/openapi';
  const generatedPath = `${directory}/auth.json`;
  const descendantPath = `${directory}/nested/noauth.json`;
  const manualPath = `${directory}/manual/keep.json`;
  const siblingPath = 'web-apps/packages/manual/spec.json';
  const streamedPath =
    'web-apps/packages/portal-contributor/openapi/contributorPortal/new.json';
  const attributes = new Map([
    [`${directory}/.gitattributes`, '*.json linguist-generated=true'],
    [`${directory}/manual/.gitattributes`, '*.json linguist-generated=false'],
    [
      'web-apps/packages/portal-contributor/openapi/.gitattributes',
      '*.json linguist-generated=true',
    ],
  ]);
  const attributesRoute = 'https://github.com/octo/repo/raw/**/.gitattributes';
  let requests = 0;
  let searches = 0;
  const searchNested = async (route: Route) => {
    searches += 1;
    await route.fulfill(searchResponse([...attributes.keys()]));
  };
  await context.route(searchRoute, searchNested);
  await context.route(attributesRoute, async (route) => {
    requests += 1;
    const path = new URL(route.request().url()).pathname
      .split('/')
      .slice(5)
      .map(decodeURIComponent)
      .join('/');
    const body = attributes.get(path);
    await route.fulfill({
      status: body == null ? 404 : 200,
      contentType: 'text/plain',
      body: body ?? '',
    });
  });
  try {
    const page = await context.newPage();
    const nestedSource = source
      .replaceAll('src/app.ts', generatedPath)
      .replaceAll('src/new.ts', manualPath)
      .replaceAll('src/generated.ts', descendantPath)
      .replaceAll('docs/readme.md', siblingPath);
    await page.route('https://github.com/octo/repo/pull/430/changes', async (route) => {
      await route.fulfill({
        contentType: 'text/html',
        body: nestedSource,
      });
    });
    await page.goto('https://github.com/octo/repo/pull/430/changes');
    await page.getByLabel('Filter options').click();
    const generatedCountSelector =
      '.diffseek-menu-row:has([data-filter-kind="generated"][data-filter-value="true"]) .diffseek-menu-count';
    const generatedCount = page.locator(generatedCountSelector);
    await expect(generatedCount).toHaveText('0/2');
    await expect(
      page.locator(`[role="treeitem"][id="${generatedPath}"]`),
    ).toHaveAttribute('data-diffseek-filtered-out', 'true');
    await expect(
      page.locator(`[role="treeitem"][id="${descendantPath}"]`),
    ).toHaveAttribute('data-diffseek-filtered-out', 'true');
    await expect(page.locator(`[role="treeitem"][id="${manualPath}"]`)).toBeVisible();
    await expect(page.locator(`[role="treeitem"][id="${siblingPath}"]`)).toBeVisible();
    await expect(page.locator('[role="treeitem"][id="config/app.json"]')).toBeVisible();

    await page.evaluate((path) => {
      document.querySelector('[role="tree"]')?.insertAdjacentHTML(
        'beforeend',
        `
        <li id="${path}" role="treeitem" aria-label="new.json">
          <div class="tree-item-visual" aria-hidden="true"><svg class="octicon octicon-file-added"></svg></div>
          <a href="#diff-streamed">new.json</a>
        </li>`,
      );
    }, streamedPath);
    await untilDom(
      page,
      {
        kind: 'text',
        selector: generatedCountSelector,
        pattern: '^1/3$',
      },
      5_000,
      'streamed generated file counted before its panel mounts',
    );
    const streamedRow = page.locator(`[role="treeitem"][id="${streamedPath}"]`);
    await expect(streamedRow).toBeVisible();

    await page.evaluate((path) => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="diff-streamed" role="region">
          <div data-diff-header-wrapper="true">
            <button aria-label="Collapse file"></button>
            <h3><code>${path}</code></h3>
            <button aria-label="Not Viewed" aria-pressed="false">Viewed</button>
          </div>
        </div>`,
      );
    }, streamedPath);
    await expect(generatedCount).toHaveText('0/3');
    await expect(streamedRow).toHaveAttribute('data-diffseek-filtered-out', 'true');
    await expect(page.locator('#diff-streamed')).toHaveAttribute(
      'data-diffseek-filtered-out',
      'true',
    );

    const fetched = requests;
    expect(searches).toBe(1);
    await page.reload();
    await page.getByLabel('Filter options').click();
    await expect(generatedCount).toHaveText('0/2');
    await expect(
      page.locator(`[role="treeitem"][id="${generatedPath}"]`),
    ).toHaveAttribute('data-diffseek-filtered-out', 'true');
    await expect(page.locator(`[role="treeitem"][id="${manualPath}"]`)).toBeVisible();
    expect(requests).toBe(fetched);
    expect(searches).toBe(1);
  } finally {
    await context.unroute(searchRoute, searchNested);
    await context.unroute(attributesRoute);
  }
});

test('keeps reconcile passes within budget for cold, warm, and hot loads', async ({
  extension: { openPull, writeFilterDefaults },
}) => {
  await writeFilterDefaults({ hidden: ['viewed', 'generated'], viewed: [] });
  const generatedCount =
    '.diffseek-menu-row:has([data-filter-kind="generated"][data-filter-value="true"]) .diffseek-menu-count';
  const expectReconcilesWithin = async (page: Page, scenario: string, budget: number) => {
    await untilDom(
      page,
      { kind: 'text', selector: generatedCount, pattern: '^0/1$' },
      5_000,
      'generated count settled',
    );
    const counts = await readRedraws(page);
    const description = JSON.stringify(counts);
    test.info().annotations.push({ type: `fixture-perf:${scenario}`, description });
    console.log(`diffseek fixture-perf:${scenario} ${description}`);
    expect(counts.reconciles).toBeGreaterThan(0);
    expect(counts.reconciles).toBeLessThanOrEqual(budget);
  };

  const page = await openPull(12, { trace: true });
  await page.getByLabel('Filter options').click();
  await expectReconcilesWithin(page, 'cold', 3);

  await page.reload();
  await page.getByLabel('Filter options').click();
  await expectReconcilesWithin(page, 'warm', 2);

  // GitHub leaves for the conversation tab and puts the same tree and panels back.
  await page.evaluate(async () => {
    const parts = [
      document.querySelector('[role="tree"]'),
      ...document.querySelectorAll('[role="region"][id^="diff-"]'),
    ].filter((part) => part != null);
    const slots = parts.map((part) => [part.parentElement, part.nextSibling] as const);
    const left = new Promise((settle) => {
      document.addEventListener('diffseek-reconciled', settle, { once: true });
    });
    history.pushState({}, '', '/octo/repo/pull/12');
    for (const part of parts) part.remove();
    await left;
    window.__diffseekTrace.reset();
    history.pushState({}, '', '/octo/repo/pull/12/changes');
    parts.forEach((part, index) =>
      slots[index]?.[0]?.insertBefore(part, slots[index][1]),
    );
  });
  await expectReconcilesWithin(page, 'hot', 1);
});
