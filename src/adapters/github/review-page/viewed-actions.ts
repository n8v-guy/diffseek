import {
  fileViewedLabel,
  scopeAriaPressed,
  scopeViewedLabel,
  type PagePlan,
} from '@diffseek/review';

import { syncAttribute } from '../sync-attribute';

import {
  changedElementsMatch,
  controlLabelIds,
  diffHeaderSelector,
  fileTreeItemSelector,
  headerButtonSelector,
  labelledByAttribute,
  type PageSnapshot,
  viewedControlState,
} from './page-adapter';

/** How long a native click may go unanswered before it counts as ignored. */
const ignoredClickGuardMs = 1_500;
const ariaLabelAttribute = 'aria-label';
const ariaPressedAttribute = 'aria-pressed';

type SupportedSnapshot = Extract<PageSnapshot, { supported: true }>;

export type ActionResult = {
  requested: number;
  completed: string[];
  failed: string[];
};

/** What a viewed batch covers; picks the toast wording. */
export type ViewedTarget = 'file' | 'folder' | 'category' | 'auto-view';

/**
 * Viewed toggles are drawn with CSS on GitHub's existing file/folder icon
 * wrapper; no nodes are inserted into the React-owned tree (inserting nodes
 * before hydration finishes makes React discard and remount the whole tree).
 */
const viewedActionSelector = '[data-diffseek-viewed-action]';
const viewedActionClass = 'diffseek-viewed-icon-anchor';
const viewedPartialClass = 'diffseek-viewed-partial';
const actionHandlers = new WeakMap<Element, () => void>();
const listeningDocuments = new WeakSet<Document>();
const hitSlopPx = 4;

export function mountViewedActions(
  snapshot: SupportedSnapshot,
  onAction: (target: ViewedTarget, viewed: boolean, paths: string[]) => void,
  actions: PagePlan['actions'],
): void {
  const { tree } = snapshot;
  listenForViewedActions(tree.ownerDocument);
  const stale = new Set(tree.querySelectorAll<HTMLElement>(viewedActionSelector));
  const byPath = new Map(actions);
  for (const item of snapshot.rows) {
    const action = byPath.get(item.id);
    if (!action) continue;
    const anchor = iconAnchor(item);
    if (!anchor) continue;
    stale.delete(anchor);
    bindViewedAnchor(anchor, action, onAction);
  }

  for (const anchor of stale) clearViewedAction(anchor);
}

function iconAnchor(item: HTMLElement): HTMLElement | null {
  const icon = [...item.querySelectorAll<SVGElement>('svg.octicon')].find(
    (candidate) =>
      candidate.closest('[role="treeitem"]') === item &&
      [...candidate.classList].some((name) => name.startsWith('octicon-file')),
  );
  // Draw on GitHub's icon wrapper; never on the treeitem itself.
  const anchor = icon?.parentElement;
  if (!anchor || anchor === item) return null;
  return anchor;
}

function bindViewedAnchor(
  anchor: HTMLElement,
  { target, viewedCount, counted, paths }: PagePlan['actions'][number][1],
  onAction: (target: ViewedTarget, viewed: boolean, paths: string[]) => void,
): void {
  if (!anchor.classList.contains(viewedActionClass)) {
    anchor.classList.add(viewedActionClass);
  }
  syncAttribute(anchor, 'data-diffseek-viewed-action', 'true');
  const file = target === 'file';
  const label = file
    ? fileViewedLabel(viewedCount === counted)
    : scopeViewedLabel(viewedCount, counted);
  const pressed = file
    ? String(viewedCount === counted)
    : scopeAriaPressed(viewedCount, counted);
  syncAttribute(anchor, ariaLabelAttribute, label);
  syncAttribute(anchor, ariaPressedAttribute, pressed);
  syncAttribute(anchor, 'title', label);
  anchor.classList.toggle(viewedPartialClass, pressed === 'mixed');
  actionHandlers.set(anchor, () => onAction(target, pressed !== 'true', paths));
}

export function clearViewedAction(anchor: Element): void {
  actionHandlers.delete(anchor);
  if (
    anchor.classList.contains(viewedActionClass) ||
    anchor.classList.contains(viewedPartialClass)
  ) {
    anchor.classList.remove(viewedActionClass, viewedPartialClass);
  }
  if (anchor.getAttribute('class') === '') anchor.removeAttribute('class');
  for (const name of [
    'data-diffseek-viewed-action',
    ariaLabelAttribute,
    ariaPressedAttribute,
    'title',
  ]) {
    anchor.removeAttribute(name);
  }
}

function listenForViewedActions(document: Document): void {
  if (listeningDocuments.has(document)) return;
  listeningDocuments.add(document);
  document.addEventListener('click', onViewedActionClick, true);
}

function onViewedActionClick(event: MouseEvent): void {
  const target = event.target;
  const ElementType = (target as Node | null)?.ownerDocument?.defaultView?.Element;
  if (!ElementType || !(target instanceof ElementType)) return;
  const anchor = target.closest(viewedActionSelector);
  if (!anchor) return;
  const handler = actionHandlers.get(anchor);
  if (!handler || !withinHitArea(anchor, event)) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  handler();
}

function withinHitArea(anchor: Element, event: MouseEvent): boolean {
  // Synthetic/keyboard clicks carry no pointer position.
  if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
    return true;
  }
  const rect = anchor.getBoundingClientRect();
  return (
    event.clientX >= rect.left - hitSlopPx &&
    event.clientX <= rect.right + hitSlopPx &&
    event.clientY >= rect.top - hitSlopPx &&
    event.clientY <= rect.bottom + hitSlopPx
  );
}

export async function markViewed(
  snapshot: SupportedSnapshot,
  path: string,
  viewed: boolean,
  {
    signal,
    timeoutMs = ignoredClickGuardMs,
  }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    const root = snapshot.tree.ownerDocument;
    const finish = (confirmed: boolean) => {
      observer.disconnect();
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      resolve(confirmed);
    };
    const row = `${fileTreeItemSelector}#${CSS.escape(path)}`;
    let panel: string;
    let replacements: string;
    let watchedContent: string;
    const observer = new MutationObserver((records) => {
      if (
        !records.some(
          (record) =>
            record.type !== 'childList' ||
            changedElementsMatch(record, replacements) ||
            (record.target instanceof Element &&
              (record.target.closest(watchedContent) != null ||
                (record.target.closest(panel) != null &&
                  changedElementsMatch(record, diffHeaderSelector)))),
        )
      )
        return;
      const current = snapshot.viewedControl(path, watch);
      if (current && viewedControlState(current) === viewed) finish(true);
    });

    function watch(
      selector: string,
      panels: HTMLElement[],
      item: HTMLElement | null,
    ): void {
      panel = selector;
      observer.disconnect();
      observer.observe(root, { subtree: true, childList: true });
      if (item) observer.observe(item, { subtree: true, attributeFilter: ['href'] });
      const ids = new Set(
        panels.flatMap((region) =>
          [...region.querySelectorAll<HTMLButtonElement>(headerButtonSelector)].flatMap(
            controlLabelIds,
          ),
        ),
      );
      const labels = [...ids].map((id) => `#${CSS.escape(id)}`);
      replacements = [panel, row, ...labels].join(',');
      watchedContent = [row, `${panel} ${diffHeaderSelector}`, ...labels].join(',');
      panels.forEach((region) =>
        observer.observe(region, {
          subtree: true,
          attributeFilter: [
            ariaLabelAttribute,
            ariaPressedAttribute,
            labelledByAttribute,
            'id',
          ],
        }),
      );
      // The new control's pressed state and name may settle in separate mutations.
      for (const id of ids) {
        const label = root.getElementById(id);
        if (label)
          observer.observe(label, {
            subtree: true,
            characterData: true,
            attributeFilter: ['id'],
          });
      }
    }
    const timeout = setTimeout(() => finish(false), timeoutMs);
    const abort = () => finish(false);
    signal?.addEventListener('abort', abort, { once: true });
    const button = snapshot.viewedControl(path, watch);
    if (!button || signal?.aborted) finish(false);
    else if (viewedControlState(button) === viewed) finish(true);
    else button.click();
  });
}
