import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import { ReviewPresenter } from '@diffseek/github';
import fixture from '@diffseek/github/review-page/fixtures/github-pr.html?raw';

import type { DefaultMetadata } from '../metadata/reader';

import { startReviewApp } from './review-app';
import { installReviewTrace } from './test-support/redraw-trace.support';
import { afterDomChange, nextReconcile } from './test-support/review-events.support';

// Enable the browser test's write markers when the session module loads.
vi.hoisted(() => {
  vi.stubEnv('MODE', 'e2e');
});
vi.unstubAllEnvs();

const emptyMetadata = { codeowners: '', attributes: '' };
const filterAnchor = '--filter-anchor';
const filterAnchorStyle = `anchor-name: ${filterAnchor}`;
let events: AbortController;

function viewed(value: boolean): void {
  const button = document.querySelector('#diff-app button[aria-pressed]');
  button?.setAttribute('aria-label', value ? 'Viewed' : 'Not Viewed');
  button?.setAttribute('aria-pressed', String(value));
}

function openMenu(): void {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<ul role="menu" aria-label="Filter options"></ul>',
  );
}

beforeEach(() => {
  fakeBrowser.reset();
  sessionStorage.clear();
  document.documentElement.innerHTML = fixture;
  events = new AbortController();
});

afterEach(() => {
  events.abort();
});

describe('review session stream batching', () => {
  it('updates a viewed toggle immediately and coalesces panel bursts', async ({
    onTestFinished,
  }) => {
    const row = document.getElementById('src/app.ts');
    const panel = document.getElementById('diff-app');
    if (!row?.parentElement || !panel) throw new Error('Missing fixture file');
    const files = Array.from({ length: 80 }, (_, index) => `file-${index}`);
    const fixtureName = /\bapp\b/g;
    const rows = row.outerHTML;
    const viewedPanel = panel.outerHTML
      .replace('Not Viewed', 'Viewed')
      .replace('aria-pressed="false"', 'aria-pressed="true"');
    row.parentElement.insertAdjacentHTML(
      'beforeend',
      files.map((file) => rows.replaceAll(fixtureName, file)).join(''),
    );

    const trace = installReviewTrace();
    onTestFinished(trace.stop);
    const app = await startFixtureReview();
    onTestFinished(app.stop);

    await nextReconcile(() => viewed(true));
    const toggle = document.querySelector(
      '#src\\/app\\.ts [data-diffseek-viewed-action]',
    );
    expect(toggle?.getAttribute('aria-label')).toBe('Unmark');
    await nextReconcile(openMenu);
    const loaded = trace.read();
    expect(loaded.reconciles).toBe(3);
    expect(loaded.domMutations).toBeGreaterThan(0);

    using frame = vi.spyOn(window, 'requestAnimationFrame');
    using cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const midpoint = files.length / 2;
    for (const [burst, batch] of [
      files.slice(0, midpoint),
      files.slice(midpoint),
    ].entries()) {
      await nextReconcile(async () => {
        for (const file of batch) {
          await afterDomChange(() =>
            document.body.insertAdjacentHTML(
              'beforeend',
              viewedPanel.replaceAll(fixtureName, file),
            ),
          );
          await afterDomChange(() => {
            const line = document.createElement('span');
            line.className = 'blob-code';
            line.textContent = 'streamed line';
            document.getElementById(`diff-${file}`)?.lastElementChild?.append(line);
            line.classList.add('highlighted');
          });
        }
        expect(frame).toHaveBeenCalledTimes(burst + 1);
      });
      expect(frame).toHaveBeenCalledTimes(burst + 1);
      expect(cancel).not.toHaveBeenCalled();
      expect(trace.read().reconciles).toBe(loaded.reconciles + burst + 1);
    }
    expect(
      document.querySelectorAll('[id^="diff-file-"][data-diffseek-filtered-out]'),
    ).toHaveLength(files.length);
    const total = trace.read();
    expect(total.domMutations - loaded.domMutations).toBeLessThanOrEqual(500);
    expect(total.domMutations).toBeLessThanOrEqual(550);
    expect(total).toMatchObject({
      treeRebuilds: 0,
      panelRebuilds: 0,
      treeRowsRemoved: 0,
      panelsRemoved: 0,
    });
  });

  it('leaves Reset off a cold load and inserts it when the menu closes', async () => {
    const { app, live, icon, since } = await openFilterPage();
    expect(icon()).toBeNull();
    expect(since()).toBe(0);

    const native = document.createElement('ul');
    native.setAttribute('role', 'menu');
    native.setAttribute('aria-label', 'Filter options');
    native.innerHTML = '<li role="menuitem">Clear filters</li>';
    await nextReconcile(() => document.body.append(native));
    await nextReconcile(() => {
      native.remove();
      viewed(true);
    });
    expect(icon()).toBeNull();

    const menu = document.createElement('ul');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Filter options');
    await nextReconcile(() => document.body.append(menu));
    expect(icon()).toBeNull();
    const opened = since();
    await nextReconcile(() => menu.remove());
    expect(live.nextElementSibling).toBe(icon());
    expect(since()).toBe(opened + 1);
    await nextReconcile(() => {
      icon()?.remove();
      viewed(false);
    });
    expect(icon()).toBeNull();
    app.stop();
  });

  it('restores the Reset mark when the trigger name is the only change', async () => {
    sessionStorage.setItem('diffseek:filters:octo/repo#1', '{"groups":["Docs"]}');
    const { app, live, icon, since } = await openFilterPage(false);
    expect(icon()).toBeNull();
    await nextReconcile(() => live.setAttribute('style', filterAnchorStyle));
    expect(live.nextElementSibling).toBe(icon());
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);
    expect(icon()?.getAttribute('style')).toContain(`position-anchor: ${filterAnchor}`);
    expect(since()).toBe(1);

    await nextReconcile(() => live.setAttribute('aria-label', 'Other options'));
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(false);
    const renamed = since();

    await nextReconcile(() => live.removeAttribute('aria-label'));
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);
    expect(live.nextElementSibling).toBe(icon());
    expect(since()).toBe(renamed + 1);

    const label = document.getElementById('live-label');
    if (!label) throw new Error('missing live label');
    await nextReconcile(() => {
      live.removeAttribute('style');
      label.textContent = 'Other options';
    });
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(false);
    await nextReconcile(() => {
      label.textContent = 'Filter options';
    });
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);
    expect(icon()?.getAttribute('style')).not.toContain('position-anchor');

    const inner = document.createElement('span');
    inner.textContent = 'Other options';
    await nextReconcile(() => label.replaceChildren(inner));
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(false);
    await nextReconcile(() => inner.firstChild?.replaceWith('Filter options'));
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);

    const replaced = document.createElement('span');
    replaced.id = 'live-label';
    replaced.textContent = 'Other options';
    await nextReconcile(() => label.replaceWith(replaced));
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(false);
    await nextReconcile(() => {
      replaced.textContent = 'Filter options';
    });
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);
    app.stop();
  });

  it('keeps a mounted Reset while the file tree is gone', async () => {
    sessionStorage.setItem('diffseek:filters:octo/repo#1', '{"groups":["Docs"]}');
    const { app, live, icon } = await openFilterPage();
    const mounted = icon();
    expect(mounted).not.toBeNull();
    expect(document.documentElement.getAttribute('data-diffseek-filtered')).toBe('true');

    await nextReconcile(() => document.querySelector('[role="tree"]')?.remove());
    expect(icon()).toBe(mounted);
    expect(document.documentElement.getAttribute('data-diffseek-filtered')).toBe('true');
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(false);

    await nextReconcile(() =>
      document.body.insertAdjacentHTML(
        'beforeend',
        '<ul role="tree" aria-label="File Tree"></ul>',
      ),
    );
    expect(icon()).toBe(mounted);
    expect(live.hasAttribute('data-diffseek-filter-trigger')).toBe(true);
    app.stop();
    expect(icon()).toBeNull();
  });
});

describe('reconcile strategy', () => {
  const attributes = (text: string) => ({ codeowners: '', attributes: text });
  const loaded = (text: string): DefaultMetadata => ({
    metadata: attributes(text),
    cache: { files: {}, refreshedAt: 0, overlays: {} },
    changed: false,
  });
  const cachedText = 'src/** group=Code';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function deferred<T>() {
    let resolve = (_value: T): void => undefined;
    const promise = new Promise<T>((settle) => {
      resolve = settle;
    });
    return { promise, resolve };
  }

  async function startWith(options: {
    refreshDefault?: () => Promise<DefaultMetadata>;
    readPull?: (base: DefaultMetadata) => Promise<DefaultMetadata>;
  }) {
    const reconciles = { count: 0 };
    document.addEventListener(
      'diffseek-reconciled',
      () => {
        reconciles.count += 1;
      },
      { signal: events.signal },
    );
    const apply = vi.spyOn(ReviewPresenter.prototype, 'apply');
    openMenu();
    const app = await startReviewApp({
      root: document,
      pathname: () => '/octo/repo/pull/1/changes',
      readImmediate: async () => attributes(cachedText),
      refreshDefault: options.refreshDefault ?? (async () => loaded(cachedText)),
      readPull: (_review, base) => options.readPull?.(base) ?? Promise.resolve(base),
    });
    if (!options.refreshDefault && !options.readPull) await nextReconcile();
    return { app, apply, reconciles };
  }

  it('skips a metadata change that leaves the computed view equal', async () => {
    const pull = deferred<DefaultMetadata>();
    const { app, apply, reconciles } = await startWith({
      readPull: () => pull.promise,
    });
    const passes = reconciles.count;
    const applies = apply.mock.calls.length;

    await nextReconcile(() =>
      pull.resolve(loaded(`${cachedText}\n# edited in this pull request`)),
    );

    // One menu pass replaces the "…" counts; the page is not written again.
    expect(reconciles.count).toBe(passes + 1);
    expect(apply).toHaveBeenCalledTimes(applies);
    app.stop();
  });

  it('shows "…" counts until the first metadata read finishes', async () => {
    const pull = deferred<DefaultMetadata>();
    const { app } = await startWith({ readPull: () => pull.promise });
    const counts = () =>
      [...document.querySelectorAll('.diffseek-menu-count')].map(
        (count) => count.textContent,
      );
    expect(counts().length).toBeGreaterThan(0);
    expect(new Set(counts())).toEqual(new Set(['…']));
    const added: Node[] = [];
    const watch = new MutationObserver((records) => {
      for (const record of records)
        added.push(...record.addedNodes, ...record.removedNodes);
    });
    watch.observe(document.body, { childList: true, subtree: true });

    await nextReconcile(() => pull.resolve(loaded(cachedText)));

    expect(counts().every((count) => /^\d+\/\d+$/.test(count))).toBe(true);
    // The settle pass edits the counter text in place: no nodes come or go.
    watch.disconnect();
    expect(added).toEqual([]);
    app.stop();
  });

  it('settles counts after the first read even while streamed metadata is pending', async ({
    onTestFinished,
  }) => {
    const first = deferred<DefaultMetadata>();
    const streamed = deferred<DefaultMetadata>();
    const reading = Promise.withResolvers<undefined>();
    const readPull = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockImplementationOnce(() => {
        reading.resolve(undefined);
        return streamed.promise;
      });
    const { app } = await startWith({ readPull });
    onTestFinished(app.stop);
    await nextReconcile(() =>
      document
        .querySelector('[role="tree"]')
        ?.insertAdjacentHTML(
          'beforeend',
          '<li id=".gitattributes" role="treeitem" aria-label=".gitattributes">' +
            '<div class="tree-item-visual"><svg class="octicon octicon-file-added"></svg></div>' +
            '<a href="#diff-attrs">.gitattributes</a></li>',
        ),
    );
    const count = document.querySelector('.diffseek-menu-count');
    expect(count?.textContent).toBe('…');

    await nextReconcile(() => first.resolve(loaded(cachedText)));
    await reading.promise;
    expect(count?.textContent).toMatch(/^\d+\/\d+$/);
    streamed.resolve(loaded(cachedText));
  });

  it('mounts a new filter menu without applying the page again', async () => {
    const { app, apply, reconciles } = await startWith({});
    const passes = reconciles.count;
    const applies = apply.mock.calls.length;

    await nextReconcile(() =>
      document.body.insertAdjacentHTML(
        'beforeend',
        '<ul role="menu" aria-label="Filter options"><li role="menuitem">Native</li></ul>',
      ),
    );

    expect(reconciles.count).toBe(passes + 1);
    expect(apply).toHaveBeenCalledTimes(applies);
    expect(document.querySelectorAll('[data-diffseek="filters"]')).toHaveLength(2);
    app.stop();
  });

  it('batches filter changes made in one task into one pass', async () => {
    const { app, reconciles } = await startWith({});
    const passes = reconciles.count;

    await nextReconcile(() => {
      for (const kind of ['groups', 'statuses']) {
        document
          .querySelector<HTMLButtonElement>(`[data-filter-kind="${kind}"]`)
          ?.click();
      }
    });

    expect(reconciles.count).toBe(passes + 1);
    app.stop();
  });

  it("restores this tab's filter selection when the same review returns", async () => {
    const codeFilter = '[data-filter-kind="groups"][data-filter-value="Code"]';
    const first = await startWith({});
    await nextReconcile(() =>
      document.querySelector<HTMLButtonElement>(codeFilter)?.click(),
    );
    first.app.stop();

    const again = await startWith({});
    expect(document.querySelector(codeFilter)?.getAttribute('aria-checked')).toBe(
      'false',
    );
    again.app.stop();
    sessionStorage.clear();

    const fresh = await startWith({});
    expect(document.querySelector(codeFilter)?.getAttribute('aria-checked')).toBe('true');
    fresh.app.stop();
  });

  it('batches metadata levels that arrive together into one pass', async () => {
    const defaultLevel = deferred<DefaultMetadata>();
    const { app, reconciles } = await startWith({
      refreshDefault: () => defaultLevel.promise,
      readPull: async (base) => ({
        ...base,
        metadata: attributes('src/** group=Pull'),
      }),
    });
    const passes = reconciles.count;

    await nextReconcile(() => defaultLevel.resolve(loaded('src/** group=Default')));

    expect(reconciles.count).toBe(passes + 1);
    expect(document.querySelector('[data-filter-value="Pull"]')).not.toBeNull();
    expect(document.querySelector('[data-filter-value="Default"]')).toBeNull();
    app.stop();
  });
});

async function openFilterPage(anchored = true) {
  document
    .querySelector('button[aria-label="Filter options"]')
    ?.replaceWith(Object.assign(document.createElement('div'), { id: 'filter-wrap' }));
  document.getElementById('filter-wrap')?.insertAdjacentHTML(
    'beforeend',
    `<span id="static-label">Filter options</span>
    <button aria-haspopup="true" aria-expanded="false" aria-labelledby="static-label"></button>
    <span id="live-label">Filter options</span>
    <button id="live" style="${anchored ? filterAnchorStyle : ''}" aria-haspopup="true" aria-expanded="false" aria-labelledby="live-label"></button>`,
  );
  let writes = 0;
  document.addEventListener(
    'diffseek-reconciled',
    () => {
      writes += 1;
    },
    { signal: events.signal },
  );
  const app = await startFixtureReview();
  const started = writes;
  const live = document.getElementById('live');
  if (!(live instanceof HTMLButtonElement)) throw new Error('missing live trigger');
  return {
    app,
    live,
    icon: () => document.querySelector('[data-diffseek="filter-button-reset"]'),
    since: () => writes - started,
  };
}

function startFixtureReview() {
  return startReviewApp({
    root: document,
    pathname: () => '/octo/repo/pull/1/changes',
    readImmediate: async () => emptyMetadata,
    refreshDefault: async () => ({
      metadata: emptyMetadata,
      cache: { files: {}, refreshedAt: 0, overlays: {} },
      changed: false,
    }),
    readPull: async (_review, base) => ({ ...base, changed: false }),
  });
}
