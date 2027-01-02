import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyFacetExclusions, planView } from '@diffseek/review';
import type { FilterState } from '@diffseek/review';

import fixture from '../review-page/fixtures/github-pr.html?raw';
import {
  pageNodesChanged,
  scanPage,
  type PageSnapshot,
} from '../review-page/page-adapter';

import { ReviewPresenter } from './presenter';

const filters = (): FilterState => emptyFacetExclusions();

function apply(
  presenter: ReviewPresenter,
  snapshot: Extract<PageSnapshot, { supported: true }>,
  state: FilterState,
): void {
  const plan = planView({
    files: snapshot.files,
    filters: state,
    filterablePaths: snapshot.filterablePaths,
    unavailablePaths: snapshot.unavailable.keys(),
  });
  presenter.apply(snapshot, plan.page);
}

function excludingConfig() {
  const snapshot = scanPage(document);
  if (!snapshot.supported) throw new Error(snapshot.reason);
  labelConfig(snapshot);
  const state = filters();
  state.get('groups')?.add('Config');
  return { snapshot, state, presenter: new ReviewPresenter() };
}

function labelConfig(snapshot: Extract<PageSnapshot, { supported: true }>): void {
  snapshot.files
    .find((file) => file.path === 'config/app.json')
    ?.labels.push({ facet: 'groups', value: 'Config' });
}

function filteredOut(id: string): boolean {
  const row = document.getElementById(id);
  if (row == null) throw new Error(`Missing tree row ${id}`);
  return row.dataset.diffseekFilteredOut === 'true';
}

describe('ReviewPresenter', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = fixture;
    document
      .querySelector('[role="tree"]')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<li id="docs" role="treeitem" aria-label="docs"></li>',
      );
  });

  it('hides a folder once every file under it is viewed and hidden', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    snapshot.files
      .find((file) => file.path === 'docs/readme.md')
      ?.labels.push({ facet: 'viewed', value: 'true' });
    const state = filters();
    state.get('viewed')?.add('true');

    apply(new ReviewPresenter(), snapshot, state);

    expect(filteredOut('docs/readme.md')).toBe(true);
    expect(filteredOut('docs')).toBe(true);
    expect(filteredOut('src/app.ts')).toBe(false);
  });

  it('hides non-matching tree rows and empty folders', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    snapshot.files
      .find((file) => file.path === 'docs/readme.md')
      ?.labels.push({ facet: 'groups', value: 'Docs' });

    const state = filters();
    state.get('groups')?.add('Docs');
    apply(new ReviewPresenter(), snapshot, state);

    expect(filteredOut('src/app.ts')).toBe(false);
    expect(filteredOut('docs/readme.md')).toBe(true);
    expect(filteredOut('docs')).toBe(true);
  });

  it('hides non-matching diffs without clicking GitHub, then shows them again', () => {
    const collapse = document.querySelector<HTMLButtonElement>(
      '#diff-config button[aria-label="Collapse file"]',
    );
    const click = vi.fn();
    collapse?.addEventListener('click', click);
    const { snapshot, state, presenter } = excludingConfig();

    apply(presenter, snapshot, state);
    expect(document.getElementById('diff-config')?.dataset.diffseekFilteredOut).toBe(
      'true',
    );

    presenter.reset(document);
    expect(
      document.getElementById('diff-config')?.dataset.diffseekFilteredOut,
    ).toBeUndefined();
    expect(click).not.toHaveBeenCalled();
  });

  it('marks progressive wrappers and clears them when their regions become visible', () => {
    const panel = document.getElementById('diff-config');
    if (!panel) throw new Error('Missing fixture panel');
    const list = document.createElement('div');
    list.dataset.testid = 'progressive-diffs-list';
    const wrapper = document.createElement('div');
    panel.before(list);
    list.append(wrapper);
    wrapper.append(panel);

    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    expect(wrapper.dataset.diffseekFilteredOut).toBe('true');
    expect(panel.dataset.diffseekFilteredOut).toBe('true');

    apply(presenter, snapshot, filters());
    expect(wrapper.dataset.diffseekFilteredOut).toBeUndefined();
    expect(panel.dataset.diffseekFilteredOut).toBeUndefined();
  });

  it('moves wrapper markers after DOM replacement and clears detached wrappers on teardown', () => {
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    const panel = document.getElementById('diff-config');
    if (!panel) throw new Error('Missing fixture panel');
    const list = document.createElement('div');
    list.dataset.testid = 'progressive-diffs-list';
    const first = document.createElement('div');
    panel.before(list);
    list.append(first);
    first.append(panel);

    const wrapped = scanPage(document);
    if (!wrapped.supported) throw new Error(wrapped.reason);
    labelConfig(wrapped);
    expect(pageNodesChanged(snapshot, wrapped)).toBe(true);
    apply(presenter, wrapped, state);
    expect(first.dataset.diffseekFilteredOut).toBe('true');

    const replacement = document.createElement('div');
    replacement.append(panel);
    first.replaceWith(replacement);
    const replaced = scanPage(document);
    if (!replaced.supported) throw new Error(replaced.reason);
    labelConfig(replaced);
    expect(pageNodesChanged(wrapped, replaced)).toBe(true);
    apply(presenter, replaced, state);
    expect(first.dataset.diffseekFilteredOut).toBeUndefined();
    expect(replacement.dataset.diffseekFilteredOut).toBe('true');

    replacement.remove();
    presenter.reset(document);
    expect(replacement.dataset.diffseekFilteredOut).toBeUndefined();
  });

  it('removes its attribute on teardown and leaves GitHub hidden rows alone', () => {
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    // GitHub hides a row on its own after the pass.
    const native = document.getElementById('src/app.ts');
    if (native) native.hidden = true;
    expect(filteredOut('config/app.json')).toBe(true);
    presenter.reset(document);

    expect(filteredOut('config/app.json')).toBe(false);
    expect(native?.hidden).toBe(true);
  });

  it('hides a filtered-out file that has no collapse control', () => {
    document.querySelector('#diff-config button[aria-label="Collapse file"]')?.remove();
    const { snapshot, state, presenter } = excludingConfig();

    apply(presenter, snapshot, state);

    expect(filteredOut('config/app.json')).toBe(true);
    expect(document.getElementById('diff-config')?.dataset.diffseekFilteredOut).toBe(
      'true',
    );
  });

  it('shows a filtered file and its folder while GitHub replaces the panel', () => {
    document
      .querySelector('[role="tree"]')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<li id="config" role="treeitem" aria-label="config"></li>',
      );
    const panel = document.getElementById('diff-config');
    if (!panel) throw new Error('Missing fixture panel');
    const list = document.createElement('div');
    list.dataset.testid = 'progressive-diffs-list';
    const wrapper = document.createElement('div');
    panel.before(list);
    list.append(wrapper);
    wrapper.append(panel);
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    expect(filteredOut('config/app.json')).toBe(true);
    expect(filteredOut('config')).toBe(true);
    expect(wrapper.dataset.diffseekFilteredOut).toBe('true');

    const loading = document.createElement('div');
    loading.id = panel.id;
    loading.setAttribute('role', 'region');
    loading.setAttribute('aria-label', 'Loading config/app.json');
    panel.replaceWith(loading);

    apply(presenter, excludingConfig().snapshot, state);
    expect(loading.dataset.diffseekFilteredOut).toBeUndefined();
    expect(wrapper.dataset.diffseekFilteredOut).toBeUndefined();
    expect(filteredOut('config/app.json')).toBe(false);
    expect(filteredOut('config')).toBe(false);

    loading.after(panel);
    apply(presenter, excludingConfig().snapshot, state);
    expect(loading.dataset.diffseekFilteredOut).toBeUndefined();
    expect(panel.dataset.diffseekFilteredOut).toBe('true');
    expect(wrapper.dataset.diffseekFilteredOut).toBe('true');
    expect(filteredOut('config/app.json')).toBe(true);
    expect(filteredOut('config')).toBe(true);
  });

  it('does not rewrite visibility on unchanged panels or tree rows', () => {
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { attributes: true, subtree: true });

    apply(presenter, snapshot, state);
    const mutations = observer.takeRecords();
    observer.disconnect();

    expect(mutations).toEqual([]);
  });

  it('keeps a folder visible when it contains an unavailable descendant', () => {
    document
      .getElementById('docs/readme.md')
      ?.querySelector('a[href^="#diff-"]')
      ?.setAttribute('href', '#diff-');
    const { snapshot, state, presenter } = excludingConfig();

    apply(presenter, snapshot, state);

    expect(snapshot.unavailable.get('docs/readme.md')).toBe('Invalid diff anchor');
    expect(filteredOut('docs/readme.md')).toBe(false);
    expect(filteredOut('docs')).toBe(false);
  });

  it('clears the marker on a tree that was detached before teardown', () => {
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    const tree = snapshot.tree;
    const host = tree.parentElement;
    expect(filteredOut('config/app.json')).toBe(true);
    tree.remove();
    presenter.reset(document);
    host?.append(tree);
    expect(filteredOut('config/app.json')).toBe(false);
  });

  it('shows a tree row again when its panel is no longer unique', () => {
    const { snapshot, state, presenter } = excludingConfig();
    apply(presenter, snapshot, state);
    expect(filteredOut('config/app.json')).toBe(true);
    const region = document.getElementById('diff-config');
    region?.after(region.cloneNode(true));
    const next = scanPage(document);
    if (!next.supported) throw new Error(next.reason);
    apply(presenter, next, filters());
    expect(filteredOut('config/app.json')).toBe(false);
  });
});
