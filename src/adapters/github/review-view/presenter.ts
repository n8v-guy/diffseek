import {
  type FilterState,
  matchesFacets,
  ReviewIndex,
} from '@diffseek/review';

import { loadingDiffRegionSelector, type PageSnapshot } from '../review-page/page-adapter';

type SupportedSnapshot = Extract<PageSnapshot, { supported: true }>;

export class ReviewPresenter {
  /** Elements this session marked, including any later detached from the document. */
  private readonly marked = new Set<HTMLElement>();

  apply(
    snapshot: SupportedSnapshot,
    filters: FilterState,
    index = new ReviewIndex(snapshot.files),
  ): void {
    const visiblePaths = new Set<string>();

    for (const file of snapshot.files) {
      const treeItem = snapshot.treeItem(file.path);
      const region = snapshot.region(file.path);
      const hide = region != null && !matchesFacets(file.labels, filters);
      if (!hide) visiblePaths.add(file.path);
      if (treeItem) this.setFilteredOut(treeItem, hide);
      if (region && (treeItem || !hide)) this.setFilteredOut(region, hide);
    }

    // A panel that starts loading in place is no longer in the snapshot.
    for (const element of this.marked) {
      if (element.isConnected && element.matches(loadingDiffRegionSelector)) {
        this.setFilteredOut(element, false);
      }
    }

    this.updateFolders(snapshot, visiblePaths, index);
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

  private updateFolders(
    snapshot: SupportedSnapshot,
    visiblePaths: Set<string>,
    index: ReviewIndex,
  ): void {
    const visible = index.visibleItems([
      ...visiblePaths,
      ...snapshot.unavailable.keys(),
    ]);
    const tree = snapshot.tree();
    const filePaths = new Set(snapshot.files.map((file) => file.path));
    for (const item of tree?.querySelectorAll<HTMLElement>(
      '[role="treeitem"][id]',
    ) ?? []) {
      if (!filePaths.has(item.id)) this.setFilteredOut(item, !visible.has(item.id));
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
