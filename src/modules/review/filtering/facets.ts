import type { FacetExclusions, FileLabel, LabelFacet } from '../classification/label';
import { labelFacets, noGroupLabel } from '../classification/labels';

export type { FacetExclusions };

export type FacetDefinition = {
  facet: LabelFacet;
  heading: string;
  label: (value: string) => string;
};

export const facetDefinitions: FacetDefinition[] = [
  {
    facet: 'owners',
    heading: 'Owners',
    label: (value) => (value === 'Unmapped' ? 'No owner' : value),
  },
  { facet: 'groups', heading: 'Groups', label: identity },
  { facet: 'languages', heading: 'Formats', label: identity },
  {
    facet: 'statuses',
    heading: 'Change status',
    label: (value) => `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
  },
];

export function emptyFacetExclusions(): FacetExclusions {
  return new Map(labelFacets.map((facet) => [facet, new Set<string>()]));
}

export function matchesFacets(
  labels: FileLabel[],
  excluded: FacetExclusions,
): boolean {
  for (const [facet, values] of excluded) {
    if (values.size === 0) continue;
    const matching = labels.filter((label) => label.facet === facet);
    if (matching.length > 0 && matching.every((label) => values.has(label.value))) {
      return false;
    }
  }
  return true;
}

export function facetChoices(
  facet: LabelFacet,
  groups: ReadonlyMap<string, { order: number }> | undefined,
  excluded: ReadonlySet<string> | undefined,
): string[] {
  const sortGroup = new Map([...groups ?? []].map(([value, row]) => [value, row.order]));
  for (const value of excluded ?? []) {
    if (!sortGroup.has(value)) {
      sortGroup.set(value, isFallbackFacetValue(facet, value) ? 2 : 0);
    }
  }
  return [...sortGroup.keys()].sort((left, right) => {
    const byGroup = (sortGroup.get(left) ?? 0) - (sortGroup.get(right) ?? 0);
    return (
      byGroup ||
      textOrder(left.toLocaleLowerCase(), right.toLocaleLowerCase()) ||
      textOrder(left, right)
    );
  });
}

function textOrder(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function facetSortGroup(facet: LabelFacet, label: FileLabel): number {
  if (isFallbackFacetValue(facet, label.value)) return 2;
  if (facet === 'languages' && !label.fromLinguistLanguage) return 1;
  return 0;
}

export function excludedFacetCount(excluded: FacetExclusions): number {
  return [...excluded.values()].reduce(
    (count, values) => count + values.size,
    0,
  );
}

function identity(value: string): string {
  return value;
}

export function isFallbackFacetValue(
  facet: LabelFacet,
  value: string,
): boolean {
  return (
    (facet === 'owners' && value === 'Unmapped') ||
    (facet === 'languages' && value === 'No extension') ||
    (facet === 'groups' && value === noGroupLabel)
  );
}
