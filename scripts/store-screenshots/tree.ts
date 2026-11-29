import { expect, type ElementHandle, type Locator, type Page } from '@playwright/test';

import { treeItemSelector, viewedActionSelector } from './config.ts';

export function treeRow(page: Page, id: string): Locator {
  return page.locator(`${treeItemSelector}[id="${id}"]`);
}

export async function setFolderExpanded(row: Locator, expanded: boolean): Promise<void> {
  // An open folder's box covers its children, so click its own chevron.
  const chevron = row.locator(':scope > div .PRIVATE_TreeView-item-toggle').first();
  const button = row.locator('button').first();
  if ((await chevron.count()) > 0) await chevron.click();
  else if ((await button.count()) > 0) await button.click();
  else await row.click();
  await expect(row).toHaveAttribute('aria-expanded', String(expanded));
}

async function expandAll(page: Page): Promise<void> {
  for (let guard = 0; guard < 80; guard += 1) {
    const collapsed = page.locator(`${treeItemSelector}[id][aria-expanded="false"]`).first();
    if ((await collapsed.count()) === 0) return;
    const id = await collapsed.getAttribute('id');
    if (id) await setFolderExpanded(treeRow(page, id), true);
  }
}

export async function expandTo(page: Page, id: string): Promise<void> {
  const parts = id.split('/');
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const row = treeRow(page, parts.slice(0, depth).join('/'));
    if ((await row.count()) === 0) await expandAll(page);
    // GitHub folds single-child folders into one row, like services/payments.
    if ((await row.count()) === 0 && depth < parts.length) continue;
    if ((await row.getAttribute('aria-expanded')) === 'false') await setFolderExpanded(row, true);
  }
}

/** Every file row id in the tree, scrolling it so virtualised rows render. */
export async function collectFileIds(page: Page): Promise<string[]> {
  return [...(await collectFileStates(page)).keys()];
}

/** Each file row's viewed circle state, keyed by path. */
export async function collectFileStates(page: Page): Promise<Map<string, string | null>> {
  await expandAll(page);
  const seen = new Map<string, string | null>();
  for (let step = 0; step < 40; step += 1) {
    const rows = await page.evaluate(
      ({ item, action }) =>
        [...document.querySelectorAll(`${item}[id]`)].flatMap((node): Array<[string, string | null]> => {
          if (node.hasAttribute('aria-expanded')) return [];
          const own = [...node.querySelectorAll(action)].find((child) => child.closest(item) === node);
          return [[node.id, own?.getAttribute('aria-pressed') ?? null]];
        }),
      { item: treeItemSelector, action: viewedActionSelector },
    );
    for (const [id, pressed] of rows) seen.set(id, pressed);
    if (!(await scrollTree(page))) break;
  }
  return seen;
}

function scrollTree(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const tree = document.querySelector('[role="tree"]');
    let node = tree?.parentElement ?? null;
    while (node && node.scrollHeight <= node.clientHeight + 4) node = node.parentElement;
    if (!node) return false;
    const before = node.scrollTop;
    node.scrollTop = before + Math.max(240, node.clientHeight * 0.8);
    if (node.scrollTop === before) return false;
    const target = node === document.scrollingElement ? document : node;
    const signal = AbortSignal.timeout(5_000);
    await new Promise<void>((resolve, reject) => {
      target.addEventListener('scrollend', () => resolve(), { once: true, signal });
      signal.addEventListener('abort', () => reject(new Error('Tree did not finish scrolling')), { once: true });
    });
    return true;
  });
}

/** The row's own viewed circle, not one from a nested row. */
export async function ownAction(row: Locator): Promise<ElementHandle<HTMLElement>> {
  const id = await row.getAttribute('id');
  if (!id) throw new Error('Tree row has no id');
  const handle = await row.page().waitForFunction(({ path, item, action }) => {
    const element = document.getElementById(path);
    return [...(element?.querySelectorAll<HTMLElement>(action) ?? [])]
      .find((node) => node.closest(item) === element);
  }, { path: id, item: treeItemSelector, action: viewedActionSelector }, { timeout: 5_000 });
  const element = handle.asElement();
  if (element) return element;
  throw new Error(`Viewed circle is missing on ${id}`);
}

/** GitHub updates the viewed state before its file review write finishes. */
export async function waitForFileReviewWrites(
  page: Page, method: 'POST' | 'DELETE', count: number, timeout: number,
): Promise<void> {
  const { origin, pathname } = new URL(page.url());
  const url = `${origin}${pathname.replace(/\/changes\/?$/, '/file_review')}`;
  await page.waitForEvent('requestfinished', {
    timeout,
    predicate: (request) => {
      if (request.method() !== method || request.url() !== url) return false;
      const response = request.existingResponse();
      if (!response?.ok()) throw new Error(`${method} ${url} failed: ${response?.status() ?? 'no response'}`);
      count -= 1;
      return count === 0;
    },
  });
}

export async function setFileViewed(page: Page, id: string, viewed: boolean): Promise<void> {
  const row = treeRow(page, id);
  if ((await row.count()) === 0) {
    await page.evaluate((path) => document.getElementById(path)?.scrollIntoView({ block: 'center' }), id);
  }
  await row.scrollIntoViewIfNeeded().catch(() => undefined);
  const action = await ownAction(row);
  const pressed = await action.getAttribute('aria-pressed');
  if ((pressed === 'true') === viewed) return;
  await Promise.all([
    waitForFileReviewWrites(page, viewed ? 'POST' : 'DELETE', 1, 8_000),
    action.click(),
  ]);
  await page.waitForFunction(({ path, next, item, selector }) => {
    const node = document.getElementById(path);
    const anchor = [...(node?.querySelectorAll(selector) ?? [])].find((child) => child.closest(item) === node);
    return anchor?.getAttribute('aria-pressed') === (next ? 'true' : 'false');
  }, { path: id, next: viewed, item: treeItemSelector, selector: viewedActionSelector }, { timeout: 8_000 });
}
