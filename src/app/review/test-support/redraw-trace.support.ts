import type { Page } from '@playwright/test';

export type RedrawCounts = {
  reconciles: number;
  domMutations: number;
  treeRebuilds: number;
  panelRebuilds: number;
  treeRowsRemoved: number;
  panelsRemoved: number;
  treeRowsReadded: number;
  panelsReadded: number;
  treeNetLoss: number;
  panelNetLoss: number;
};

export type GithubChurn = {
  mutations: number;
  treeRowsRemoved: number;
  panelsRemoved: number;
  treeRowsReadded: number;
  panelsReadded: number;
};

type ReviewTrace = {
  read: () => RedrawCounts;
  firstRenderEpoch: () => number;
  reset: (rowsOnly?: boolean) => void;
  untilPass: (before: number) => Promise<void>;
  untilRowsReturn: () => Promise<void>;
  settleRows: () => void;
  readChurn: () => GithubChurn;
  resetChurn: () => void;
  stop: () => void;
};

declare global {
  interface Window {
    __diffseekTrace: ReviewTrace;
  }
}

/** Serialized by Playwright and installed before either GitHub or the extension runs. */
export function installReviewTrace(): ReviewTrace {
  const events = new EventTarget();
  const selectors = {
    treeRows: '[role="treeitem"]',
    panels: '[role="region"][id^="diff-"]',
  };
  const churn = {
    mutations: 0,
    treeRowsRemoved: 0,
    panelsRemoved: 0,
    treeRowsReadded: 0,
    panelsReadded: 0,
  };
  const churnGone = { treeRows: new Set<string>(), panels: new Set<string>() };
  const hotSettleMs = 500;
  const readdWindowMs = 100;
  const visibilityAttributes = ['data-diffseek-filtered', 'data-diffseek-filter-trigger'];
  let reconciles = 0;
  let domMutations = 0;
  let firstRenderEpoch = 0;
  let writeDepth = 0;
  let started = false;

  function ledger() {
    return {
      removed: 0,
      readded: 0,
      rebuilds: 0,
      netLoss: 0,
      pendingRebuild: new Map<string, number>(),
      pendingReturn: new Map<string, number>(),
    };
  }
  let tree = ledger();
  let panels = ledger();

  function rowIds(records: MutationRecord[], selector: string, scopeToReview: boolean) {
    const added = new Set<string>();
    const removed = new Set<string>();
    for (const record of records) {
      if (record.type !== 'childList') continue;
      for (const [nodes, ids] of [
        [record.addedNodes, added],
        [record.removedNodes, removed],
      ] as const) {
        for (const node of nodes) {
          if (!(node instanceof Element)) continue;
          if (
            scopeToReview &&
            node.matches('[role="menu"], [role="menuitem"], [role="menuitemcheckbox"]')
          )
            continue;
          if (node.matches(selector)) ids.add(node.id);
          for (const row of node.querySelectorAll(selector)) ids.add(row.id);
        }
      }
    }
    return { added, removed };
  }

  function countMutations(records: MutationRecord[]) {
    return records.reduce(
      (count, record) =>
        count +
        (record.type === 'childList'
          ? record.addedNodes.length + record.removedNodes.length
          : 1),
      0,
    );
  }

  function countRedraws(
    rows: ReturnType<typeof ledger>,
    records: MutationRecord[],
    selector: string,
    now: number,
  ) {
    const { added, removed } = rowIds(records, selector, true);
    rows.removed += removed.size;
    let rebuilt = 0;
    for (const id of removed) {
      if (added.has(id)) rebuilt += 1;
      else rows.pendingRebuild.set(id, now);
      if (!id) continue;
      if (added.has(id)) {
        rows.readded += 1;
        rows.pendingReturn.delete(id);
      } else if (!rows.pendingReturn.has(id)) {
        rows.pendingReturn.set(id, now);
      }
    }
    for (const id of added) {
      const rebuiltAt = rows.pendingRebuild.get(id);
      if (rebuiltAt != null && now - rebuiltAt <= readdWindowMs) {
        rows.pendingRebuild.delete(id);
        rebuilt += 1;
      }
      if (!id || removed.has(id)) continue;
      const removedAt = rows.pendingReturn.get(id);
      if (removedAt == null) continue;
      rows.pendingReturn.delete(id);
      if (now - removedAt <= hotSettleMs) rows.readded += 1;
      else rows.netLoss += 1;
    }
    for (const [id, at] of rows.pendingRebuild) {
      if (now - at > readdWindowMs) rows.pendingRebuild.delete(id);
    }
    if (rebuilt >= 8 || removed.size >= 48) rows.rebuilds += 1;
  }

  const redrawObserver = new MutationObserver((records) => {
    if (writeDepth > 0) {
      domMutations += countMutations(
        records.filter(
          (record) =>
            record.target !== document.documentElement || record.type === 'attributes',
        ),
      );
    }
    const now = Date.now();
    countRedraws(tree, records, selectors.treeRows, now);
    countRedraws(panels, records, selectors.panels, now);
    events.dispatchEvent(new Event('change'));
  });

  // This population includes the whole page, and is identical for control and extension.
  function countChurn(records: MutationRecord[]): void {
    churn.mutations += countMutations(records);
    for (const kind of ['treeRows', 'panels'] as const) {
      const { added, removed } = rowIds(records, selectors[kind], false);
      churn[`${kind}Removed`] += removed.size;
      for (const id of removed) churnGone[kind].add(id);
      for (const id of added) {
        if (churnGone[kind].delete(id)) churn[`${kind}Readded`] += 1;
      }
    }
  }
  const churnObserver = new MutationObserver(countChurn);
  churnObserver.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  document.addEventListener(
    'diffseek-test-session',
    () => {
      firstRenderEpoch = 0;
      if (started) return;
      started = true;
      redrawObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: visibilityAttributes,
      });
    },
    options,
  );
  document.addEventListener(
    'diffseek-test-writes',
    () => {
      // Match the synchronous write window through observer delivery.
      writeDepth += 1;
      queueMicrotask(() => {
        writeDepth -= 1;
      });
    },
    options,
  );
  document.addEventListener(
    'diffseek-reconciled',
    (event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'number') return;
      reconciles += 1;
      if (!firstRenderEpoch && document.querySelector('[data-diffseek-viewed-action]')) {
        firstRenderEpoch = event.detail;
      }
      events.dispatchEvent(new Event('change'));
    },
    options,
  );

  function until(ready: () => boolean): Promise<void> {
    if (ready()) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (!ready()) return;
        events.removeEventListener('change', check);
        resolve();
      };
      events.addEventListener('change', check);
    });
  }

  const trace = {
    read(): RedrawCounts {
      if (!started) throw new Error('Review trace requires the e2e extension build');
      return {
        reconciles,
        domMutations,
        treeRebuilds: tree.rebuilds,
        panelRebuilds: panels.rebuilds,
        treeRowsRemoved: tree.removed,
        panelsRemoved: panels.removed,
        treeRowsReadded: tree.readded,
        panelsReadded: panels.readded,
        treeNetLoss: tree.netLoss,
        panelNetLoss: panels.netLoss,
      };
    },
    firstRenderEpoch: () => firstRenderEpoch,
    reset(rowsOnly = false) {
      if (!rowsOnly) {
        reconciles = 0;
        domMutations = 0;
      }
      tree = ledger();
      panels = ledger();
    },
    untilPass: (before: number) => until(() => reconciles > before),
    untilRowsReturn: () =>
      until(() => tree.pendingReturn.size === 0 && panels.pendingReturn.size === 0),
    settleRows() {
      const now = Date.now();
      for (const rows of [tree, panels]) {
        for (const [id, at] of rows.pendingReturn) {
          if (now - at < hotSettleMs) continue;
          rows.pendingReturn.delete(id);
          rows.netLoss += 1;
        }
      }
    },
    readChurn(): GithubChurn {
      countChurn(churnObserver.takeRecords());
      return { ...churn };
    },
    resetChurn() {
      churnObserver.takeRecords();
      for (const key of Object.keys(churn) as (keyof GithubChurn)[]) churn[key] = 0;
      churnGone.treeRows.clear();
      churnGone.panels.clear();
    },
    stop() {
      listeners.abort();
      redrawObserver.disconnect();
      churnObserver.disconnect();
    },
  };
  window.__diffseekTrace = trace;
  return trace;
}

export function readRedraws(page: Page): Promise<RedrawCounts> {
  return page.evaluate(() => window.__diffseekTrace.read());
}

export function resetRedraws(page: Page, rowsOnly = false): Promise<void> {
  return page.evaluate((only) => window.__diffseekTrace.reset(only), rowsOnly);
}
