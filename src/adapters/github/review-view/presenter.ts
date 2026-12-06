import type { PagePlan } from '@diffseek/review';

import { loadingDiffRegionSelector, type PageSnapshot } from '../review-page/page-adapter';

type SupportedSnapshot = Extract<PageSnapshot, { supported: true }>;

export class ReviewPresenter {
  /** Elements this session marked, including any later detached from the document. */
  private readonly marked = new Set<HTMLElement>();

  apply(snapshot: SupportedSnapshot, plan: PagePlan): void {
    const visible = new Set(plan.visibleItems);
    for (const row of snapshot.rows) this.setFilteredOut(row, !visible.has(row.id));

    const hidden = new Set(plan.hiddenPaths.map((path) => snapshot.panels.get(path)));
    for (const region of snapshot.regions) this.setFilteredOut(region, hidden.has(region));
    // A panel that starts loading in place is no longer in the snapshot.
    for (const element of this.marked) {
      if (element.isConnected && element.matches(loadingDiffRegionSelector)) {
        this.setFilteredOut(element, false);
      }
    }
  }

  reset(root?: ParentNode | null): void {
    for (const element of this.marked) {
      delete element.dataset.diffseekFilteredOut;
    }
    this.marked.clear();
    for (const element of root?.querySelectorAll<HTMLElement>(
      '[data-diffseek-filtered-out]',
    ) ?? []) {
      delete element.dataset.diffseekFilteredOut;
    }
  }

  private setFilteredOut(element: HTMLElement, hide: boolean): void {
    if (!hide) {
      if (element.dataset.diffseekFilteredOut != null) {
        delete element.dataset.diffseekFilteredOut;
      }
      this.marked.delete(element);
      return;
    }
    if (element.dataset.diffseekFilteredOut !== 'true') {
      element.dataset.diffseekFilteredOut = 'true';
    }
    this.marked.add(element);
  }
}
