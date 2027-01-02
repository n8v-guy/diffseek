import { describe, expect, it } from 'vitest';

import { emptyFacetExclusions } from '../filtering/facets';
import type { FileRecord } from '../model/file';

import { changedSurfaces, planView } from './view-plan';

function file(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    path: 'src/app.ts',
    anchor: 'diff-src/app.ts',
    extension: '.ts',
    owners: [],
    generated: false,
    status: 'modified',
    viewed: false,
    capabilities: { viewed: true },
    labels: [{ facet: 'languages', value: 'TypeScript' }],
    ...overrides,
  };
}

type ViewInputs = Parameters<typeof planView>[0];

function inputs(overrides: Partial<ViewInputs> = {}): ViewInputs {
  const files = overrides.files ?? [file()];
  return {
    files,
    filterablePaths: new Set(files.map(({ path }) => path)),
    filters: emptyFacetExclusions(),
    filterDefaults: { hidden: new Set(), viewed: new Set() },
    generatedDefaultBusy: false,
    countsSettling: false,
    ...overrides,
  };
}

function changes(overrides: Partial<ViewInputs>) {
  return changedSurfaces(planView(inputs()), planView(inputs(overrides)));
}

describe('view plan', () => {
  it('distinguishes one excluded group with a comma from two separate groups', () => {
    const files = ['a,b', 'a', 'b'].map((value) =>
      file({ path: `${value}.ts`, labels: [{ facet: 'groups', value }] }),
    );
    const before = emptyFacetExclusions();
    const after = emptyFacetExclusions();
    before.set('groups', new Set(['a,b']));
    after.set('groups', new Set(['a', 'b']));
    expect(
      changedSurfaces(
        planView(inputs({ files, filters: before })),
        planView(inputs({ files, filters: after })),
      ),
    ).toEqual({ page: true, menu: true });
  });

  it('gives equal plans for equal inputs and reads them without writing', () => {
    const frozen = inputs({ files: Object.freeze([Object.freeze(file())]) });
    expect(planView(frozen)).toEqual(planView(inputs()));
    expect(changes({})).toEqual({ page: false, menu: false });
  });

  it('compares projected rows independently of exclusion insertion order', () => {
    const files = [file({ labels: [{ facet: 'groups', value: 'Code' }] })];
    const forward = emptyFacetExclusions();
    forward.set('groups', new Set(['Code', 'Tests']));
    const backward = emptyFacetExclusions();
    backward.set('groups', new Set(['Tests', 'Code']));
    expect(
      changedSurfaces(
        planView(inputs({ files, filters: forward })),
        planView(inputs({ files, filters: backward })),
      ),
    ).toEqual({ page: false, menu: false });
  });

  it('changes the page when visibility or viewed controls change', () => {
    const excluded = emptyFacetExclusions();
    excluded.get('languages')?.add('TypeScript');
    expect(changes({ filters: excluded })).toEqual({ page: true, menu: true });
    expect(changes({ files: [file({ viewed: true })] })).toEqual({
      page: true,
      menu: true,
    });
  });

  it('changes only the menu when only menu content changes', () => {
    expect(changes({ countsSettling: true })).toEqual({ page: false, menu: true });
    expect(changes({ files: [file({ labels: [] })] })).toEqual({
      page: false,
      menu: true,
    });
  });

  it('compares what the surfaces show when file facts change', () => {
    expect(
      changes({
        generatedDefaultBusy: true,
        files: [file({ anchor: 'diff-other', extension: null, owners: ['@team'] })],
      }),
    ).toEqual({ page: false, menu: false });
  });

  it('treats a first plan as a change to every surface', () => {
    expect(changedSurfaces(null, planView(inputs()))).toEqual({ page: true, menu: true });
  });
});
