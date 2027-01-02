import { expect } from '@playwright/test';

import { test } from './test-support/review-fixture.support';

function presentBox(
  box: { x: number; y: number; width: number; height: number } | null,
): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  if (box == null) throw new Error('Missing DiffSeek menu geometry');
  return box;
}

test("fits the filter menu inside GitHub's overlay and draws viewed badges", async ({
  extension: { openPull },
}) => {
  const page = await openPull(1);
  await page.getByLabel('Filter options').click();
  await expect(page.locator('[data-diffseek="filters"]')).toBeVisible();
  const menuSizing = await page.locator('[role="menu"]').evaluate((menu) => {
    const block = menu.querySelector<HTMLElement>('[data-diffseek="filters"]');
    if (!block) throw new Error('Missing DiffSeek menu block');
    const menuRect = menu.getBoundingClientRect();
    const blockRect = block.getBoundingClientRect();
    const menuStyle = getComputedStyle(menu);
    const blockStyle = getComputedStyle(block);
    return {
      blockMargin: [
        blockStyle.marginTop,
        blockStyle.marginRight,
        blockStyle.marginBottom,
        blockStyle.marginLeft,
      ],
      horizontalInset: menuRect.width - blockRect.width,
      menuPadding: [
        menuStyle.paddingTop,
        menuStyle.paddingRight,
        menuStyle.paddingBottom,
        menuStyle.paddingLeft,
      ],
      menuWidth: menuRect.width,
      verticalInset: menuRect.height - blockRect.height,
    };
  });
  expect(menuSizing.blockMargin).toEqual(['4px', '4px', '4px', '4px']);
  expect(menuSizing.horizontalInset).toBeCloseTo(8, 0);
  expect(menuSizing.menuPadding).toEqual(['0px', '0px', '0px', '0px']);
  expect(menuSizing.menuWidth).toBeLessThan(500);
  expect(menuSizing.verticalInset).toBeCloseTo(8, 0);
  await expect(
    page.locator('[data-filter-kind="languages"][data-filter-value="TypeScript"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-filter-kind="generated"][data-filter-value="true"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-filter-kind="owners"][data-filter-value="@source"]'),
  ).toBeVisible();
  const finalMenuHeight = await page
    .locator('.diffseek-menu-content')
    .evaluate((content) => ({
      client: content.clientHeight,
      scroll: content.scrollHeight,
    }));
  expect(finalMenuHeight.scroll).toBe(finalMenuHeight.client);
  const overlayStyle = await page
    .locator('#src [data-diffseek-viewed-action]')
    .evaluate((action) => ({
      anchor: getComputedStyle(action).position,
      badgeBottom: getComputedStyle(action, '::before').bottom,
      badgeHeight: getComputedStyle(action, '::before').height,
      badgeRight: getComputedStyle(action, '::before').right,
      badgeWidth: getComputedStyle(action, '::before').width,
    }));
  expect(overlayStyle).toEqual({
    anchor: 'relative',
    badgeBottom: '-4px',
    badgeHeight: '12px',
    badgeRight: '-4px',
    badgeWidth: '12px',
  });
  const viewedGraphic = await page
    .locator(
      '[role="treeitem"]:has(a[href="#diff-viewed"]) [data-diffseek-viewed-action]',
    )
    .evaluate((action) => ({
      borderBottomWidth: getComputedStyle(action, '::after').borderBottomWidth,
      borderRightWidth: getComputedStyle(action, '::after').borderRightWidth,
      content: getComputedStyle(action, '::after').content,
      height: getComputedStyle(action, '::after').height,
      width: getComputedStyle(action, '::after').width,
    }));
  expect(viewedGraphic).toEqual({
    borderBottomWidth: '2px',
    borderRightWidth: '2px',
    content: '""',
    height: '6px',
    width: '3px',
  });
});

test('clears native filters before taking over the menu', async ({
  extension: { openPull },
}) => {
  const page = await openPull(5, { nativeFilter: true });
  await expect(page.locator('html')).toHaveAttribute(
    'data-native-filter-cleared',
    'true',
  );
  await expect(page.locator('[role="menu"]')).toHaveCount(0);

  await page.getByLabel('Filter options').click();
  const menu = page.locator('[role="menu"]');
  const nativeLanguage = page.getByRole('menuitemcheckbox', { name: '.js' });
  const viewed = page.locator('[data-filter-kind="viewed"][data-filter-value="true"]');
  const generated = page.locator(
    '[data-filter-kind="generated"][data-filter-value="true"]',
  );

  await expect(menu).toHaveAttribute('data-diffseek-menu-owned', 'true');
  await expect(nativeLanguage).toBeHidden();
  await expect(menu.locator('[role="separator"]').first()).toBeHidden();
  await expect(viewed).toBeVisible();
  await expect(generated).toBeVisible();
  expect(
    await viewed.evaluate(
      (item, generatedItem) =>
        Boolean(
          item.compareDocumentPosition(generatedItem) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      await generated.elementHandle(),
    ),
  ).toBe(true);
  await expect(
    page.locator('[data-filter-kind="languages"][data-filter-value="md"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-filter-kind="languages"][data-filter-value="json"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-filter-kind="groups"][data-filter-value="No group"]'),
  ).toBeVisible();
  await expect(menu.locator('.diffseek-menu-section h3')).toHaveText([
    'Owners',
    'Groups',
    'Formats',
    'Change status',
  ]);

  const ownerRow = page.locator(
    '.diffseek-menu-row:has([data-filter-kind="owners"][data-filter-value="@source"])',
  );
  const ownerItem = ownerRow.locator('.diffseek-menu-item');
  const ownerCounter = ownerRow.locator('.diffseek-menu-count');
  const ownerViewed = ownerRow.locator('.diffseek-menu-viewed-action');
  const ownerOnly = ownerRow.locator('[data-filter-only]');
  await expect(ownerOnly).toHaveCSS('opacity', '0');
  await ownerCounter.hover();
  await expect(ownerRow).toHaveCSS('background-color', 'rgb(228, 220, 255)');
  await expect(ownerOnly).toHaveCSS('opacity', '1');
  await expect(ownerItem).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(ownerViewed).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const onlyColumns = await page
    .locator('.diffseek-menu-section:has([data-filter-kind="owners"]) [data-filter-only]')
    .evaluateAll((actions) =>
      actions.map((action) => action.getBoundingClientRect().left),
    );
  expect(new Set(onlyColumns.map(Math.round)).size).toBe(1);
  await ownerOnly.click();
  await page.locator('#diff-app').hover();
  await expect(ownerRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(ownerOnly).toHaveCSS('opacity', '1');
  await expect(ownerOnly).toHaveCSS('background-color', 'rgb(59, 46, 131)');
  await ownerOnly.evaluate((button) => {
    button.blur();
    button.focus({ focusVisible: true });
  });
  await expect(ownerRow).toHaveCSS('background-color', 'rgb(228, 220, 255)');
  await expect(
    page
      .locator('[data-filter-kind="owners"]:not([data-filter-value="@source"])')
      .first(),
  ).toHaveAttribute('aria-checked', 'false');
  const ownersTitle = page.locator(
    '.diffseek-menu-section:has([data-filter-kind="owners"]) .diffseek-menu-section-title',
  );
  const ownersAll = ownersTitle.locator('[data-filter-all]');
  await expect(ownersAll).toHaveCSS('opacity', '0');
  await ownersTitle.hover();
  await expect(ownersAll).toHaveCSS('opacity', '1');
  const allAndCounterRight = await ownersAll.evaluate((all) => {
    const section = all.closest('.diffseek-menu-section');
    const counter = section?.querySelector('.diffseek-menu-count');
    if (!counter) throw new Error('Missing owner counter');
    return {
      all: all.getBoundingClientRect().right,
      counter: counter.getBoundingClientRect().right,
    };
  });
  expect(allAndCounterRight.all).toBeCloseTo(allAndCounterRight.counter, 0);
  await ownersAll.click();
  await expect(
    page.locator('[data-filter-kind="owners"][aria-checked="false"]'),
  ).toHaveCount(0);

  const alwaysRead = page.locator('[data-diffseek-always-read]');
  await expect(alwaysRead).toHaveAttribute('aria-pressed', 'false');
  await generated.click();
  await expect(generated).toHaveAttribute('aria-checked', 'false');
  await expect(generated).toHaveAttribute(
    'title',
    '○ Show now\n● Hide now\n○ Always hide',
  );
  await expect(generated).toHaveAttribute(
    'aria-label',
    'Generated: Hide now, click for Always hide',
  );
  await expect(page.locator('[data-diffseek="snackbar"]').last()).toContainText('Hidden');
  await generated.click();
  await expect(generated).toHaveAttribute('aria-checked', 'mixed');
  await expect(page.locator('[data-diffseek="snackbar"]').last()).toContainText(
    'Always hidden',
  );
  await generated.click();
  await expect(generated).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-diffseek="snackbar"]').last()).toContainText('Shown');
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');
  await generated.locator('xpath=..').hover();
  await alwaysRead.click();
  await expect(alwaysRead).toHaveAttribute('aria-pressed', 'true');
  const pressedBackground = await alwaysRead.evaluate(
    (pill) => getComputedStyle(pill).backgroundColor,
  );
  await expect(
    page.locator('#diff-generated button[aria-label="Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await alwaysRead.click();
  await expect(alwaysRead).toHaveAttribute('aria-pressed', 'false');
  const hoveredBackground = await alwaysRead.evaluate(
    (pill) => getComputedStyle(pill).backgroundColor,
  );
  expect(hoveredBackground).not.toBe(pressedBackground);
  await page.locator('#diff-generated button[aria-label="Viewed"]').click();
  await expect(
    page.locator('#diff-generated button[aria-label="Not Viewed"]'),
  ).toHaveAttribute('aria-pressed', 'false');

  await viewed.click();
  await expect(menu).toBeVisible();
  await expect(page.locator('#docs\\/readme\\.md')).toBeHidden();
  await viewed.click();
  await expect(viewed).toHaveAttribute('aria-checked', 'mixed');
  await expect(page.locator('[data-diffseek="snackbar"]').last()).toContainText(
    'Always hidden',
  );
  const reset = page.locator('[data-diffseek="filters"] [data-reset-filters]');
  // Nothing to reset: nothing shown, and its space stays so rows do not move.
  await expect(reset).toBeHidden();
  const filtersBlock = page.locator('[data-diffseek="filters"]');
  const rowOffset = async () =>
    presentBox(await viewed.boundingBox()).y -
    presentBox(await filtersBlock.boundingBox()).y;
  const rowOffsetWithoutReset = await rowOffset();
  await ownerRow.hover();
  await ownerOnly.click();
  await expect(
    page
      .locator('[data-filter-kind="owners"]:not([data-filter-value="@source"])')
      .first(),
  ).toHaveAttribute('aria-checked', 'false');
  await expect(reset).toBeVisible();
  const resetLabel = reset.locator('span');
  await expect(resetLabel).toBeHidden();
  await expect(reset).toHaveAttribute('aria-label', 'Reset filters');
  await expect(reset).not.toHaveAttribute('title');
  expect(await rowOffset()).toBe(rowOffsetWithoutReset);
  await page.evaluate(() => {
    const owned = document.querySelector('[data-diffseek-menu-owned="true"]');
    if (!owned || owned.parentElement?.id === 'menu-clip') return;
    const overlay = document.createElement('div');
    overlay.id = 'menu-clip';
    overlay.style.cssText = 'overflow: auto; max-height: 480px;';
    owned.before(overlay);
    overlay.append(owned);
  });
  const rowMetrics = await page.evaluate(() => {
    const measure = (el: Element) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        pad: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
        height: Math.round(box.height),
      };
    };
    const items = [...document.querySelectorAll('.diffseek-menu-item')];
    const first = items[0];
    const next = items[1];
    if (!first || !next) throw new Error('Missing menu rows');
    return { first: measure(first), next: measure(next) };
  });
  expect(rowMetrics.first).toEqual(rowMetrics.next);
  const menuBox = presentBox(
    await page.locator('[data-diffseek="filters"]').boundingBox(),
  );
  const badge = presentBox(await reset.boundingBox());
  const glyph = presentBox(await reset.locator('svg').boundingBox());
  const glyphInset = menuBox.x + menuBox.width - (glyph.x + glyph.width);
  const intoMenuY = glyph.y + glyph.height / 2 - menuBox.y;
  expect(glyphInset).toBeGreaterThanOrEqual(-1);
  expect(glyphInset).toBeLessThanOrEqual(2);
  expect(badge.x + badge.width).toBeGreaterThan(menuBox.x + menuBox.width);
  expect(badge.width).toBeCloseTo(glyph.width * (1.5 / 0.875), 0);
  expect(badge.height).toBeCloseTo(badge.width, 0);
  expect(intoMenuY).toBeGreaterThanOrEqual(-1);
  expect(intoMenuY).toBeLessThanOrEqual(1);
  expect(
    await reset.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inset = Math.min(box.height / 2, 8);
      const points: [number, number][] = [
        [box.x + inset, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + 3],
        [box.x + box.width - inset, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + box.height - 3],
      ];
      return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    }),
  ).toBe(true);
  const viewedCount = page.locator(
    '.diffseek-menu-row:has([data-filter-kind="viewed"][data-filter-value="true"]) .diffseek-menu-count',
  );
  const countBox = presentBox(await viewedCount.boundingBox());
  expect(
    await page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.closest('[data-reset-filters]') == null,
      {
        x: countBox.x + countBox.width / 2,
        y: countBox.y + countBox.height / 2,
      },
    ),
  ).toBe(true);
  expect(
    await reset.evaluate((el) => {
      const icon = el.querySelector('svg')?.getBoundingClientRect();
      if (!icon) return false;
      const x = icon.x + icon.width + 2;
      const y = icon.y + icon.height / 2;
      return el.contains(document.elementFromPoint(x, y));
    }),
  ).toBe(true);
  await expect(reset).toHaveCSS('border-top-style', 'none');
  const disc = () =>
    reset.evaluate((el) => {
      const panel = el.closest('[data-diffseek="filters"]');
      return {
        fill: getComputedStyle(el, '::before').backgroundColor,
        image: getComputedStyle(el, '::before').backgroundImage,
        surface: panel ? getComputedStyle(panel).backgroundColor : '',
      };
    });
  const light = await disc();
  expect(light.image).toBe('none');
  expect(light.fill).toBe(light.surface);
  await page.evaluate(() => {
    const html = document.documentElement;
    html.setAttribute('data-color-mode', 'dark');
    html.setAttribute('data-dark-theme', 'dark');
  });
  const dark = await disc();
  expect(dark.fill).toBe(dark.surface);
  expect(dark.fill).not.toBe(light.fill);
  await page.evaluate(() => {
    const html = document.documentElement;
    html.removeAttribute('data-color-mode');
    html.removeAttribute('data-dark-theme');
  });
  const collapsed = presentBox(await reset.boundingBox());
  const iconBefore = presentBox(await reset.locator('svg').boundingBox());
  await reset.hover();
  await expect(resetLabel).toBeVisible();
  await expect(resetLabel).toHaveText('Reset filters');
  await expect(reset).toHaveCSS('box-shadow', /rgb/);
  expect(await reset.evaluate((el) => getComputedStyle(el, '::before').content)).toBe(
    'none',
  );
  await expect(reset).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const expanded = presentBox(await reset.boundingBox());
  const iconAfter = presentBox(await reset.locator('svg').boundingBox());
  const labelBox = presentBox(await resetLabel.boundingBox());
  expect(Math.abs(iconAfter.x - iconBefore.x)).toBeLessThan(0.6);
  expect(Math.abs(iconAfter.y - iconBefore.y)).toBeLessThan(0.6);
  expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(iconAfter.x + 1);
  expect(expanded.x).toBeLessThan(collapsed.x);
  expect(expanded.width).toBeGreaterThan(collapsed.width);
  expect(
    Math.abs(expanded.x + expanded.width - (collapsed.x + collapsed.width)),
  ).toBeLessThan(1.5);
  await page.mouse.move(0, 0);
  await expect(resetLabel).toBeHidden();
  await reset.evaluate((el) => el.focus({ focusVisible: true }));
  await expect(resetLabel).toBeVisible();
  expect(await reset.evaluate((el) => getComputedStyle(el, '::before').content)).toBe(
    'none',
  );
  await reset.click();
  await expect(menu).toBeVisible();
  await expect(page.locator('#docs\\/readme\\.md')).toBeHidden();
  await expect(viewed).toHaveAttribute('aria-checked', 'mixed');
  await expect(
    page.locator('[data-filter-kind="owners"][aria-checked="false"]'),
  ).toHaveCount(0);
  await expect(reset).toBeHidden();
});

test('puts Reset filters on the closed filter button while filters hide files', async ({
  extension: { openPull },
}) => {
  const page = await openPull(14);
  // GitHub's file-tree header: a tight flex row, search field, then the Filter button.
  await page.evaluate(() => {
    const button = document.querySelector('button[aria-label="Filter options"]');
    if (!button) return;
    const wrap = document.createElement('div');
    wrap.id = 'filter-options-wrap';
    const field = document.createElement('input');
    field.id = 'filter-files';
    field.placeholder = 'Filter files...';
    field.setAttribute('aria-label', 'Filter files');
    button.before(wrap);
    wrap.append(field, button);
    button.insertAdjacentHTML(
      'beforebegin',
      '<span id="filter-options-label" hidden>Filter options</span>',
    );
    button.removeAttribute('aria-label');
    button.setAttribute('id', 'filter-options');
    button.setAttribute('aria-haspopup', 'true');
    button.setAttribute('aria-labelledby', 'filter-options-label');
    button.setAttribute('style', 'anchor-name: --anchored-overlay-anchor-r1;');
  });
  await page.addStyleTag({
    content: `#filter-options-wrap {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      width: 240px;
      margin: 40px;
    }
    #filter-files { flex: 1 0 200px; height: 32px; box-sizing: border-box; }
    #filter-options { width: 32px; height: 32px; flex: none; }`,
  });
  const pill = page.locator('[data-diffseek="filter-button-reset"]');
  const root = page.locator('html');
  await expect(pill).toHaveCount(0);
  await expect(root).not.toHaveAttribute('data-diffseek-filtered');

  await page.getByLabel('Filter options').click();
  await page.locator('[data-filter-kind="groups"][data-filter-value="Code"]').click();
  await expect(page.locator('#diff-app')).toBeHidden();
  await expect(root).toHaveAttribute('data-diffseek-filtered', 'true');
  await expect(page.locator('#filter-options')).toHaveAttribute('aria-expanded', 'true');
  await expect(pill).toBeHidden();
  await expect(
    page.locator('[data-diffseek="filters"] [data-reset-filters]'),
  ).toBeVisible();

  const headerBoxes = () =>
    page.evaluate(() => {
      const rect = (id: string) => {
        const el = document.getElementById(id);
        const box = el?.getBoundingClientRect();
        if (!box) return null;
        return {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        };
      };
      return {
        field: rect('filter-files'),
        button: rect('filter-options'),
      };
    });
  const still = await headerBoxes();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await expect(page.locator('#filter-options')).toHaveAttribute('aria-expanded', 'false');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('aria-label', 'Reset filters');
  await expect(pill).toHaveAttribute('title', 'Reset filters');
  const glyph = () =>
    pill.evaluate((el) => {
      const icon = el.querySelector('svg');
      const box = icon?.getBoundingClientRect();
      const probe = document.createElement('div');
      probe.style.color = 'var(--diffseek-foreground)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      const hit = box
        ? document.elementFromPoint(
            box.x + box.width * (3.5 / 16),
            box.y + box.height * (5 / 16),
          )
        : null;
      return {
        accent,
        fill: getComputedStyle(el, '::before').backgroundColor,
        onGlyph: Boolean(icon && hit && icon.contains(hit)),
        stroke: icon ? getComputedStyle(icon).stroke : '',
      };
    });
  await page.locator('#filter-options').scrollIntoViewIfNeeded();
  const lightGlyph = await glyph();
  expect(lightGlyph.onGlyph).toBe(true);
  expect(lightGlyph.stroke).toBe(lightGlyph.accent);
  expect(lightGlyph.stroke).not.toBe(lightGlyph.fill);
  const buttonDisc = () =>
    pill.evaluate((el) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--bgColor-default, canvas)';
      document.body.append(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const paint = getComputedStyle(el);
      return {
        fill: getComputedStyle(el, '::before').backgroundColor,
        image: getComputedStyle(el, '::before').backgroundImage,
        ring: paint.backgroundColor,
        shadow: paint.boxShadow,
        surface,
      };
    });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--bgColor-default', 'rgb(250, 251, 252)');
  });
  const lightDisc = await buttonDisc();
  expect(lightDisc.image).toBe('none');
  expect(lightDisc.fill).toBe(lightDisc.surface);
  expect(lightDisc.ring).toBe('rgba(0, 0, 0, 0)');
  expect(lightDisc.shadow).toBe('none');
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--bgColor-default', 'rgb(13, 17, 23)');
  });
  const darkDisc = await buttonDisc();
  expect(darkDisc.fill).toBe(darkDisc.surface);
  expect(darkDisc.fill).not.toBe(lightDisc.fill);
  expect(darkDisc.ring).toBe('rgba(0, 0, 0, 0)');
  await page.evaluate(() => {
    const html = document.documentElement;
    html.setAttribute('data-color-mode', 'dark');
    html.setAttribute('data-dark-theme', 'dark');
  });
  const darkGlyph = await glyph();
  expect(darkGlyph.onGlyph).toBe(true);
  expect(darkGlyph.stroke).toBe(darkGlyph.accent);
  expect(darkGlyph.stroke).not.toBe(darkGlyph.fill);
  await page.evaluate(() => {
    const html = document.documentElement;
    html.removeAttribute('data-color-mode');
    html.removeAttribute('data-dark-theme');
  });
  const placed = await headerBoxes();
  expect({
    fieldX: placed.field?.x,
    fieldWidth: placed.field?.width,
    buttonX: placed.button?.x,
    buttonWidth: placed.button?.width,
    line: (placed.button?.y ?? 0) - (placed.field?.y ?? 0),
  }).toEqual({
    fieldX: still.field?.x,
    fieldWidth: still.field?.width,
    buttonX: still.button?.x,
    buttonWidth: still.button?.width,
    line: (still.button?.y ?? 0) - (still.field?.y ?? 0),
  });
  await page.locator('#filter-options').scrollIntoViewIfNeeded();
  const corner = presentBox(await page.locator('#filter-options').boundingBox());
  const iconBox = presentBox(await pill.boundingBox());
  const intoButtonX = corner.x + corner.width - (iconBox.x + iconBox.width / 2);
  const intoButtonY = iconBox.y + iconBox.height / 2 - corner.y;
  expect(Math.abs(intoButtonX)).toBeLessThanOrEqual(1);
  expect(Math.abs(intoButtonY)).toBeLessThanOrEqual(1);
  expect(
    await pill.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inset = Math.min(box.height / 2, 6);
      const points: [number, number][] = [
        [box.x + inset, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + 2],
        [box.x + box.width - inset, box.y + box.height / 2],
      ];
      return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    }),
  ).toBe(true);
  await page.mouse.click(corner.x + 4, corner.y + corner.height - 4);
  await expect(page.locator('[data-diffseek="filters"]')).toBeVisible();
  await expect(page.locator('#diff-app')).toBeHidden();
  await expect(pill).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(pill).toBeVisible();

  await pill.click();
  await expect(page.locator('#diff-app')).toBeVisible();
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await expect(pill).toBeHidden();
  await expect(pill).toHaveCount(1);
  await expect(root).not.toHaveAttribute('data-diffseek-filtered');
});

test('keeps Reset filters visible when a short viewport constrains the menu', async ({
  extension: { openPull },
}) => {
  const page = await openPull(18);
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.getByLabel('Filter options').click();
  const ownerRow = page.locator(
    '.diffseek-menu-row:has([data-filter-kind="owners"][data-filter-value="@source"])',
  );
  await ownerRow.hover();
  await ownerRow.locator('[data-filter-only]').click();
  const reset = page.locator('[data-diffseek="filters"] [data-reset-filters]');
  await expect(reset).toBeVisible();
  await expect(reset.locator('span')).toBeHidden();
  await expect(reset).toHaveAttribute('aria-label', 'Reset filters');
  await expect(reset).not.toHaveAttribute('title');
  await page.evaluate(() => {
    const menu = document.querySelector('[data-diffseek-menu-owned="true"]');
    const section = document.querySelector(
      '.diffseek-menu-section:has([data-filter-kind="owners"])',
    );
    const row = section?.querySelector('.diffseek-menu-row');
    if (section && row) {
      for (let i = 0; i < 30; i += 1) section.append(row.cloneNode(true));
    }
    if (!menu) return;
    const overlay = document.createElement('div');
    overlay.id = 'short-overlay';
    overlay.setAttribute(
      'style',
      'position: fixed; top: 0; left: 8px; max-height: 100vh; overflow: auto',
    );
    menu.before(overlay);
    overlay.append(menu);
  });
  const visible = () =>
    reset.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inset = Math.min(box.height / 2, 8);
      const points: [number, number][] = [
        [box.x + inset, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + 3],
        [box.x + box.width - inset, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + box.height - 3],
      ];
      const overlay = document.getElementById('short-overlay');
      const menu = document
        .querySelector('[data-diffseek="filters"]')
        ?.getBoundingClientRect();
      const center = box.y + box.height / 2;
      const glyph = el.querySelector('svg')?.getBoundingClientRect();
      return {
        centered: menu != null && Math.abs(center - menu.y) <= 1,
        glyphInView:
          glyph != null &&
          glyph.y >= -1 &&
          glyph.y + glyph.height <= window.innerHeight + 1,
        inView:
          box.y >= -1 &&
          box.x >= -1 &&
          box.y + box.height <= window.innerHeight + 1 &&
          box.x + box.width <= window.innerWidth + 1,
        hit: points.every(([x, y]) => el.contains(document.elementFromPoint(x, y))),
        scrolls: (overlay?.scrollHeight ?? 0) > (overlay?.clientHeight ?? 0),
      };
    });
  expect(await visible()).toEqual({
    centered: true,
    glyphInView: true,
    inView: true,
    hit: true,
    scrolls: true,
  });
  await reset.hover();
  await expect(reset.locator('span')).toBeVisible();
  await expect(reset.locator('span')).toHaveText('Reset filters');
  expect(await visible()).toEqual({
    centered: true,
    glyphInView: true,
    inView: true,
    hit: true,
    scrolls: true,
  });
  await page.evaluate(() => {
    const overlay = document.getElementById('short-overlay');
    if (!overlay) return;
    overlay.scrollTop = overlay.scrollHeight;
    overlay.scrollTop = 0;
  });
  await reset.hover();
  expect(await visible()).toEqual({
    centered: true,
    glyphInView: true,
    inView: true,
    hit: true,
    scrolls: true,
  });
  await page.mouse.move(0, 0);
  await reset.evaluate((el) => el.focus({ focusVisible: true }));
  await expect(reset.locator('span')).toBeVisible();
  expect(await visible()).toEqual({
    centered: true,
    glyphInView: true,
    inView: true,
    hit: true,
    scrolls: true,
  });
});

test("scrolls a tall menu in GitHub's overlay only, down to its last row", async ({
  extension: { openPull },
}) => {
  const page = await openPull(15);
  await page.setViewportSize({ width: 1280, height: 240 });
  await page.getByLabel('Filter options').click();
  await expect(page.locator('[data-diffseek="filters"]')).toBeVisible();
  // Primer's overlay: fixed, at most the screen's height, and it scrolls.
  await page.evaluate(() => {
    const menu = document.querySelector('[data-diffseek-menu-owned="true"]');
    const overlay = document.createElement('div');
    overlay.id = 'overlay';
    overlay.setAttribute(
      'style',
      'position: fixed; top: 40px; left: 0; max-height: calc(100vh - 40px); overflow: auto',
    );
    menu?.before(overlay);
    if (menu) overlay.append(menu);
  });
  const size = await page.evaluate(() => {
    const overlay = document.getElementById('overlay');
    const menu = document.querySelector('[data-diffseek-menu-owned="true"]');
    return {
      overlayScrolls: (overlay?.scrollHeight ?? 0) > (overlay?.clientHeight ?? 0),
      menuScrolls: (menu?.scrollHeight ?? 0) > (menu?.clientHeight ?? 0),
    };
  });
  expect(size).toEqual({ overlayScrolls: true, menuScrolls: false });
  const last = page.locator('[data-diffseek="filters"] [data-filter-kind]').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const before = await last.getAttribute('aria-checked');
  await last.click();
  await expect(last).not.toHaveAttribute('aria-checked', before ?? '');
});

test('keeps the pointer inside the row on its way to "only"', async ({
  extension: { openPull },
}) => {
  const page = await openPull(16);
  await page.getByLabel('Filter options').click();
  const row = page.locator(
    '.diffseek-menu-row:has([data-filter-kind="groups"][data-filter-value="Docs"])',
  );
  await row.hover();
  const item = presentBox(await row.locator('[data-filter-kind]').boundingBox());
  const only = presentBox(await row.locator('[data-filter-only]').boundingBox());
  const y = only.y + only.height / 2;
  const outside = await page.evaluate(
    ({ from, to, y: line }) => {
      const target = document.querySelector(
        '[data-filter-kind="groups"][data-filter-value="Docs"]',
      );
      const docsRow = target?.closest('.diffseek-menu-row');
      const misses: number[] = [];
      for (let x = from; x <= to; x += 1) {
        if (document.elementFromPoint(x, line)?.closest('.diffseek-menu-row') !== docsRow)
          misses.push(x);
      }
      return misses;
    },
    {
      from: Math.round(item.x + item.width / 2),
      to: Math.round(only.x + only.width / 2),
      y,
    },
  );
  expect(outside).toEqual([]);
});

const lightBackground = 'rgb(240, 237, 255)';
const lightColor = 'rgb(59, 46, 131)';
const darkBackground = 'rgb(43, 33, 70)';
const darkColor = 'rgb(230, 220, 255)';

const themeCases = [
  {
    name: 'light mode',
    colorMode: 'light',
    lightTheme: 'light',
    darkTheme: 'dark',
    colorScheme: 'dark',
    background: lightBackground,
    color: lightColor,
  },
  {
    name: 'dark mode',
    colorMode: 'dark',
    lightTheme: 'light',
    darkTheme: 'dark',
    colorScheme: 'light',
    background: darkBackground,
    color: darkColor,
  },
  {
    name: 'auto+OS light with light day theme',
    colorMode: 'auto',
    lightTheme: 'light',
    darkTheme: 'dark',
    colorScheme: 'light',
    background: lightBackground,
    color: lightColor,
  },
  {
    name: 'auto+OS dark with light night theme',
    colorMode: 'auto',
    lightTheme: 'light',
    darkTheme: 'light_high_contrast',
    colorScheme: 'dark',
    background: lightBackground,
    color: lightColor,
  },
  {
    name: 'auto+OS dark with dark night theme',
    colorMode: 'auto',
    lightTheme: 'light',
    darkTheme: 'dark_dimmed',
    colorScheme: 'dark',
    background: darkBackground,
    color: darkColor,
  },
  {
    name: 'auto+OS light with dark day theme',
    colorMode: 'auto',
    lightTheme: 'dark_dimmed',
    darkTheme: 'dark',
    colorScheme: 'light',
    background: darkBackground,
    color: darkColor,
  },
] as const;

for (const theme of themeCases) {
  test(`follows GitHub's theme attributes: ${theme.name}`, async ({
    extension: { openPull },
  }) => {
    const page = await openPull(1);
    await page.getByLabel('Filter options').click();
    const filters = page.locator('[data-diffseek="filters"]');
    await expect(filters).toBeVisible();
    await page.emulateMedia({
      colorScheme: theme.colorScheme === 'dark' ? 'light' : 'dark',
    });
    await page.evaluate((attrs) => {
      const root = document.documentElement;
      root.setAttribute('data-color-mode', attrs.colorMode);
      root.setAttribute('data-light-theme', attrs.lightTheme);
      root.setAttribute('data-dark-theme', attrs.darkTheme);
    }, theme);
    await page.emulateMedia({ colorScheme: theme.colorScheme });
    await expect(filters).toHaveCSS('background-color', theme.background);
    await expect(filters).toHaveCSS('color', theme.color);
  });
}
