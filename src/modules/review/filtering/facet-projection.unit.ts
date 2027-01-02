import { describe, expect, it } from 'vitest';

import type { FileRecord } from '../model/file';
import { planView } from '../session/view-plan';

import { emptyFacetExclusions } from './facets';

function projectFacet(
  facet: FileRecord['labels'][number]['facet'],
  files: FileRecord[],
  filters: Parameters<typeof planView>[0]['filters'],
) {
  const { menu } = planView({
    files,
    filters,
    filterablePaths: new Set(files.map(({ path }) => path)),
  });
  return new Map(
    menu.sections
      .flatMap(({ rows }) => rows)
      .filter((row) => row.facet === facet)
      .map((row) => [row.value, row]),
  );
}

function file(path: string, labels: FileRecord['labels'], viewed = false): FileRecord {
  return {
    path,
    anchor: `diff-${path}`,
    extension: '.ts',
    owners: [],
    generated: false,
    status: 'modified',
    viewed,
    capabilities: { viewed: true },
    labels,
  };
}

describe('projectFacet', () => {
  it('reports visible and total files for each label value', () => {
    const files = [
      file('src/app.ts', [
        { facet: 'groups', value: 'Code' },
        { facet: 'owners', value: '@org/backend' },
      ]),
      file(
        'src/app.test.ts',
        [
          { facet: 'groups', value: 'Tests' },
          { facet: 'owners', value: '@org/backend' },
        ],
        true,
      ),
    ];
    const filters = emptyFacetExclusions();
    filters.get('groups')?.add('Tests');

    expect(projectFacet('owners', files, filters).get('@org/backend')).toMatchObject({
      counted: 2,
      paths: ['src/app.ts'],
      count: '1/2',
      viewedCount: 1,
    });
    expect(projectFacet('groups', files, filters).get('Tests')).toMatchObject({
      counted: 1,
      paths: ['src/app.test.ts'],
      count: '0/1',
      viewedCount: 1,
    });
  });

  it('treats a partially viewed scope as partial', () => {
    const files = [
      file('src/first.ts', [{ facet: 'groups', value: 'Code' }], true),
      file('src/second.ts', [{ facet: 'groups', value: 'Code' }]),
    ];

    expect(
      projectFacet('groups', files, emptyFacetExclusions()).get('Code'),
    ).toMatchObject({
      counted: 2,
      paths: ['src/second.ts'],
      viewedCount: 1,
      count: '2/2',
    });
  });

  it('omits capability-less stubs from viewed action paths', () => {
    const stub: FileRecord = {
      ...file('src/stub.ts', [{ facet: 'generated', value: 'true' }]),
      capabilities: { viewed: false },
    };
    const ready = file('src/ready.ts', [{ facet: 'generated', value: 'true' }]);

    expect(
      projectFacet('generated', [stub, ready], emptyFacetExclusions()).get('true'),
    ).toMatchObject({
      counted: 1,
      paths: ['src/ready.ts'],
      count: '2/2',
      viewedCount: 0,
    });
  });

  it('counts viewed files hidden only by the viewed filter', () => {
    const files = [
      file('src/visible.ts', [
        { facet: 'groups', value: 'Code' },
        { facet: 'statuses', value: 'modified' },
      ]),
      file(
        'src/hidden-viewed.ts',
        [
          { facet: 'viewed', value: 'true' },
          { facet: 'groups', value: 'Code' },
          { facet: 'statuses', value: 'modified' },
        ],
        true,
      ),
      file(
        'src/hidden-by-status.ts',
        [
          { facet: 'viewed', value: 'true' },
          { facet: 'groups', value: 'Code' },
          { facet: 'statuses', value: 'added' },
        ],
        true,
      ),
    ];
    const filters = emptyFacetExclusions();
    filters.get('viewed')?.add('true');
    filters.get('statuses')?.add('added');

    expect(projectFacet('groups', files, filters).get('Code')).toMatchObject({
      counted: 3,
      paths: ['src/visible.ts'],
      count: '1/3',
      viewedCount: 2,
    });
  });

  it('clears every counted file when the circle is filled', () => {
    const files = [
      file(
        'src/hidden-viewed.ts',
        [
          { facet: 'viewed', value: 'true' },
          { facet: 'groups', value: 'Code' },
        ],
        true,
      ),
      file(
        'src/also-viewed.ts',
        [
          { facet: 'viewed', value: 'true' },
          { facet: 'groups', value: 'Code' },
        ],
        true,
      ),
    ];
    const filters = emptyFacetExclusions();
    filters.get('viewed')?.add('true');

    expect(projectFacet('groups', files, filters).get('Code')).toMatchObject({
      counted: 2,
      paths: ['src/hidden-viewed.ts', 'src/also-viewed.ts'],
      viewedCount: 2,
      count: '0/2',
    });
  });

  it('keeps a generated-row circle for files the generated filter is hiding', () => {
    const files = [
      file('src/gen-unread.ts', [
        { facet: 'generated', value: 'true' },
        { facet: 'owners', value: '@org' },
      ]),
      file(
        'src/gen-viewed.ts',
        [
          { facet: 'generated', value: 'true' },
          { facet: 'viewed', value: 'true' },
          { facet: 'owners', value: '@org' },
        ],
        true,
      ),
      file('src/gen-other.ts', [
        { facet: 'generated', value: 'true' },
        { facet: 'owners', value: '@other' },
      ]),
    ];
    const filters = emptyFacetExclusions();
    filters.get('generated')?.add('true');
    filters.get('viewed')?.add('true');
    filters.get('owners')?.add('@other');

    expect(projectFacet('generated', files, filters).get('true')).toMatchObject({
      counted: 3,
      paths: ['src/gen-unread.ts', 'src/gen-other.ts'],
      count: '0/3',
      viewedCount: 1,
    });
    expect(projectFacet('owners', files, filters).get('@org')).toMatchObject({
      counted: 2,
      paths: ['src/gen-unread.ts'],
      viewedCount: 1,
      count: '0/2',
    });
  });
});
