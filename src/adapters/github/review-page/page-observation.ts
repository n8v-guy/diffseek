import {
  filterResetNeedsRepair,
  filterTriggerMark,
  watchedFilterTrigger,
} from '../review-view/filter-button-reset';
import {
  filterMenus,
  filterOptionsCandidateSelector,
  filterOptionsLabel,
  isFilterOptionsTrigger,
  isNativeMutation,
} from '../review-view/review-ui';

import {
  diffHeaderSelector,
  diffRegionElements,
  diffRegionSelector,
  fileTreeElement,
  fileTreeItemSelector,
  fileTreeSelector,
  generatedNoticeLinkSelector,
  loadedDiffRegionSelector,
  loadingDiffRegionSelector,
} from './page-adapter';

const ariaLabelAttribute = 'aria-label';
const labelledByAttribute = 'aria-labelledby';
/** Above this many diff regions, watch one shared parent instead of each panel. */
const perRegionObserverLimit = 40;
/** Diff panels are large. Only small overlays can be an unlabelled menu shell. */
const overlayChildLimit = 8;

const controlLabels = new Set([
  'Viewed',
  'Not Viewed',
  'Collapse file',
  'Expand file',
]);

const structuralSelector = [
  fileTreeSelector,
  fileTreeItemSelector,
  loadedDiffRegionSelector,
  diffHeaderSelector,
  'button[aria-label="Viewed"]',
  'button[aria-label="Not Viewed"]',
  'button[aria-label="Collapse file"]',
  'button[aria-label="Expand file"]',
  generatedNoticeLinkSelector,
].join(',');

export type PageMutation =
  | { immediate: true }
  | { coalesce: true }
  | { quietOnly: true };

/**
 * Ignore diff-body churn (line nodes, highlight classes). Coalesce tree and
 * panel structure. Flush viewed/collapse aria and the filter menu immediately.
 */
export function classifyPageMutations(
  records: MutationRecord[],
  loadedRegions: readonly Element[] = [],
): PageMutation | null {
  if (records.some(filterResetNeedsRepair) || records.some(isWatchedLabelRecord)) {
    return { immediate: true };
  }
  const native = records.filter(isNativeMutation);
  if (native.length === 0) return null;
  if (native.some((record) => isImmediateRecord(record))) {
    return { immediate: true };
  }
  if (native.some((record) => isCoalescedRecord(record, loadedRegions))) {
    return { coalesce: true };
  }
  if (native.some((record) => changedElementsMatch(record, loadingDiffRegionSelector))) {
    return { quietOnly: true };
  }
  return null;
}

export function watchObservationRoots(options: {
  root: Document;
  observer: MutationObserver;
  observedRoots: Set<Element>;
}): void {
  if ([...options.observedRoots].some((observed) => !observed.isConnected)) {
    options.observer.disconnect();
    options.observedRoots.clear();
  }
  const candidates: Element[] = [];
  const tree = fileTreeElement(options.root);
  if (tree) candidates.push(tree);
  for (const menu of filterMenus(options.root)) candidates.push(menu);
  // Observe a shared region container when possible. Watching every
  // region's subtree is only practical on smaller pages.
  const regions = diffRegionElements(options.root);
  const sharedParent = sharedRegionParent(regions, options.root);
  let labelOnlySelector = loadingDiffRegionSelector;
  if (sharedParent) {
    candidates.push(sharedParent);
  } else if (regions.length <= perRegionObserverLimit) {
    candidates.push(...regions);
  } else {
    labelOnlySelector = diffRegionSelector;
  }
  for (const candidate of candidates) {
    if (options.observedRoots.has(candidate)) continue;
    // Child list is watched from the document. Attribute noise here must not
    // schedule a reconcile unless it can change viewed, collapse, or file status.
    options.observer.observe(candidate, {
      subtree: true,
      attributes: true,
      attributeFilter: [
        ariaLabelAttribute,
        labelledByAttribute,
        'aria-pressed',
        'class',
      ],
    });
    options.observedRoots.add(candidate);
  }
  // Watch in-place loading transitions outside the observed subtrees.
  options.root.querySelectorAll(labelOnlySelector).forEach((region) => {
    if (sharedParent?.contains(region) || options.observedRoots.has(region)) return;
    options.observer.observe(region, { attributeFilter: [ariaLabelAttribute] });
    options.observedRoots.add(region);
  });
  // Primer writes anchor-name on the live trigger after the static copy is
  // already in the page. Watch every candidate so that late style is seen.
  const watched = watchedFilterTrigger(options.root);
  const buttons = new Set(
    options.root.querySelectorAll<HTMLButtonElement>(filterOptionsCandidateSelector),
  );
  if (watched) buttons.add(watched);
  for (const button of buttons) {
    const named = isFilterOptionsTrigger(button) || button === watched;
    if (!named || options.observedRoots.has(button)) continue;
    options.observer.observe(button, {
      attributes: true,
      attributeFilter: [ariaLabelAttribute, labelledByAttribute, 'class', 'style'],
    });
    options.observedRoots.add(button);
  }
  for (const id of watched?.getAttribute(labelledByAttribute)?.split(/\s+/) ?? []) {
    const label = options.root.getElementById(id);
    if (!label || options.observedRoots.has(label)) continue;
    options.observer.observe(label, { subtree: true, childList: true, characterData: true });
    options.observedRoots.add(label);
  }
}

function isWatchedLabelRecord(record: MutationRecord): boolean {
  const root = record.target.ownerDocument;
  const watched = root ? watchedFilterTrigger(root) : null;
  const ids = new Set(
    watched?.getAttribute(labelledByAttribute)?.split(/\s+/).filter((id) => id !== '') ?? [],
  );
  if (ids.size === 0) return false;
  const nodes = [...record.addedNodes, ...record.removedNodes];
  if (nodes.some((node) => node instanceof Element && ids.has(node.id))) return true;
  let element = record.target instanceof Element ? record.target : record.target.parentElement;
  while (element) {
    if (ids.has(element.id)) return true;
    element = element.parentElement;
  }
  return false;
}

function sharedRegionParent(
  regions: Element[],
  root: Document,
): Element | null {
  const first = regions[0];
  if (!first?.parentElement) return null;
  let parent: Element | null = first.parentElement;
  while (
    parent &&
    parent !== root.body &&
    parent !== root.documentElement &&
    !regions.every((region) => parent?.contains(region))
  ) {
    parent = parent.parentElement;
  }
  if (
    !parent ||
    parent === root.body ||
    parent === root.documentElement
  ) {
    return null;
  }
  return parent;
}

export function collectReviewNodeIds(
  node: Node,
  kind: 'tree' | 'panel',
  into: Set<string>,
): void {
  if (!(node instanceof Element)) return;
  // The filter menu is not a file tree. Walking it on every open showed up as
  // longer long tasks and cannot be a tree or diff-panel rebuild.
  const role = node.getAttribute('role');
  if (role === 'menu' || role === 'menuitem' || role === 'menuitemcheckbox') return;
  const selector = kind === 'tree' ? fileTreeItemSelector : diffRegionSelector;
  const rows = [
    ...(node.matches(selector) ? [node] : []),
    ...node.querySelectorAll<HTMLElement>(selector),
  ];
  for (const row of rows) into.add(row.id);
}

function isImmediateRecord(record: MutationRecord): boolean {
  if (isFilterMenuRecord(record) || isTreeContainerRecord(record)) return true;
  if (record.type !== 'attributes') return false;
  const name = record.attributeName;
  if (
    name !== ariaLabelAttribute &&
    name !== 'aria-pressed' &&
    name !== labelledByAttribute
  ) {
    return false;
  }
  const target = record.target;
  if (!(target instanceof Element)) return false;
  const button = target.closest('button');
  if (!(button instanceof HTMLButtonElement)) return false;
  const label = button.getAttribute(ariaLabelAttribute) ?? '';
  return (
    controlLabels.has(label) ||
    button.closest(diffHeaderSelector) != null
  );
}

function isCoalescedRecord(
  record: MutationRecord,
  loadedRegions: readonly Element[],
): boolean {
  if (record.type === 'childList') {
    return changedElementsMatch(record, structuralSelector);
  }
  const target = record.target;
  if (record.type !== 'attributes' || !(target instanceof Element)) return false;
  if (record.attributeName === ariaLabelAttribute) {
    return target.matches(loadedDiffRegionSelector) ||
      (target.matches(loadingDiffRegionSelector) && loadedRegions.includes(target));
  }
  if (record.attributeName !== 'class') return false;
  if (
    target.closest('[role="tree"]') &&
    (target.matches('svg') || target.closest('svg') != null)
  ) {
    return true;
  }
  return (
    target.closest('button')?.closest(diffHeaderSelector) !=
    null
  );
}

function isFilterMenuRecord(record: MutationRecord): boolean {
  if (record.type === 'attributes') {
    const target = record.target;
    if (!(target instanceof Element)) return false;
    // Primer's anchor-name arrives as style. Mount handles it outside the pass.
    if (record.attributeName === 'style' && isFilterOptionsButton(target)) return false;
    return isFilterMenuElement(target) || isFilterOptionsButton(target);
  }
  if (isFilterMenuElement(record.target)) return true;
  return [...record.addedNodes, ...record.removedNodes].some((node) =>
    containsFilterMenu(node),
  );
}

function isFilterOptionsButton(target: Element): boolean {
  const button =
    target instanceof HTMLButtonElement ? target : target.closest('button');
  return (
    button instanceof HTMLButtonElement &&
    (button.hasAttribute(filterTriggerMark) || isFilterOptionsTrigger(button))
  );
}

function containsFilterMenu(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (isFilterMenuElement(node) || node.matches('[role="menu"]')) return true;
  // GitHub swaps its server-rendered filter button for the interactive one.
  if (node instanceof HTMLButtonElement) return isFilterOptionsButton(node);
  // Diff panels are large. Only small overlays can be an unlabelled menu shell.
  if (node.childElementCount > overlayChildLimit) return false;
  return (
    node.querySelector('[role="menu"]') != null ||
    [...node.querySelectorAll(filterOptionsCandidateSelector)].some(
      isFilterOptionsButton,
    )
  );
}

function isTreeContainerRecord(record: MutationRecord): boolean {
  if (record.type !== 'childList') return false;
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) =>
      node instanceof Element &&
      node.matches(fileTreeSelector),
  );
}

function isFilterMenuElement(node: Node): boolean {
  return (
    node instanceof Element &&
    node.getAttribute('role') === 'menu' &&
    (node.getAttribute(ariaLabelAttribute) === filterOptionsLabel ||
      node.hasAttribute(labelledByAttribute))
  );
}

function changedElementsMatch(record: MutationRecord, selector: string): boolean {
  if (record.type !== 'childList') return false;
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) => node instanceof Element &&
      (node.matches(selector) || node.querySelector(selector) != null),
  );
}
