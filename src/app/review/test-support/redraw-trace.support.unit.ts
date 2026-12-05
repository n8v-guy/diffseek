import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installReviewTrace } from './redraw-trace.support';

let trace: ReturnType<typeof installReviewTrace>;

beforeEach(() => {
  trace = installReviewTrace();
  document.dispatchEvent(new Event('diffseek-test-session'));
});

afterEach(() => {
  trace.stop();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('review trace', () => {
  it('counts completed write passes and attributes only writes in their observer window', async () => {
    await changed(() => document.body.append(document.createElement('main')));
    expect(trace.read().domMutations).toBe(0);
    const pass = trace.untilPass(0);
    const epoch = Date.now();
    await changed(() => {
      const control = document.createElement('button');
      control.setAttribute('data-diffseek-viewed-action', '');
      document.body.append(control);
      document.dispatchEvent(new Event('diffseek-test-writes'));
      document.dispatchEvent(new CustomEvent('diffseek-reconciled', { detail: epoch }));
      document.dispatchEvent(new CustomEvent('diffseek-reconciled'));
    });
    await pass;
    expect(trace.read()).toMatchObject({ reconciles: 1, domMutations: 1 });
    expect(trace.firstRenderEpoch()).toBe(epoch);

    trace.reset(true);
    expect(trace.read()).toMatchObject({ reconciles: 1, domMutations: 1 });
    trace.reset();
    expect(trace.read()).toMatchObject({ reconciles: 0, domMutations: 0 });
  });

  it('counts replaced rows and loading panels, and settles returns and losses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const tree = document.createElement('ul');
    const panel = document.createElement('div');
    panel.id = 'diff-loading';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'Loading src/app.ts');
    tree.innerHTML = Array.from({ length: 8 }, (_, index) =>
      `<li id="src/file-${index}.ts" role="treeitem"></li>`,
    ).join('');
    await changed(() => document.body.append(tree, panel));
    await changed(() => { tree.remove(); panel.remove(); });
    const returned = trace.untilRowsReturn();
    vi.setSystemTime(Date.now() + 50);
    await changed(() => document.body.append(tree, panel));
    await returned;

    expect(trace.read()).toMatchObject({
      treeRowsRemoved: 8,
      treeRowsReadded: 8,
      treeRebuilds: 1,
      panelsRemoved: 1,
      panelsReadded: 1,
      panelRebuilds: 0,
    });
    expect(trace.readChurn()).toMatchObject({
      treeRowsRemoved: 8,
      treeRowsReadded: 8,
      panelsRemoved: 1,
      panelsReadded: 1,
    });
    trace.reset();
    await changed(() => { tree.remove(); panel.remove(); });
    vi.setSystemTime(Date.now() + 501);
    trace.settleRows();
    expect(trace.read()).toMatchObject({
      treeRowsReadded: 0,
      treeNetLoss: 8,
      panelsReadded: 0,
      panelNetLoss: 1,
    });
  });
});

function changed(action: () => void): Promise<void> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { childList: true });
    action();
  });
}
