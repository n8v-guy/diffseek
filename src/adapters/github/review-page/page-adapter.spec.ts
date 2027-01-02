import { beforeEach, describe, expect, it } from 'vitest';

import edgeCases from './fixtures/github-pr-edge-cases.html?raw';
import fixture from './fixtures/github-pr.html?raw';
import { pageNodesChanged, scanPage } from './page-adapter';

describe('scanPage', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = fixture;
  });

  it('maps GitHub semantic DOM into normalized files', () => {
    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;

    expect(snapshot.files).toHaveLength(5);
    expect(snapshot.files.find((file) => file.path === 'src/new.ts')).toMatchObject({
      anchor: 'diff-new',
      extension: '.ts',
      status: 'added',
      viewed: false,
      capabilities: { viewed: true },
    });
    expect(snapshot.files.find((file) => file.path === 'src/generated.ts')).toMatchObject(
      {
        generated: false,
        owners: ['@owner', '@org/team'],
        status: 'modified',
      },
    );
    expect(snapshot.files.find((file) => file.path === 'docs/readme.md')).toMatchObject({
      extension: '.md',
      viewed: true,
    });
  });

  it('returns unsupported instead of guessing missing contracts', () => {
    document.body.innerHTML = '<main>GitHub changed</main>';

    expect(scanPage(document)).toEqual({
      supported: false,
      reason: 'No file tree on this page',
    });
  });

  it('resolves native control names exposed through aria-labelledby', () => {
    const button = document.querySelector<HTMLButtonElement>(
      '#diff-app button[aria-label="Not Viewed"]',
    );
    button?.removeAttribute('aria-label');
    button?.setAttribute('aria-labelledby', 'viewed-label');
    document.body.insertAdjacentHTML(
      'beforeend',
      '<span id="viewed-label">Not Viewed</span>',
    );

    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    expect(snapshot.viewedControl('src/app.ts')).toBe(button);
  });

  it('indexes tree rows before their diff regions hydrate', () => {
    document.querySelector('[role="tree"]')?.insertAdjacentHTML(
      'beforeend',
      `
        <li id="src/lazy.ts" role="treeitem" aria-label="lazy.ts">
          <div class="tree-item-visual" aria-hidden="true"><svg class="octicon octicon-file-diff"></svg></div>
          <a href="#diff-lazy">lazy.ts</a>
        </li>
      `,
    );

    const stub = scanPage(document);
    expect(stub.supported).toBe(true);
    if (!stub.supported) return;
    expect(stub.files.find((file) => file.path === 'src/lazy.ts')).toMatchObject({
      anchor: 'diff-lazy',
      status: 'modified',
      viewed: false,
      capabilities: { viewed: false },
    });
    expect(stub.unavailable.has('src/lazy.ts')).toBe(false);

    document.body.insertAdjacentHTML(
      'beforeend',
      `
        <div id="diff-lazy" role="region" aria-labelledby="heading-lazy">
          <div data-diff-header-wrapper="true">
            <button aria-label="Collapse file"></button>
            <h3 id="heading-lazy"><a href="#diff-lazy"><code>src/lazy.ts</code></a></h3>
            <button aria-label="Not Viewed" aria-pressed="false">Viewed</button>
          </div>
          <div data-diff-anchor="diff-lazy">lazy diff</div>
        </div>
      `,
    );

    const ready = scanPage(document);
    expect(ready.supported).toBe(true);
    if (!ready.supported) return;
    expect(ready.files.find((file) => file.path === 'src/lazy.ts')).toMatchObject({
      capabilities: { viewed: true },
    });
  });

  it('ignores nested folder treeitems that inherit a descendant file link', () => {
    const tree = document.querySelector('[role="tree"]');
    const file = document.getElementById('src/app.ts');
    const folder = document.createElement('li');
    const group = document.createElement('ul');
    folder.id = 'src';
    folder.setAttribute('role', 'treeitem');
    group.setAttribute('role', 'group');
    folder.append(group);
    if (file == null) throw new Error('missing file row');
    group.append(file);
    tree?.prepend(folder);

    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;
    expect(snapshot.files).toHaveLength(5);
    expect(snapshot.files.some((candidate) => candidate.path === 'src/app.ts')).toBe(
      true,
    );
  });

  it('keeps diff regions addressable when a collapsed folder unmounts file rows', () => {
    const before = scanPage(document);
    if (!before.supported) throw new Error(before.reason);
    document.getElementById('src/app.ts')?.remove();

    const snapshot = scanPage(document, before.files);
    if (!snapshot.supported) throw new Error(snapshot.reason);

    expect(snapshot.files.some(({ path }) => path === 'src/app.ts')).toBe(true);
    expect(snapshot.panels.get('src/app.ts')?.id).toBe('diff-app');
    expect(snapshot.viewedControl('src/app.ts')).not.toBeNull();
  });

  it('keeps tree membership when a transient duplicate diff region appears', () => {
    const region = document.getElementById('diff-app');
    region?.after(region.cloneNode(true));

    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;
    expect(snapshot.files.find((file) => file.path === 'src/app.ts')).toMatchObject({
      status: 'modified',
      viewed: false,
      capabilities: { viewed: false },
    });
    expect(snapshot.unavailable.has('src/app.ts')).toBe(false);
    expect(snapshot.viewedControl('src/app.ts')).toBeNull();
    expect(snapshot.files).toHaveLength(5);

    document.querySelectorAll('#diff-app')[1]?.remove();
    const ready = scanPage(document);
    expect(ready.supported).toBe(true);
    if (!ready.supported) return;
    expect(ready.files.find((file) => file.path === 'src/app.ts')).toMatchObject({
      capabilities: { viewed: true },
    });
    expect(ready.viewedControl('src/app.ts')).not.toBeNull();
  });

  it('binds only the real panel when GitHub streams a loading region with its id', () => {
    const panel = document.getElementById('diff-app');
    if (!panel) throw new Error('Missing fixture panel');
    const loading = document.createElement('div');
    loading.id = panel.id;
    loading.setAttribute('role', 'region');
    loading.setAttribute('aria-label', 'Loading src/app.ts');
    panel.replaceWith(loading);

    const pending = scanPage(document);
    if (!pending.supported) throw new Error(pending.reason);
    expect(pending.files.find(({ path }) => path === 'src/app.ts')?.capabilities).toEqual(
      { viewed: false },
    );
    expect(pending.panels.has('src/app.ts')).toBe(false);

    loading.after(panel);
    const ready = scanPage(document);
    if (!ready.supported) throw new Error(ready.reason);
    expect(ready.panels.get('src/app.ts')).toBe(panel);
    expect(ready.viewedControl('src/app.ts')).not.toBeNull();
  });

  it('does not catalog folder rows when a descendant file has duplicate regions', () => {
    const tree = document.querySelector('[role="tree"]');
    const file = document.getElementById('src/app.ts');
    const folder = document.createElement('li');
    const group = document.createElement('ul');
    folder.id = 'src';
    folder.setAttribute('role', 'treeitem');
    group.setAttribute('role', 'group');
    folder.append(group);
    if (file == null) throw new Error('missing file row');
    group.append(file);
    tree?.prepend(folder);
    const diff = document.getElementById('diff-app');
    if (diff == null) throw new Error('missing diff');
    diff.after(diff.cloneNode(true));

    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;
    expect(snapshot.files.some((candidate) => candidate.path === 'src')).toBe(false);
    expect(
      snapshot.files.find((candidate) => candidate.path === 'src/app.ts'),
    ).toMatchObject({
      capabilities: { viewed: false },
    });
  });

  it('keeps filtering available when only a viewed control is missing', () => {
    document.querySelector('#diff-app button[aria-label="Not Viewed"]')?.remove();

    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;
    expect(snapshot.files.some((file) => file.path === 'src/app.ts')).toBe(true);
    expect(snapshot.viewedControl('src/app.ts')).toBeNull();
    expect(
      snapshot.files.find((file) => file.path === 'src/app.ts')?.capabilities,
    ).toEqual({ viewed: false });
  });

  it('keeps a file observable when only its collapse control is missing', () => {
    document.querySelector('#diff-app button[aria-label="Collapse file"]')?.remove();

    const snapshot = scanPage(document);
    expect(snapshot.supported).toBe(true);
    if (!snapshot.supported) return;
    expect(
      snapshot.files.find((file) => file.path === 'src/app.ts')?.capabilities,
    ).toEqual({ viewed: true });
  });

  it('owns live control resolution behind the semantic page interface', () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const original = snapshot.viewedControl('src/app.ts');
    const replacement = original?.cloneNode(true) as HTMLButtonElement;
    original?.replaceWith(replacement);

    expect('bindings' in snapshot).toBe(false);
    expect(snapshot.viewedControl('src/app.ts')).toBe(replacement);
  });

  it('covers deleted, renamed, binary, and alternative accessible-name contracts', () => {
    document.documentElement.innerHTML = edgeCases;

    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);

    expect(snapshot.files).toEqual([
      expect.objectContaining({
        path: 'src/removed.ts',
        status: 'deleted',
        capabilities: { viewed: true },
      }),
      expect.objectContaining({
        path: 'src/renamed.ts',
        status: 'renamed',
        capabilities: { viewed: false },
      }),
      expect.objectContaining({
        path: 'assets/logo.bin',
        status: 'modified',
        capabilities: { viewed: false },
      }),
      expect.objectContaining({
        path: 'api/types.pb.go',
        status: 'modified',
        capabilities: { viewed: true },
      }),
    ]);
  });

  it("reads GitHub's generated notice as a page fact", () => {
    document.documentElement.innerHTML = edgeCases;

    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);

    expect(
      snapshot.files
        .filter((file) => file.generatedOnPage === true)
        .map((file) => file.path),
    ).toEqual(['api/types.pb.go']);

    // Quoted copy, a large-diff placeholder, and diff text are not the notice.
    const link =
      '<a href="https://docs.github.com/articles/customizing-how-changed-files-appear-on-github">docs</a>';
    document.getElementById('diff-binary')?.insertAdjacentHTML(
      'beforeend',
      `<div class="comment"><p>Some generated files are not rendered by default. ${link}</p></div>
      <div><button>Load Diff</button><span>Large diffs are not rendered by default. ${link}</span></div>
      <table><tr><td>Some generated files are not rendered by default.</td></tr></table>`,
    );
    const loaded = scanPage(document);
    if (!loaded.supported) throw new Error(loaded.reason);
    expect(
      loaded.files.find((file) => file.path === 'api/types.pb.go')?.generatedOnPage,
    ).toBe(true);
    expect(
      loaded.files.find((file) => file.path === 'assets/logo.bin')?.generatedOnPage,
    ).toBeUndefined();
  });

  it('binds a renamed file to its diff by the tree anchor', () => {
    document.documentElement.innerHTML = edgeCases;

    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);

    expect(snapshot.files.find((file) => file.path === 'src/renamed.ts')).toMatchObject({
      anchor: 'diff-renamed',
      status: 'renamed',
      capabilities: { viewed: false },
    });
    expect(snapshot.panels.get('src/renamed.ts')?.id).toBe('diff-renamed');
  });

  it('distinguishes replaced page nodes from changed viewed attributes', () => {
    const before = scanPage(document);
    if (!before.supported) throw new Error(before.reason);
    const button = before.viewedControl('src/app.ts');
    button?.setAttribute('aria-label', 'Viewed');
    button?.setAttribute('aria-pressed', 'true');

    const updated = scanPage(document);
    if (!updated.supported) throw new Error(updated.reason);
    expect(updated.files.find(({ path }) => path === 'src/app.ts')?.viewed).toBe(true);
    expect(pageNodesChanged(before, updated)).toBe(false);

    const panel = document.getElementById('diff-app');
    panel?.replaceWith(panel.cloneNode(true));
    const replaced = scanPage(document);
    if (!replaced.supported) throw new Error(replaced.reason);
    expect(pageNodesChanged(updated, replaced)).toBe(true);
  });
});
