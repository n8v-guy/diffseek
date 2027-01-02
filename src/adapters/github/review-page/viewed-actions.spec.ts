import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyFacetExclusions, planView } from '@diffseek/review';

import fixture from './fixtures/github-pr.html?raw';
import { diffHeaderSelector, scanPage } from './page-adapter';
import { markViewed, mountViewedActions as mount } from './viewed-actions';

function mountViewedActions(
  snapshot: Parameters<typeof mount>[0],
  onAction: Parameters<typeof mount>[1],
  filters = emptyFacetExclusions(),
): void {
  const plan = planView({
    files: snapshot.files,
    filters,
    filterablePaths: snapshot.filterablePaths,
  });
  mount(snapshot, onAction, plan.page.actions);
}

describe('viewed actions', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = fixture;
  });

  it('resolves a replacement control before clicking', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const panel = document.getElementById('diff-app');
    if (!panel) throw new Error('Missing fixture panel');
    const replacement = panel.cloneNode(true) as HTMLElement;
    const button = replacement.querySelector('button[aria-label="Not Viewed"]');
    if (!button) throw new Error('Missing fixture control');
    panel.replaceWith(replacement);
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', 'true');
      button.setAttribute('aria-label', 'Viewed');
    });

    using queries = vi.spyOn(document, 'querySelectorAll');
    await expect(markViewed(snapshot, 'src/app.ts', true)).resolves.toBe(true);
    expect(queries).toHaveBeenCalledTimes(2);
    expect(document.querySelector('#diff-app button[aria-label="Viewed"]')).toBe(button);
  });

  it('reports a control that GitHub does not confirm without retrying', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const button = snapshot.viewedControl('src/app.ts');
    const lookup = vi.spyOn(snapshot, 'viewedControl');
    const clicks = vi.fn(() => document.body.append(document.createElement('span')));
    button?.addEventListener('click', clicks);

    const result = await markViewed(snapshot, 'src/app.ts', true, {
      timeoutMs: 5,
    });

    expect(clicks).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledOnce();
    expect(result).toBe(false);
  });

  it('does not click loading or ambiguous panels that arrive after observation', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const panel = document.getElementById('diff-app');
    if (!panel) throw new Error('Missing fixture panel');
    const clicks = vi.fn();
    panel.addEventListener('click', clicks);
    panel.setAttribute('aria-label', 'Loading src/app.ts');
    await expect(markViewed(snapshot, 'src/app.ts', true)).resolves.toBe(false);

    panel.removeAttribute('aria-label');
    const clone = panel.cloneNode(true);
    clone.addEventListener('click', clicks);
    panel.after(clone);
    await expect(markViewed(snapshot, 'src/app.ts', true)).resolves.toBe(false);
    expect(clicks).not.toHaveBeenCalled();
  });

  it.each(['button', diffHeaderSelector])(
    'confirms viewed state after GitHub replaces %s',
    async (selector) => {
      const snapshot = scanPage(document);
      if (!snapshot.supported) throw new Error(snapshot.reason);
      const button = snapshot.viewedControl('src/app.ts');
      const replaced = button?.closest(selector);
      if (!button || !replaced) throw new Error('Missing fixture control');
      button.addEventListener('click', () => {
        const next = replaced.cloneNode(true) as Element;
        const control = next.matches('button')
          ? next
          : next.querySelector('button[aria-label="Not Viewed"]');
        control?.setAttribute('aria-pressed', 'true');
        control?.setAttribute('aria-label', 'Viewed');
        replaced.replaceWith(next);
      });

      await expect(
        markViewed(snapshot, 'src/app.ts', true, {
          timeoutMs: 20,
        }),
      ).resolves.toBe(true);
    },
  );

  it('confirms a replacement once its external aria-labelledby text changes', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const path = 'src/app.ts';
    const button = snapshot.viewedControl(path);
    if (!button?.parentElement) throw new Error('Missing fixture control');
    const label = document.createElement('span');
    label.id = 'viewed-label';
    const text = document.createTextNode('Not Viewed');
    label.append(text);
    document.body.append(label);
    const next = button.cloneNode(true) as HTMLButtonElement;
    next.removeAttribute('aria-label');
    next.setAttribute('aria-labelledby', label.id);
    next.setAttribute('aria-pressed', 'true');
    const replaced = Promise.withResolvers<undefined>();
    const observer = new MutationObserver(() => {
      observer.disconnect();
      replaced.resolve(undefined);
    });
    observer.observe(button.parentElement, { childList: true });
    button.addEventListener('click', () => button.replaceWith(next));

    const result = markViewed(snapshot, path, true, { timeoutMs: 100 });
    await replaced.promise;
    text.data = 'Viewed';

    expect(await result).toBe(true);
  });

  it.each(['diff-app', 'diff-app-replacement'])(
    'confirms state on panel %s after the clicked panel detaches',
    async (anchor) => {
      const snapshot = scanPage(document);
      if (!snapshot.supported) throw new Error(snapshot.reason);
      const path = 'src/app.ts';
      const panel = document.getElementById('diff-app');
      const button = snapshot.viewedControl(path);
      const host = panel?.parentElement;
      const link = document.getElementById(path)?.querySelector('a');
      if (!panel || !host || !button || !link) throw new Error('Missing fixture control');
      const next = panel.cloneNode(true) as HTMLElement;
      const live = next.querySelector('button[aria-label="Not Viewed"]');
      if (!live) throw new Error('Missing replacement control');
      let changed = Promise.withResolvers<undefined>();
      const observer = new MutationObserver(() => changed.resolve(undefined));
      observer.observe(host, { childList: true });
      observer.observe(link, { attributeFilter: ['href'] });
      button.addEventListener('click', () => panel.remove());

      const result = markViewed(snapshot, path, true, { timeoutMs: 100 });
      await changed.promise;
      changed = Promise.withResolvers<undefined>();
      link.setAttribute('href', `#${anchor}`);
      await changed.promise;
      observer.disconnect();
      next.id = anchor;
      live.setAttribute('aria-label', 'Viewed');
      live.setAttribute('aria-pressed', 'true');
      host.append(next);

      expect(snapshot.viewedControl(path)).toBe(live);
      expect(await result).toBe(true);
    },
  );

  it('overlays every file and folder icon with deterministic viewed actions', () => {
    document
      .querySelector('[role="tree"]')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<li id="src" role="treeitem" aria-label="src">' +
          '<div class="tree-item-visual" aria-hidden="true"><svg class="octicon octicon-file-directory-fill"></svg></div></li>',
      );
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const onAction = vi.fn();

    mountViewedActions(snapshot, onAction);
    mountViewedActions(snapshot, onAction);
    document
      .querySelector<HTMLButtonElement>('#src [data-diffseek-viewed-action="true"]')
      ?.click();

    expect(
      document.querySelectorAll('[data-diffseek-viewed-action="true"]'),
    ).toHaveLength(6);
    const fileAction = document.querySelector<HTMLButtonElement>(
      '#src\\/app\\.ts [data-diffseek-viewed-action="true"]',
    );
    expect(fileAction?.title).toBe('Mark viewed');
    expect(fileAction?.getAttribute('aria-label')).toBe('Mark viewed');
    expect(fileAction?.getAttribute('aria-pressed')).toBe('false');
    // CSS-only: the toggle is GitHub's own icon wrapper; nothing is inserted.
    expect(document.querySelectorAll('[role="tree"] button')).toHaveLength(0);
    expect(fileAction?.firstElementChild).toMatchObject({ tagName: 'svg' });
    expect(fileAction?.childElementCount).toBe(1);
    expect(fileAction?.classList).toContain('diffseek-viewed-icon-anchor');
    const folder = document.querySelector<HTMLElement>(
      '#src [data-diffseek-viewed-action="true"]',
    );
    expect(folder?.title).toBe('Mark all viewed');
    expect(folder?.getAttribute('aria-pressed')).toBe('false');
    expect(onAction).toHaveBeenCalledWith('folder', true, [
      'src/app.ts',
      'src/new.ts',
      'src/generated.ts',
    ]);

    const viewedFile = document.querySelector<HTMLButtonElement>(
      '#docs\\/readme\\.md [data-diffseek-viewed-action="true"]',
    );
    expect(viewedFile?.title).toBe('Unmark');
    expect(viewedFile?.getAttribute('aria-pressed')).toBe('true');
    viewedFile?.click();
    expect(onAction).toHaveBeenLastCalledWith('file', false, ['docs/readme.md']);
  });

  it('uses an eclipse for a partly viewed folder and skips hidden files', () => {
    document
      .querySelector('[role="tree"]')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<li id="src" role="treeitem" aria-label="src">' +
          '<div class="tree-item-visual" aria-hidden="true"><svg class="octicon octicon-file-directory-fill"></svg></div></li>',
      );
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const app = snapshot.files.find((file) => file.path === 'src/app.ts');
    const created = snapshot.files.find((file) => file.path === 'src/new.ts');
    const generated = snapshot.files.find((file) => file.path === 'src/generated.ts');
    if (!app || !created || !generated) throw new Error('Missing fixture file');
    app.viewed = true;
    app.labels = [
      { facet: 'viewed', value: 'true' },
      { facet: 'generated', value: 'false' },
    ];
    created.labels = [{ facet: 'generated', value: 'false' }];
    generated.labels = [{ facet: 'generated', value: 'true' }];
    const filters = emptyFacetExclusions();
    filters.get('viewed')?.add('true');
    filters.get('generated')?.add('true');
    const onAction = vi.fn();

    mountViewedActions(snapshot, onAction, filters);
    const folder = document.querySelector<HTMLElement>(
      '#src [data-diffseek-viewed-action="true"]',
    );
    folder?.click();

    expect(folder?.getAttribute('aria-pressed')).toBe('mixed');
    expect(folder?.classList.contains('diffseek-viewed-partial')).toBe(true);
    expect(folder?.getAttribute('aria-label')).toBe('Mark the rest viewed');
    expect(onAction).toHaveBeenCalledWith('folder', true, ['src/new.ts']);
    expect(
      document.querySelector('#src\\/generated\\.ts [data-diffseek-viewed-action]'),
    ).toBeNull();
    expect(
      document
        .querySelector('#src\\/app\\.ts [data-diffseek-viewed-action]')
        ?.getAttribute('aria-label'),
    ).toBe('Unmark');
  });

  it('clears viewed state for a filled folder', () => {
    document
      .querySelector('[role="tree"]')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<li id="src" role="treeitem" aria-label="src">' +
          '<div class="tree-item-visual" aria-hidden="true"><svg class="octicon octicon-file-directory-fill"></svg></div></li>',
      );
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    for (const path of ['src/app.ts', 'src/new.ts', 'src/generated.ts']) {
      const file = snapshot.files.find((candidate) => candidate.path === path);
      if (!file) throw new Error(`Missing ${path}`);
      file.viewed = true;
    }
    const onAction = vi.fn();

    mountViewedActions(snapshot, onAction);
    const folder = document.querySelector<HTMLElement>(
      '#src [data-diffseek-viewed-action="true"]',
    );
    expect(folder?.classList.contains('diffseek-viewed-partial')).toBe(false);
    folder?.click();

    expect(onAction).toHaveBeenCalledWith('folder', false, [
      'src/app.ts',
      'src/new.ts',
      'src/generated.ts',
    ]);
  });

  it('updates existing overlays in place during reconciliation', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const firstAction = vi.fn();
    mountViewedActions(snapshot, firstAction);
    const overlay = document.querySelector<HTMLButtonElement>(
      '#src\\/app\\.ts [data-diffseek-viewed-action="true"]',
    );
    const file = snapshot.files.find(({ path }) => path === 'src/app.ts');
    if (!file) throw new Error('Missing fixture file');
    file.viewed = true;

    const nextAction = vi.fn();
    mountViewedActions(snapshot, nextAction);
    const reconciled = document.querySelector<HTMLButtonElement>(
      '#src\\/app\\.ts [data-diffseek-viewed-action="true"]',
    );
    reconciled?.click();

    expect(reconciled).toBe(overlay);
    expect(reconciled?.getAttribute('aria-pressed')).toBe('true');
    expect(reconciled?.title).toBe('Unmark');
    expect(firstAction).not.toHaveBeenCalled();
    expect(nextAction).toHaveBeenCalledWith('file', false, ['src/app.ts']);
  });

  it('ignores clicks outside the toggle hit area and lets GitHub handle them', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const onAction = vi.fn();
    mountViewedActions(snapshot, onAction);
    const anchor = document.querySelector<HTMLElement>(
      '#src\\/app\\.ts [data-diffseek-viewed-action="true"]',
    );
    if (!anchor) throw new Error('Missing anchor');
    anchor.getBoundingClientRect = () =>
      ({ left: 10, top: 10, right: 26, bottom: 26 }) as DOMRect;
    const native = vi.fn();
    document.addEventListener('click', native);

    const outside = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 60,
      clientY: 60,
    });
    anchor.dispatchEvent(outside);
    const inside = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 28,
      clientY: 28,
    });
    anchor.dispatchEvent(inside);
    document.removeEventListener('click', native);

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(inside.defaultPrevented).toBe(true);
    expect(outside.defaultPrevented).toBe(false);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('clears toggle attributes when a row no longer has viewable files', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    mountViewedActions(snapshot, vi.fn());
    for (const file of snapshot.files) file.capabilities.viewed = false;

    mountViewedActions(snapshot, vi.fn());

    expect(document.querySelector('[data-diffseek-viewed-action]')).toBeNull();
    expect(document.querySelector('.diffseek-viewed-icon-anchor')).toBeNull();
    expect(document.querySelector('[role="tree"] [aria-pressed]')).toBeNull();
  });

  it('does not mutate retained overlay state when it is unchanged', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    mountViewedActions(snapshot, vi.fn());
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, {
      attributes: true,
      subtree: true,
    });

    mountViewedActions(snapshot, vi.fn());
    const mutations = observer.takeRecords();
    observer.disconnect();

    expect(mutations).toEqual([]);
  });
});
