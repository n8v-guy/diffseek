import { expect, type Page } from '@playwright/test';

import { baseline, totalFiles } from './config.ts';
import {
  closeMenu,
  expectCounter,
  hasCounter,
  openMenu,
  readCounter,
  settleCounts,
  showAllSections,
  showFacet,
  waitForToasts,
} from './page.ts';
import { openReview, withPage } from './session.ts';
import { clickAndWaitForFileReviewWrites, collectFileIds, collectFileStates, setFileViewed } from './tree.ts';

const viewedCategory = '[data-viewed-facet="viewed"][data-viewed-value="true"]';

/** Puts the demo PR back to exactly the baseline files viewed. */
export async function restoreBaseline(page: Page): Promise<void> {
  if (page.isClosed()) return;
  for (let attempt = 1; ; attempt += 1) {
    let failure: unknown;
    try {
      await applyBaseline(page);
    } catch (error) {
      failure = error;
    }
    // Read the persisted state before retrying or reporting success.
    await openReview(page);
    if (failure === undefined && await hasCounter(page, baseline.length)) break;
    if (attempt === 3) throw new Error('Could not restore the baseline after 3 tries', { cause: failure });
    console.log('Baseline restore failed, retrying.', failure ?? 'Viewed count did not stick.');
  }
  console.log(`Baseline restored: ${baseline.length}/${totalFiles} viewed.`);
}

async function applyBaseline(page: Page): Promise<void> {
  await openMenu(page).catch(() => undefined);
  const pill = page.locator('[data-diffseek-always-read]');
  if ((await pill.count()) > 0 && (await pill.getAttribute('aria-pressed')) === 'true') {
    await pill.click();
    await waitForToasts(page);
  }
  await showFacet(page, 'viewed');
  await showFacet(page, 'generated');
  await showAllSections(page);
  // A menu row marks its whole category, so one click on the Viewed row
  // clears every viewed file before the baseline files go back on.
  const viewed = await readCounter(page);
  if (viewed > 0) {
    const count = page.locator(`[data-diffseek-menu-count-action]${viewedCategory}`);
    await expect(count).toHaveText(new RegExp(`/${viewed}$`), { timeout: 20_000 });
    const unmark = page.locator(`[data-diffseek-menu-viewed-action]${viewedCategory}[aria-label="Unmark all"]`);
    await clickAndWaitForFileReviewWrites(page, () => unmark.click(), 'DELETE', viewed, 20_000)
      .finally(() => waitForToasts(page));
    await expectCounter(page, 0);
  }
  await closeMenu(page);
  const ids = await collectFileIds(page);
  const missing = baseline.filter((path) => !ids.includes(path));
  if (missing.length > 0) {
    throw new Error(`Baseline files not in the tree: ${missing.join(', ')}`);
  }
  try {
    for (const id of baseline) {
      await setFileViewed(page, id, true);
    }
  } finally {
    await waitForToasts(page);
  }
  await expectCounter(page, baseline.length);
}

/** Fails unless exactly the baseline files are viewed, file by file. */
async function verifyBaseline(page: Page): Promise<void> {
  await openReview(page);
  // The circles follow GitHub's streamed file list; wait for complete counts.
  await settleCounts(page, baseline.length);
  await showFacet(page, 'viewed');
  await showFacet(page, 'generated');
  await closeMenu(page);
  const states = await collectFileStates(page);
  const viewed = [...states].filter(([, pressed]) => pressed === 'true').map(([id]) => id);
  const extra = viewed.filter((id) => !baseline.includes(id));
  const missing = baseline.filter((id) => !viewed.includes(id));
  const counted = await hasCounter(page, baseline.length);
  const report = { files: states.size, viewed: viewed.length, counted, extra, missing };
  console.log('baseline check:', JSON.stringify(report));
  if (states.size !== totalFiles || extra.length > 0 || missing.length > 0 || !counted) {
    throw new Error(`The demo PR is not at its ${baseline.length}/${totalFiles} baseline: ${JSON.stringify(report)}`);
  }
}

/** BASELINE=1: restore the demo PR, then prove it, without taking shots. */
export async function restoreAndVerify(): Promise<void> {
  await withPage(async (page) => {
    await restoreBaseline(page);
    await verifyBaseline(page);
  });
}
