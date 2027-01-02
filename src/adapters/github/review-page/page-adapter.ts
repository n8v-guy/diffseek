import type { ChangeStatus, FileRecord } from '@diffseek/review';
import { extensionOf } from '@diffseek/review';

export const diffHeaderSelector = '[data-diff-header-wrapper="true"]';
export const diffRegionSelector = '[role="region"][id^="diff-"]';
// GitHub's "Loading <path>" region can share an id with the real panel.
const loadingLabelSelector = '[aria-label^="Loading "]';
export const loadedDiffRegionSelector = `${diffRegionSelector}:not(${loadingLabelSelector})`;
export const loadingDiffRegionSelector = `${diffRegionSelector}${loadingLabelSelector}`;
export const fileTreeSelector = '[role="tree"][aria-label="File Tree"]';
const progressiveDiffsListSelector = '[data-testid="progressive-diffs-list"]';
export const fileTreeItemSelector = '[role="treeitem"]';
const treeRowSelector = `${fileTreeItemSelector}[id]`;
const fileLinkSelector = 'a[href^="#diff-"]';
export const headerButtonSelector = `${diffHeaderSelector} button`;
export const labelledByAttribute = 'aria-labelledby';
const generatedNotice = 'Some generated files are not rendered by default';
/** The docs link in GitHub's "Load Diff" placeholder for a generated file. */
export const generatedNoticeLinkSelector =
  'a[href*="customizing-how-changed-files-appear-on-github"]';

export function fileTreeElement(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(fileTreeSelector);
}

export function diffRegionElements(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(loadedDiffRegionSelector)];
}

type WatchPanels = (
  selector: string,
  panels: HTMLElement[],
  row: HTMLElement | null,
) => void;

type SupportedSnapshot = {
  supported: true;
  files: FileRecord[];
  unavailable: Map<string, string>;
  tree: HTMLElement;
  rows: HTMLElement[];
  regions: HTMLElement[];
  diffWrappers: (HTMLElement | null)[];
  panels: Map<string, HTMLElement>;
  filterablePaths: Set<string>;
  viewedControl: (path: string, watch?: WatchPanels) => HTMLButtonElement | null;
  nativeViewedPath: (event: MouseEvent) => string | undefined;
};

export type PageSnapshot = SupportedSnapshot | { supported: false; reason: string };

export function pageNodesChanged(
  previous: SupportedSnapshot | null,
  next: SupportedSnapshot,
): boolean {
  return (
    previous?.tree !== next.tree ||
    previous.rows.length !== next.rows.length ||
    previous.rows.some((row, index) => row !== next.rows[index]) ||
    previous.regions.length !== next.regions.length ||
    previous.regions.some((region, index) => region !== next.regions[index]) ||
    previous.diffWrappers.some(
      (wrapper, index) => wrapper !== next.diffWrappers[index],
    ) ||
    previous.panels.size !== next.panels.size ||
    [...next.panels].some(([path, panel]) => previous.panels.get(path) !== panel)
  );
}

export function scanPage(
  root: Document,
  known: readonly FileRecord[] = [],
): PageSnapshot {
  const tree = fileTreeElement(root);
  if (!tree) return { supported: false, reason: 'No file tree on this page' };

  const rows = [...tree.querySelectorAll<HTMLElement>(treeRowSelector)];
  const regions = diffRegionElements(root);
  const diffWrappers = regions.map((region) =>
    region.closest<HTMLElement>(`${progressiveDiffsListSelector} > *`),
  );
  const byId = new Map<string, HTMLElement | null>();
  for (const region of regions) {
    byId.set(region.id, byId.has(region.id) ? null : region);
  }

  const links = new Map<Element, HTMLAnchorElement>();
  for (const link of tree.querySelectorAll<HTMLAnchorElement>(fileLinkSelector)) {
    const row = link.closest(fileTreeItemSelector);
    if (row && !links.has(row)) links.set(row, link);
  }
  // GitHub can unmount file rows when a folder closes while their panels stay.
  const entries = new Map(
    known.map(({ path, anchor, status }) => [path, { anchor, status }]),
  );
  const unavailable = new Map<string, string>();
  for (const row of rows) {
    const path = row.id;
    const href = links.get(row)?.getAttribute('href');
    if (href == null && !entries.has(path)) continue;
    const anchor = anchorOf(href);
    const status = anchor && changeStatusOf(row);
    if (anchor && status) {
      entries.set(path, { anchor, status });
    } else {
      entries.delete(path);
      unavailable.set(path, anchor ? 'Incomplete diff structure' : 'Invalid diff anchor');
    }
  }

  const files: FileRecord[] = [];
  const panels = new Map<string, HTMLElement>();
  const pathsByAnchor = new Map<string, string>();
  const rowPaths = new Set(rows.map((row) => row.id));
  const filterablePaths = new Set<string>();
  for (const [path, { anchor, status }] of entries) {
    const region = byId.get(anchor);
    if (region) {
      panels.set(path, region);
      // A collapsed folder unmounts its rows. Keep existing panel hides until
      // the filter lifts, and leave new panels visible until their rows return.
      if (rowPaths.has(path) || region.dataset.diffseekFilteredOut === 'true') {
        filterablePaths.add(path);
      }
    }
    pathsByAnchor.set(anchor, path);
    files.push({
      path,
      anchor,
      status,
      extension: extensionOf(path),
      ...panelFacts(region),
      generated: false,
      labels: [],
    });
  }

  function viewedControl(path: string, watch?: WatchPanels): HTMLButtonElement | null {
    const entry = entries.get(path);
    if (!entry) return null;
    const item = root.getElementById(path);
    const row =
      item?.matches(treeRowSelector) && item.closest(fileTreeSelector) ? item : null;
    const anchor = row
      ? changeStatusOf(row) &&
        anchorOf(
          [...row.querySelectorAll<HTMLAnchorElement>(fileLinkSelector)]
            .find((link) => link.closest(fileTreeItemSelector) === row)
            ?.getAttribute('href'),
        )
      : entry.anchor;
    const selector = `${diffRegionSelector}[id="${CSS.escape(anchor ?? '')}"]`;
    const candidates = anchor ? [...root.querySelectorAll<HTMLElement>(selector)] : [];
    watch?.(selector, candidates, row);
    const [region, duplicate] = candidates.filter(
      (panel) => !panel.matches(loadingLabelSelector),
    );
    return region && !duplicate ? (viewedButtonOf(region)?.button ?? null) : null;
  }

  return {
    supported: true,
    files,
    unavailable,
    tree,
    rows,
    regions,
    diffWrappers,
    panels,
    filterablePaths,
    viewedControl,
    nativeViewedPath(event) {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const button = event.target.closest('button');
      if (!button || viewedControlState(button) == null) return;
      const path = pathsByAnchor.get(button.closest(loadedDiffRegionSelector)?.id ?? '');
      return path && viewedControl(path) === button ? path : undefined;
    },
  };
}

function anchorOf(href: string | null | undefined): FileRecord['anchor'] | undefined {
  if (href?.startsWith('#diff-') && href.length > '#diff-'.length)
    return href.slice(1) as FileRecord['anchor'];
  return undefined;
}

function viewedButtonOf(region: HTMLElement) {
  for (const button of region.querySelectorAll<HTMLButtonElement>(headerButtonSelector)) {
    const state = viewedControlState(button);
    if (state != null) return { button, state };
  }
  return undefined;
}

function panelFacts(region: HTMLElement | null | undefined) {
  const button = region && viewedButtonOf(region);
  return {
    owners: region ? ownersOf(region) : [],
    ...(region && hasGeneratedNotice(region) ? { generatedOnPage: true } : {}),
    viewed: button?.state === true,
    capabilities: { viewed: button != null },
  };
}

/**
 * GitHub's "Load Diff" placeholder for a generated file: the notice with its
 * docs link, beside the Load Diff button. Quoted text elsewhere does not count.
 */
function hasGeneratedNotice(region: HTMLElement): boolean {
  const notice = region.querySelector(generatedNoticeLinkSelector)?.parentElement;
  if (notice == null || notice.closest(diffHeaderSelector) != null) return false;
  return (
    notice.textContent.trim().startsWith(generatedNotice) &&
    [...(notice.parentElement?.children ?? [])].some(
      (sibling) =>
        sibling instanceof HTMLButtonElement &&
        sibling.textContent.trim() === 'Load Diff',
    )
  );
}

function changeStatusOf(treeItem: HTMLElement): ChangeStatus | null {
  const icon = treeItem.querySelector('svg');
  if (icon?.classList.contains('octicon-file-added')) return 'added';
  if (icon?.classList.contains('octicon-file-removed')) return 'deleted';
  if (icon?.classList.contains('octicon-file-moved')) return 'renamed';
  if (icon?.classList.contains('octicon-file-diff')) return 'modified';
  return null;
}

function ownersOf(region: HTMLElement): string[] {
  const tooltip = [...region.querySelectorAll<HTMLElement>('[role="tooltip"]')]
    .map((element) => element.getAttribute('aria-label') ?? element.textContent)
    .find((text) => text.trim().startsWith('Owned by'));

  return [...new Set(tooltip?.match(/@[\w-]+(?:\/[\w-]+)?/g) ?? [])];
}

export function viewedControlState(button: HTMLButtonElement): boolean | null {
  const name =
    button.getAttribute('aria-label') ||
    controlLabelIds(button)
      .map((id) => button.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
  const pressed = button.getAttribute('aria-pressed');
  if (name === 'Viewed' && pressed === 'true') return true;
  if (name === 'Not Viewed' && pressed === 'false') return false;
  return null;
}

export function controlLabelIds(button: HTMLButtonElement): string[] {
  return button.getAttribute(labelledByAttribute)?.split(/\s+/).filter(Boolean) ?? [];
}

export function changedElementsMatch(record: MutationRecord, selector: string): boolean {
  if (record.type !== 'childList') return false;
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) =>
      node instanceof Element &&
      (node.matches(selector) || node.querySelector(selector) != null),
  );
}
