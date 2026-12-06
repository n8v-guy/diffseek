import { describe, expect, it } from 'vitest';

import type { FileLabel } from '../classification/labels';

import {
  emptyFacetExclusions,
  facetChoices,
  facetSortGroup,
  matchesFacets,
} from './facets';

const labels: FileLabel[] = [
  { facet: 'groups', value: 'Tests' },
  { facet: 'owners', value: '@team' },
  { facet: 'owners', value: '@other' },
  { facet: 'statuses', value: 'added' },
  { facet: 'viewed', value: 'true' },
];

describe('filter facets', () => {
  it('excludes unchecked values with OR within and AND across facets', () => {
    const excluded = emptyFacetExclusions();
    excluded.set('groups', new Set(['Docs']));

    expect(matchesFacets(labels, excluded)).toBe(true);
    excluded.set('groups', new Set(['Docs', 'Tests']));
    expect(matchesFacets(labels, excluded)).toBe(false);
    excluded.set('owners', new Set(['@team']));
    expect(matchesFacets(labels, excluded)).toBe(false);
  });

  it('keeps files without labels in an excluded facet visible', () => {
    const excluded = emptyFacetExclusions();
    excluded.set('languages', new Set(['TypeScript']));

    expect(matchesFacets(labels, excluded)).toBe(true);
  });

  it('hides a file only when every value of a facet is excluded', () => {
    const excluded = emptyFacetExclusions();
    excluded.set('owners', new Set(['@team']));
    expect(matchesFacets(labels, excluded)).toBe(true);
    excluded.set('owners', new Set(['@team', '@other']));
    expect(matchesFacets(labels, excluded)).toBe(false);

    const viewed = emptyFacetExclusions();
    viewed.set('viewed', new Set(['true']));
    expect(matchesFacets(labels, viewed)).toBe(false);
  });

  it('retains selected choices that are not currently observed', () => {
    const selected = emptyFacetExclusions();
    selected.set('groups', new Set(['Unavailable']));

    expect(facetChoices('groups', groups('groups', labels), selected.get('groups'))).toEqual([
      'Tests',
      'Unavailable',
    ]);
  });

  it('sorts mapped languages before unmapped extensions and fallbacks', () => {
    const selected = emptyFacetExclusions();
    const choices: FileLabel[] = [
        { facet: 'languages', value: 'No extension' },
        { facet: 'languages', value: 'zsh' },
        { facet: 'languages', value: 'typescript', fromLinguistLanguage: true },
        { facet: 'languages', value: 'CSS', fromLinguistLanguage: true },
        { facet: 'languages', value: 'bash' },
        { facet: 'languages', value: 'YAML' },
        { facet: 'owners', value: 'Unmapped' },
        { facet: 'owners', value: '@zeta' },
        { facet: 'owners', value: '@Alpha' },
        { facet: 'owners', value: '@beta' },
        { facet: 'groups', value: 'No groups' },
        { facet: 'groups', value: 'Tests' },
        { facet: 'groups', value: 'Code' },
    ];

    expect(facetChoices('languages', groups('languages', choices), selected.get('languages'))).toEqual([
      'CSS',
      'typescript',
      'bash',
      'YAML',
      'zsh',
      'No extension',
    ]);
    expect(facetChoices('owners', groups('owners', choices), selected.get('owners'))).toEqual([
      '@Alpha',
      '@beta',
      '@zeta',
      'Unmapped',
    ]);
    expect(facetChoices('groups', groups('groups', choices), selected.get('groups'))).toEqual([
      'Code',
      'Tests',
      'No groups',
    ]);
  });
});

function groups(facet: FileLabel['facet'], items: FileLabel[]) {
  return new Map(items.filter((label) => label.facet === facet).map((label) => [
    label.value, { order: facetSortGroup(facet, label) },
  ]));
}
