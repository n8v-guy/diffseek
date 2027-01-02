import { expect, type Page } from '@playwright/test';

import { untilDom } from './test-support/live-wait.support';
import { test } from './test-support/review-fixture.support';

const markAll = 'Mark all viewed';
const markRest = 'Mark the rest viewed';

test('replaces the classic review route with the modern experience', async ({
  extension: { context, source },
}) => {
  const page = await context.newPage();
  for (const url of [
    'https://github.com/octo/repo/pull/8/files',
    'https://github.com/octo/repo/pull/8/changes?new_files_changed=true',
  ]) {
    await page.route(url, async (route) => {
      await route.fulfill({
        contentType: 'text/html',
        body: source,
      });
    });
  }

  await page.goto('https://github.com/octo/repo/pull/8/files');

  await expect(page).toHaveURL(
    'https://github.com/octo/repo/pull/8/changes?new_files_changed=true',
  );
  await expect(page.locator('[data-diffseek-viewed-action]')).toHaveCount(7);
});

test('filters files and marks a folder viewed and unviewed', async ({
  extension: { openPull },
}) => {
  const page = await openPull(1);

  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[data-diffseek="snackbar"]')) return;
      requestAnimationFrame(() => {
        document.documentElement.dataset.startSnackbarPainted = 'true';
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener(
      'click',
      (event) => {
        const button = (event.target as Element).closest('button');
        if (button?.getAttribute('aria-label') === 'Not Viewed') {
          document.documentElement.dataset.nativeClickAfterSnackbarPaint =
            document.documentElement.dataset.startSnackbarPainted ?? 'false';
        }
      },
      true,
    );
  });

  await expect(page.locator('[data-diffseek-viewed-action]')).toHaveCount(7);
  await page.getByLabel('Filter options').click();
  await expect(page.locator('[data-diffseek="filters"]')).toHaveCount(1);
  await page.locator('[data-filter-kind="groups"][data-filter-value="Docs"]').click();
  await expect(page.locator('[role="treeitem"][id="docs/readme.md"]')).toBeHidden();
  await expect(page.locator('[role="treeitem"][id="src/app.ts"]')).toBeVisible();
  await expect(page.locator('#diff-viewed')).toHaveAttribute(
    'data-diffseek-filtered-out',
    'true',
  );

  await page.locator('[data-filter-kind="groups"][data-filter-value="Docs"]').click();
  await expect(page.locator('[role="treeitem"][id="docs/readme.md"]')).toBeVisible();

  await page.locator(`#src [aria-label="${markAll}"]`).click();
  await expect(page.locator('[data-diffseek="snackbars"]')).toHaveAttribute(
    'aria-live',
    'polite',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-toast-log',
    /Marking visible files in folder viewed…/,
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-native-click-after-snackbar-paint',
    'true',
  );
  await expect(page.locator('#diff-app button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#diff-new button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#src [aria-label="Unmark all"]').click();
  await expect(page.locator('#diff-app button[aria-label="Not Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  const unmarked = page.locator('[data-diffseek="snackbar"]', {
    hasText: 'Visible files in folder unmarked',
  });
  await expect(unmarked).toBeVisible();
  await unmarked.click();
  await expect(page.locator('[data-diffseek="snackbars"]')).toHaveCount(0);
});

test('interleaves native and DiffSeek viewed actions in action order', async ({
  extension: { openPull },
}) => {
  const page = await openPull(2);
  await page.evaluate(() => {
    document.documentElement.dataset.nativeDelay = '75';
  });

  await markAllViewed(page);
  await expect(page.locator('[data-diffseek="snackbar"]').last()).toContainText(
    'Visible files in folder marked viewed',
  );
});

test('does not overwrite a later native action with a pending batch path', async ({
  extension: { openPull },
}) => {
  const page = await openPull(7);
  await page.evaluate(() => {
    document.documentElement.dataset.nativeDelay = '75';
  });

  await page.locator(`#src [aria-label="${markAll}"]`).click();
  const generated = page.locator('#diff-generated button[aria-label="Not Viewed"]');
  await generated.click();
  await expect(page.locator('#diff-generated button[aria-label="Viewed"]')).toBeVisible();
  await page.locator('#diff-generated button[aria-label="Viewed"]').click();
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toBeVisible();
  // The reviewer's own clicks may already have dismissed the outcome toast.
  await expect(page.locator('html')).toHaveAttribute(
    'data-toast-log',
    /^Visible files in folder marked viewed$/m,
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');
});

test('drops a pending viewed result after route navigation', async ({
  extension: { openPull },
}) => {
  const page = await openPull(3);

  await page.locator(`#src [aria-label="${markAll}"]`).click();
  await page.evaluate(() => {
    history.pushState({}, '', '/octo/repo/issues/3');
    document.body.innerHTML = '<main>Issue route</main>';
  });

  await expect(page.locator('html')).toHaveAttribute('data-native-actions', 'idle');
  await expect(page.getByText('Issue route', { exact: true })).toBeVisible();
  await expect(page.locator('[data-diffseek="snackbars"]')).toHaveCount(0);
});

test('stays idempotent through a deterministic native-extension action storm', async ({
  extension: { openPull },
}) => {
  const page = await openPull(4);
  await page.getByLabel('Filter options').click();

  const code = page.locator('[data-filter-kind="groups"][data-filter-value="Code"]');
  const app = page.locator('#diff-app');
  await code.click();
  await expect(app).toBeHidden();
  // GitHub's own collapse toggles stay GitHub's: DiffSeek hides, never clicks.
  await page.evaluate(() => {
    document
      .querySelector<HTMLButtonElement>('#diff-app button[aria-label="Collapse file"]')
      ?.click();
  });
  await expect(app.locator('button[aria-label="Expand file"]')).toHaveCount(1);
  await code.click();
  await expect(app).toBeVisible();
  await expect(app.locator('button[aria-label="Expand file"]')).toHaveCount(1);
  await app.locator('button[aria-label="Expand file"]').click();
  await code.click();
  await code.click();
  await expect(app).toBeVisible();
  await expect(app.locator('button[aria-label="Collapse file"]')).toHaveCount(1);

  const owned = '[data-diffseek="filters"]';
  for (const selector of ['[role="menu"]', owned]) {
    await page.evaluate(
      ({ target, root }) => {
        const element = document.querySelector(target);
        if (!element) throw new Error('Missing filter menu');
        const clone = element.cloneNode(true) as HTMLElement;
        (clone.querySelector(root) ?? clone).setAttribute('data-fixture-clone', 'true');
        element.replaceWith(clone);
      },
      { target: selector, root: owned },
    );
    await untilDom(
      page,
      {
        kind: 'present',
        selector: `${owned}:not([data-fixture-clone])`,
      },
      5_000,
      `repaired filter menu after replacing ${selector}`,
    );
    await code.click();
    await untilDom(
      page,
      {
        kind: 'attr',
        selector: '#diff-app',
        name: 'data-diffseek-filtered-out',
        value: 'true',
      },
      5_000,
      'repaired menu checkbox filters Code',
    );
    await code.click();
    await untilDom(
      page,
      { kind: 'present', selector: '#diff-app' },
      5_000,
      'Code is visible again',
    );
  }
  await page.evaluate(() => {
    const tree = document.querySelector('[role="tree"]');
    tree?.replaceWith(tree.cloneNode(true));
    document.documentElement.dataset.nativeDelay = '75';
  });
  await markAllViewed(page);
  await expect(page.locator('[data-diffseek="filters"]')).toHaveCount(1);
  await expect(page.locator('[data-diffseek-filtered-out]')).toHaveCount(0);
});

test('hides a native row appended beside the owned menu', async ({
  extension: { openPull },
}) => {
  const page = await openPull(5);
  await page.getByLabel('Filter options').click();
  const root = '[data-diffseek="filters"]';
  await untilDom(page, { kind: 'present', selector: root }, 5_000, 'owned menu opened');
  await page.evaluate((selector) => {
    const owned = document.querySelector(selector);
    if (!owned) throw new Error('Missing DiffSeek menu');
    const row = document.createElement('li');
    row.id = 'fixture-native-row';
    row.textContent = 'New native filter';
    owned.after(row);
  }, root);
  await untilDom(
    page,
    {
      kind: 'attr',
      selector: '#fixture-native-row',
      name: 'data-diffseek-native-hidden',
      value: 'true',
    },
    5_000,
    'appended native row hidden',
  );
  await expect(page.locator('#fixture-native-row')).toBeHidden();
});

test('retains collapsed folders and marks hidden files in a category', async ({
  extension: { openPull },
}) => {
  const page = await openPull(6);
  await page.evaluate(() => {
    const folder = document.getElementById('src');
    const group = document.createElement('ul');
    group.setAttribute('role', 'group');
    for (const path of ['src/app.ts', 'src/new.ts', 'src/generated.ts']) {
      const item = document.getElementById(path);
      if (item) group.append(item);
    }
    folder?.setAttribute('aria-expanded', 'true');
    folder?.append(group);
  });
  await page.getByLabel('Filter options').click();

  const codeCounter = page.locator(
    '[data-diffseek-menu-count-action][data-viewed-facet="groups"][data-viewed-value="Code"]',
  );
  await expect(codeCounter).toHaveText('3/3');
  await page.locator('[data-filter-kind="generated"][data-filter-value="true"]').click();
  await expect(codeCounter).toHaveText('2/3');

  await page.evaluate(() => {
    const folder = document.getElementById('src');
    folder?.setAttribute('aria-expanded', 'false');
    folder?.querySelector('[role="group"]')?.remove();
  });
  await expect(page.locator('#src')).toBeVisible();
  await expect(codeCounter).toHaveText('2/3');

  const codeViewed = page.locator(
    '[data-diffseek-menu-viewed-action][data-viewed-facet="groups"][data-viewed-value="Code"]',
  );
  await expect(codeViewed).toHaveAttribute('aria-label', markAll);
  await expect(codeCounter).toHaveAttribute('aria-label', markAll);
  await expect(codeViewed).toHaveAttribute('aria-pressed', 'false');
  const badgeStyle = await codeViewed.evaluate((action) => ({
    height: getComputedStyle(action, '::before').height,
    right: getComputedStyle(action, '::before').right,
    width: getComputedStyle(action, '::before').width,
  }));
  expect(badgeStyle).toEqual({
    height: '12px',
    right: '-4px',
    width: '12px',
  });
  await codeCounter.click();
  await expect(page.locator('#diff-app button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#diff-new button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  // The progress toast is replaced in place by the outcome.
  await expect(page.locator('html')).toHaveAttribute(
    'data-toast-log',
    /^Marking all files in category viewed…\nAll files in category marked viewed$/m,
  );
  await expect(page.locator('[data-diffseek="snackbar"]')).toHaveText([
    'All files in category marked viewed',
  ]);

  await page.locator('#diff-app button[aria-label="Viewed"]').click();
  await expect(codeViewed).toHaveAttribute('aria-label', markRest);
  await expect(codeCounter).toHaveAttribute('aria-label', markRest);
  await expect(codeViewed).toHaveAttribute('aria-pressed', 'mixed');
  await expect(codeViewed).toHaveClass(/diffseek-viewed-partial/);
  const eclipse = await codeViewed.evaluate((action) => {
    const before = getComputedStyle(action, '::before');
    const after = getComputedStyle(action, '::after');
    return {
      backgroundImage: before.backgroundImage,
      afterContent: after.content,
    };
  });
  expect(eclipse.backgroundImage).toContain('radial-gradient');
  expect(eclipse.backgroundImage).toContain('36%');
  expect(eclipse.backgroundImage).toContain('2.3px');
  expect(eclipse.afterContent).toBe('none');
  await codeViewed.click();
  await expect(page.locator('#diff-app button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.locator('[data-filter-kind="viewed"][data-filter-value="true"]').click();
  await untilDom(
    page,
    {
      kind: 'attr',
      selector: '#diff-viewed',
      name: 'data-diffseek-filtered-out',
      value: 'true',
    },
    5_000,
    'viewed filter applied while folder rows are unmounted',
  );
  await expect(page.locator('#diff-app')).toBeVisible();
  await expect(page.locator('#diff-new')).toBeVisible();
  await expect(codeCounter).toHaveText('2/3');
  await expect(codeViewed).toHaveAttribute('aria-label', 'Unmark all');
  await expect(codeCounter).toHaveAttribute('aria-label', 'Unmark all');
  await codeCounter.click();
  await expect(page.locator('#diff-app button[aria-label="Not Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.locator('#diff-new button[aria-label="Not Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(codeCounter).toHaveText('2/3');
  await expect(codeViewed).toHaveAttribute('aria-label', markAll);
  await expect(codeViewed).toHaveAttribute('aria-pressed', 'false');

  const generatedCircle = page.locator(
    '[data-diffseek-menu-viewed-action][data-viewed-facet="generated"]',
  );
  await expect(generatedCircle).toHaveAttribute('aria-label', 'Mark all viewed');
  const separated = await generatedCircle.evaluate((circle) => {
    const pill = document.querySelector('[data-diffseek-always-read]');
    const box = circle.getBoundingClientRect();
    const pillBox = pill?.getBoundingClientRect();
    const overlaps = Boolean(
      pillBox &&
      box.left < pillBox.right &&
      box.right > pillBox.left &&
      box.top < pillBox.bottom &&
      box.bottom > pillBox.top,
    );
    return {
      overlapsPill: overlaps,
      snackInsideRow:
        document
          .querySelector('[data-diffseek="snackbar"]')
          ?.closest('.diffseek-menu-row') != null,
    };
  });
  expect(separated).toEqual({ overlapsPill: false, snackInsideRow: false });
  await generatedCircle.click();
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[role="treeitem"][id="src/generated.ts"]')).toBeHidden();
  await expect(generatedCircle).toHaveAttribute('aria-pressed', 'true');
  await generatedCircle.click();
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');
});

test('restores review filters on return and starts fresh in a new tab', async ({
  extension: { openPull },
}) => {
  const pull = 14;
  const page = await openPull(pull);
  const changesUrl = page.url();
  const listUrl = new URL('/octo/repo/pulls', changesUrl).href;
  await page.route(listUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<a href="${changesUrl}">Open pull request</a>`,
    }),
  );
  const docsFilter = '[data-filter-kind="groups"][data-filter-value="Docs"]';
  const docsFile = '[role="treeitem"][id="docs/readme.md"]';
  const filter = page.locator(docsFilter);

  await page.getByLabel('Filter options').click();
  await expect(filter).toHaveAttribute('aria-checked', 'true');
  await filter.click();
  await expect(page.locator(docsFile)).toBeHidden();

  await page.goto(listUrl);
  await page.getByRole('link', { name: 'Open pull request' }).click();
  await expect(page).toHaveURL(changesUrl);
  await page.getByLabel('Filter options').click();
  await expect(filter).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator(docsFile)).toBeHidden();

  const fresh = await openPull(pull);
  await fresh.getByLabel('Filter options').click();
  await expect(fresh.locator(docsFilter)).toHaveAttribute('aria-checked', 'true');
  await expect(fresh.locator(docsFile)).toBeVisible();
});

async function markAllViewed(page: Page): Promise<void> {
  await page.locator('#diff-app button[aria-label="Not Viewed"]').click();
  await untilDom(
    page,
    {
      kind: 'attr',
      selector: '#diff-app button[aria-label="Viewed"]',
      name: 'aria-pressed',
      value: 'true',
    },
    5_000,
    'native file marked',
  );
  await page.locator(`#src [aria-label="${markRest}"]`).click();
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#diff-app button[aria-label="Viewed"]').click();
  await expect(page.locator(`#src [aria-label="${markRest}"]`)).toBeVisible();
  await page.locator(`#src [aria-label="${markRest}"]`).click();
  await expect(page.locator('#diff-app button[aria-label="Viewed"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}
