import type { LabelFacet } from '../classification/labels';
import type { FileRecord } from '../model/file';

import { facetSortGroup } from './facets';
import { addCountedFile, emptyCountBucket, type CountBucket } from './viewed-scope';

type FacetBucket = {
  total: number;
  visible: number;
  order: number;
  viewed: CountBucket;
};

export function projectFacets(
  files: readonly FileRecord[],
  hidden: ReadonlySet<string>,
): Map<LabelFacet, Map<string, FacetBucket>> {
  const facets = new Map<LabelFacet, Map<string, FacetBucket>>();
  for (const file of files) {
    const seen = new Set<FacetBucket>();
    for (const label of file.labels) {
      const { facet, value } = label;
      const rows = facets.get(facet) ?? new Map<string, FacetBucket>();
      facets.set(facet, rows);
      const order = facetSortGroup(facet, label);
      const row = rows.get(value) ?? {
        total: 0,
        visible: 0,
        order,
        viewed: emptyCountBucket(),
      };
      row.order = Math.min(row.order, order);
      rows.set(value, row);
      if (seen.has(row)) continue;
      seen.add(row);
      row.total += 1;
      if (!hidden.has(file.path)) row.visible += 1;
      if (file.capabilities.viewed) addCountedFile(row.viewed, file);
    }
  }
  return facets;
}
