import { expect, type ElementHandle, type Locator, type Page, type Request } from '@playwright/test';

import { totalFiles, treeItemSelector, viewedActionSelector } from './config.ts';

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
export async function collectFileStates(page: Page): Promise<Map<string, string>> {
  await expandAll(page);
  const seen = new Map<string, string>();
  while (seen.size < totalFiles) {
    const rows = await readTreeWindow(page, [...seen.keys()]);
    for (const [id, pressed] of rows) seen.set(id, pressed);
  }
  return seen;
}

function readTreeWindow(page: Page, paths: string[]): Promise<Array<[string, string]>> {
  return page.evaluate(async ({ item, action, seen, total }) => {
    const files = () => [...document.querySelectorAll(`[role="tree"] ${item}[id]:not([aria-expanded])`)];
    let scroller = document.querySelector('[role="tree"]')?.parentElement ?? null;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight + 4) scroller = scroller.parentElement;
    if (scroller && seen.length > 0) {
      // Move past any already-rendered overscan while keeping a viewport overlap.
      const last = files().filter((row) => row.getClientRects().length > 0).at(-1);
      const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
      const rendered = (last?.getBoundingClientRect().bottom ?? top) - top;
      const height = scroller.clientHeight;
      scroller.scrollBy({ top: Math.max(height * 0.8, rendered - height * 0.5), behavior: 'instant' });
    }
    const previous = new Set(seen);
    const signal = AbortSignal.timeout(5_000);
    const { promise, resolve, reject } = Promise.withResolvers<Array<[string, string]>>();
    const check = () => {
      const rows: Array<[string, string]> = [];
      for (const row of files()) {
        const own = [...row.querySelectorAll(action)].find((child) => child.closest(item) === row);
        const pressed = own?.getAttribute('aria-pressed');
        if (pressed !== 'true' && pressed !== 'false') return;
        rows.push([row.id, pressed]);
      }
      const count = new Set([...previous, ...rows.map(([id]) => id)]).size;
      const atEnd = !scroller || scroller.scrollHeight <= scroller.scrollTop + scroller.clientHeight + 1;
      if (count >= total || (!atEnd && count > previous.size)) resolve(rows);
    };
    const observer = new MutationObserver(check);
    observer.observe(document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['aria-expanded', 'aria-pressed', 'data-diffseek-viewed-action'] });
    const onTimeout = () => reject(new Error(`Tree did not render the next files after ${seen.length}/${total}`));
    signal.addEventListener('abort', onTimeout, { once: true });
    try {
      check();
      return await promise;
    } finally {
      observer.disconnect();
      signal.removeEventListener('abort', onTimeout);
    }
  }, { item: treeItemSelector, action: viewedActionSelector, seen: paths, total: totalFiles });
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
export async function clickAndWaitForFileReviewWrites(
  page: Page, click: () => Promise<void>, method: 'POST' | 'DELETE', count: number, timeout: number,
): Promise<void> {
  const { origin, pathname } = new URL(page.url());
  const url = `${origin}${pathname.replace(/\/changes\/?$/, '/file_review')}`;
  const signal = AbortSignal.timeout(timeout);
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  let failure: Error | undefined;
  const complete = (request: Request) => {
    if (count === 0 || request.method() !== method || request.url() !== url) return;
    const response = request.existingResponse();
    const problem = request.failure()?.errorText ?? (response?.ok() ? null : response?.status() ?? 'no response');
    if (problem !== null) failure ??= new Error(`${method} ${url} failed: ${problem}`);
    count -= 1;
    if (count === 0) resolve(undefined);
  };
  const onTimeout = () => reject(new Error(`${method} ${url} has ${count} unfinished writes`, { cause: failure }));
  signal.addEventListener('abort', onTimeout, { once: true });
  page.on('requestfinished', complete);
  page.on('requestfailed', complete);
  const [writes, clicked] = await Promise.allSettled([promise, click()]);
  page.off('requestfinished', complete);
  page.off('requestfailed', complete);
  signal.removeEventListener('abort', onTimeout);
  if (clicked.status === 'rejected') throw clicked.reason;
  if (writes.status === 'rejected') throw writes.reason;
  if (failure) throw failure;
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
  await clickAndWaitForFileReviewWrites(page, () => action.click(), viewed ? 'POST' : 'DELETE', 1, 8_000);
  await page.waitForFunction(({ path, next, item, selector }) => {
    const node = document.getElementById(path);
    const anchor = [...(node?.querySelectorAll(selector) ?? [])].find((child) => child.closest(item) === node);
    return anchor?.getAttribute('aria-pressed') === (next ? 'true' : 'false');
  }, { path: id, next: viewed, item: treeItemSelector, selector: viewedActionSelector }, { timeout: 8_000 });
}
