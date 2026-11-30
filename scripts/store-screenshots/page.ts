import { errors, type Locator, type Page } from '@playwright/test';

import { menuSelector, snackbarSelector, totalFiles } from './config.ts';

export function filterButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Filter options' }).filter({ visible: true }).first();
}

export async function openMenu(page: Page): Promise<void> {
  if ((await page.locator(menuSelector).count()) > 0) return;
  await filterButton(page).click();
  await page.locator(menuSelector).waitFor({ timeout: 30_000 });
}

export async function closeMenu(page: Page): Promise<void> {
  if ((await page.locator(menuSelector).count()) === 0) return;
  await page.keyboard.press('Escape');
  await page.locator(menuSelector).waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
}

/** Dismiss finished toasts without moving the pointer or closing the menu. */
export async function waitForToasts(page: Page, timeout = 20_000): Promise<void> {
  await page.waitForFunction((selector) => {
    const toasts = [...document.querySelectorAll<HTMLElement>(selector)];
    if (toasts.some((toast) => toast.dataset.diffseekSnackbarSettled !== 'true')) return false;
    for (const toast of toasts) toast.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    return true;
  }, snackbarSelector, { timeout });
}

export async function expectNoToast(page: Page): Promise<void> {
  if ((await page.locator(snackbarSelector).count()) > 0) throw new Error('A toast is on screen');
}

/** Drop the mouse and focus, so nothing looks hovered. */
export async function restPointer(page: Page): Promise<void> {
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  await page.locator(`${menuSelector}:is(:hover, :focus-within)`).waitFor({ state: 'hidden' });
}

/** GitHub's accessible text for the "N / 82 viewed" counter. */
function counter(page: Page, count: number | string = '\\d+'): Locator {
  return page.getByText(new RegExp(`^${count} of ${totalFiles} files viewed$`)).first();
}

export async function readCounter(page: Page): Promise<number> {
  const text = await counter(page).innerText({ timeout: 20_000 });
  return Number(text.trim().split(' ', 1)[0]);
}

export async function hasCounter(page: Page, count: number): Promise<boolean> {
  try {
    await expectCounter(page, count);
    return true;
  } catch (error) {
    if (error instanceof errors.TimeoutError) return false;
    throw error;
  }
}

export async function expectCounter(page: Page, count: number): Promise<void> {
  await counter(page, count).waitFor({ state: 'attached', timeout: 20_000 });
}

/** Wait for metadata and all streamed files to be counted in the menu. */
export async function settleCounts(page: Page, viewed = 12): Promise<void> {
  await openMenu(page);
  await facetToggle(page, 'generated').waitFor({ timeout: 60_000 });
  await page.waitForFunction(({ selector, files, expectedViewed }) => {
    const rows = document.querySelectorAll(`${selector} .diffseek-menu-row`);
    const totals = new Map<string, number>();
    for (const row of rows) {
      const kind = row.querySelector<HTMLElement>('[data-filter-kind]')?.dataset.filterKind;
      const count = row.querySelector('.diffseek-menu-count')?.textContent;
      if (!kind || !count || !/^\d+\/\d+$/.test(count)) return false;
      totals.set(kind, (totals.get(kind) ?? 0) + Number(count.split('/')[1]));
    }
    return totals.get('statuses') === files && totals.get('generated') === 46 &&
      totals.get('viewed') === expectedViewed;
  }, { selector: menuSelector, files: totalFiles, expectedViewed: viewed }, { timeout: 90_000 });
}

export async function showAllSections(page: Page): Promise<void> {
  await openMenu(page);
  const all = page.locator(`${menuSelector} [data-filter-all]`);
  const names = await all.evaluateAll((actions) => actions.map((action) => action.getAttribute('aria-label')));
  for (const name of names) {
    if (!name) continue;
    const action = all.and(page.getByRole('button', { name, exact: true }));
    await action.dispatchEvent('click');
    await action.waitFor({ state: 'detached' });
  }
}

export async function showFacet(page: Page, kind: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await openMenu(page);
    const row = facetToggle(page, kind);
    await row.waitFor({ timeout: 30_000 });
    if ((await row.getAttribute('aria-checked')) === 'true') return;
    await row.click();
    await waitForToasts(page);
  }
  throw new Error(`Could not show ${kind} files`);
}

export function facetToggle(page: Page, kind: string): Locator {
  return page.locator(`[data-filter-kind="${kind}"][data-filter-value="true"]`);
}

function menuRow(page: Page, kind: string, value: string): Locator {
  return page.locator(`.diffseek-menu-row:has([data-filter-kind="${kind}"][data-filter-value="${value}"])`);
}

export function webRow(page: Page): Locator {
  return menuRow(page, 'owners', '@acme/web-platform');
}

export async function paymentsRow(page: Page): Promise<Locator> {
  const exact = menuRow(page, 'owners', '@acme/payments');
  if ((await exact.count()) > 0) return exact.first();
  const fallback = page.locator('.diffseek-menu-row', { hasText: 'payments' }).first();
  if ((await fallback.count()) === 0) throw new Error('Owners row for payments was not found');
  return fallback;
}

export function filesTab(page: Page): Locator {
  const anchored = page.locator('#prs-files-anchor-tab');
  return anchored.or(page.getByRole('link', { name: /Files changed/ })).first();
}
